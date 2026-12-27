/**
 * 절의 시험이 함께 쓰는 준비물(createReceiveKit)이 실제 받기로 여러 판을 만드는지. 지어낸 도서관 저장소를 씁니다. 포트는 열지 않습니다.
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ProductProjectId, SourceId } from '@ragdb/contract'
import { withProject } from '@ragdb/core'
import { bodyVisibleItems } from '@ragdb/store'
import { createReceiveKit, type ReceiveKit } from '@ragdb/testkit'
import { buildApp } from '../../app.ts'
import { assembleServices, type Services } from '../../main.ts'
import { inProject } from '../repo-links.ts'
import type { DocRef } from './types.ts'

const DAY = 86_400_000
const CODE = 'src/fee/late.ts'
const DOC = 'docs/대출-흐름.md'
const code = (body: string): string => `export function calcLateFee(days: number): number {\n  return ${body}\n}\n`

let kit: ReceiveKit<Services, Awaited<ReturnType<typeof buildApp>>>
let source: SourceId

beforeAll(async () => {
  kit = await createReceiveKit({ assemble: assembleServices, build: buildApp })
  kit.repo('loan-api', 'https://git.library.example/library/loan-api.git')
  kit.put(`loan-api/${CODE}`, code('days * 100'))
  kit.put(`loan-api/${DOC}`, '# 대출 흐름\n\n## 연체료 계산\n\n`src/fee/late.ts` 의 `calcLateFee` 로 셉니다.\n')
  source = await kit.addSource('loan-api')
}, 120_000)

afterAll(async () => {
  await kit?.close()
})

it('고쳐 받은 것만 새 판이 되고, 판은 처음 생긴 묶음을 가리킵니다', async () => {
  kit.put(`loan-api/${CODE}`, code('Math.min(3000, days * 100)'))
  kit.advance(2 * DAY)
  await kit.receive(source)
  kit.advance(DAY)
  await kit.receive(source)

  const codes = await kit.revisions(CODE)
  expect(codes.map((one) => [one.no, one.text])).toEqual([[1, code('days * 100')], [2, code('Math.min(3000, days * 100)')]])
  expect((codes[1]?.at ?? 0) - (codes[0]?.at ?? 0)).toBeGreaterThanOrEqual(2 * DAY)
  expect((await kit.revisions(DOC)).map((one) => one.no)).toEqual([1])
})

it('문서의 지금 판을 DocRef 로 주고, 프로젝트에 자료를 잇습니다', async () => {
  const doc: DocRef = await kit.doc(DOC)
  expect([doc.path, doc.extension, doc.sourceId]).toEqual([DOC, 'md', source])
  expect(doc.repoId).not.toBeNull()
  expect(doc.text).toContain('calcLateFee')

  const scope = withProject(kit.scope, (await kit.project('대출 관리', [source])) as ProductProjectId)
  const rows = await bodyVisibleItems(kit.services.store.db, scope).select('i.display_path').where('i.id', 'in', inProject(kit.services.store.db, scope)).orderBy('i.display_path').execute()
  expect(rows.map((row) => row.display_path)).toEqual([DOC, CODE])
})

it('묶음을 되돌리면 그 묶음의 판이 없어집니다', async () => {
  kit.put(`loan-api/${CODE}`, code('Math.min(5000, days * 100)'))
  const batchId = await kit.receive(source)
  expect(await kit.revisions(CODE)).toHaveLength(3)
  await kit.revert(batchId)
  expect((await kit.revisions(CODE)).map((one) => one.no)).toEqual([1, 2])
})
