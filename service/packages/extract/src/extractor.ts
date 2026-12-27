/**
 * Extractor 포트의 구현 — 원본 하나를 읽어 글을 뽑고, derived/…/text 의 .md 와 derivation 한 줄을 남깁니다.
 *
 * extractBlob 의 걸음
 *   1. 이미 읽었나: 이 원본 해시에 '지금의 열쇠(처리기 · 판 · 설정 해시)'로 적힌 줄이 있으면 파일을 열지 않고 그 줄을 돌려줍니다(reused).
 *      실패 줄도 같습니다(같은 처리기·같은 판으로 다시 읽어도 결과가 같습니다). 판이나 상한을 바꾸면 열쇠가 달라져 새로 읽습니다.
 *   2. 원본의 자리: input.absPath, 없으면 BlobStore 에서 찾습니다.
 *   3. 크기 확인과 형식 판별(앞부분만 읽음) → 처리기 고르기. 처리기의 크기 상한을 넘으면 읽지 않고 '너무 큼'.
 *   4. 통째로 읽어 해시를 확인합니다. 받은 해시와 다르면 원본이 바뀐 것입니다(아래 '다시 만들 수 없음').
 *   5. 처리기로 읽기 → 글 정리(NFC) → 품질 → 임시 파일에 쓰고 이름 바꾸기 → derivation 줄 적기(store.write).
 *
 * 결과의 갈래
 *   ok + status done      읽음. method 가 'metadata-only' 면 글 없이 파일 정보만(outputPath 는 null)
 *   ok + status failed    읽기 실패: password · corrupt · unsupported · too-large (derivation 에 이유와 덧말)
 *   failed(not_found | conflict)  원본이 사라졌거나 바뀜. derivation 에 상태 unrecoverable 한 줄을 남깁니다
 *   failed(io)            원본을 읽다가 난 파일 시스템 오류. 줄을 남기지 않습니다(다시 시도하면 될 수 있음)
 *   blocked               BlobStore 가 아직 없어 원본의 자리를 알 수 없음
 * 포트 밖으로 예외를 던지지 않습니다.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { IdFactory } from '@ragdb/contract'
import {
  derivedTextRelPath,
  failed,
  failedFrom,
  ok,
  type BlobStore,
  type Clock,
  type DataHome,
  type ExtractedText,
  type ExtractInput,
  type Extractor,
  type Failed,
  type PortResult,
  type Scope,
} from '@ragdb/core'
import type { DerivationTable, Store } from '@ragdb/store'
import { baseNameOf, DETECT_HEAD_BYTES, detectFormat, extensionOfName, sniffZipFormat, textFormatByName, type Detection } from './detect.ts'
import { clipDetail, describeError, ReadFailure } from './failure.ts'
import { formatBytes, resolveLimits, type ExtractLimits } from './limits.ts'
import { withoutPageMarkers } from './markdown.ts'
import type { ExtractProcessor, ProcessorOutput } from './processors/types.ts'
import { assessQuality, countChars, normalizeText } from './quality.ts'
import { createRegistry, DEFAULT_PROCESSORS, type ProcessorKey, type Registry } from './registry.ts'
import { openZip } from './zip.ts'

export interface ExtractorDeps {
  store: Store
  blobStore: BlobStore
  home: DataHome
  clock: Clock
  ids: IdFactory
  /** 상한을 바꿀 때(시험, 나중의 설정). 주지 않으면 DEFAULT_LIMITS */
  limits?: Partial<ExtractLimits>
  /** 처리기를 바꿔 끼울 때(시험, 나중의 처리기). 주지 않으면 DEFAULT_PROCESSORS */
  processors?: readonly ExtractProcessor[]
}

const SHA256_HEX = /^[0-9a-f]{64}$/
const RENAME_RETRIES = 5

type Row = DerivationTable

/** 줄에 적을 결과(열쇠와 시각을 뺀 나머지) */
type Outcome = Pick<Row, 'status' | 'failure_reason' | 'failure_detail' | 'quality' | 'method' | 'chars' | 'pages' | 'output_path'>

function toExtracted(row: Row, reused: boolean): ExtractedText {
  const isFailed = row.status !== 'done'
  return {
    derivationId: row.id,
    status: isFailed ? 'failed' : 'done',
    failure: isFailed ? { reason: row.failure_reason ?? 'corrupt', detail: row.failure_detail ?? '' } : null,
    processor: row.processor,
    processorVersion: row.processor_version,
    configHash: row.config_hash,
    grade: row.grade,
    method: row.method,
    quality: row.quality,
    chars: row.chars ?? 0,
    pages: row.pages,
    outputPath: row.output_path,
    reused,
  }
}

function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function readHead(path: string, length: number): Promise<Uint8Array> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** 임시 파일에 쓰고 이름을 바꿉니다. Windows 의 잠깐 잠김(EPERM · EBUSY · EACCES)은 짧게 다시 시도합니다 */
async function writeFileAtomic(target: string, text: string, tempSuffix: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true })
  const temp = `${target}.${tempSuffix}.tmp`
  try {
    await writeFile(temp, text, 'utf8')
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(temp, target)
        return
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (attempt >= RENAME_RETRIES || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error
        await sleep(20 * (attempt + 1))
      }
    }
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

export function createExtractor(deps: ExtractorDeps): Extractor {
  const { store, blobStore, home, clock, ids } = deps
  const limits = resolveLimits(deps.limits)
  const registry: Registry = createRegistry(deps.processors ?? DEFAULT_PROCESSORS, limits)
  /** 같은 원본을 동시에 두 번 읽지 않게 합니다(같은 프로세스 안에서) */
  const inFlight = new Map<string, Promise<PortResult<ExtractedText>>>()

  const absOf = (relPath: string): string => join(home.root, ...relPath.split('/'))

  async function rowsOf(scope: Scope, sha256: string): Promise<Row[]> {
    return store.db
      .selectFrom('derivation')
      .selectAll()
      .where('workspace_id', '=', scope.workspaceId)
      .where('kind', '=', 'text')
      .where('input_key', '=', sha256)
      .orderBy('updated_at', 'desc')
      .orderBy('id', 'desc')
      .execute()
  }

  /** 다시 읽지 않아도 되는 줄: 지금의 열쇠로 적힌 done(글 파일이 있거나 글이 없는 것) 또는 failed */
  function reusable(rows: readonly Row[]): Row | null {
    const current = rows.filter((row) => registry.isCurrent(row))
    const done = current.find((row) => row.status === 'done' && (row.output_path === null || existsSync(absOf(row.output_path))))
    if (done !== undefined) return done
    return current.find((row) => row.status === 'failed') ?? null
  }

  /** 열쇠가 같은 줄이 있으면 고치고, 없으면 새로 넣습니다. 그 사이 다른 쪽이 먼저 끝냈으면(done) 그 줄을 그대로 둡니다 */
  async function saveRow(scope: Scope, sha256: string, key: ProcessorKey, outcome: Outcome): Promise<{ row: Row; reused: boolean }> {
    return store.write(async (trx) => {
      const existing = await trx
        .selectFrom('derivation')
        .selectAll()
        .where('workspace_id', '=', scope.workspaceId)
        .where('kind', '=', 'text')
        .where('input_key', '=', sha256)
        .where('processor', '=', key.processor)
        .where('processor_version', '=', key.processorVersion)
        .where('config_hash', '=', key.configHash)
        .executeTakeFirst()
      const now = clock.now()
      if (existing !== undefined) {
        const keepExisting = existing.status === 'done' && outcome.status !== 'done' && (existing.output_path === null || existsSync(absOf(existing.output_path)))
        if (keepExisting) return { row: existing, reused: true }
        await trx
          .updateTable('derivation')
          .set({ ...outcome, updated_at: now })
          .where('id', '=', existing.id)
          .execute()
        return { row: { ...existing, ...outcome, updated_at: now }, reused: false }
      }
      const row: Row = {
        id: ids.newId('derivation'),
        workspace_id: scope.workspaceId,
        kind: 'text',
        input_key: sha256,
        unit_kind: null,
        revision_id: null,
        processor: key.processor,
        processor_version: key.processorVersion,
        config_hash: key.configHash,
        grade: key.grade,
        ...outcome,
        created_at: now,
        updated_at: now,
      }
      await trx.insertInto('derivation').values(row).execute()
      return { row, reused: false }
    })
  }

  const failureOutcome = (reason: NonNullable<Row['failure_reason']>, detail: string): Outcome => ({
    status: 'failed',
    failure_reason: reason,
    failure_detail: clipDetail(detail),
    quality: null,
    method: null,
    chars: null,
    pages: null,
    output_path: null,
  })

  const metadataOnlyOutcome = (): Outcome => ({
    status: 'done',
    failure_reason: null,
    failure_detail: null,
    quality: null,
    method: 'metadata-only',
    chars: 0,
    pages: null,
    output_path: null,
  })

  /** 파일을 읽지 못할 때(사라짐·바뀜) 이름만으로 짐작한 열쇠. 나중에 같은 처리기로 읽게 되면 같은 줄을 고쳐 씁니다 */
  function keyByNameOnly(fileName: string): ProcessorKey {
    const ext = extensionOfName(fileName)
    const format = textFormatByName(fileName) ?? (registry.forFormat(ext) !== undefined ? ext : 'text')
    const processor = registry.forFormat(format)
    return processor === undefined ? registry.unsupportedKey : registry.keyOf(processor)
  }

  /** 원본이 사라졌거나 바뀌어 읽어 낸 글을 만들 수 없음을 장부에 드러내고 실패를 돌려줍니다 */
  async function unrecoverable(scope: Scope, input: ExtractInput, kind: 'not_found' | 'conflict', message: string): Promise<Failed> {
    await saveRow(scope, input.sha256, keyByNameOnly(input.fileName), {
      status: 'unrecoverable',
      failure_reason: null,
      failure_detail: clipDetail(message),
      quality: null,
      method: null,
      chars: null,
      pages: null,
      output_path: null,
    })
    return failed(kind, message, { sha256: input.sha256 })
  }

  async function locate(scope: Scope, input: ExtractInput): Promise<PortResult<string>> {
    if (input.absPath !== undefined) return ok(input.absPath)
    return blobStore.pathOf(scope, input.sha256)
  }

  async function run(scope: Scope, input: ExtractInput): Promise<PortResult<ExtractedText>> {
    const previous = reusable(await rowsOf(scope, input.sha256))
    if (previous !== null) return ok(toExtracted(previous, true))

    const located = await locate(scope, input)
    if (located.status === 'blocked') return located
    if (located.status === 'failed') {
      if (located.error.kind === 'not_found') return unrecoverable(scope, input, 'not_found', `원본을 보관소에서 찾지 못했습니다: ${located.error.message}`)
      return located
    }
    const path = located.value

    let size: number
    let head: Uint8Array
    try {
      const info = await stat(path)
      if (!info.isFile()) return unrecoverable(scope, input, 'not_found', '원본의 자리에 파일이 없습니다(폴더이거나 다른 것)')
      size = info.size
      if (size !== input.sizeBytes) {
        return unrecoverable(scope, input, 'conflict', `원본의 크기가 받을 때와 다릅니다(받을 때 ${input.sizeBytes}바이트, 지금 ${size}바이트)`)
      }
      head = await readHead(path, DETECT_HEAD_BYTES)
    } catch (error) {
      if (isMissing(error)) return unrecoverable(scope, input, 'not_found', '원본이 그 자리에 없습니다')
      return failedFrom(error, 'io')
    }

    const fileName = baseNameOf(input.fileName)
    let detection: Detection = await detectFormat({ fileName, head })

    let bytes: Uint8Array | null = null
    const readAll = async (): Promise<PortResult<Uint8Array>> => {
      if (bytes !== null) return ok(bytes)
      let data: Uint8Array
      try {
        data = await readFile(path)
      } catch (error) {
        if (isMissing(error)) return unrecoverable(scope, input, 'not_found', '원본이 그 자리에 없습니다')
        return failedFrom(error, 'io')
      }
      if (sha256Of(data) !== input.sha256) {
        return unrecoverable(scope, input, 'conflict', '원본의 내용이 받을 때와 다릅니다(해시 불일치)')
      }
      bytes = data
      return ok(data)
    }

    // zip 인데 확장자로는 알 수 없음: 안의 조각 이름으로 정합니다. 문서가 아니면 압축 파일(archive 처리기가 목록을 적습니다).
    if (detection.outcome === 'zip-unknown') {
      if (size > limits.zipMaxFileBytes) detection = { outcome: 'read', format: 'archive' }
      else {
        const all = await readAll()
        if (all.status !== 'ok') return all
        let format: ReturnType<typeof sniffZipFormat> = null
        try {
          format = sniffZipFormat(openZip(all.value, limits))
        } catch {
          format = null
        }
        detection = { outcome: 'read', format: format ?? 'archive' }
      }
    }

    if (detection.outcome === 'unsupported') {
      const saved = await saveRow(scope, input.sha256, registry.unsupportedKey, failureOutcome('unsupported', detection.what))
      return ok(toExtracted(saved.row, saved.reused))
    }
    if (detection.outcome === 'metadata-only') {
      const saved = await saveRow(scope, input.sha256, registry.fileInfoKey, metadataOnlyOutcome())
      return ok(toExtracted(saved.row, saved.reused))
    }
    if (detection.outcome !== 'read') return failed('internal', '형식 판별이 끝나지 않았습니다')

    const processor = registry.forFormat(detection.format)
    if (processor === undefined) {
      const saved = await saveRow(scope, input.sha256, registry.unsupportedKey, failureOutcome('unsupported', `처리기가 없는 형식(${detection.format})`))
      return ok(toExtracted(saved.row, saved.reused))
    }
    const key = registry.keyOf(processor)

    const maxBytes = processor.maxBytes(limits)
    if (size > maxBytes) {
      const saved = await saveRow(scope, input.sha256, key, failureOutcome('too-large', `파일이 ${formatBytes(size)}로 이 형식의 상한(${formatBytes(maxBytes)})을 넘습니다`))
      return ok(toExtracted(saved.row, saved.reused))
    }

    const all = await readAll()
    if (all.status !== 'ok') return all

    let output: ProcessorOutput
    try {
      output = await processor.read({ bytes: all.value, fileName, format: detection.format, limits })
    } catch (error) {
      const failure = error instanceof ReadFailure ? error : new ReadFailure('corrupt', `처리기 ${processor.info.name}@${processor.info.version} 가 읽다가 멈췄습니다 (${describeError(error)})`)
      const saved = await saveRow(scope, input.sha256, key, failureOutcome(failure.reason, failure.message))
      return ok(toExtracted(saved.row, saved.reused))
    }

    if (output.metadataOnly === true) {
      const saved = await saveRow(scope, input.sha256, key, metadataOnlyOutcome())
      return ok(toExtracted(saved.row, saved.reused))
    }

    const text = normalizeText(output.text)
    const content = withoutPageMarkers(text)
    const chars = countChars(content)
    const quality = assessQuality({
      content,
      chars,
      sizeBytes: size,
      mayBeScanned: processor.mayBeScanned === true,
      pages: output.pages,
      emptyPages: output.emptyPages,
      truncated: output.truncated === true,
      lossy: output.lossy === true,
    })

    const relPath = derivedTextRelPath({ workspaceId: scope.workspaceId, sha256: input.sha256, processor: key.processor, processorVersion: key.processorVersion, configHash: key.configHash })
    try {
      await writeFileAtomic(absOf(relPath), text, ids.newId('derivation'))
    } catch (error) {
      return failedFrom(error, 'io')
    }
    const saved = await saveRow(scope, input.sha256, key, {
      status: 'done',
      failure_reason: null,
      failure_detail: null,
      quality,
      method: output.method,
      chars,
      pages: output.pages,
      output_path: relPath,
    })
    return ok(toExtracted(saved.row, saved.reused))
  }

  return {
    list: () => registry.infos(),

    async extractBlob(scope, input) {
      if (!SHA256_HEX.test(input.sha256)) return failed('invalid_input', `sha256 해시(소문자 16진수 64자)가 아닙니다: ${clipDetail(String(input.sha256))}`)
      if (!Number.isInteger(input.sizeBytes) || input.sizeBytes < 0) return failed('invalid_input', `크기가 올바르지 않습니다: ${String(input.sizeBytes)}`)
      const flightKey = `${scope.workspaceId}\n${input.sha256}`
      const running = inFlight.get(flightKey)
      if (running !== undefined) {
        const result = await running
        return result.status === 'ok' ? ok({ ...result.value, reused: true }) : result
      }
      const started = run(scope, input).catch((error: unknown) => failedFrom(error, 'internal'))
      inFlight.set(flightKey, started)
      try {
        return await started
      } finally {
        inFlight.delete(flightKey)
      }
    },

    async readText(scope, sha256) {
      if (!SHA256_HEX.test(sha256)) return failed('invalid_input', `sha256 해시(소문자 16진수 64자)가 아닙니다: ${clipDetail(String(sha256))}`)
      try {
        const rows = await rowsOf(scope, sha256)
        const done = rows.filter((row) => row.status === 'done')
        for (const row of done) {
          if (row.output_path === null) continue
          let text: string
          try {
            text = await readFile(absOf(row.output_path), 'utf8')
          } catch (error) {
            if (isMissing(error)) continue
            return failedFrom(error, 'io')
          }
          return ok({ text, derivationId: row.id, outputPath: row.output_path })
        }
        if (done.some((row) => row.output_path === null)) {
          return failed('not_found', '읽어 낸 글이 없는 원본입니다(파일 정보만)', { sha256, reason: 'metadata-only' })
        }
        if (done.length > 0) return failed('not_found', '읽어 낸 글의 파일이 없습니다. 다시 읽어야 합니다', { sha256, reason: 'output-missing' })
        return failed('not_found', '이 원본을 읽어 낸 글이 없습니다', { sha256, reason: rows.length === 0 ? 'not-extracted' : 'not-done' })
      } catch (error) {
        return failedFrom(error, 'internal')
      }
    },
  }
}
