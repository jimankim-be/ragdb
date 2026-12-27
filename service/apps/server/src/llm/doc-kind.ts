/**
 * 단서 없는 문서의 갈래를 LLM 에 묻기 — 무엇을 묻는가, 보낼 글, 답 읽기. 장부를 읽기만 하고, 보내는 일은 service.ts 의 run 이 합니다.
 *
 *   docKindSubjects   물을 대상의 목록. GET …/docs 의 rest.subjects 에 그대로 싣습니다
 *   prepareDocKind    대상 하나가 가리키는 문서를 다시 골라 보낼 글을 만듭니다
 *
 * 대상은 `<프로젝트>/<형식>/<첫 자료 번호>~<끝 자료 번호>/<수>-<해시>` 입니다. 해시는 보낼 것(번호 · 이름 · 제목 · 갈래 이름)으로 짓고,
 * 다시 고른 것의 해시가 다르면 보내지 않습니다. 승인한 것과 보내는 것이 같아야 하기 때문입니다.
 * 보내는 것은 파일 이름 · 첫 제목 · 갈래 이름뿐입니다. 경로 · 본문 · 자료 번호는 보내지 않습니다.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { v1, type ProductProjectId } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import type { Store } from '@ragdb/store'
import { plainLine } from '../plain-line.ts'
import { readProjectDocs, tallyDocs, type ProjectDocs } from '../projects/docs/read.ts'

const NAME_MAX = 160
const TITLE_MAX = 120
/** 문서 하나의 답에 쓰일 토큰의 어림 */
export const DOC_KIND_REPLY_TOKENS = 25

const CHANGED = '그새 문서가 달라졌습니다. 다시 확인해 주세요.'

/** 갈래의 뜻. 이름만으로는 모델이 가리기 어렵습니다 */
const MEANING: Record<v1.DocKindKey, string> = {
  design: '시스템을 어떻게 만들지 정한 글(구조 · 자료 모형 · 기술을 고른 까닭)',
  flow: '일이 흘러가는 차례나 절차를 적은 글(업무 흐름 · 처리 순서 · 운영 절차)',
  api: 'API 의 주소와 주고받는 값을 적은 글(인터페이스 정의 · 연동 규격)',
  terms: '낱말의 뜻을 모은 글(용어집 · 약어표)',
  domain: '업무의 내용과 규칙을 적은 글(기획 · 정책 · 요구사항)',
  decided: '함께 정한 것을 적은 글(결정 · 합의 · 회의록 · 규정)',
  received: '고객이나 바깥에서 받은 글',
}

interface AskedDoc {
  itemId: string
  name: string
  title: string | null
}

interface Batch {
  subject: string
  docs: AskedDoc[]
}

/** 물을 문서를 자료 번호의 차례로 40개씩 끊습니다. docs 는 tallyDocs 의 askable 입니다 */
function batchesOf(projectId: string, read: ProjectDocs, docs: ReturnType<typeof tallyDocs>['askable']): Batch[] {
  const kinds = read.space.kinds.map((kind) => plainLine(kind.label, v1.DOC_KIND_NAME_MAX))
  const out: Batch[] = []
  for (let at = 0; at < docs.length; at += v1.DOC_LIMITS.askItems) {
    const asked = docs.slice(at, at + v1.DOC_LIMITS.askItems).map((doc): AskedDoc => {
      const title = doc.title === null ? '' : plainLine(doc.title, TITLE_MAX)
      return { itemId: doc.itemId, name: plainLine(doc.fileName, NAME_MAX) || '(이름 없음)', title: title === '' ? null : title }
    })
    const mark = createHash('sha256').update(JSON.stringify([kinds, asked.map((doc) => [doc.itemId, doc.name, doc.title])])).digest('hex').slice(0, 16)
    out.push({ subject: `${projectId}/${read.space.type}/${asked[0]?.itemId}~${asked.at(-1)?.itemId}/${asked.length}-${mark}`, docs: asked })
  }
  return out
}

/** LLM 에 물을 대상(20개까지). read 는 화면의 질의(visibleItems)로 읽은 것이어도 됩니다 — 글을 내보일 수 없거나 사라진 문서는 askable 에 없습니다 */
export function docKindSubjects(projectId: string, read: ProjectDocs, tally: Pick<ReturnType<typeof tallyDocs>, 'askable'> = tallyDocs(read)): v1.DocsResponse['rest']['subjects'] {
  const docs = tally.askable.slice(0, v1.DOC_LIMITS.askItems * v1.DOC_LIMITS.askSubjects)
  return batchesOf(projectId, read, docs).map((batch) => ({ subject: batch.subject, items: batch.docs.length }))
}

const SUBJECT = /^(prj_[0-9a-z_]+)\/(dev|basic)\/(itm_[0-9a-z_]+)~(itm_[0-9a-z_]+)\/\d{1,3}-[0-9a-f]{16}$/

/** 한 요청 안에서 프로젝트의 문서를 한 번만 읽습니다 */
export type DocKindReads = Map<string, Promise<ProjectDocs | null>>

export interface PreparedDocKind {
  /** 대상의 프로젝트로 좁힌 범위. 고를 때와 관문을 지날 때가 같아야 합니다 */
  scope: Scope
  title: string
  itemIds: string[]
  user: string
  /** 보내는 것을 한 줄씩(승인 상자의 '보낼 이름과 제목 보기') */
  parts: string[]
  /** 모델의 답에서 쓸 수 있는 것만. 하나도 없으면 null */
  read(value: unknown): { docKinds: NonNullable<v1.LlmSuggestion['docKinds']>; reason: string; confidence: 'high' | 'medium' | 'low' } | null
}

const REPLY = z.object({ kinds: z.array(z.unknown()), reason: z.string().transform((text) => text.trim().slice(0, 400)), confidence: z.enum(['high', 'medium', 'low']).catch('low') })
const REPLY_LINE = z.object({ no: z.number().int(), kind: z.string().nullable() })

/** 자료에서 온 글이 <자료> 울타리를 닫지 못하게 합니다 */
const jsonLine = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')

export async function prepareDocKind(db: Store['db'], scope: Scope, subject: string, reads: DocKindReads): Promise<{ ok: true; prepared: PreparedDocKind } | { ok: false; title: string; reason: string }> {
  const title = '문서의 갈래'
  const parsed = SUBJECT.exec(subject)
  if (parsed === null) return { ok: false, title, reason: '물어볼 문서가 없습니다.' }
  const [, projectId, type, first, last] = parsed as unknown as [string, string, string, string, string]
  const inside = withProject(scope, projectId as ProductProjectId)
  let reading = reads.get(projectId)
  // 이 작업 공간에 없는 프로젝트와 기본 프로젝트는 null 입니다.
  if (reading === undefined) reads.set(projectId, (reading = readProjectDocs(db, inside, 'given')))
  const read = await reading
  if (read === null) return { ok: false, title, reason: '프로젝트를 찾지 못했습니다.' }
  const range = tallyDocs(read).askable.filter((doc) => doc.itemId >= first && doc.itemId <= last)
  const batch = batchesOf(projectId, read, range)[0]
  if (read.space.type !== type || batch === undefined || batch.subject !== subject) return { ok: false, title, reason: CHANGED }

  const names = read.space.kinds.map((kind) => ({ key: kind.key, name: plainLine(kind.label, v1.DOC_KIND_NAME_MAX) || kind.original, original: kind.original }))
  const user = [
    `문서 ${batch.docs.length}개가 저마다 어느 갈래인지 가립니다. 받은 것은 파일 이름과 첫 제목뿐입니다.`,
    '',
    '고를 수 있는 갈래:',
    `<자료 이름="갈래 목록">\n${names.map((kind) => jsonLine({ kind: kind.name, 뜻: MEANING[kind.key] })).join('\n')}\n</자료>`,
    '',
    '문서(no 는 번호, name 은 파일 이름, title 은 첫 제목):',
    `<자료 이름="문서 목록">\n${batch.docs.map((doc, at) => jsonLine({ no: at + 1, name: doc.name, title: doc.title })).join('\n')}\n</자료>`,
    '',
    'kinds: 문서마다 no 와 kind 를 하나씩. kind 는 갈래 목록의 이름을 글자 그대로 적습니다.',
    '이름과 제목만으로 가릴 수 없으면 짐작하지 말고 kind 를 null 로 둡니다. 틀린 갈래보다 null 이 낫습니다.',
    'reason 에는 어떻게 갈랐는지 전체를 두고 한 문장으로 적습니다.',
  ].join('\n')

  return {
    ok: true,
    prepared: {
      scope: inside,
      title: `문서 ${batch.docs.length}개의 갈래`,
      itemIds: batch.docs.map((doc) => doc.itemId),
      user,
      parts: batch.docs.map((doc) => (doc.title === null ? doc.name : `${doc.name} — ${doc.title}`)),
      read(value) {
        const reply = REPLY.safeParse(value)
        if (!reply.success) return null
        const found = new Map<string, v1.DocKindKey | null>()
        for (const line of reply.data.kinds) {
          const one = REPLY_LINE.safeParse(line)
          if (!one.success) continue
          const doc = batch.docs[one.data.no - 1]
          const said = one.data.kind?.trim() ?? null
          const kind = said === null ? null : names.find((name) => name.name === said || name.original === said)?.key
          // 보내지 않은 번호, 없는 갈래, 같은 번호의 둘째 답은 버립니다.
          if (doc === undefined || kind === undefined || found.has(doc.itemId)) continue
          found.set(doc.itemId, kind)
        }
        if (found.size === 0) return null
        return { docKinds: [...found].map(([itemId, kind]) => ({ itemId, kind })), reason: reply.data.reason, confidence: reply.data.confidence }
      },
    },
  }
}
