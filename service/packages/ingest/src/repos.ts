/**
 * 저장소 읽기 — 자료 하나(저장소 안의 파일)의 최근 커밋과, 저장소 하나의 파일마다 마지막 커밋 때.
 *
 * git 을 부르는 규칙은 git.ts 그대로입니다(지키는 -c 인자와 환경 변수, 읽기 명령만). 여기서 부르는 것은
 * FILE_LOG_COMMAND(`log -n 20 --format=… -- :(literal)<경로>`)와 COMMIT_DATES_COMMAND(`log --name-only … <커밋>`), `rev-parse HEAD` 셋입니다. 저장소 뿌리에 .git 이 없으면 부르지 않습니다
 * (git 이 위쪽 폴더의 다른 저장소를 찾아 올라가지 않게).
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ItemId, RepoId } from '@ragdb/contract'
import { failed, ok, type PortResult, type Scope } from '@ragdb/core'
import type { Store } from '@ragdb/store'
import { createGitRunner, fileLogPathArg, parseFileLog, type FileCommit } from './git.ts'
import { absRootOf } from './ledger.ts'
import { safeRelParts } from './safe-path.ts'

export interface FileHistory {
  /** 저장소 안의 파일이 아니면 null */
  repo: { id: string; name: string; branch: string | null } | null
  /** 저장소 안의 경로. 추적하지 않는 파일이면 null */
  path: string | null
  commits: FileCommit[]
  /** 커밋을 읽지 못한 까닭(사람이 읽는 말). 읽었으면 null */
  note: string | null
}

export interface CommitDates {
  /** 어느 커밋에서 물었나 */
  head: string
  /** 저장소 안의 경로(NFC) → 마지막 커밋 때(UTC 밀리초). 찾지 못한 경로는 없습니다 */
  dates: Map<string, number>
  /** 기록을 처음부터 다 읽었나. 참이면 dates 에 없는 경로는 이 커밋의 기록에 없습니다 */
  whole: boolean
}

export interface RepoReader {
  fileHistory(scope: Scope, itemId: ItemId): Promise<PortResult<FileHistory>>
  /**
   * 파일마다의 마지막 커밋 때를 git 한 번으로 읽습니다. 장부에 적힌 HEAD 에서 묻고, 적힌 것이 없으면(걸어서 받은 저장소) 저장소의 HEAD 를 묻습니다.
   * since 는 전에 물었던 커밋입니다. 주면 그 뒤의 것만 보고, 그 커밋이 없어졌거나 지금 커밋의 앞이 아니면 처음부터 다시 봅니다. 읽지 못하면 null.
   */
  commitDates(scope: Scope, repoId: RepoId, paths: readonly string[], since: string | null): Promise<CommitDates | null>
  gitCalls(): string[][]
}

export function createRepoReader(deps: { store: Store; gitBinary?: string; gitTimeoutMs?: number }): RepoReader {
  const { store } = deps
  const git = createGitRunner({ tmpDir: store.home.tmpDir, gitBinary: deps.gitBinary, timeoutMs: deps.gitTimeoutMs ?? 15_000 })

  async function fileHistory(scope: Scope, itemId: ItemId): Promise<PortResult<FileHistory>> {
    const ws = scope.workspaceId
    const item = await store.db.selectFrom('item').select(['id', 'source_id', 'repo_id', 'current_revision_id', 'key_kind']).where('workspace_id', '=', ws).where('id', '=', itemId).executeTakeFirst()
    if (item === undefined) return failed('not_found', `없는 자료입니다: ${itemId}`)
    if (item.repo_id === null || item.key_kind !== 'path') return ok({ repo: null, path: null, commits: [], note: null })
    const repo = await store.db.selectFrom('git_repo').select(['id', 'name', 'branch', 'rel_root']).where('workspace_id', '=', ws).where('id', '=', item.repo_id).executeTakeFirst()
    const source = await store.db.selectFrom('source').select(['root_path']).where('workspace_id', '=', ws).where('id', '=', item.source_id).executeTakeFirst()
    if (repo === undefined || source === undefined || source.root_path === null) return ok({ repo: null, path: null, commits: [], note: null })
    const about = { id: repo.id, name: repo.name, branch: repo.branch }
    const revision = item.current_revision_id === null ? undefined : await store.db.selectFrom('item_revision').select(['git_path', 'git_tracked']).where('workspace_id', '=', ws).where('id', '=', item.current_revision_id).executeTakeFirst()
    const path = revision?.git_path ?? null
    if (path === null || revision?.git_tracked !== 1) return ok({ repo: about, path: null, commits: [], note: 'git 이 추적하지 않는 파일이라 커밋 기록이 없습니다.' })
    if (fileLogPathArg(path) === null) return ok({ repo: about, path, commits: [], note: '경로의 모양 때문에 커밋 기록을 읽지 않았습니다.' })

    const rootParts = repo.rel_root === '' ? [] : safeRelParts(repo.rel_root)
    if (rootParts === null) return ok({ repo: about, path, commits: [], note: '저장소의 위치를 확인하지 못했습니다.' })
    const repoRoot = join(absRootOf(source.root_path), ...rootParts)
    if (!existsSync(join(repoRoot, '.git'))) return ok({ repo: about, path, commits: [], note: '저장소를 지금 찾을 수 없습니다(폴더가 옮겨졌거나 연결이 끊겼습니다).' })

    const result = await git.fileLog(repoRoot, path)
    if (result.spawnFailed) return ok({ repo: about, path, commits: [], note: '이 PC 에서 git 을 찾지 못했습니다.' })
    if (!result.ok) return ok({ repo: about, path, commits: [], note: '커밋 기록을 읽지 못했습니다.' })
    return ok({ repo: about, path, commits: parseFileLog(result.stdout), note: null })
  }

  async function commitDates(scope: Scope, repoId: RepoId, paths: readonly string[], since: string | null): Promise<CommitDates | null> {
    const repo = await store.db
      .selectFrom('git_repo as g')
      .innerJoin('source as s', (on) => on.onRef('s.id', '=', 'g.source_id').onRef('s.workspace_id', '=', 'g.workspace_id'))
      .select(['g.rel_root', 'g.head_commit', 's.root_path'])
      .where('g.workspace_id', '=', scope.workspaceId)
      .where('g.id', '=', repoId)
      .executeTakeFirst()
    if (repo === undefined || repo.root_path === null) return null
    const rootParts = repo.rel_root === '' ? [] : safeRelParts(repo.rel_root)
    if (rootParts === null) return null
    const repoRoot = join(absRootOf(repo.root_path), ...rootParts)
    if (!existsSync(join(repoRoot, '.git'))) return null

    const head = repo.head_commit ?? (await git.run(repoRoot, 'rev-parse HEAD')).stdout.toString('utf8').trim()
    if (!/^[0-9a-f]{40,64}$/.test(head)) return null
    const wanted = new Set(paths.map((path) => path.normalize('NFC')))
    // 저장소를 앞 커밋으로 되돌렸거나 기록을 고쳐 썼으면 앞서 읽은 날이 지금의 기록에 없을 수 있습니다. 그때는 처음부터 읽습니다.
    if (since !== null && since !== head && (await git.isAncestor(repoRoot, since, head))) {
      const newer = await git.commitDates(repoRoot, head, since, wanted)
      if (newer.result.ok) return { head, dates: newer.dates, whole: false }
    }
    const { result, dates } = await git.commitDates(repoRoot, head, null, wanted)
    return result.ok || dates.size > 0 ? { head, dates, whole: result.ok } : null
  }

  return { fileHistory, commitDates, gitCalls: () => git.calls.map((call) => [...call]) }
}
