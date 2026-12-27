/**
 * 흩어진 것 찾기 — 장부에서 뼈대와 후보를 읽어 scatter.ts 의 계산에 넘깁니다.
 *
 * **읽기만 합니다.** 받는 것은 장부의 읽기 연결(db)뿐입니다: 쓰기 트랜잭션(store.write), 분류기(classifier.run), 본문 읽기(readText)를
 * 손에 쥐지 않습니다. 원본 뿌리와 저장소 폴더에 닿지 않고 git 을 부르지 않습니다. 결과를 어디에도 남기지 않습니다(다시 물으면 다시 계산합니다).
 *
 *   뼈대   repoIds · sourceIds 를 주면 그 저장소와 그 수집 경로의 저장소 밖 자료, projectId 만 주면 그 프로젝트에 묶인 것
 *          (흩어진 데서 찾아 이은 것은 재료에서 뺍니다 — 찾은 것으로 다시 단서를 뽑으면 물을 때마다 넓어집니다).
 *   후보   기본 프로젝트에서 본문을 볼 수 있는 자료(bodyVisibleItems — 비밀 의심 · 격리 구역 · '정리 공간에서 뺌'이 아닌 것) 가운데
 *          저장소 밖, 뼈대의 수집 경로 밖, 대상 프로젝트에 이음 줄(이어짐 · 뺌)이 없고, 정리 대상이 아닐 수 있는 것이 아니고, 점 폴더 밖.
 *          윗선을 넘으면 가장 최근에 받은 것부터 살핍니다. 틀의 되돌리기(runId 로 빼기)는 이음 줄을 남기지 않으므로 되돌린 자료는 다시 후보입니다.
 *
 * 자료 조회는 store 의 visibleItems · bodyVisibleItems 만 거칩니다.
 */
import type { ItemId, ProductProjectId, RepoId, SourceId } from '@ragdb/contract'
import { v1 } from '@ragdb/contract'
import { RagdbError, withProject, type Scope } from '@ragdb/core'
import { bodyVisibleItems, num, visibleItems, type Store } from '@ragdb/store'
import { bundleUp, clueRows, extractClues, matchCandidates, overlappingShas, type Bundle, type BundleMember, type Bundled, type Clue, type FrameDoc, type FrameFile, type FrameRepo, type ScatterCandidate } from './scatter.ts'
import { inToolArea, type TextFeatures } from './signals.ts'

export interface ScatterLimits {
  repoIds: number
  /** 뼈대 밖의 저장소 이름을 읽는 윗선(주지 않으면 OTHER_REPOS) */
  otherRepos?: number
  candidates: number
  frameFiles: number
  frameDocs: number
  bundles: number
  bundleItems: number
  clues: number
  dropped: number
}

export interface ScatterAsk {
  projectId?: string | undefined
  repoIds?: string[] | undefined
  sourceIds?: string[] | undefined
  name?: string | undefined
}

const ID_CHUNK = 500
const OTHER_REPOS = 2_000

function chunks<T>(values: readonly T[], size = ID_CHUNK): T[][] {
  const out: T[][] = []
  for (let at = 0; at < values.length; at += size) out.push(values.slice(at, at + size))
  return out
}

/** classify_state.features_json 을 읽습니다. 꼴이 어긋나면 없는 것으로 봅니다(내용은 데이터입니다) */
function featuresOf(json: string | null): TextFeatures | null {
  if (json === null) return null
  try {
    const value = JSON.parse(json) as { title?: unknown; words?: unknown } | null
    if (value === null || typeof value !== 'object') return null
    const words = Array.isArray(value.words) ? value.words.filter((word): word is string => typeof word === 'string') : []
    return { title: typeof value.title === 'string' ? value.title : null, words }
  } catch {
    return null
  }
}

interface Computed {
  frame: v1.ScatteredResponse['frame']
  clues: Clue[]
  dropped: v1.ScatteredResponse['dropped']
  scanned: v1.ScatteredResponse['scanned']
  bundled: Bundled
  sourceNames: Map<string, string>
  projectNames: Map<string, string>
}

export function createScatter(deps: { store: Pick<Store, 'db'> }, limits: ScatterLimits = v1.SCATTER_LIMITS) {
  const db = deps.store.db

  function emptyOf(frame: Computed['frame']): Computed {
    return { frame, clues: [], dropped: [], scanned: { candidates: 0, truncated: false }, bundled: { bundles: [], total: { items: 0, sure: 0, likely: 0, ask: 0 } }, sourceNames: new Map(), projectNames: new Map() }
  }

  async function compute(scope: Scope, ask: ScatterAsk): Promise<Computed> {
    const ws = scope.workspaceId
    const base = await db.selectFrom('project').select('id').where('workspace_id', '=', ws).where('is_default', '=', 1).executeTakeFirst()
    if (base === undefined) throw new RagdbError('internal', '기본 프로젝트가 없습니다')
    const baseScope = withProject(scope, base.id)

    let target: { id: ProductProjectId; name: string; isDefault: boolean } | null = null
    if (ask.projectId !== undefined) {
      const row = await db.selectFrom('project').select(['id', 'name', 'is_default']).where('workspace_id', '=', ws).where('id', '=', ask.projectId as ProductProjectId).executeTakeFirst()
      if (row === undefined) throw new RagdbError('not_found', `프로젝트를 찾지 못했습니다: ${ask.projectId}`)
      target = { id: row.id, name: row.name, isDefault: row.is_default === 1 }
    }
    const explicit = ask.repoIds !== undefined || ask.sourceIds !== undefined
    const targetScope = target === null ? null : withProject(scope, target.id)

    // ── 뼈대 ──
    let repoIds: RepoId[]
    let frameSourceIds: SourceId[] = []
    let frameSourceNames: string[] = []
    if (explicit) {
      repoIds = [...new Set(ask.repoIds ?? [])] as RepoId[]
      const wanted = [...new Set(ask.sourceIds ?? [])] as SourceId[]
      if (wanted.length > 0) {
        const rows = await db.selectFrom('source').select(['id', 'name']).where('workspace_id', '=', ws).where('id', 'in', wanted).orderBy('id').execute()
        frameSourceIds = rows.map((row) => row.id)
        // 뼈대로 고른 수집 경로의 이름은 단서입니다(뿌리 경로는 읽지 않습니다).
        frameSourceNames = rows.map((row) => row.name)
      }
    } else {
      const rows = await visibleItems(db, targetScope as Scope).select('i.repo_id').distinct().where('i.repo_id', 'is not', null).orderBy('i.repo_id').limit(limits.repoIds).execute()
      repoIds = rows.map((row) => row.repo_id as RepoId)
    }
    // 장부에 없거나 이 작업 공간 것이 아닌 id 는 조용히 건너뜁니다(화면이 낡은 고른 것을 들고 있을 수 있습니다).
    const repoRows = repoIds.length === 0 ? [] : await db.selectFrom('git_repo').select(['id', 'name', 'remote_url', 'branch']).where('workspace_id', '=', ws).where('id', 'in', repoIds).orderBy('id').execute()
    const frameRepoIds = repoRows.map((row) => row.id)
    const repos: FrameRepo[] = repoRows.map((row) => ({ name: row.name, remoteUrl: row.remote_url, branch: row.branch }))
    const frame = { repos: repos.length, sources: frameSourceIds.length, docs: 0 }
    // 기본 프로젝트가 대상이면 뼈대가 전부라 후보가 없습니다.
    if (target?.isDefault === true) return emptyOf(frame)

    // 뼈대 저장소의 파일: 뼈대를 직접 줬으면 기본 프로젝트에서, 프로젝트만 줬으면 그 프로젝트에 이어진 것에서.
    const fileScope = explicit ? baseScope : (targetScope as Scope)
    const repoFiles: FrameFile[] =
      frameRepoIds.length === 0
        ? []
        : (
            await bodyVisibleItems(db, fileScope)
              .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
              .select(['i.file_name', 'r.sha256', 'r.size_bytes'])
              .where('i.repo_id', 'in', frameRepoIds)
              .orderBy('i.id')
              .limit(limits.frameFiles)
              .execute()
          ).map((row) => ({ fileName: row.file_name, sha256: row.sha256, sizeBytes: num(row.size_bytes) }))

    let docRows: { file_name: string; display_path: string; sha256: string; size_bytes: number; features_json: string | null }[] = []
    if (explicit) {
      if (frameSourceIds.length > 0) {
        docRows = await bodyVisibleItems(db, baseScope)
          .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
          .leftJoin('classify_state as cs', 'cs.item_id', 'i.id')
          .select(['i.file_name', 'i.display_path', 'r.sha256', 'r.size_bytes', 'cs.features_json'])
          .where('i.repo_id', 'is', null)
          .where('i.source_id', 'in', frameSourceIds)
          .orderBy('i.id')
          .limit(limits.frameDocs)
          .execute()
      }
    } else {
      const projectId = (target as NonNullable<typeof target>).id
      docRows = await bodyVisibleItems(db, targetScope as Scope)
        .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
        .innerJoin('project_item as fp', (join) => join.onRef('fp.item_id', '=', 'i.id').on('fp.project_id', '=', projectId))
        .leftJoin('classify_state as cs', 'cs.item_id', 'i.id')
        .select(['i.file_name', 'i.display_path', 'r.sha256', 'r.size_bytes', 'cs.features_json'])
        .where('i.repo_id', 'is', null)
        .where('fp.link_kind', '!=', 'scattered')
        .orderBy('i.id')
        .limit(limits.frameDocs)
        .execute()
    }
    const docs: FrameDoc[] = docRows.map((row) => ({ fileName: row.file_name, displayPath: row.display_path, sha256: row.sha256, sizeBytes: num(row.size_bytes), features: featuresOf(row.features_json) }))
    frame.docs = docs.length
    // 뼈대가 비었으면(쓸 저장소도 문서도 없음) 찾지 않습니다.
    if (repos.length === 0 && docs.length === 0) return emptyOf(frame)

    const projectName = target !== null ? target.name : (ask.name ?? null)
    const clueSet = extractClues({ projectName, repos, repoFiles, docs, sourceNames: frameSourceNames })

    // ── 후보 ──
    let query = bodyVisibleItems(db, baseScope)
      .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
      .leftJoin('classify_state as cs', 'cs.item_id', 'i.id')
      .select(['i.id', 'i.source_id', 'i.display_path', 'i.file_name', 'r.sha256', 'r.size_bytes', 'cs.features_json'])
      .where('i.repo_id', 'is', null)
      .where('cs.aside_kind', 'is', null)
    if (frameSourceIds.length > 0) query = query.where('i.source_id', 'not in', frameSourceIds)
    if (target !== null) {
      const projectId = target.id
      // 대상 프로젝트에 이어진 것도, 사용자가 뺀 것도 올리지 않습니다.
      query = query.where((eb) => eb.not(eb.exists(eb.selectFrom('project_item as tp').select('tp.item_id').whereRef('tp.item_id', '=', 'i.id').where('tp.project_id', '=', projectId))))
    }
    // 윗선을 넘으면 가장 최근에 받은 것부터 살핍니다(id 는 받은 차례대로 커집니다) — 요즘 받은 흩어진 것을 놓치지 않게.
    const read = await query.orderBy('i.id', 'desc').limit(limits.candidates + 1).execute()
    const truncated = read.length > limits.candidates
    const candidates: ScatterCandidate[] = []
    for (const row of truncated ? read.slice(0, limits.candidates) : read) {
      if (inToolArea(row.display_path)) continue
      candidates.push({ id: row.id, sourceId: row.source_id, displayPath: row.display_path, fileName: row.file_name, sha256: row.sha256, sizeBytes: num(row.size_bytes), features: featuresOf(row.features_json) })
    }
    const scanned = { candidates: candidates.length, truncated }

    // 뼈대와 내용이 같은 후보가 있으면, 그 내용이 뼈대 밖의 저장소에도 있는지 봅니다(함께 쓰는 파일은 단서가 아닙니다).
    const sharedShas = new Set<string>()
    for (const part of chunks(overlappingShas(clueSet, candidates))) {
      let shared = visibleItems(db, withProject(scope, null)).innerJoin('item_revision as r', 'r.id', 'i.current_revision_id').select('r.sha256').distinct().where('r.workspace_id', '=', ws).where('r.sha256', 'in', part).where('i.repo_id', 'is not', null)
      if (frameRepoIds.length > 0) shared = shared.where('i.repo_id', 'not in', frameRepoIds)
      for (const row of await shared.execute()) sharedShas.add(row.sha256)
    }

    // 뼈대 밖의 저장소 이름: 그 이름에도 닿는 자료에서는 뼈대 저장소의 이름을 고유한 단서로 치지 않습니다.
    let otherRepoNames: string[] = []
    if (clueSet.repos.length > 0) {
      let others = db.selectFrom('git_repo').select('name').where('workspace_id', '=', ws)
      if (frameRepoIds.length > 0) others = others.where('id', 'not in', frameRepoIds)
      otherRepoNames = (await others.orderBy('id').limit(limits.otherRepos ?? OTHER_REPOS).execute()).map((row) => row.name)
    }

    const matched = matchCandidates(clueSet, candidates, sharedShas, otherRepoNames)

    // 걸린 자료가 기본 말고 다른 프로젝트에 이미 이어져 있는지
    const otherProjects = new Map<string, string[]>()
    const projectNames = new Map<string, string>()
    for (const part of chunks(matched.hits.map((hit) => hit.candidate.id as ItemId))) {
      let links = db
        .selectFrom('project_item as pi')
        .innerJoin('project as p', 'p.id', 'pi.project_id')
        .select(['pi.item_id', 'p.id', 'p.name'])
        .where('pi.workspace_id', '=', ws)
        .where('p.is_default', '=', 0)
        .where('pi.status', '=', 'included')
        .where('pi.item_id', 'in', part)
      if (target !== null) links = links.where('pi.project_id', '!=', target.id)
      for (const row of await links.orderBy('p.created_at').orderBy('p.id').execute()) {
        otherProjects.set(row.item_id, [...(otherProjects.get(row.item_id) ?? []), row.id])
        projectNames.set(row.id, row.name)
      }
    }

    const sourceNames = new Map((await db.selectFrom('source').select(['id', 'name']).where('workspace_id', '=', ws).execute()).map((row) => [row.id as string, row.name]))
    return { frame, clues: matched.clues, dropped: matched.dropped.slice(0, limits.dropped), scanned, bundled: bundleUp(matched.hits, otherProjects), sourceNames, projectNames }
  }

  function sampleOf(computed: Computed, member: BundleMember): v1.ScatterSample {
    const candidate = member.candidate
    return { itemId: candidate.id, fileName: candidate.fileName, title: candidate.features?.title ?? null, path: candidate.displayPath, sourceId: candidate.sourceId, sourceName: computed.sourceNames.get(candidate.sourceId) ?? '' }
  }

  function bundleView(computed: Computed, bundle: Bundle): v1.ScatterBundle {
    const shown = bundle.members.slice(0, limits.bundleItems)
    const places = new Map<string, number>()
    const others = new Map<string, number>()
    for (const member of bundle.members) {
      places.set(member.candidate.sourceId, (places.get(member.candidate.sourceId) ?? 0) + 1)
      for (const id of member.otherProjects) others.set(id, (others.get(id) ?? 0) + 1)
    }
    const byCount = (a: [string, number], b: [string, number]): number => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)
    return {
      key: bundle.key,
      confidence: bundle.confidence,
      clue: { kind: bundle.clue.kind, text: bundle.clue.text },
      more: bundle.more,
      askReason: bundle.askReason,
      count: bundle.members.length,
      truncated: bundle.members.length > shown.length,
      itemIds: shown.map((member) => member.candidate.id),
      places: [...places.entries()].sort(byCount).slice(0, 3).map(([sourceId, count]) => ({ sourceId, sourceName: computed.sourceNames.get(sourceId) ?? '', count })),
      otherProjects: [...others.entries()].sort(byCount).map(([id, count]) => ({ id, name: computed.projectNames.get(id) ?? '', count })),
      samples: shown.slice(0, 3).map((member) => sampleOf(computed, member)),
    }
  }

  /** 뼈대에서 단서를 뽑아 흩어진 자료를 묶음으로 돌려줍니다. 아무것도 바꾸지 않습니다 */
  async function scattered(scope: Scope, ask: ScatterAsk): Promise<v1.ScatteredResponse> {
    const computed = await compute(scope, ask)
    const shown = computed.bundled.bundles.slice(0, limits.bundles)
    const rest = computed.bundled.bundles.slice(limits.bundles)
    return {
      frame: computed.frame,
      clues: clueRows(computed.clues, limits.clues),
      dropped: computed.dropped,
      scanned: computed.scanned,
      total: computed.bundled.total,
      bundles: shown.map((bundle) => bundleView(computed, bundle)),
      hidden: { bundles: rest.length, items: rest.reduce((sum, bundle) => sum + bundle.members.length, 0) },
    }
  }

  /** 묶음 하나의 자료 줄. 같은 물음을 다시 계산해 열쇠로 찾습니다(서버에 남겨 둔 것이 없습니다) */
  async function scatteredItems(scope: Scope, ask: ScatterAsk & { bundle: string }): Promise<v1.ScatteredItemsResponse> {
    const computed = await compute(scope, ask)
    const bundle = computed.bundled.bundles.find((row) => row.key === ask.bundle)
    if (bundle === undefined) throw new RagdbError('not_found', '묶음을 찾지 못했습니다. 그 사이 자료가 바뀌었을 수 있습니다. 다시 찾아 주세요')
    return {
      bundle: bundleView(computed, bundle),
      rows: bundle.members.slice(0, limits.bundleItems).map((member) => ({
        ...sampleOf(computed, member),
        confidence: member.confidence,
        clues: member.clues.map((clue) => ({ kind: clue.kind, text: clue.text })),
        otherProjects: member.otherProjects.map((id) => ({ id, name: computed.projectNames.get(id) ?? '' })),
      })),
    }
  }

  return { scattered, scatteredItems }
}

export type Scatter = ReturnType<typeof createScatter>
