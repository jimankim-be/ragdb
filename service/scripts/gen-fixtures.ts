/**
 * 시험 자료 만들기 — 가상의 도서관 대출 관리 시스템(전부 지어낸 내용).
 *
 *   npm run fixtures            fixtures/library-loans, fixtures/library-docs, fixtures/expected.json, fixtures/manifest.json 을 씁니다
 *   npm run fixtures:check      디스크의 시험 자료가 정의와 같은지 봅니다(다르면 1 로 끝남)
 *   npm run fixtures -- --list  디스크의 실제 파일을 걸어 해시 목록을 적습니다
 *   npm run fixtures:bulk       작은 파일 30,000개를 운영체제 임시 폴더에 만듭니다(--count <수>, --out <폴더>)
 *
 * 정의는 packages/testkit/src/fixtures/spec.ts 에 있습니다. 같은 정의면 같은 바이트가 나옵니다
 * (씨앗 고정, Math.random 과 인자 없는 new Date 를 쓰지 않습니다).
 * 쓰는 자리는 service/fixtures 와 운영체제 임시 폴더뿐입니다.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { expectedJson } from '../packages/testkit/src/fixtures/expected.ts'
import { FIXTURE_SEED, fixtureSpecs } from '../packages/testkit/src/fixtures/spec.ts'
import { hashTree, manifestDigest, writeBulkTree, writeFixtureTree, type ManifestLine } from '../packages/testkit/src/fixtures/write.ts'
import { assertSafeWritePath, safeWriteFile, SERVICE_ROOT } from './lib/safe-write.ts'

const FIXTURES_DIR = join(SERVICE_ROOT, 'fixtures')

interface Manifest {
  seed: number
  digest: string
  files: ManifestLine[]
}

function specManifest(lines: ManifestLine[]): Manifest {
  return { seed: FIXTURE_SEED, digest: manifestDigest(lines), files: lines }
}

function generate(): void {
  const lines: ManifestLine[] = []
  for (const spec of fixtureSpecs()) {
    const dest = assertSafeWritePath(join(FIXTURES_DIR, spec.name))
    for (const line of writeFixtureTree(spec, dest)) lines.push({ ...line, path: `${spec.name}/${line.path}` })
  }
  const expected = expectedJson()
  safeWriteFile(join(FIXTURES_DIR, 'expected.json'), expected)
  const manifest = specManifest(lines)
  safeWriteFile(join(FIXTURES_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`시험 자료를 만들었습니다: ${FIXTURES_DIR}`)
  for (const spec of fixtureSpecs()) console.log(`  ${spec.name}: 파일 ${spec.files.length}개`)
  console.log(`  해시 목록 지문: ${manifest.digest}`)
}

function diskLines(): ManifestLine[] {
  const lines: ManifestLine[] = []
  for (const spec of fixtureSpecs()) {
    const root = join(FIXTURES_DIR, spec.name)
    if (!existsSync(root)) continue
    for (const line of hashTree(root)) lines.push({ ...line, path: `${spec.name}/${line.path}` })
  }
  return lines
}

function check(): number {
  // 정의에서 계산한 해시와 디스크의 실제 파일을 견줍니다.
  const fromSpec = new Map<string, string>()
  for (const spec of fixtureSpecs()) {
    for (const file of spec.files) fromSpec.set(`${spec.name}/${file.path}`, createHash('sha256').update(file.data).digest('hex'))
  }
  const disk = diskLines()
  const onDisk = new Map(disk.map((line) => [line.path, line.sha256]))
  const problems: string[] = []
  for (const [path, sha] of fromSpec) {
    const have = onDisk.get(path)
    if (have === undefined) problems.push(`없음: ${path}`)
    else if (have !== sha) problems.push(`내용이 다름: ${path}`)
  }
  for (const path of onDisk.keys()) if (!fromSpec.has(path)) problems.push(`정의에 없는 파일: ${path}`)
  const expectedFile = join(FIXTURES_DIR, 'expected.json')
  if (!existsSync(expectedFile)) problems.push('없음: expected.json')
  else if (readFileSync(expectedFile, 'utf8') !== expectedJson()) problems.push('내용이 다름: expected.json')

  if (problems.length > 0) {
    console.error(`시험 자료가 정의와 다릅니다(${problems.length}건). \`npm run fixtures\` 로 다시 만듭니다.`)
    for (const problem of problems.slice(0, 20)) console.error(`  ${problem}`)
    return 1
  }
  console.log(`시험 자료가 정의와 같습니다: 파일 ${fromSpec.size}개, 해시 목록 지문 ${manifestDigest(disk)}`)
  return 0
}

function list(): void {
  const lines = diskLines()
  for (const line of lines) console.log(`${line.sha256}  ${String(line.sizeBytes).padStart(6)}  ${line.path}`)
  console.log(`파일 ${lines.length}개, 지문 ${manifestDigest(lines)}`)
}

function bulk(countText: string | undefined, outText: string | undefined): number {
  const count = countText === undefined ? 30000 : Number(countText)
  if (!Number.isInteger(count) || count <= 0) {
    console.error(`--count 의 값은 1 이상의 정수입니다: ${countText}`)
    return 2
  }
  const out = assertSafeWritePath(resolve(outText ?? join(tmpdir(), `ragdb-bulk-${FIXTURE_SEED}-${count}`)))
  const result = writeBulkTree(out, { count, seed: FIXTURE_SEED })
  console.log(`작은 파일 ${result.files}개를 만들었습니다: ${result.root}`)
  console.log(`  폴더 ${result.dirs}개 · ${result.bytes}바이트 · 서로 다른 내용 ${result.distinctContents}개`)
  console.log('  다 쓰고 나면 이 폴더를 지웁니다.')
  return 0
}

const args = parseArgs({
  args: process.argv.slice(2),
  options: { check: { type: 'boolean' }, list: { type: 'boolean' }, bulk: { type: 'boolean' }, count: { type: 'string' }, out: { type: 'string' } },
})

if (args.values.check === true) process.exitCode = check()
else if (args.values.list === true) list()
else if (args.values.bulk === true) process.exitCode = bulk(args.values.count, args.values.out)
else generate()
