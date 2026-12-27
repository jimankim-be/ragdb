/**
 * read_item 이 글 앞에 붙일 절의 구역을 셈합니다. 읽기만 하고, 결과를 기억하지 않습니다.
 * 사람이 만든 프로젝트에서만 부릅니다. 셈하다 실패하면 구역만 빠지고 글은 그대로 나갑니다.
 */
import type { ItemId } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { typeGroupOf } from '@ragdb/queries'
import { bodyVisibleItems } from '@ragdb/store'
import { DOC_EXTENSIONS, DOC_KINDS, type DriftDigestRow } from '../../drift/drift.ts'
import { isPastOrPlan } from '../../drift/mentions.ts'
import { textCost } from '../../text-cost.ts'
import type { ProjectDoc } from '../docs/read.ts'
import { addNotes, type DirectionDeps } from './direction.ts'
import { isUnsettled } from './find.ts'
import { linksOfDoc, sectionsOfCode } from './links.ts'
import { codeNotice, SECTIONS_ROOM, sectionsNotice } from './notice.ts'
import type { DocLinks, LinkedSection } from './types.ts'

/** 이 시간을 넘기면 방향 보기와, 코드 파일을 말하는 절 찾기를 멈춥니다 */
const TIME_MAX_MS = 300
/** 잇기는 이만큼까지. 남은 시간은 방향의 몫입니다 */
const LINK_MAX_MS = 200
const CODE_SECTIONS_MAX = 5

export interface ReadNotice {
  /** 글 앞에 붙일 구역. 줄바꿈으로 끝나거나 빈 글 */
  text: string
  /** 구역에 실은 자료의 번호. 모두 전송 관문에 넘깁니다 */
  itemIds: ItemId[]
  /** '코드가 뒤에 바뀜'이 있음. 어긋남의 'n일 뒤에 바뀜'과 함께 적지 않습니다 */
  codeLater: boolean
}
export const NO_NOTICE: ReadNotice = { text: '', itemIds: [], codeLater: false }

export interface ReadSections {
  /** 구역이 가장 클 때의 어림값 */
  cost: number
  /** 실제로 내주는 마지막 줄까지의 구역 */
  upTo(to: number): ReadNotice
}
const NOTHING: ReadSections = { cost: 0, upTo: () => NO_NOTICE }

export interface ReadTarget {
  itemId: ItemId
  /** text 를 읽어 낸 판 */
  sha256: string
  text: string
  /** 갈래를 읽은 문서. 문서가 아니면 undefined */
  doc: Pick<ProjectDoc, 'kind' | 'suggestion'> | undefined
  /** 같은 답의 어긋남 알림. 거기 나온 이름은 다시 적지 않습니다 */
  drifted: Pick<DriftDigestRow, 'findings'> | undefined
}

export async function sectionsForRead(deps: DirectionDeps, scope: Scope, target: ReadTarget, range: { from: number; to: number }): Promise<ReadSections> {
  try {
    return await readSections(deps, scope, target, range)
  } catch {
    return NOTHING
  }
}

const sameName = (name: string): string => name.normalize('NFC').replace(/[`\s]/g, '').replace(/\(\)$/, '').toLowerCase()

async function readSections(deps: DirectionDeps, scope: Scope, target: ReadTarget, range: { from: number; to: number }): Promise<ReadSections> {
  const begun = deps.clock.now()
  const deadline = begun + TIME_MAX_MS
  const row = await bodyVisibleItems(deps.store.db, scope)
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .select(['i.kind', 'i.extension', 'i.display_path', 'i.source_id', 'i.repo_id', 'r.id as revision_id', 'r.sha256'])
    .where('i.id', '=', target.itemId)
    // 원본에서 사라진 문서는 지금 코드를 말하는 글이 아닙니다.
    .where('i.vanished_at', 'is', null)
    .executeTakeFirst()
  if (row === undefined || row.sha256 !== target.sha256) return NOTHING

  if (!(DOC_KINDS as readonly string[]).includes(row.kind) || !DOC_EXTENSIONS.includes(row.extension)) {
    if (!['code', 'config'].includes(typeGroupOf(row.kind, row.extension))) return NOTHING
    const notice = { ...codeNotice(await sectionsOfCode(deps, scope, target.itemId, CODE_SECTIONS_MAX, deadline), SECTIONS_ROOM), codeLater: false }
    return { cost: textCost(notice.text), upTo: () => notice }
  }

  if (isPastOrPlan(row.display_path, target.text)) return NOTHING
  const doc = { itemId: target.itemId, revisionId: row.revision_id, path: row.display_path, extension: row.extension, sourceId: row.source_id, repoId: row.repo_id, text: target.text }
  // 먼저 봅니다. 뒤에서 도는 견주기가 이음을 셈한 뒤에 끝나면, 덜 나온 이음이 다 나온 것처럼 보입니다.
  const pending = await isUnsettled(deps.store.db, scope, target.itemId)
  const linked = await linksOfDoc(deps, scope, doc, range, begun + LINK_MAX_MS)
  if (linked.length === 0) return NOTHING
  // 받은 자료는 우리가 정한 글이 아니라서, 코드와 다르다고 어느 쪽이 먼저라고 말하지 않습니다.
  const received = (target.doc?.kind ?? target.doc?.suggestion?.kind) === 'received'
  const noted = received ? { sections: linked, cut: false } : await addNotes(deps, scope, doc, linked, deadline, !pending)

  const told = new Set((target.drifted?.findings ?? []).map((one) => sameName(one.name)))
  const isNew = (one: { name: string }): boolean => !told.has(sameName(one.name))
  const sections = noted.sections.map((section): LinkedSection => ({ ...section, links: section.links.filter(isNew), notes: section.notes.filter(isNew) }))
  const links: DocLinks = { sections, cut: noted.cut, pending, short: linked.some((section) => section.skipped === true) }

  const render = (to: number, room: number): ReadNotice => {
    const shown = sections.filter((section) => section.from <= to && section.to >= range.from)
    const notice = sectionsNotice({ ...links, sections: shown }, room)
    return { ...notice, codeLater: notice.text !== '' && shown.some((section) => section.notes.some((note) => note.kind === 'code-later')) }
  }
  const cost = textCost(render(range.to, SECTIONS_ROOM).text)
  return { cost, upTo: (to) => render(to, to >= range.to ? SECTIONS_ROOM : cost) }
}
