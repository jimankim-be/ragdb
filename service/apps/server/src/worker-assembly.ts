/**
 * 일꾼 조립 파일.
 *
 * 일꾼 스레드가 이 모듈을 불러 assembleWorker 를 부릅니다(core 의 worker-protocol.ts 규약).
 * 일꾼은 자기 연결로 장부를 열고(주 스레드의 연결을 나눠 쓰지 않습니다), 수집·읽기·색인 부품을 스스로 조립해
 * 흐름의 걸음마다 처리기를 등록합니다. 처리기의 내용은 pipeline.ts 에 있습니다.
 *
 * 프로젝트: 일꾼은 작업 공간에만 묶입니다. 자료를 들이는 걸음(PROJECT_JOB_KINDS)은 작업에 적힌 프로젝트의 Scope 로,
 * 나머지 걸음(읽기 · 색인 · 닫기 · 분류 · 어긋남 · 벡터)은 늘 기본 프로젝트의 Scope 로 돕니다 — 고른 프로젝트로 좁히면
 * 다른 프로젝트의 남은 일을 건너뜁니다.
 */
import { createBlobStore } from '@ragdb/blobstore'
import { createIdFactory, type ProductProjectId } from '@ragdb/contract'
import { dataHomeAt, systemClock, withProject, type AssembleWorker, type Clock, type JobHandler, type Scope } from '@ragdb/core'
import { createExtractor } from '@ragdb/extract'
import { createIngest, createMemberReceiver, createRepoReader, type MemberReceiver } from '@ragdb/ingest'
import { PROJECT_JOB_KINDS } from '@ragdb/jobs'
import { createSearchIndex } from '@ragdb/search'
import { openStore, type Store } from '@ragdb/store'
import { withArchiveExpansion } from './archive-step.ts'
import { withDriftSync } from './drift/drift-step.ts'
import { createEgressGate } from './egress.ts'
import { createEmbedding } from './embedding/service.ts'
import { withTextSigning } from './embedding/sign-step.ts'
import { withEmbeddingSync } from './embedding/step.ts'
import { createDrift } from './drift/drift.ts'
import { withMailExpansion } from './mail-step.ts'
import { withClassification } from './classify/step.ts'
import { createPipelineHandlers } from './pipeline.ts'
import { withDocKindSync } from './projects/docs/step.ts'

/** 저장소 하나의 파일마다 마지막 커밋을 한 번에 읽는 git 의 제한 시간. 넘기면 그때까지 찾은 것만 씁니다 */
const DATES_TIMEOUT_MS = 60_000

async function defaultProjectOf(store: Store, scope: Scope): Promise<ProductProjectId | null> {
  const row = await store.db.selectFrom('project').select('id').where('workspace_id', '=', scope.workspaceId).where('is_default', '=', 1).executeTakeFirst()
  return row?.id ?? null
}

/** 자료를 들이지 않는 걸음은 기본 프로젝트의 Scope 로 돌립니다. 들이는 걸음도 받을 프로젝트가 적혀 있지 않으면 기본 프로젝트입니다 */
function withDefaultProject(handlers: Record<string, JobHandler>, store: Store): Record<string, JobHandler> {
  return Object.fromEntries(
    Object.entries(handlers).map(([kind, handler]): [string, JobHandler] => [
      kind,
      async (context, job) => {
        if (PROJECT_JOB_KINDS.includes(kind) && context.scope.projectId !== null) return handler(context, job)
        return handler({ ...context, scope: withProject(context.scope, await defaultProjectOf(store, context.scope)) }, job)
      },
    ]),
  )
}

/**
 * 압축 파일과 메일에서 꺼낸 자료의 프로젝트 이음. 기본 프로젝트에 받은 뒤, 고른 프로젝트가 따로 있으면 그곳에도 잇습니다.
 * 받기(ingest 의 receive.ts)와 같은 뜻으로, 그 압축 파일 · 메일이 고른 프로젝트에 이어져 있을 때 이번에 새로 들어온 것만 잇습니다.
 * 잇기 전에 꺼져도 됩니다: 다시 시도하면 receiveMembers 가 이미 적은 줄의 자료를 그대로 돌려줘 이어서 잇습니다.
 */
function withChosenProject(members: MemberReceiver, deps: { store: Store; clock: Clock }): MemberReceiver {
  const { store, clock } = deps
  return {
    finishArchive: (scope, input) => members.finishArchive(scope, input),
    async receiveMembers(scope, input) {
      const base = await defaultProjectOf(store, scope)
      const result = await members.receiveMembers(withProject(scope, base), input)
      const chosen = scope.projectId
      if (result.status !== 'ok' || chosen === null || chosen === base || result.value.members.length === 0) return result
      await store.write(async (trx) => {
        // 그 사이 지워진 프로젝트면 잇지 않습니다.
        const project = await trx.selectFrom('project').select('id').where('workspace_id', '=', scope.workspaceId).where('id', '=', chosen).executeTakeFirst()
        if (project === undefined) return
        const parent = await trx.selectFrom('project_item').select(['link_ref_id']).where('workspace_id', '=', scope.workspaceId).where('project_id', '=', chosen).where('item_id', '=', input.archiveItemId).where('status', '=', 'included').executeTakeFirst()
        if (parent === undefined) return
        const now = clock.now()
        for (const itemId of new Set(result.value.members.map((member) => member.itemId))) {
          const have = await trx.selectFrom('project_item').select('status').where('workspace_id', '=', scope.workspaceId).where('project_id', '=', chosen).where('item_id', '=', itemId).executeTakeFirst()
          if (have !== undefined) continue
          // 압축 파일이 이번 묶음에서 이어졌으면 안의 것도 모두, 전부터 이어져 있었으면 새로 생긴 것만.
          if (parent.link_ref_id !== input.batchId) {
            const item = await trx.selectFrom('item').select('first_batch_id').where('id', '=', itemId).executeTakeFirst()
            if (item?.first_batch_id !== input.batchId) continue
          }
          await trx
            .insertInto('project_item')
            .values({ workspace_id: scope.workspaceId, project_id: chosen, item_id: itemId, status: 'included', link_kind: 'batch', link_ref_id: input.batchId, linked_by_member_id: scope.memberId, linked_at: now, excluded_rule_id: null, excluded_at: null })
            .execute()
        }
      })
      return result
    },
  }
}

export const assembleWorker: AssembleWorker = async (input) => {
  const home = dataHomeAt(input.homeRoot)
  const clock = systemClock
  const ids = createIdFactory({ now: () => clock.now() })
  const store = await openStore(home)
  const blobStore = createBlobStore({ home })
  const ingest = createIngest({ store, blobStore, clock, ids })
  const extractor = createExtractor({ store, blobStore, home, clock, ids })
  const search = createSearchIndex({ store, home, extractor, clock, ids })
  const embedding = createEmbedding({ store, home, extractor, clock, gate: createEgressGate({ store, clock }) })

  const members = withChosenProject(createMemberReceiver({ store, blobStore, clock, ids }), { store, clock })

  return {
    // 압축 파일 풀기 걸음을 흐름에 얹습니다(archive-step.ts).
    // 묶음이 닫히면 분류기를 한 번 돌립니다(classify/step.ts).
    // 메일 걸음(mail-step.ts)과 어긋남 살피기 걸음(drift/drift-step.ts)을 그 위에 얹습니다.
    // 문서를 읽고 갈래를 나누는 걸음(projects/docs/step.ts)도 묶음이 닫히면 잇습니다. 어긋남보다 먼저 돕니다.
    // 묶음이 닫히면 벡터 계산(embedding/step.ts)도 잇습니다. 임베딩이 꺼져 있으면 잇지 않습니다.
    // 글의 서명(embedding/sign-step.ts)은 '거의 같음'을 열어 본 뒤부터만 잇습니다.
    handlers: withDefaultProject(withTextSigning(withEmbeddingSync(withDocKindSync(withDriftSync(
      withMailExpansion(withClassification(withArchiveExpansion(createPipelineHandlers({ store, ingest, extractor, search, clock }), { store, blobStore, members }), { store, extractor, clock, ids }), { store, blobStore, members, clock }),
      { drift: createDrift({ store, extractor, search, clock, repoReader: createRepoReader({ store }) }) },
    ), { store, extractor, clock, repoReader: createRepoReader({ store, gitTimeoutMs: DATES_TIMEOUT_MS }) }), { embedding, store, clock }), { signer: embedding.signer }), store),
    // 읽기 처리기가 다루는 형식을 능력으로 알립니다(예: 'extractor:pdf').
    capabilities: extractor.list().flatMap((info) => info.formats.map((format) => `extractor:${format}`)),
    async close(): Promise<void> {
      await search.close()
      await embedding.close()
      await store.close()
    },
  }
}
