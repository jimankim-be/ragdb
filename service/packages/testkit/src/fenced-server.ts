/**
 * 울타리 안에서만 서버를 만드는 도우미 — 디스크 정리가 이 PC의 실제 드라이브를 훑지 않게 합니다.
 *
 * 디스크 정리는 고른 드라이브를 뿌리부터 훑습니다. 시험 · 재기 · 걸어 보기에서 서버(또는 디스크 서비스)를 만들 때는
 * 반드시 시험용 울타리(RAGDB_SURVEY_SANDBOX)를 먼저 세웁니다. 이 도우미는 **울타리가 없으면 던집니다** —
 * 환경 변수 하나를 빠뜨렸다고 실제 드라이브의 파일 이름이 시험 장부에 들어가는 일이 없게.
 * (testkit 은 서버를 모릅니다. 서비스 · 앱을 만드는 함수는 부르는 쪽이 줍니다.)
 */
import { lstatSync } from 'node:fs'
import { parse, resolve } from 'node:path'

/** 시험용 울타리의 환경 변수 이름(살펴보기 · 디스크 정리가 함께 씁니다) */
export const FENCE_ENV = 'RAGDB_SURVEY_SANDBOX'

/** 울타리로 쓸 수 있는 폴더인지 검사하고 절대 경로를 돌려줍니다. 없거나, 폴더가 아니거나, 드라이브 뿌리면 던집니다 */
export function requireFence(fence: string | null | undefined): string {
  const text = fence?.trim()
  if (text === undefined || text === '') throw new Error(`울타리가 없습니다: ${FENCE_ENV} 로 줄 시험용 폴더를 먼저 정해 주세요(울타리 없이는 서버를 만들지 않습니다)`)
  const abs = resolve(text)
  if (parse(abs).root === abs) throw new Error(`드라이브 뿌리는 울타리로 쓸 수 없습니다: ${abs}`)
  let info
  try {
    info = lstatSync(abs)
  } catch {
    throw new Error(`울타리 폴더가 없습니다: ${abs}`)
  }
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`울타리가 폴더가 아닙니다: ${abs}`)
  return abs
}

export interface FencedServer<S, A> {
  services: S
  app: A
  /** 울타리의 절대 경로 */
  fence: string
  /** 앱과 서비스를 닫고 환경 변수를 되돌립니다 */
  close(): Promise<void>
}

/**
 * 울타리를 세운 뒤 서비스와 앱을 만듭니다. 울타리가 없으면(빈 값 · 없는 폴더 · 드라이브 뿌리) 만들기 전에 던집니다.
 * 닫을 때 환경 변수를 앞의 값으로 되돌립니다.
 */
export async function createFencedServer<S extends { close(): Promise<unknown> }, A extends { close(): Promise<unknown> }>(input: {
  fence: string | null | undefined
  assemble(): Promise<S>
  build(services: S): Promise<A>
}): Promise<FencedServer<S, A>> {
  const fence = requireFence(input.fence)
  const saved = process.env[FENCE_ENV]
  process.env[FENCE_ENV] = fence
  const restore = (): void => {
    if (saved === undefined) delete process.env[FENCE_ENV]
    else process.env[FENCE_ENV] = saved
  }
  let services: S | undefined
  try {
    services = await input.assemble()
    const app = await input.build(services)
    const made = services
    return {
      services: made,
      app,
      fence,
      close: async () => {
        try {
          await app.close()
          await made.close()
        } finally {
          restore()
        }
      },
    }
  } catch (error) {
    await services?.close().catch(() => undefined)
    restore()
    throw error
  }
}
