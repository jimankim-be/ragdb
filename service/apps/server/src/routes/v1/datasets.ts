/**
 * /api/v1/index-export, /api/v1/datasets — .md 색인 써 내기와 데이터세트. 요청의 뜻은 @ragdb/contract 의 v1/datasets.ts.
 *
 * 쓰는 곳은 써 낼 폴더(데이터 폴더의 exports/ 아래, 또는 사용자가 적은 빈 폴더)와 장부의 dataset · export_run 표뿐입니다.
 * 원본과 수집 경로의 폴더에는 쓰지 않습니다(../../export/out-dir.ts 가 막습니다).
 */
import type { FastifyInstance } from 'fastify'
import { v1 } from '@ragdb/contract'
import { createDataset, datasetChunks, datasetOptions, deleteDataset, exportDataset, getDataset, listDatasets, previewDataset, updateDataset, type DatasetDeps } from '../../export/datasets.ts'
import { exclusive } from '../../export/exclusive.ts'
import { planIndexExport, runIndexExport } from '../../export/index-export.ts'
import { parseInput, scopeOf, type RouteContext } from '../context.ts'

export async function registerDatasetRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services } = ctx
  const deps: DatasetDeps = { store: services.store, home: services.home, extractor: services.extractor, clock: services.clock }

  app.get('/api/v1/index-export', async (request): Promise<v1.IndexExportPlan> => planIndexExport(deps, await scopeOf(ctx, request)))

  app.post('/api/v1/index-export', async (request): Promise<v1.IndexExportResult> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.IndexExportBody, request.body ?? {}, '요청 본문')
    return exclusive(() => runIndexExport(deps, scope, { dir: body.dir }))
  })

  app.get('/api/v1/datasets', async (request): Promise<v1.DatasetListResponse> => listDatasets(deps, await scopeOf(ctx, request)))

  app.get('/api/v1/datasets/options', async (request): Promise<v1.DatasetOptions> => datasetOptions(deps, await scopeOf(ctx, request)))

  app.post('/api/v1/datasets/preview', async (request): Promise<v1.DatasetPreviewResponse> => {
    const scope = await scopeOf(ctx, request)
    return previewDataset(deps, scope, parseInput(v1.DatasetPreviewBody, request.body ?? {}, '요청 본문'))
  })

  app.post('/api/v1/datasets', async (request): Promise<v1.DatasetDetail> => {
    const scope = await scopeOf(ctx, request)
    return createDataset(deps, scope, parseInput(v1.CreateDatasetBody, request.body ?? {}, '요청 본문'))
  })

  app.get('/api/v1/datasets/:id', async (request): Promise<v1.DatasetDetail> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.DatasetIdParam, request.params, '데이터세트 ID')
    return getDataset(deps, scope, id)
  })

  app.post('/api/v1/datasets/:id', async (request): Promise<v1.DatasetDetail> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.DatasetIdParam, request.params, '데이터세트 ID')
    return updateDataset(deps, scope, id, parseInput(v1.UpdateDatasetBody, request.body ?? {}, '요청 본문'))
  })

  app.post('/api/v1/datasets/:id/delete', async (request): Promise<v1.DatasetDeleteResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.DatasetIdParam, request.params, '데이터세트 ID')
    return deleteDataset(deps, scope, id)
  })

  app.get('/api/v1/datasets/:id/chunks', async (request): Promise<v1.DatasetChunksResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.DatasetIdParam, request.params, '데이터세트 ID')
    return datasetChunks(deps, scope, id, parseInput(v1.DatasetChunksQuery, request.query, '조건'))
  })

  app.post('/api/v1/datasets/:id/export', async (request): Promise<v1.DatasetExportResult> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.DatasetIdParam, request.params, '데이터세트 ID')
    const body = parseInput(v1.DatasetExportBody, request.body ?? {}, '요청 본문')
    return exclusive(() => exportDataset(deps, scope, id, body))
  })
}
