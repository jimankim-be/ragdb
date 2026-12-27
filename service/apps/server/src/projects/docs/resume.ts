/**
 * 나눌 문서가 달라졌을 때 문서 갈래 걸음을 뒤에서 이어 돌립니다: 서버를 켰을 때, 프로젝트에 잇거나 뺀 뒤, 묶음을 되돌리거나 수집 경로를 뗀 뒤,
 * 형식을 바꾸거나 '확실한 것도 묻기'를 끈 뒤, 방금 한 일을 되돌린 뒤, 화면의 [이어서 읽기].
 *
 * 요청의 답을 기다리게 하지 않고, 실패해도 그 요청은 성공입니다(남은 수로 보입니다). 주 스레드는 작업을 넣기만 하고 문서를 읽지 않습니다.
 * 포트를 연 서버에서만 합니다(drift/resume.ts 와 같은 꼴).
 */
import type { FastifyInstance } from 'fastify'
import { withProject, type Scope } from '@ragdb/core'
import { startWorkers, type Services } from '../../main.ts'
import { resumeDocKinds } from './step.ts'

export function createDocKindResumer(app: Pick<FastifyInstance, 'server'>, services: Pick<Services, 'jobs' | 'clock' | 'store'>): (scope: Scope) => void {
  let busy = false
  let again: Scope | null = null
  const run = async (scope: Scope): Promise<void> => {
    busy = true
    try {
      const workspace = withProject(scope, null)
      if (await resumeDocKinds({ db: services.store.db, queue: services.jobs.queue, clock: services.clock }, workspace)) await startWorkers(services, workspace)
    } catch (error) {
      console.error(`문서 갈래 나누기를 잇지 못했습니다: ${error instanceof Error ? error.message : String(error)}`)
    }
    busy = false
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
