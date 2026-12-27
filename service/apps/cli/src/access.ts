/**
 * 명령줄의 잠금 · 화면 내기 · MCP 조각. cli.ts 의 serve 와 mcp 가 부릅니다.
 *
 *   serve   띄울 때 열쇠(데이터 폴더의 access-key)를 읽거나 만들고, 처음 열 주소를 적어 줍니다.
 *           web 의 실제 모드 빌드 결과물이 있으면 같은 주소에서 화면을 냅니다.
 *   mcp     읽기 전용 MCP 서버를 표준 입출력으로 돌립니다(내 Claude 가 자식 프로세스로 띄웁니다).
 *           프로젝트를 주면 그 프로젝트의 자료만 내줍니다. 없는 프로젝트면 끝내고, 기본 프로젝트로 넘어가지 않습니다.
 *           표준 출력에는 MCP 메시지만 씁니다. 알림 글은 표준 오류로 갑니다.
 */
import { resolve } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import type { ProductProjectId } from '@ragdb/contract'
import { createQueries } from '@ragdb/queries'
import {
  assembleServices,
  createDrift,
  createEgressGate,
  createMcpServer,
  createMcpTools,
  DEFAULT_WEB_DIR,
  embeddingOf,
  hasWebBuild,
  loadOrCreateAccessKey,
  runMcpStdio,
  unlockUrl,
  WEB_DIR_ENV,
  type AccessKey,
} from '@ragdb/server'
import type { Services } from '@ragdb/server'

interface Io {
  env: Record<string, string | undefined>
  out(line: string): void
  err(line: string): void
  stdin?: Readable
  stdout?: Writable
}

export interface ServeAccess {
  access: AccessKey
  webDir: string
}

/** serve 가 서버에 넘길 잠금 열쇠와 화면 폴더 */
export function prepareServeAccess(services: Services, io: Io, webDirArg: string | undefined): ServeAccess {
  const fromEnv = io.env[WEB_DIR_ENV]?.trim()
  const webDir = resolve(webDirArg ?? (fromEnv !== undefined && fromEnv !== '' ? fromEnv : DEFAULT_WEB_DIR))
  return { access: loadOrCreateAccessKey(services.home), webDir }
}

/** 서버가 뜬 뒤: 처음 열 주소와 화면의 유무를 적습니다 */
export function announceServeAccess(io: Io, url: string, ready: ServeAccess, allowedOrigins: readonly string[]): void {
  io.out('브라우저에서 아래 주소를 한 번 열면 그 뒤로는 그냥 열립니다(열쇠가 든 주소입니다. 남에게 보이지 마세요):')
  io.out(`  ${unlockUrl(url, ready.access.key)}`)
  for (const origin of allowedOrigins) io.out(`  화면 개발 서버로 볼 때: ${unlockUrl(origin, ready.access.key)}`)
  if (ready.access.created) io.out(`열쇠를 새로 만들었습니다: ${ready.access.path}`)
  if (hasWebBuild(ready.webDir)) io.out(`화면: ${url}/ (${ready.webDir})`)
  else io.out(`화면 빌드가 아직 없습니다. web 폴더에서 \`npm run build:real\` 을 돌리면 ${url}/ 에서 화면이 열립니다(찾는 자리: ${ready.webDir}).`)
}

/** ragdb mcp — 읽기 전용 MCP 서버(stdio). 입력이 닫히면 0 으로 끝납니다 */
export async function cmdMcp(io: Io, projectId?: ProductProjectId, version = '0.0.0'): Promise<number> {
  // 장부가 없으면 만들지 않고 알립니다(내 Claude 가 띄웠을 때 엉뚱한 자리에 데이터 폴더가 생기지 않게).
  const services = await assembleServices({ env: io.env })
  try {
    const scope = await services.auth.resolve(projectId === undefined ? {} : { projectId })
    if (scope.status !== 'ok') {
      io.err(`${projectId === undefined ? '작업 공간을' : '프로젝트를'} 정하지 못했습니다: ${scope.status === 'blocked' ? scope.reason : scope.error.message}`)
      return 1
    }
    const queries = createQueries({ store: services.store, clock: services.clock })
    const gate = createEgressGate({ store: services.store, clock: services.clock })
    const tools = createMcpTools({
      store: services.store,
      search: services.search,
      extractor: services.extractor,
      queries,
      gate,
      scope: scope.value,
      embedding: embeddingOf(services.embedder),
      ...(projectId === undefined ? {} : { project: { id: projectId, drift: createDrift({ store: services.store, extractor: services.extractor, search: services.search, clock: services.clock }), clock: services.clock } }),
    })
    const server = createMcpServer({ tools, version })
    io.err(`ragdb MCP 서버(읽기 전용)를 표준 입출력으로 돌립니다.${projectId === undefined ? '' : ` 프로젝트 ${projectId} 의 자료만 내줍니다.`} 데이터 폴더: ${services.home.root}`)
    await runMcpStdio(server, io.stdin ?? process.stdin, io.stdout ?? process.stdout, (text) => io.err(`MCP 요청 처리 오류: ${text}`))
    return 0
  } finally {
    await services.close()
  }
}
