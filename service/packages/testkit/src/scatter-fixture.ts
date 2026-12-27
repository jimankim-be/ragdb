/**
 * 흩어진 것 찾기 시험의 씨앗(서버의 classify/scatter.test.ts · project-links.test.ts · routes/scattered.test.ts 가 씁니다) — 본보기 표("걸려야 하는 것 / 걸리면 안 되는 것")를 장부에 그대로 만듭니다.
 * 모두 지어낸 자료입니다(가상의 도서관 대출 업무, .example 주소). 파일은 만들지 않고 장부의 줄만 넣습니다.
 *
 *   뼈대      저장소 loan-api · loan-web, 수집 경로 「대출개편 문서」의 문서 셋, 프로젝트 이름 '대출 API 개편'
 *   뼈대 밖   저장소 overdue-batch, 다른 프로젝트 「연체 알림」
 *   후보      수집 경로 「받은 파일」 · 「공유 문서」의 저장소 밖 자료(걸려야 하는 열, 걸리면 안 되는 것, 뜻 없는 채움 문서)
 */
import type { ItemId, ProductProjectId, RepoId, SourceId } from '@ragdb/contract'
import type { TestStore } from '@ragdb/store/testing'

/** 512바이트를 넘는 글(내용이 같음 단서가 보는 크기) */
export function scatterLongText(label: string): string {
  return `${label}\n${'대출 연장은 반납 예정일 전에 한 번만 할 수 있습니다. '.repeat(30)}`
}

const RULE_TEXT = scatterLongText('# 연장 규칙')
const LICENSE_TEXT = scatterLongText('도서관 예시 사용 조건 EXAMPLE')
export const SCATTER_PROJECT_NAME = '대출 API 개편'

export interface ScatterWorld {
  sources: { repos: SourceId; frame: SourceId; inbox: SourceId; shared: SourceId }
  repos: { loanApi: RepoId; loanWeb: RepoId; overdue: RepoId }
  otherProject: ProductProjectId
  /** 걸려야 하는 것(표의 번호) */
  hit: Record<'n1' | 'n2' | 'n3' | 'n4' | 'n5' | 'n6' | 'n7' | 'n8' | 'n9' | 'n10', ItemId>
  /** 걸리면 안 되는 것(이름 → id) */
  miss: Record<string, ItemId>
  /** 뼈대의 문서 */
  frameDocs: ItemId[]
  /** 채움 문서 */
  fillers: ItemId[]
  /** 뼈대를 그대로 주는 물음 */
  ask: { repoIds: string[]; sourceIds: string[]; name: string }
}

export interface ScatterSeedState {
  words?: string[]
  title?: string | null
  asideKind?: string | null
}

/** 분류기가 남긴 줄(classify_state)을 직접 넣습니다 — 시험은 분류기를 돌리지 않습니다 */
export async function seedScatterState(t: TestStore, itemId: ItemId, state: ScatterSeedState = {}): Promise<void> {
  const item = await t.store.db.selectFrom('item').select('current_revision_id').where('id', '=', itemId).executeTakeFirstOrThrow()
  await t.store.write((trx) =>
    trx
      .insertInto('classify_state')
      .values({
        workspace_id: t.scope.workspaceId,
        item_id: itemId,
        revision_id: item.current_revision_id,
        engine_version: '2',
        status: state.asideKind == null ? 'unplaced' : 'aside',
        aside_kind: state.asideKind ?? null,
        aside_decision: null,
        signature: null,
        candidates_json: '[]',
        features_json: state.words === undefined && state.title === undefined ? null : JSON.stringify({ title: state.title ?? null, words: state.words ?? [] }),
        classified_at: t.clock.now(),
      })
      .execute(),
  )
}

export async function seedScatterWorld(t: TestStore, options: { fillers?: number; fillerName?: (no: string) => string } = {}): Promise<ScatterWorld> {
  const reposSource = (await t.seed.source({ name: '저장소 모음', root_path: 'X:/example/repos' })).id
  const frame = (await t.seed.source({ name: '대출개편 문서', root_path: 'X:/example/loan-renewal-docs' })).id
  const inbox = (await t.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
  const shared = (await t.seed.source({ name: '공유 문서', root_path: 'X:/example/shared' })).id

  const loanApi = (await t.seed.repo({ source_id: reposSource, rel_root: 'loan-api', name: 'loan-api', remote_url: 'https://git.library.example/circulation/loan-api.git', branch: 'feature/LOAN-212-limit' })).id
  const loanWeb = (await t.seed.repo({ source_id: reposSource, rel_root: 'loan-web', name: 'loan-web', remote_url: 'https://git.library.example/circulation/loan-web.git' })).id
  const overdue = (await t.seed.repo({ source_id: reposSource, rel_root: 'overdue-batch', name: 'overdue-batch', remote_url: 'https://git.library.example/notice/overdue-batch.git' })).id

  const put = async (sourceId: SourceId, path: string, content: string = path, over: { repoId?: RepoId; secretSuspect?: boolean; quarantineReason?: 'sensitive' } = {}): Promise<ItemId> =>
    (await t.seed.item({ sourceId, path, content, ...over })).item.id

  // ── 뼈대 ──
  await put(reposSource, 'loan-api/docs/LOAN-118-연장-규칙.md', RULE_TEXT, { repoId: loanApi })
  await put(reposSource, 'loan-api/LICENSE', LICENSE_TEXT, { repoId: loanApi })
  await put(reposSource, 'loan-api/.gitkeep', '', { repoId: loanApi })
  await put(reposSource, 'loan-web/README.md', scatterLongText('# loan-web'), { repoId: loanWeb })
  const docA = await put(frame, '대출개편/대출개편_요구사항_v2.md', scatterLongText('요구사항'))
  const docB = await put(frame, '대출개편/대출개편_화면설계.md', scatterLongText('화면 설계'))
  const docC = await put(frame, '대출개편/회의록_0312.md', scatterLongText('회의록 3월 12일'))
  await seedScatterState(t, docA, { title: '대출 개편 요구사항', words: ['한도', '연장', '반납예정일'] })
  await seedScatterState(t, docB, { title: '대출 개편 화면 설계', words: ['한도', '연장', '예약대기'] })
  await seedScatterState(t, docC, { title: '3월 12일 회의', words: ['반납예정일', '예약대기'] })

  // ── 뼈대 밖의 저장소 ──
  await put(reposSource, 'overdue-batch/LICENSE', LICENSE_TEXT, { repoId: overdue })
  const inOtherRepo = await put(reposSource, 'overdue-batch/docs/loan-api-연동.md', scatterLongText('연동'), { repoId: overdue })

  // ── 걸려야 하는 것 ──
  const hit = {
    n1: await put(inbox, 'loan-api_배포절차.md'),
    n2: await put(inbox, 'LOAN-231_연장횟수_검토.md'),
    n3: await put(inbox, '연장 규칙 (1).md', RULE_TEXT),
    n4: await put(shared, '대출개편/대출개편_일정표.md'),
    n5: await put(inbox, '대출개편_견적.md'),
    n6: await put(shared, '대출개편/회의록_0402.md'),
    n7: await put(inbox, '메모_0401.md'),
    n8: await put(inbox, 'LOAN-300_연체료.md'),
    n9: await put(inbox, '대출이자_계산기_loan.md'),
    n10: await put(inbox, 'loanApi-오류-모음.md'),
  }
  await seedScatterState(t, hit.n7, { title: '4월 1일 메모', words: ['한도', '연장', '반납예정일'] })

  // 다른 프로젝트 「연체 알림」에 8번이 이어져 있습니다.
  const otherProject = (await t.seed.project({ name: '연체 알림' })).id
  await t.store.write((trx) =>
    trx
      .insertInto('project_item')
      .values({ workspace_id: t.scope.workspaceId, project_id: otherProject, item_id: hit.n8, status: 'included', link_kind: 'manual', link_ref_id: null, linked_by_member_id: t.scope.memberId, linked_at: t.clock.now(), excluded_rule_id: null, excluded_at: null })
      .execute(),
  )

  // ── 걸리면 안 되는 것 ──
  const miss: Record<string, ItemId> = {
    'api_명세.md': await put(inbox, 'api_명세.md'),
    'web-test-docs-2025.md': await put(inbox, 'web-test-docs-2025.md'),
    'UTF-8_변환표.md': await put(inbox, 'UTF-8_변환표.md'),
    'ISO-27001_점검표.md': await put(inbox, 'ISO-27001_점검표.md'),
    '연체알림_요구사항.md': await put(inbox, '연체알림_요구사항.md'),
    'LICENSE (2)': await put(inbox, 'LICENSE (2)', LICENSE_TEXT),
    '빈파일.md': await put(inbox, '빈파일.md', ''),
    'loan-api_접속정보.txt': await put(inbox, 'loan-api_접속정보.txt', 'password=EXAMPLE', { secretSuspect: true }),
    'loan-api_주민번호.md': await put(inbox, 'loan-api_주민번호.md', '지어낸 명단 EXAMPLE', { quarantineReason: 'sensitive' }),
    'overdue-batch/docs/loan-api-연동.md': inOtherRepo,
    '대출개편/회의록_0312.md': docC,
    'loan-api-setup.exe': await put(inbox, 'loan-api-setup.exe'),
    '메모_0402.md': await put(inbox, '메모_0402.md'),
    '.cache/loan-api_tmp.md': await put(inbox, '.cache/loan-api_tmp.md'),
  }
  await seedScatterState(t, miss['loan-api-setup.exe'] as ItemId, { asideKind: 'installer' })
  await seedScatterState(t, miss['메모_0402.md'] as ItemId, { title: '4월 2일 메모', words: ['한도', '연장'] })

  // ── 채움 문서(단서와 겹치지 않는 이름) ──
  const fillers: ItemId[] = []
  const fillerName = options.fillerName ?? ((no: string) => `열람실_좌석_${no}.md`)
  for (let at = 1; at <= (options.fillers ?? 60); at += 1) fillers.push(await put(inbox, fillerName(String(at).padStart(2, '0'))))

  return { sources: { repos: reposSource, frame, inbox, shared }, repos: { loanApi, loanWeb, overdue }, otherProject, hit, miss, frameDocs: [docA, docB, docC], fillers, ask: { repoIds: [loanApi, loanWeb], sourceIds: [frame], name: SCATTER_PROJECT_NAME } }
}
