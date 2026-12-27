/**
 * 써 내기 명령.
 *
 *   ragdb export-index [--out <폴더>]              .md 색인(AGENTS.md · index.md · items/)을 씁니다. 다시 쓰면 바뀐 것만
 *   ragdb dataset-export <이름|ID> [--out <폴더>]   데이터세트를 조각 jsonl 로 내보냅니다(이름 없이 부르면 목록)
 *
 * 폴더를 주지 않으면 데이터 폴더 아래 exports/ 에 씁니다. 수집 경로와 겹치는 폴더, 남의 파일이 있는 폴더에는 쓰지 않습니다.
 */
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { toErrorInfo, type Scope } from '@ragdb/core'
import { assembleServices, exportDataset, listDatasets, runIndexExport, type Services } from '@ragdb/server'

interface Io {
  env: Record<string, string | undefined>
  out(line: string): void
  err(line: string): void
}

async function run(io: Io, work: (services: Services, scope: Scope) => Promise<void>): Promise<number> {
  const services = await assembleServices({ env: io.env })
  try {
    const scope = await services.auth.resolve()
    if (scope.status !== 'ok') {
      io.err('실패: 작업 공간을 정하지 못했습니다')
      return 1
    }
    await work(services, scope.value)
    return 0
  } catch (error) {
    const info = toErrorInfo(error)
    io.err(`실패(${info.kind}): ${info.message}`)
    return 1
  } finally {
    await services.close()
  }
}

const depsOf = (services: Services) => ({ store: services.store, home: services.home, extractor: services.extractor, clock: services.clock })

export async function cmdExportIndex(io: Io, args: string[]): Promise<number> {
  const parsed = parseArgs({ args, options: { out: { type: 'string' } } })
  const dir = parsed.values.out === undefined ? undefined : resolve(parsed.values.out)
  return run(io, async (services, scope) => {
    const result = await runIndexExport(depsOf(services), scope, { dir })
    io.out(`색인을 썼습니다: ${result.dir}`)
    io.out(`  자료 글 ${result.withText}건(새로 썼거나 바뀐 것 ${result.written} · 그대로 ${result.unchanged} · 지운 것 ${result.removed}) · 목록에만 ${result.listedOnly}건 · 싣지 않음 ${result.leftOut}건`)
    for (const line of result.skipped) io.out(`  ${line.label}: ${line.count}건 (${line.effect === 'left-out' ? '싣지 않음' : '목록에 이름만'})`)
    io.out(`  먼저 읽을 파일: ${result.entryFiles.join(', ')}`)
  })
}

export async function cmdDatasetExport(io: Io, args: string[]): Promise<number> {
  const parsed = parseArgs({ args, allowPositionals: true, options: { out: { type: 'string' } } })
  const wanted = parsed.positionals.join(' ').trim()
  const dir = parsed.values.out === undefined ? undefined : resolve(parsed.values.out)
  return run(io, async (services, scope) => {
    const { datasets } = await listDatasets(depsOf(services), scope)
    if (wanted === '') {
      io.out(`데이터세트 ${datasets.length}개`)
      for (const one of datasets) io.out(`${one.id}  ${one.name}  자료 ${one.items}건(내보낼 글 ${one.usable}건)`)
      if (datasets.length === 0) io.out('  화면의 데이터세트 메뉴에서 먼저 만듭니다.')
      return
    }
    const found = datasets.find((one) => one.id === wanted) ?? datasets.find((one) => one.name === wanted)
    if (found === undefined) throw new Error(`데이터세트를 찾지 못했습니다: ${wanted} (이름 없이 부르면 목록이 나옵니다)`)
    const result = await exportDataset(depsOf(services), scope, found.id, dir === undefined ? {} : { dir })
    io.out(`내보냈습니다: ${result.dir}`)
    io.out(`  자료 ${result.items}건 · 조각 ${result.chunks}개 · ${result.chars}자 · 파일: ${result.files.join(', ')}`)
    for (const line of result.skipped) io.out(`  빠짐 — ${line.label}: ${line.count}건`)
  })
}
