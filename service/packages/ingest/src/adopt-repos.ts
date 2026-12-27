/**
 * 이미 받은 자료에 저장소 표시를 메웁니다 — git 목록을 쓰지 못해 '그냥 폴더'로 들어온 저장소(.git 이 있던 폴더).
 *
 * 근거는 장부에 이미 있는 줄뿐입니다: batch_entry 에서 사유가 'vcs-dir' 이고 경로의 마지막 마디가 `.git` 인 줄.
 * 그 윗폴더가 저장소 뿌리입니다. 디스크를 보지 않고 git 도 부르지 않습니다.
 *
 *   - 그 뿌리의 git_repo 줄이 없으면 만듭니다(사실 값은 null, 이름은 폴더 이름. 뿌리면 수집 경로의 폴더 이름).
 *   - 같은 수집 경로에서 repo_id 가 비어 있고 경로가 그 뿌리 아래인 자료의 repo_id 를 채웁니다. 뿌리가 겹치면 가장 가까운(긴) 것.
 *   - 비어 있던 값만 채웁니다. 다시 불러도 달라지는 것이 없습니다.
 *   - 수집 경로의 종류(code)만으로는 묶지 않습니다. `.git` 흔적이 있는 것만 저장소로 봅니다.
 */
import type { BatchId, IdFactory, ItemId, RepoId, SourceId } from '@ragdb/contract'
import type { Clock, Scope } from '@ragdb/core'
import type { Store } from '@ragdb/store'

export interface AdoptedRepos {
  /** 새로 만든 git_repo 줄 수 */
  repos: number
  /** repo_id 를 채운 자료 수 */
  items: number
}

const CHUNK = 400

function lastPart(path: string): string {
  const parts = path.split(/[\\/]+/).filter((part) => part !== '')
  return parts[parts.length - 1] ?? ''
}

/** 묶음 몇 개에서 `.git` 폴더를 건너뛴 줄을 찾는 질의(색인 batch_entry_outcome 을 탑니다 — 시험이 실행 계획을 봅니다) */
export function vcsMarkQuery(db: Store['db'], batchIds: readonly BatchId[]) {
  return db
    .selectFrom('batch_entry')
    .select(['source_id', 'rel_path', 'path_key'])
    .where('batch_id', 'in', batchIds)
    .where('outcome', '=', 'excluded')
    .where('reason', '=', 'vcs-dir')
    .where((eb) => eb.or([eb('path_key', '=', '.git'), eb('path_key', 'like', '%/.git')]))
}

export async function adoptWalkedRepos(deps: { store: Store; clock: Clock; ids: IdFactory }, scope: Pick<Scope, 'workspaceId'>): Promise<AdoptedRepos> {
  const { store, clock, ids } = deps
  const ws = scope.workspaceId
  const db = store.db

  // 묶음마다 찾습니다 — batch_entry 의 색인은 모두 batch_id 로 시작해서(batch_entry_outcome: batch_id · outcome · reason),
  // 작업 공간으로만 찾으면 줄 전체를 훑습니다. 분류기는 사람의 동작마다 한 번씩 돌므로 여기가 느리면 '맞음/아님' 한 번이 느려집니다.
  // 'vcs-dir' 은 제외 규칙의 사유라 결과는 늘 'excluded' 입니다.
  const batchIds = (await db.selectFrom('batch').select('id').where('workspace_id', '=', ws).orderBy('id').execute()).map((row) => row.id)
  const marks: { source_id: SourceId; rel_path: string; path_key: string }[] = []
  const seenMark = new Set<string>()
  for (let at = 0; at < batchIds.length; at += CHUNK) {
    const rows = await vcsMarkQuery(db, batchIds.slice(at, at + CHUNK)).execute()
    for (const row of rows) {
      const key = `${row.source_id}\n${row.path_key}`
      if (seenMark.has(key)) continue
      seenMark.add(key)
      marks.push(row)
    }
  }
  if (marks.length === 0) return { repos: 0, items: 0 }

  /** 수집 경로 → 뿌리 열쇠 → 보여 줄 뿌리 경로 */
  const roots = new Map<SourceId, Map<string, string>>()
  for (const mark of marks) {
    const rootKey = mark.path_key === '.git' ? '' : mark.path_key.slice(0, -'/.git'.length)
    const relRoot = rootKey === '' ? '' : mark.rel_path.slice(0, mark.rel_path.length - '/.git'.length)
    const ofSource = roots.get(mark.source_id) ?? new Map<string, string>()
    if (!ofSource.has(rootKey)) ofSource.set(rootKey, relRoot)
    roots.set(mark.source_id, ofSource)
  }
  const sourceIds = [...roots.keys()]

  // 메울 자료: 이 수집 경로들에서 저장소가 비어 있는 것
  const blanks: { id: ItemId; source_id: SourceId; item_key: string }[] = []
  for (let at = 0; at < sourceIds.length; at += CHUNK) {
    blanks.push(
      ...(await db
        .selectFrom('item')
        .select(['id', 'source_id', 'item_key'])
        .where('workspace_id', '=', ws)
        .where('source_id', 'in', sourceIds.slice(at, at + CHUNK))
        .where('key_kind', '=', 'path')
        .where('repo_id', 'is', null)
        .execute()),
    )
  }

  const known = new Map<string, RepoId>()
  for (let at = 0; at < sourceIds.length; at += CHUNK) {
    const rows = await db.selectFrom('git_repo').select(['id', 'source_id', 'rel_root_key']).where('workspace_id', '=', ws).where('source_id', 'in', sourceIds.slice(at, at + CHUNK)).execute()
    for (const row of rows) known.set(`${row.source_id}\n${row.rel_root_key}`, row.id)
  }

  // 자료마다 가장 가까운 뿌리를 찾습니다(윗폴더를 안쪽부터 올라가며).
  const wanted = new Map<string, ItemId[]>()
  for (const item of blanks) {
    const ofSource = roots.get(item.source_id)
    if (ofSource === undefined) continue
    let dir = item.item_key
    let found: string | null = null
    while (found === null) {
      const cut = dir.lastIndexOf('/')
      dir = cut < 0 ? '' : dir.slice(0, cut)
      if (ofSource.has(dir)) found = dir
      else if (dir === '') break
    }
    if (found === null) continue
    const key = `${item.source_id}\n${found}`
    const list = wanted.get(key)
    if (list === undefined) wanted.set(key, [item.id])
    else list.push(item.id)
  }

  // 없는 git_repo 줄 만들기(메울 자료가 없어도 만듭니다 — 다음 받기가 같은 줄을 씁니다)
  const missing: { sourceId: SourceId; rootKey: string; relRoot: string }[] = []
  for (const [sourceId, ofSource] of roots) for (const [rootKey, relRoot] of ofSource) if (!known.has(`${sourceId}\n${rootKey}`)) missing.push({ sourceId, rootKey, relRoot })
  if (missing.length === 0 && wanted.size === 0) return { repos: 0, items: 0 }

  let created = 0
  if (missing.length > 0) {
    const sources = new Map<SourceId, { name: string; root_path: string | null }>()
    for (let at = 0; at < sourceIds.length; at += CHUNK) {
      for (const row of await db.selectFrom('source').select(['id', 'name', 'root_path']).where('workspace_id', '=', ws).where('id', 'in', sourceIds.slice(at, at + CHUNK)).execute()) sources.set(row.id, row)
    }
    for (let at = 0; at < missing.length; at += CHUNK) {
      await store.write(async (trx) => {
        const now = clock.now()
        for (const entry of missing.slice(at, at + CHUNK)) {
          const key = `${entry.sourceId}\n${entry.rootKey}`
          // 다른 프로세스(받기)가 그 사이 만들었으면 그것을 씁니다.
          const have = await trx.selectFrom('git_repo').select('id').where('workspace_id', '=', ws).where('source_id', '=', entry.sourceId).where('rel_root_key', '=', entry.rootKey).executeTakeFirst()
          if (have !== undefined) {
            known.set(key, have.id)
            continue
          }
          const source = sources.get(entry.sourceId)
          const name = entry.relRoot === '' ? lastPart(source?.root_path ?? '') || source?.name || '저장소' : lastPart(entry.relRoot)
          const id = ids.newId('repo')
          await trx
            .insertInto('git_repo')
            .values({ id, workspace_id: ws, source_id: entry.sourceId, rel_root: entry.relRoot, rel_root_key: entry.rootKey, name, provider: null, remote_url: null, base_branch: null, branch: null, head_commit: null, last_commit_at: null, depth: null, detected_at: now, updated_at: now })
            .execute()
          known.set(key, id)
          created += 1
        }
      })
    }
  }

  let filled = 0
  for (const [key, itemIds] of wanted) {
    const repoId = known.get(key)
    if (repoId === undefined) continue
    for (let at = 0; at < itemIds.length; at += CHUNK) {
      const part = itemIds.slice(at, at + CHUNK)
      const result = await store.write((trx) => trx.updateTable('item').set({ repo_id: repoId }).where('workspace_id', '=', ws).where('id', 'in', part).where('repo_id', 'is', null).executeTakeFirst())
      filled += Number(result.numUpdatedRows)
    }
  }
  return { repos: created, items: filled }
}
