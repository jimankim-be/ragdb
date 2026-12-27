/**
 * 글의 서명 — 글이 거의 같은 문서를 모델 없이 찾기 위한 것. 글마다 다섯 글자 조각의 MinHash 128칸을 vectors.db 의 text_sig 에 둡니다.
 *
 * 같은 칸의 비율이 두 글이 겹친 정도(자카드)의 어림입니다. 짝은 찾기 일꾼이 찾습니다(finder-core.ts 의 groupSignatures).
 * 임베딩이 꺼져 있어도 되고 글이 이 PC 밖으로 나가지 않습니다. 사용자가 시작한 적이 없으면 벡터 파일을 만들지 않습니다.
 *
 * 서명이 지금 글의 것인지는 규칙의 판(version)과 글자 수로 봅니다. 읽지 못한 글은 적지 않으므로 준비를 마친 것으로 세지 않습니다.
 */
import { v1 } from '@ragdb/contract'
import type { Clock, Extractor, Scope } from '@ragdb/core'
import type { Store } from '@ragdb/store'
import { SIG_SLOTS } from './finder-core.ts'
import { targetDocs, workspaceScope, type TargetDoc } from './targets.ts'
import type { TextSigTable } from './vector-schema.ts'
import type { VectorStore } from './vector-store.ts'

/** 글을 다듬는 법이나 해시를 바꾸면 올립니다. 옛 서명과는 견주지 않습니다 */
export const SIG_VERSION = 1
const SHINGLE = 5
/** 한 번에 적는 글 */
const WRITE_DOCS = 50

function mix(value: number): number {
  let x = value
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  return x ^ (x >>> 16)
}

/** 칸마다의 순서 바꾸기(곱하고 더하기) */
const TIMES = Int32Array.from({ length: SIG_SLOTS }, (_, slot) => mix(slot + 1) | 1)
const PLUS = Int32Array.from({ length: SIG_SLOTS }, (_, slot) => mix(slot + 0x10001))

/** 빈칸과 대소문자를 가리지 않고, 다듬은 글이 200자보다 짧으면 null 입니다(짧은 글은 몇 글자만 같아도 겹쳐 보입니다) */
export function signatureOf(text: string): Uint32Array | null {
  const plain = text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
  if (plain.length < v1.NEAR_TEXT.minChars) return null
  const out = new Int32Array(SIG_SLOTS).fill(0x7fffffff)
  for (let at = 0; at + SHINGLE <= plain.length; at += 1) {
    let hash = 0
    for (let i = 0; i < SHINGLE; i += 1) hash = Math.imul(hash, 0x01000193) + plain.charCodeAt(at + i)
    hash = mix(hash)
    for (let slot = 0; slot < SIG_SLOTS; slot += 1) {
      const value = (Math.imul(hash, TIMES[slot] as number) + (PLUS[slot] as number)) | 0
      if (value < (out[slot] as number)) out[slot] = value
    }
  }
  return new Uint32Array(out.buffer)
}

/** 이 서명이 지금 글의 것인가 */
export function isSigned(sig: Pick<TextSigTable, 'version' | 'chars'> | undefined, doc: Pick<TargetDoc, 'chars'>): boolean {
  return sig !== undefined && sig.version === SIG_VERSION && Number(sig.chars) === doc.chars
}

export interface SignResult {
  signed: number
  /** 읽어 둔 글을 찾지 못한 것 */
  unreadable: number
  /** 이번에 보지 못하고 남은 글 */
  left: number
}

export interface Signer {
  /** 서명한 글이 하나라도 있는가(사용자가 시작한 적이 있는가). 벡터 파일이 없으면 만들지 않습니다 */
  started(scope: Scope): Promise<boolean>
  /** 서명이 없는 글을 서명합니다. 늘 작업 공간 전체. 정해진 시간만 돕니다 */
  sign(scope: Scope, options: { budgetMs: number; signal?: AbortSignal; heartbeat?: () => void }): Promise<SignResult>
}

export interface SignerDeps {
  store: Store
  extractor: Pick<Extractor, 'readText'>
  clock: Clock
  /** 벡터 파일이 있으면 엽니다. 없으면 null */
  opened(): Promise<VectorStore | null>
  /** 벡터 파일을 엽니다(없으면 만듭니다) */
  open(): Promise<VectorStore>
}

export function createSigner(deps: SignerDeps): Signer {
  return {
    async started(scope) {
      return (await (await deps.opened())?.hasSignatures(scope.workspaceId)) ?? false
    },

    async sign(scope, options) {
      const workspace = workspaceScope(scope)
      const docs = await targetDocs(deps.store.db, workspace)
      const vectors = docs.size === 0 ? await deps.opened() : await deps.open()
      if (vectors === null) return { signed: 0, unreadable: 0, left: 0 }
      const have = await vectors.signatures(workspace.workspaceId)
      const todo = [...docs.values()].filter((doc) => !isSigned(have.get(doc.sha256), doc))
      const begun = performance.now()
      const ready: Array<Omit<TextSigTable, 'workspace_id'>> = []
      const flush = async (): Promise<void> => {
        await vectors.putSignatures(workspace.workspaceId, ready)
        ready.length = 0
      }
      let signed = 0
      let unreadable = 0
      for (const doc of todo) {
        if (options.signal?.aborted === true || performance.now() - begun > options.budgetMs) break
        options.heartbeat?.()
        const read = await deps.extractor.readText(workspace, doc.sha256)
        if (read.status !== 'ok') {
          unreadable += 1
          continue
        }
        const sig = signatureOf(read.value.text)
        ready.push({ sha256: doc.sha256, version: SIG_VERSION, chars: doc.chars, sig: sig === null ? null : Buffer.from(sig.buffer), at: deps.clock.now() })
        signed += 1
        if (ready.length >= WRITE_DOCS) await flush()
      }
      await flush()
      return { signed, unreadable, left: todo.length - signed - unreadable }
    },
  }
}
