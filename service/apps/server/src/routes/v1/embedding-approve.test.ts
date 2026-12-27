/** 바깥 API 의 승인 요청 — 찾는 말의 범위. 자료가 없어 계산이 시작되지 않고, 바깥으로 보내는 것도 없습니다. 포트를 열지 않습니다. */
import { expect, it } from 'vitest'
import { v1 } from '@ragdb/contract'
import { createTempHome } from '@ragdb/testkit'
import { buildApp } from '../../app.ts'
import { assembleServices } from '../../main.ts'

it('범위를 적지 않으면 화면까지, everywhere 면 내 Claude 와 명령줄까지입니다. 모르는 범위는 400 이고 승인을 바꾸지 않습니다', async () => {
  const temp = await createTempHome('ragdb-embed-approve-')
  const services = await assembleServices({ env: temp.env, init: true })
  const app = await buildApp(services, { disk: { listDrives: async () => [] } })
  try {
    const post = async (url: string, payload: object) => app.inject({ method: 'POST', url, payload })
    const approval = async () => v1.EmbeddingApprovalResponse.parse((await app.inject({ method: 'GET', url: '/api/v1/embedding/approval' })).json()).queryApproval
    const config = await post('/api/v1/embedding/config', { provider: 'openai', baseUrl: 'https://embed.library.example/v1', model: 'embed-small', apiKey: 'sk-EXAMPLE-0001' })
    expect([config.statusCode, await approval()]).toEqual([200, null])
    for (const [body, granted] of [[{}, 'screen'], [{ queries: 'everywhere' }, 'everywhere']] as const) {
      const state = v1.EmbeddingStateResponse.parse((await post('/api/v1/embedding/approve', body)).json())
      expect([state.approved, state.queryApproval, await approval()]).toEqual([true, granted, granted])
    }
    expect([(await post('/api/v1/embedding/approve', { queries: 'all' })).statusCode, await approval()]).toEqual([400, 'everywhere'])
  } finally {
    await app.close()
    await services.close()
    await temp.cleanup()
  }
})
