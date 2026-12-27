/**
 * /api/v1/disk — 「디스크 정리」. 형식의 원본은 @ragdb/contract 의 v1(disk.ts), 일은 ../../disk/service.ts(찾기 · 읽기)와 ../../disk/cleanup.ts(비우기).
 *
 *   GET  /api/v1/disk                     첫 화면의 값(drives=0 이면 드라이브를 확인하지 않고 장부만 읽음)
 *   POST /api/v1/disk/scans               비울 것 찾기 시작(바로 답함). 본문 { drives } 는 서버가 지은 드라이브 번호뿐
 *   GET  /api/v1/disk/scans/:id           진행
 *   POST /api/v1/disk/scans/:id/cancel    멈추기({ keep: true } 면 찾은 데까지로 결과를 냄)
 *   GET  /api/v1/disk/findings            규칙 하나, 또는 저장소 하나의 줄
 *   GET  /api/v1/disk/code                저장소 줄
 *   GET  /api/v1/disk/dups                똑같은 파일 묶음
 *   GET  /api/v1/disk/sizes               크기와 나이로 보기
 *   POST /api/v1/disk/dismissals          "비울 것이 아님" 표시 · 되돌리기
 *   POST /api/v1/disk/cleanup/setting     지우기를 켜고 끈다(장부만 쓴다)
 *   POST /api/v1/disk/cleanup/plans       비우기 계획(디스크의 아무것도 바꾸지 않는다). 본문은 찾기 번호 + 줄 번호
 *   POST /api/v1/disk/cleanup/runs        계획을 실행한다(바로 답하고 뒤에서 돈다). 본문은 계획 번호 + 확인 장의 숫자 넷
 *   GET  /api/v1/disk/cleanup/runs/:id    비우기의 진행
 *   POST /api/v1/disk/cleanup/runs/:id/stop  다음 줄부터 멈춘다
 *   GET  /api/v1/disk/cleanup/runs        정리 기록(모든 작업 공간)
 *   GET  /api/v1/disk/cleanup/runs/:id/items  그 비우기의 줄들
 *
 * 원래 파일을 바꾸는 길은 `POST /disk/cleanup/runs` 하나뿐입니다(GET 으로 지우는 길은 없습니다). 경로를 받는 길은 없습니다 —
 * 입력은 모두 .strict() 라 본문 · 조건에 path 같은 값을 실으면 400 입니다.
 * 모두 다른 요청과 같은 안전 장치(Host · Origin 검사, JSON 본문, 잠금) 뒤에 있습니다.
 */
import type { FastifyInstance } from 'fastify'
import { v1 } from '@ragdb/contract'
import { createDiskService, type DiskDeps } from '../../disk/service.ts'
import { checkOutput, parseInput, scopeOf, type RouteContext } from '../context.ts'

/** 디스크 정리의 바꿔 끼울 값(시험 · 재기용) */
export type DiskOverrides = Partial<Pick<DiskDeps, 'env' | 'homeDir' | 'freeSpace' | 'caps' | 'onStep' | 'onDrive' | 'listDrives' | 'ownPaths' | 'stopWaitMs' | 'recycleBin'>>

export async function registerDiskRoutes(app: FastifyInstance, ctx: RouteContext, overrides: DiskOverrides = {}): Promise<void> {
  const service = createDiskService({
    services: ctx.services,
    ...overrides,
  })
  // 서버를 닫을 때 도는 찾기 · 비우기를 멈춥니다(닫힌 장부에 쓰지 않게).
  app.addHook('onClose', async () => {
    await service.stop()
  })

  app.get('/api/v1/disk', async (request): Promise<v1.DiskOverview> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.DiskOverviewQuery, request.query ?? {}, '조건')
    return checkOutput(v1.DiskOverview, await service.overview(scope, query))
  })

  app.post('/api/v1/disk/scans', async (request): Promise<v1.DiskScanState> => {
    const scope = await scopeOf(ctx, request)
    // drives 는 꼭 받습니다(본문 {} 로 모르는 사이에 드라이브 전체를 훑게 되지 않게).
    const body = parseInput(v1.StartDiskScanBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.DiskScanState, await service.start(scope, body))
  })

  app.get('/api/v1/disk/scans/:id', async (request): Promise<v1.DiskScanState> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.DiskScanIdParam, request.params, '찾기 ID')
    return checkOutput(v1.DiskScanState, await service.state(scope, id))
  })

  app.post('/api/v1/disk/scans/:id/cancel', async (request): Promise<v1.DiskScanState> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.DiskScanIdParam, request.params, '찾기 ID')
    const body = parseInput(v1.CancelDiskScanBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.DiskScanState, await service.cancel(scope, id, body))
  })

  app.get('/api/v1/disk/findings', async (request): Promise<v1.DiskFindingsResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.DiskFindingsQuery, request.query ?? {}, '조건')
    return checkOutput(v1.DiskFindingsResponse, await service.findings(scope, query))
  })

  app.get('/api/v1/disk/code', async (request): Promise<v1.DiskCodeResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.DiskCodeQuery, request.query ?? {}, '조건')
    return checkOutput(v1.DiskCodeResponse, await service.code(scope, query))
  })

  app.get('/api/v1/disk/dups', async (request): Promise<v1.DiskDupsResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.DiskDupsQuery, request.query ?? {}, '조건')
    return checkOutput(v1.DiskDupsResponse, await service.dups(scope, query))
  })

  app.get('/api/v1/disk/sizes', async (request): Promise<v1.DiskSizesResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.DiskSizesQuery, request.query ?? {}, '조건')
    return checkOutput(v1.DiskSizesResponse, await service.sizes(scope, query))
  })

  app.post('/api/v1/disk/dismissals', async (request): Promise<v1.DiskDismissResponse> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.DiskDismissBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.DiskDismissResponse, await service.dismiss(scope, body))
  })

  // ── 비우기. 경로는 받지 않습니다(찾기 번호 · 줄 번호 · 계획 번호 · 숫자뿐). 바꾸는 길은 모두 POST 입니다.
  app.post('/api/v1/disk/cleanup/setting', async (request): Promise<v1.DiskCleanupInfo> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.DiskCleanupSettingBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.DiskCleanupInfo, await service.cleanup.setting(scope, body))
  })

  app.post('/api/v1/disk/cleanup/plans', async (request): Promise<v1.DiskCleanupPlan> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.DiskCleanupPlanBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.DiskCleanupPlan, await service.cleanup.plan(scope, body))
  })

  app.post('/api/v1/disk/cleanup/runs', async (request): Promise<v1.DiskCleanupStart> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.DiskCleanupRunBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.DiskCleanupStart, await service.cleanup.run(scope, body))
  })

  app.get('/api/v1/disk/cleanup/runs', async (request): Promise<v1.DiskCleanupLogResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.DiskCleanupLogQuery, request.query ?? {}, '조건')
    return checkOutput(v1.DiskCleanupLogResponse, await service.cleanup.log(scope, query))
  })

  app.get('/api/v1/disk/cleanup/runs/:id', async (request): Promise<v1.DiskCleanupState> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.DiskCleanupIdParam, request.params, '비우기 ID')
    return checkOutput(v1.DiskCleanupState, await service.cleanup.state(scope, id))
  })

  app.post('/api/v1/disk/cleanup/runs/:id/stop', async (request): Promise<v1.DiskCleanupState> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.DiskCleanupIdParam, request.params, '비우기 ID')
    parseInput(v1.DiskCleanupStopBody, request.body ?? {}, '요청 본문')
    return checkOutput(v1.DiskCleanupState, await service.cleanup.stopRun(scope, id))
  })

  app.get('/api/v1/disk/cleanup/runs/:id/items', async (request): Promise<v1.DiskCleanupItemsResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.DiskCleanupIdParam, request.params, '비우기 ID')
    const query = parseInput(v1.DiskCleanupItemsQuery, request.query ?? {}, '조건')
    return checkOutput(v1.DiskCleanupItemsResponse, await service.cleanup.items(scope, id, query))
  })
}
