import { describe, expect, it } from 'vitest'
import { isIdOf } from '../ids.ts'
import { CreateProjectBody } from './classify.ts'
import { LLM_KIND_LABEL, LLM_KIND_SENDS, LlmPlanBody, LlmSuggestion } from './llm.ts'
import { DOC_KIND_KEYS, DOC_KIND_OTHER, DOC_KIND_NAME_MAX, DocsAutoBody, DocsKindBody, DocsListQuery, DocsUndoBody, PROJECT_TYPES, PROJECT_TYPE_KEYS, UpdateSpaceBody } from './project-docs.ts'

const item = 'itm_01jh2k3m4n5p6q7r8s9tvwxyz0'

describe('프로젝트 형식', () => {
  it('형식 둘의 갈래와 차례, 하나는 있어야 하는 갈래', () => {
    expect(PROJECT_TYPE_KEYS.map((key) => [PROJECT_TYPES[key].label, PROJECT_TYPES[key].kinds.map((kind) => kind.label)])).toEqual([
      ['개발', ['설계', '워크플로우', 'API 명세', '용어', '업무 · 도메인', '받은 자료']],
      ['기본', ['정한 것', '절차', '용어', '받은 자료']],
    ])
    expect(PROJECT_TYPES.dev.kinds.filter((kind) => kind.required).map((kind) => kind.key)).toEqual(['api', 'terms'])
    expect(PROJECT_TYPES.basic.kinds.some((kind) => kind.required)).toBe(false)
  })

  it('모든 갈래 열쇠가 어느 형식에는 있고, 갈래 두지 않음은 갈래가 아닙니다', () => {
    const used = new Set(PROJECT_TYPE_KEYS.flatMap((key) => PROJECT_TYPES[key].kinds.map((kind) => kind.key)))
    expect([...used].sort()).toEqual([...DOC_KIND_KEYS].sort())
    expect(DOC_KIND_KEYS as readonly string[]).not.toContain(DOC_KIND_OTHER)
    for (const key of PROJECT_TYPE_KEYS) for (const kind of PROJECT_TYPES[key].kinds) expect([...kind.label].length).toBeLessThanOrEqual(DOC_KIND_NAME_MAX)
  })
})

describe('문서 갈래의 요청', () => {
  it('갈래 · 갈래 두지 않음 · 갈래 없음으로 바꿀 수 있고, 까닭을 주지 않으면 손으로 고른 것입니다', () => {
    expect(DocsKindBody.parse({ itemIds: [item], kind: 'flow' })).toEqual({ itemIds: [item], kind: 'flow', clue: 'pick' })
    expect(DocsKindBody.safeParse({ itemIds: [item], kind: 'other' }).success).toBe(true)
    expect(DocsKindBody.safeParse({ itemIds: [item], kind: null }).success).toBe(true)
    for (const bad of [{ itemIds: [item] }, { itemIds: [], kind: 'flow' }, { itemIds: Array(501).fill(item), kind: 'flow' }, { itemIds: ['loan.md'], kind: 'flow' }, { itemIds: [item], kind: '용어' }]) expect(DocsKindBody.safeParse(bad).success).toBe(false)
  })

  it('형식 바꾸기는 바꿀 것만 받습니다', () => {
    expect(UpdateSpaceBody.parse({ names: { flow: ' 업무 흐름 ', terms: null }, notNeeded: { terms: true } })).toEqual({ names: { flow: '업무 흐름', terms: null }, notNeeded: { terms: true } })
    for (const bad of [{}, { type: 'plan' }, { names: { flow: '' } }, { names: { flow: '가'.repeat(21) } }, { names: { other: '그 밖' } }, { extra: 1 }]) expect(UpdateSpaceBody.safeParse(bad).success).toBe(false)
  })

  it('묶음 열쇠에는 경로나 이름이 들지 않습니다', () => {
    expect(DocsListQuery.parse({ group: 'flow:name:likely', limit: '500' })).toEqual({ kind: 'all', group: 'flow:name:likely', limit: 500, offset: 0 })
    expect(DocsListQuery.safeParse({ group: 'loan-docs/policy' }).success).toBe(false)
  })

  it('앞으로도 묻기는 되돌리기와 함께만', () => {
    expect(DocsAutoBody.safeParse({ action: 'undo', askAll: true }).success).toBe(true)
    expect(DocsAutoBody.safeParse({ action: 'redo', askAll: true }).success).toBe(false)
  })

  it('되돌릴 번호는 kch_ 로 시작합니다', () => {
    const changeId = 'kch_01jh2k3m4n5p6q7r8s9tvwxyz0'
    expect(isIdOf('docKindChange', changeId)).toBe(true)
    expect(DocsUndoBody.safeParse({ changeId }).success).toBe(true)
    expect(DocsUndoBody.safeParse({ changeId: item }).success).toBe(false)
  })

  it('프로젝트를 만들 때 형식은 주지 않아도 됩니다', () => {
    expect(CreateProjectBody.parse({ name: '대출 관리' })).toEqual({ name: '대출 관리' })
    expect(CreateProjectBody.parse({ name: '대출 관리', type: 'basic' })).toEqual({ name: '대출 관리', type: 'basic' })
  })
})

describe('문서의 갈래를 LLM 에 묻기', () => {
  it('종류의 이름과 보내는 것이 있고, 대상 하나가 요청의 한도 안입니다', () => {
    expect(LLM_KIND_LABEL['doc-kind']).toBe('문서의 갈래 제안')
    expect(LLM_KIND_SENDS['doc-kind']).toContain('글은 보내지 않음')
    const subject = `prj_${'0'.repeat(26)}/basic/itm_${'0'.repeat(26)}~itm_${'z'.repeat(26)}/40-${'a'.repeat(12)}`
    expect(LlmPlanBody.safeParse({ kind: 'doc-kind', subjects: Array(20).fill(subject) }).success).toBe(true)
  })

  it('갈래 칸이 없던 때에 저장한 제안도 그대로 읽힙니다', () => {
    const old = { action: null, name: null, categoryId: null, description: null, summary: '대출 규정 요약', sentence: null, reason: '첫 문단' }
    expect(LlmSuggestion.parse(old)).toEqual({ ...old, docKinds: null })
  })
})
