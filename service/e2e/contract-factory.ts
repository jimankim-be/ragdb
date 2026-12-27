/**
 * contract:test 의 앱 공장 — 시험 자료 두 벌을 실제로 넣은 서버 앱을 만듭니다.
 *
 *     npm run contract:test      (= contract-test.ts --strict --factory e2e/contract-factory.ts)
 *
 * 빈 작업 공간에서는 '있는 ID' 응답(자료 하나, 수집 경로 하나, 묶음 하나)을 검사할 수 없습니다.
 * 이 공장은 임시 데이터 폴더에 library-docs 와 library-loans 를 넣고(받기 → 읽기 → 색인까지) 앱을 돌려줍니다.
 * 포트를 열지 않습니다. 데이터 폴더는 부르는 쪽(contract-test.ts)이 만든 임시 폴더입니다.
 */
import { unwrap } from '@ragdb/core'
import { assembleServices, buildApp, startBatch, type Services } from '@ragdb/server'
import { fixturePath } from '@ragdb/testkit'
import type { FastifyInstance } from 'fastify'

export interface FilledApp {
  app: FastifyInstance
  services: Services
  close(): Promise<void>
}

/** 시험 자료를 넣은 앱. e2e 시험도 같이 씁니다 */
export async function createFilledApp(env: { RAGDB_HOME: string }, fixtures: ReadonlyArray<'library-docs' | 'library-loans'> = ['library-docs', 'library-loans']): Promise<FilledApp> {
  const services = await assembleServices({ env, init: true })
  try {
    const scope = unwrap(await services.auth.resolve())
    for (const name of fixtures) {
      const source = unwrap(await services.ingest.registerSource(scope, { path: fixturePath(name) }))
      unwrap(await startBatch({ ingest: services.ingest, queue: services.jobs.queue }, scope, source.sourceId))
    }
    unwrap(await services.jobs.runner.drain(scope))
    // 디스크 정리가 이 PC의 실제 드라이브를 내지 않게 합니다(listDrives 덮어쓰기 — 드라이브 없음).
    const app = await buildApp(services, { disk: { listDrives: async () => [] } })
    return {
      app,
      services,
      close: async () => {
        await app.close()
        await services.close()
      },
    }
  } catch (error) {
    await services.close()
    throw error
  }
}

export async function createContractApp(context: { home: string; env: { RAGDB_HOME: string } }): Promise<{ app: FastifyInstance; close: () => Promise<void> }> {
  const filled = await createFilledApp(context.env)
  return { app: filled.app, close: filled.close }
}
