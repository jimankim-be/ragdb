/**
 * 시험용 대역 — 읽기(Extractor)의 가짜 구현.
 *
 * 검색 꾸러미는 읽기 꾸러미의 구현을 가져오지 않습니다(포트로만 만납니다). 그래서 시험과 측정에서는
 * '원본 해시 → 읽어 낸 글'을 기억해 두었다가 돌려주는 이 대역을 씁니다. put 은 장부에 읽어 낸 글의 줄
 * (derivation, 종류 text)도 넣습니다 — 색인해야 할 단위를 장부에서 고를 때 그 줄을 보기 때문입니다.
 * 제품 코드는 이 파일을 가져오지 않습니다.
 */
import type { DerivationId, ExtractMethod, IdFactory } from '@ragdb/contract'
import { derivedTextRelPath, failed, ok, type Clock, type Extractor, type Scope } from '@ragdb/core'
import type { Store } from '@ragdb/store'

export interface FakeExtractor extends Extractor {
  /** 원본 해시에 읽어 낸 글을 붙입니다. method 를 'metadata-only' 로 주면 '파일 정보만' 줄이 됩니다 */
  put(scope: Scope, sha256: string, text: string, options?: { method?: ExtractMethod }): Promise<DerivationId>
  /** 글 파일이 사라진 경우를 흉내 냅니다(장부의 줄은 그대로 둡니다) */
  lose(scope: Scope, sha256: string): void
  /** readText 가 불린 횟수 */
  reads(): number
}

export function createFakeExtractor(deps: { store: Store; clock: Clock; ids: IdFactory }): FakeExtractor {
  const texts = new Map<string, { text: string; derivationId: DerivationId; outputPath: string }>()
  let reads = 0
  const keyOf = (scope: Scope, sha256: string): string => `${scope.workspaceId}:${sha256}`

  return {
    list: () => [{ name: 'fake', version: '1', formats: ['text'], grade: 'none' }],
    extractBlob: async () => failed('unsupported', '시험용 대역은 원본을 읽지 않습니다.'),
    async readText(scope, sha256) {
      reads += 1
      const found = texts.get(keyOf(scope, sha256))
      return found === undefined ? failed('not_found', `읽어 낸 글이 없습니다: ${sha256}`) : ok(found)
    },
    async put(scope, sha256, text, options = {}) {
      const method = options.method ?? 'text'
      const outputPath = derivedTextRelPath({ workspaceId: scope.workspaceId, sha256, processor: 'fake', processorVersion: '1', configHash: '00000000' })
      const now = deps.clock.now()
      const derivationId = await deps.store.write(async (trx) => {
        const existing = await trx
          .selectFrom('derivation')
          .select('id')
          .where('workspace_id', '=', scope.workspaceId)
          .where('kind', '=', 'text')
          .where('input_key', '=', sha256)
          .where('processor', '=', 'fake')
          .executeTakeFirst()
        if (existing !== undefined) return existing.id
        const id = deps.ids.newId('derivation')
        await trx
          .insertInto('derivation')
          .values({
            id,
            workspace_id: scope.workspaceId,
            kind: 'text',
            input_key: sha256,
            unit_kind: null,
            revision_id: null,
            processor: 'fake',
            processor_version: '1',
            config_hash: '00000000',
            grade: 'none',
            status: 'done',
            failure_reason: null,
            failure_detail: null,
            quality: 'good',
            method,
            chars: text.length,
            pages: null,
            output_path: method === 'metadata-only' ? null : outputPath,
            created_at: now,
            updated_at: now,
          })
          .execute()
        return id
      })
      texts.set(keyOf(scope, sha256), { text, derivationId, outputPath })
      return derivationId
    },
    lose(scope, sha256) {
      texts.delete(keyOf(scope, sha256))
    },
    reads: () => reads,
  }
}
