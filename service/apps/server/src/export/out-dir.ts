/**
 * 써 낼 폴더 정하기와 검사.
 *
 * 기본 자리는 데이터 폴더 아래 exports/… 입니다. 사용자가 적은 폴더는 아래를 모두 지켜야 씁니다:
 *   - 이 PC 의 절대 경로(네트워크 위치 아님, 경로로 쓸 수 없는 글자 없음)
 *   - 수집 경로의 안이나 바깥(부모)이 아님 — 써 낸 색인이 다시 자료로 받아지거나, 원본 폴더에 파일을 쓰게 되는 일을 막습니다
 *   - 데이터 폴더 안이라면 exports/ 아래만(장부·보관소·읽어 낸 글의 자리에 쓰지 않습니다)
 *   - 없거나, 비어 있거나, 전에 같은 것을 써 낸 폴더(표지 파일 .ragdb-export.json 이 있고 주인이 같음)
 * 남이 만든 파일이 있는 폴더에는 쓰지 않습니다(409). 지우는 것은 표지 파일에 적어 둔 우리 파일뿐입니다.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { RagdbError, type DataHome } from '@ragdb/core'
import { EXPORT_MARKER_FILE } from '@ragdb/ingest'
import type { Database } from '@ragdb/store'
import type { Kysely } from 'kysely'
import { badPathReason, isNetworkPath } from '../routes/v1/index.ts'

export const MARKER_FILE = EXPORT_MARKER_FILE

export interface ExportMarker {
  tool: 'ragdb'
  kind: 'index' | 'dataset' | 'project'
  /** 주인: 색인은 작업 공간 ID, 데이터세트는 데이터세트 ID, 프로젝트 폴더는 프로젝트 ID */
  owner: string
  format: number
  writtenAt: string
  [key: string]: unknown
}

function keyOf(path: string): string {
  const flat = resolve(path).replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? flat.toLowerCase() : flat
}

/** child 가 parent 와 같거나 그 안인지 */
export function isInside(child: string, parent: string): boolean {
  const a = keyOf(child)
  const b = keyOf(parent)
  return a === b || a.startsWith(`${b}/`)
}

export function exportsRoot(home: DataHome): string {
  return join(home.root, 'exports')
}

export function readMarker(dir: string): ExportMarker | null {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, MARKER_FILE), 'utf8')) as ExportMarker
    return parsed !== null && typeof parsed === 'object' && parsed.tool === 'ragdb' ? parsed : null
  } catch {
    return null
  }
}

export interface OutDirRequest {
  home: DataHome
  db: Kysely<Database>
  workspaceId: string
  /** 사용자가 적은 폴더. 없으면 기본 자리 */
  input: string | undefined
  /** 기본 자리(절대 경로, exports/ 아래) */
  fallback: string
  kind: ExportMarker['kind']
  owner: string
}

/** 폴더를 정하고 검사한 뒤 만듭니다. 돌려주는 것은 절대 경로와, 전에 써 둔 표지(없으면 null) */
export async function prepareOutDir(request: OutDirRequest): Promise<{ dir: string; marker: ExportMarker | null }> {
  const { home, input } = request
  let dir = request.fallback
  if (input !== undefined) {
    if (!isAbsolute(input)) throw new RagdbError('invalid_input', '써 낼 폴더는 이 PC 의 절대 경로로 적어 주세요(예: D:/rag/index).')
    const bad = badPathReason(input)
    if (bad !== null) throw new RagdbError('invalid_input', `써 낼 폴더의 값이 올바르지 않습니다: ${bad}`)
    if (isNetworkPath(input)) throw new RagdbError('invalid_input', '네트워크 위치에는 써 내지 않습니다. 이 PC 의 폴더를 적어 주세요.')
    dir = resolve(input)
  }
  // 이미 있는 폴더면 링크를 풀어 실제 자리로 봅니다(정션으로 수집 경로 안을 가리키는 폴더를 막습니다).
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory()) throw new RagdbError('invalid_input', `폴더가 아니라 파일입니다: ${dir}`)
    dir = realpathSync(dir)
  }

  if (isInside(dir, home.root) && !isInside(dir, exportsRoot(home))) {
    throw new RagdbError('invalid_input', `데이터 폴더 안에서는 exports 아래에만 써 냅니다: ${exportsRoot(home)}`)
  }
  if (isInside(home.root, dir)) throw new RagdbError('invalid_input', '데이터 폴더를 품은 폴더에는 써 내지 않습니다. 따로 둔 빈 폴더를 적어 주세요.')

  const sources = await request.db
    .selectFrom('source')
    .select(['name', 'root_path'])
    .where('workspace_id', '=', request.workspaceId as never)
    .where('removed_at', 'is', null)
    .execute()
  for (const source of sources) {
    if (source.root_path === null || source.root_path === '') continue
    if (isInside(dir, source.root_path) || isInside(source.root_path, dir)) {
      throw new RagdbError(
        'invalid_input',
        `수집 경로 '${source.name}'(${source.root_path})와 겹치는 폴더에는 써 내지 않습니다. 원본 폴더는 건드리지 않고, 써 낸 파일이 다시 자료로 받아지지 않게 하려는 것입니다.`,
      )
    }
  }

  let marker: ExportMarker | null = null
  if (existsSync(dir)) {
    marker = readMarker(dir)
    const names = readdirSync(dir)
    if (names.length > 0) {
      if (marker === null) throw new RagdbError('conflict', `비어 있지 않은 폴더입니다: ${dir} — 빈 폴더나 새 폴더 이름을 적어 주세요(다른 파일을 덮어쓰지 않습니다).`)
      if (marker.kind !== request.kind || marker.owner !== request.owner) {
        throw new RagdbError('conflict', `이 폴더에는 다른 것을 써 냈습니다: ${dir} — 다른 폴더를 적어 주세요.`)
      }
    }
  }
  mkdirSync(dir, { recursive: true })
  return { dir, marker }
}
