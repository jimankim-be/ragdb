/**
 * 견줄 것이 달라졌을 때 남은 견주기를 뒤에서 이어 돌립니다: 서버를 켰을 때, 묶음을 되돌리거나 수집 경로를 뗀 뒤, 프로젝트에 잇고 뺀 뒤.
 *
 * 요청의 답을 기다리게 하지 않고, 실패해도 그 요청은 성공입니다(남은 수로 보이고, 다음 받기나 화면의 '이어서 견주기'가 이어 합니다).
 * 포트를 연 서버에서만 합니다(포트 없이 부르는 앱에서는 일꾼을 띄우지 않습니다).
 */
import type { FastifyInstance } from 'fastify'
import { withProject, type Scope } from '@ragdb/core'
import { startWorkers, type Services } from '../main.ts'
import { resumeDrift } from './drift-step.ts'
import type { Drift } from './drift.ts'

export function createDriftResumer(app: Pick<FastifyInstance, 'server'>, services: Pick<Services, 'jobs' | 'clock'>, drift: Pick<Drift, 'pending' | 'strand'>): (scope: Scope) => void {
  let busy = false
  let again: Scope | null = null
  const run = async (scope: Scope): Promise<void> => {
    busy = true
    try {
      const workspace = withProject(scope, null)
      if (await resumeDrift({ drift, queue: services.jobs.queue, clock: services.clock }, workspace)) await startWorkers(services, workspace)
    } catch (error) {
      console.error(`남은 견주기를 잇지 못했습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
    busy = false
    // 저장소 여러 개를 이어서 이으면 요청이 줄지어 옵니다. 도는 동안 온 것은 모아서 한 번만 더 봅니다.
    const next = again
    again = null
    if (next !== null && app.server.listening) await run(next)
  }
  return (scope) => {
    if (!app.server.listening) return
    if (busy) again = scope
    else void run(scope)
  }
}
