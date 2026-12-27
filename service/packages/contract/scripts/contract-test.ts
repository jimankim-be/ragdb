/**
 * contract:test — 서버 앱에 등록된 호환 요청(/api/*)을 불러 응답을 화면 형식의 스키마로 검사합니다.
 *
 *     node --experimental-strip-types packages/contract/scripts/contract-test.ts
 *     … --strict                     첫 구현에서 내기로 한 요청이 건너뛰어진 것도 실패로 봅니다(완료 확인)
 *     … --factory <모듈 경로>[#이름]  앱을 만드는 함수를 다른 모듈에서 받습니다(기본 이름 createContractApp)
 *
 * 포트를 열지 않습니다(앱의 inject 만 씁니다). 데이터 폴더는 운영체제 임시 폴더에 만들고 끝나면 지웁니다
 * — 이 PC 의 실제 데이터 폴더(<사용자 홈>/.ragdb)는 건드리지 않습니다.
 *
 * 앱 공장의 약속:
 *     export async function createContractApp(context: { home: string; env: { RAGDB_HOME: string } })
 *       : Promise<{ app: AppLike; close?: () => Promise<void> }>
 * 공장을 주지 않으면 apps/server 의 조립 지점(assembleServices + buildApp)을 빈 작업 공간으로 조립합니다.
 * 자료를 넣은 상태의 응답을 검사하려면 자료를 넣는 공장을 만들어 --factory 로 줍니다.
 *
 * 끝 번호: 0 실패 없음(건너뜀만 있어도 0) · 1 실패 있음 · 2 쓰는 법이 틀림.
 */
import { isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkCompatRoutes, exitCodeOf, formatRouteReport, type AppLike } from '../check/route-check.ts'
import { makeTempDir, removeTempDir, SERVICE_ROOT } from './lib/paths.ts'

export interface ContractAppContext {
  /** 임시 데이터 폴더의 뿌리(이 실행만 씁니다) */
  home: string
  env: { RAGDB_HOME: string }
}

export interface ContractApp {
  app: AppLike
  close?: () => Promise<void>
}

type Factory = (context: ContractAppContext) => Promise<ContractApp>

function argOf(name: string): string | undefined {
  const at = process.argv.indexOf(name)
  return at >= 0 ? process.argv[at + 1] : undefined
}

/** apps/server 의 조립 지점으로 빈 작업 공간의 앱을 만듭니다. 경로로 불러옵니다(contract 는 다른 꾸러미를 정적으로 가져오지 않습니다) */
const serverFactory: Factory = async (context) => {
  const entry = join(SERVICE_ROOT, 'apps', 'server', 'src', 'index.ts')
  const server = (await import(pathToFileURL(entry).href)) as {
    assembleServices(options: { env: Record<string, string | undefined>; init: boolean }): Promise<{ close(): Promise<void> }>
    buildApp(services: unknown): Promise<AppLike & { close(): Promise<unknown> }>
  }
  const services = await server.assembleServices({ env: context.env, init: true })
  const app = await server.buildApp(services)
  return {
    app,
    close: async () => {
      await app.close()
      await services.close()
    },
  }
}

async function loadFactory(spec: string): Promise<Factory> {
  const [modulePath, exportName = 'createContractApp'] = spec.split('#') as [string, string | undefined]
  const abs = isAbsolute(modulePath) ? modulePath : resolve(process.cwd(), modulePath)
  const loaded = (await import(pathToFileURL(abs).href)) as Record<string, unknown>
  const factory = loaded[exportName]
  if (typeof factory !== 'function') throw new Error(`앱 공장을 찾지 못했습니다: ${spec} (내보낸 함수 ${exportName} 가 있어야 합니다)`)
  return factory as Factory
}

async function main(): Promise<number> {
  const factorySpec = argOf('--factory')
  if (process.argv.includes('--factory') && factorySpec === undefined) {
    console.error('쓰는 법: contract-test.ts [--strict] [--factory <모듈 경로>[#이름]]')
    return 2
  }
  const strict = process.argv.includes('--strict')
  const home = makeTempDir('ragdb-contract-test-')
  let built: ContractApp | null = null
  try {
    const factory = factorySpec === undefined ? serverFactory : await loadFactory(factorySpec)
    built = await factory({ home, env: { RAGDB_HOME: home } })
    console.log(`호환 요청 검사 — 앱: ${factorySpec ?? 'apps/server (빈 작업 공간)'}${strict ? ' · 엄격 모드' : ''}`)
    const report = await checkCompatRoutes(built.app, { strict })
    for (const line of formatRouteReport(report)) console.log(line)
    return exitCodeOf(report)
  } finally {
    try {
      await built?.close?.()
    } finally {
      removeTempDir(home)
    }
  }
}

try {
  process.exitCode = await main()
} catch (error) {
  console.error(`호환 요청 검사를 돌리지 못했습니다: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
