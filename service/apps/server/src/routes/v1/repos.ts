/**
 * /api/v1 — 저장소 목록과 자료에 딸린 것. 형식의 원본은 @ragdb/contract 의 v1(repos.ts)입니다.
 *
 *   GET /api/v1/repos              장부의 git_repo 줄(마지막으로 훑었을 때의 사실)과 파일 수. git 을 부르지 않습니다.
 *   GET /api/v1/items/:id/extras   최근 커밋(수집 꾸러미의 createRepoReader — 지키는 인자가 붙은 git log 읽기 명령 하나),
 *                                  바로가기의 주소(읽어 낸 글에서), 압축 파일의 안팎(archive_member).
 *
 * 볼 수 있는 자료만 답합니다(store 의 visibleItems). 본문을 볼 수 없는 자료(격리 등)의 바로가기 주소는 내보내지 않습니다.
 */
import type { FastifyInstance } from 'fastify'
import { v1, type ItemId } from '@ragdb/contract'
import { withProject } from '@ragdb/core'
import { SHORTCUT_EXTENSIONS, shortcutUrlFromText } from '@ragdb/extract'
import { createRepoReader } from '@ragdb/ingest'
import { filterBodyVisibleItemIds, visibleItems } from '@ragdb/store'
import { repoLabels } from '../../classify/contents.ts'
import { withoutCredentials } from '../../remote-url.ts'
import { checkOutput, notFound, parseInput, scopeOf, unwrap, type RouteContext } from '../context.ts'

const MEMBER_LIMIT = 200

const iso = (millis: number | string | null): string | null => (millis === null || Number(millis) <= 0 ? null : new Date(Number(millis)).toISOString())

export async function registerRepoRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services } = ctx
  const db = services.store.db
  const reader = createRepoReader({ store: services.store })

  app.get('/api/v1/repos', async (request): Promise<v1.RepoListResponse> => {
    const scope = await scopeOf(ctx, request)
    const repos = await db
      .selectFrom('git_repo as g')
      .innerJoin('source as s', (join) => join.onRef('s.id', '=', 'g.source_id').onRef('s.workspace_id', '=', 'g.workspace_id'))
      .select(['g.id', 'g.name', 'g.source_id', 's.name as source_name', 's.root_path', 'g.rel_root', 'g.remote_url', 'g.provider', 'g.branch', 'g.head_commit', 'g.last_commit_at', 'g.updated_at'])
      .where('g.workspace_id', '=', scope.workspaceId)
      .where('s.removed_at', 'is', null)
      // 묶음을 되돌려 자료가 모두 물린 저장소는 내지 않습니다. 다시 받으면 돌아옵니다. 받은 파일이 원래 없는 저장소는 그대로 냅니다.
      .where((eb) =>
        eb.or([
          eb.exists(eb.selectFrom('item as kept').select('kept.id').whereRef('kept.repo_id', '=', 'g.id').where('kept.deleted_at', 'is', null)),
          eb.not(eb.exists(eb.selectFrom('item as had').select('had.id').whereRef('had.repo_id', '=', 'g.id'))),
        ]),
      )
      .orderBy('s.name')
      .orderBy('g.rel_root_key')
      .execute()
    const countIn = async (within: typeof scope): Promise<Map<string, number>> => {
      const rows = await visibleItems(db, within)
        .select((eb) => ['i.repo_id', eb.fn.countAll<number>().as('n')])
        .where('i.repo_id', 'is not', null)
        .where('i.vanished_at', 'is', null)
        .groupBy('i.repo_id')
        .execute()
      return new Map(rows.map((row) => [row.repo_id as string, Number(row.n)]))
    }
    const fileCount = await countIn(withProject(scope, null))
    const projectFileCount = await countIn(scope)
    const labels = repoLabels(repos.map((repo) => ({ id: repo.id, name: repo.name, sourceName: repo.source_name, relRoot: repo.rel_root })))
    return checkOutput(v1.RepoListResponse, {
      repos: repos.map((repo) => ({
        id: repo.id,
        name: repo.name,
        label: labels.get(repo.id) ?? repo.name,
        sourceId: repo.source_id,
        sourceName: repo.source_name,
        location: [repo.root_path ?? '', repo.rel_root].filter((part) => part !== '').join('/'),
        remoteUrl: withoutCredentials(repo.remote_url),
        provider: repo.provider,
        branch: repo.branch,
        headCommit: repo.head_commit,
        lastCommitAt: iso(repo.last_commit_at),
        fileCount: fileCount.get(repo.id) ?? 0,
        projectFileCount: projectFileCount.get(repo.id) ?? 0,
        // 다시 훑을 때마다 가지 · 커밋과 함께 새로 적는 때입니다(detected_at 은 처음 찾은 때).
        seenAt: iso(repo.updated_at) ?? new Date(0).toISOString(),
      })),
    })
  })

  app.get('/api/v1/items/:id/extras', async (request): Promise<v1.ItemExtrasResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.ItemExtrasParam, request.params, '자료 ID')
    const itemId = id as ItemId
    const ws = scope.workspaceId
    const item = await visibleItems(db, scope).select(['i.id', 'i.extension', 'i.repo_id', 'i.current_revision_id']).where('i.id', '=', itemId).executeTakeFirst()
    if (item === undefined) throw notFound(`자료를 찾지 못했습니다: ${id}`)

    // 최근 커밋
    let history: v1.ItemExtrasResponse['history'] = null
    if (item.repo_id !== null) {
      const read = unwrap(await reader.fileHistory(scope, itemId))
      if (read.repo !== null) {
        history = {
          repoId: read.repo.id,
          repoName: read.repo.name,
          branch: read.repo.branch,
          path: read.path,
          commits: read.commits.map((commit) => ({ hash: commit.hash, at: iso(commit.at), author: commit.author, subject: commit.subject })),
          note: read.note,
        }
      }
    }

    // 바로가기의 주소
    let shortcut: v1.ItemExtrasResponse['shortcut'] = null
    if (SHORTCUT_EXTENSIONS.has(item.extension) && item.current_revision_id !== null) {
      shortcut = { url: null }
      const bodyVisible = await filterBodyVisibleItemIds(db, scope, [itemId])
      const revision = await db.selectFrom('item_revision').select('sha256').where('workspace_id', '=', ws).where('id', '=', item.current_revision_id).executeTakeFirst()
      if (bodyVisible.has(itemId) && revision !== undefined) {
        const text = await services.extractor.readText(scope, revision.sha256)
        if (text.status === 'ok') shortcut = { url: shortcutUrlFromText(text.value.text) }
      }
    }

    // 압축 파일의 안팎
    const from = await db.selectFrom('archive_member').select(['parent_item_id', 'inner_path']).where('workspace_id', '=', ws).where('item_id', '=', itemId).executeTakeFirst()
    let archiveParent: v1.ItemExtrasResponse['archiveParent'] = null
    if (from !== undefined) {
      const parent = await visibleItems(db, scope).select(['i.id', 'i.display_path']).where('i.id', '=', from.parent_item_id).executeTakeFirst()
      if (parent !== undefined) archiveParent = { itemId: parent.id, path: parent.display_path, innerPath: from.inner_path }
    }
    const inside = await visibleItems(db, scope)
      .innerJoin('archive_member as m', (join) => join.onRef('m.item_id', '=', 'i.id').onRef('m.workspace_id', '=', 'i.workspace_id'))
      .select(['i.id', 'm.inner_path', 'i.vanished_at'])
      .where('m.parent_item_id', '=', itemId)
      .orderBy('m.inner_path')
      .limit(MEMBER_LIMIT + 1)
      .execute()
    let archiveMembers: v1.ItemExtrasResponse['archiveMembers'] = null
    if (inside.length > 0) {
      const total =
        inside.length <= MEMBER_LIMIT
          ? inside.length
          : Number(
              (
                await visibleItems(db, scope)
                  .innerJoin('archive_member as m', (join) => join.onRef('m.item_id', '=', 'i.id').onRef('m.workspace_id', '=', 'i.workspace_id'))
                  .select((eb) => eb.fn.countAll<number>().as('n'))
                  .where('m.parent_item_id', '=', itemId)
                  .executeTakeFirst()
              )?.n ?? 0,
            )
      archiveMembers = { total, rows: inside.slice(0, MEMBER_LIMIT).map((row) => ({ itemId: row.id, innerPath: row.inner_path, vanished: row.vanished_at !== null })) }
    }

    return checkOutput(v1.ItemExtrasResponse, { itemId, history, shortcut, archiveParent, archiveMembers })
  })
}
