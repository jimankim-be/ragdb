/**
 * 작업 공간의 것 — 규칙집(GET /api/rules), 구성원(GET /api/members), 설정(GET /api/settings),
 * LLM 연결 상태(GET /api/llm), 카테고리(GET /api/categories).
 *
 * 구성원·규칙은 표의 값을 읽습니다(고정 소유자 상수를 채워 넘기지 않습니다).
 * 제품 정의 값(질문 강도 단계, 범위 등급, 역할 표)은 contract 의 definitions 에서 읽습니다.
 * LLM 연결과 카테고리는 아직 없는 기능이라 '연결 없음'과 빈 나무를 냅니다.
 */
import {
  definitions,
  mockLlmText,
  type Member,
  type MemberId,
  type QuestionIntensity,
  type Rule,
  type RuleCondition,
  type RuleId,
  type SendPolicy,
  type views,
} from '@ragdb/contract'
import { withProject, type ExclusionRuleSpec, type Scope } from '@ragdb/core'
import { visibleItems, type RuleTable } from '@ragdb/store'
import { dateOf, num, parseJson, type Db, type QueryContext } from './base.ts'
import { countItems } from './sources.ts'

// ───────────────────────────── 규칙집 ─────────────────────────────

function conditionsOf(spec: ExclusionRuleSpec | null): RuleCondition[] {
  if (spec === null) return []
  const conditions: RuleCondition[] = []
  const patterns = Array.isArray(spec.patterns) ? spec.patterns : []
  if (patterns.length > 0) {
    const what = spec.target === 'dir' ? '폴더 이름' : '파일 이름'
    conditions.push({
      field: spec.target === 'dir' ? 'path' : 'file-name',
      op: 'matches',
      value: [...patterns],
      text: `${what}이 ${patterns.join(', ')} 가운데 하나`,
    })
  }
  if (spec.size === 'zero') conditions.push({ field: 'size', op: 'is', value: '0', text: '크기가 0바이트' })
  const except = Array.isArray(spec.except) ? spec.except : []
  if (except.length > 0) {
    conditions.push({ field: 'file-name', op: 'is-not', value: [...except], text: `단, ${except.join(', ')} 은 받음` })
  }
  return conditions
}

function toRule(row: RuleTable, appliedCount: number): Rule {
  const spec = parseJson<ExclusionRuleSpec | null>(row.spec_json, null)
  const createdAt = dateOf(row.created_at) ?? ''
  return {
    id: row.id,
    name: mockLlmText(row.name),
    conditions: conditionsOf(spec),
    // 화면 형식에 '받지 않음' 동작이 따로 없어 exclude 로 적고, 문장으로 구분합니다.
    action: { type: 'exclude' },
    actionText: mockLlmText('받지 않습니다(보관소에 들어오지 않고, 영수증의 제외 사유로 남습니다)'),
    appliedCount,
    origin: row.origin,
    originQuestionId: null,
    createdAt,
    createdBy: row.created_by,
    enabled: row.enabled === 1,
    defaultExclusion: row.default_exclusion === 1,
    createdByEffect: false,
  }
}

/** 제외 규칙(넣은 순서 = 판정 순서). 적용 건수는 그 규칙으로 제외한 batch_entry 줄 수입니다 */
export async function getRulebook(ctx: QueryContext, scope: Scope): Promise<views.Rulebook> {
  const { db } = ctx
  const rows = await db
    .selectFrom('rule')
    .selectAll()
    .where('workspace_id', '=', scope.workspaceId)
    .where('kind', '=', 'exclusion')
    .orderBy('created_at')
    .orderBy('id')
    .execute()
  const applied = new Map<RuleId, number>()
  if (rows.length > 0) {
    const counts = await db
      .selectFrom('batch_entry')
      .select((eb) => ['rule_id', eb.fn.countAll().as('n')])
      .where('workspace_id', '=', scope.workspaceId)
      .where('rule_id', 'is not', null)
      .groupBy('rule_id')
      .execute()
    for (const count of counts) if (count.rule_id !== null) applied.set(count.rule_id, num(count.n))
  }
  const rules = rows.map((row) => toRule(row, applied.get(row.id) ?? 0))
  return {
    rules,
    totals: {
      rules: rules.length,
      defaults: rules.filter((rule) => rule.origin === 'default').length,
      fromAnswers: rules.filter((rule) => rule.origin === 'answer').length,
      byUser: rules.filter((rule) => rule.origin === 'user').length,
    },
  }
}

// ───────────────────────────── 구성원 ─────────────────────────────

/** 구성원별 자기 자료 건수(요청한 사람이 볼 수 있는 것만, 프로젝트와 무관하게) */
async function countOwnItems(db: Db, scope: Scope): Promise<Map<MemberId, number>> {
  const rows = await visibleItems(db, withProject(scope, null))
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .select((eb) => ['i.owner_member_id', eb.fn.countAll().as('n')])
    .groupBy('i.owner_member_id')
    .execute()
  return new Map(rows.map((row) => [row.owner_member_id, num(row.n)]))
}

export async function getMembers(ctx: QueryContext, scope: Scope): Promise<views.MemberList> {
  const { db } = ctx
  const rows = await db
    .selectFrom('membership as ms')
    .innerJoin('member as m', 'm.id', 'ms.member_id')
    .select(['m.id', 'm.name', 'm.email', 'ms.role', 'ms.joined_at'])
    .where('ms.workspace_id', '=', scope.workspaceId)
    .orderBy('ms.joined_at')
    .orderBy('m.id')
    .execute()
  const own = await countOwnItems(db, scope)
  const members: Member[] = rows.map((row) => {
    const ownItems = own.get(row.id) ?? 0
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      solo: row.role === 'owner',
      // LLM 연결은 아직 없는 기능입니다.
      llmText: '연결 안 함(LLM 없는 기능만 사용)',
      llmConnected: false,
      ownItems,
      datasetIds: [],
      joinedAt: dateOf(row.joined_at) ?? '',
      note: `자기 자료 ${ownItems.toLocaleString('ko-KR')}건`,
    }
  })
  return {
    members,
    currentMemberId: scope.memberId,
    team: members.length > 1,
    roles: definitions.ROLE_PERMISSIONS.map((role) => ({ ...role, allowed: { ...role.allowed } })),
  }
}

// ───────────────────────────── 설정 ─────────────────────────────

/** 질문 강도를 적는 setting 의 열쇠(작업 공간 범위). 값은 JSON 글자: "quiet" | "normal" | "thorough" */
export const QUESTION_INTENSITY_SETTING_KEY = 'coordinator.questionIntensity'

export async function getSettings(ctx: QueryContext, scope: Scope): Promise<views.Settings> {
  const row = await ctx.db
    .selectFrom('setting')
    .select('value_json')
    .where('workspace_id', '=', scope.workspaceId)
    .where('scope_kind', '=', 'workspace')
    .where('scope_id', '=', scope.workspaceId)
    .where('key', '=', QUESTION_INTENSITY_SETTING_KEY)
    .executeTakeFirst()
  const stored = parseJson<unknown>(row?.value_json ?? null, null)
  const known = definitions.QUESTION_INTENSITY_LEVELS.find((level) => level.id === stored)
  // 적어 둔 값이 없거나 모르는 값이면 제품의 처음 값
  const current: QuestionIntensity = known?.id ?? definitions.DEFAULT_QUESTION_INTENSITY
  return {
    questions: {
      current,
      defaultLevel: definitions.DEFAULT_QUESTION_INTENSITY,
      dailyLimit: definitions.questionIntensityLevel(current).dailyLimit,
      levels: definitions.QUESTION_INTENSITY_LEVELS.map((level) => ({ ...level })),
      alwaysAsked: definitions.ALWAYS_ASKED_QUESTIONS.map((entry) => ({ ...entry, kinds: [...entry.kinds] })),
    },
  }
}

// ───────────────────────────── LLM · 카테고리 ─────────────────────────────

/** LLM 연결 상태: 연결 없음. 자료는 한 건도 밖으로 나가지 않았습니다 */
export async function getLlmStatus(ctx: QueryContext, scope: Scope): Promise<views.LlmStatus> {
  const counts = await countItems(ctx.db, scope)
  const policies = Object.keys(definitions.SEND_POLICY_LABEL) as SendPolicy[]
  return {
    llm: 'off',
    connections: [],
    defaultConnectionId: null,
    usage: { sends: 0, tokens: 0, costWon: 0, budgetWon: 0, itemsEverSent: 0, itemsNeverSent: counts.total.raw },
    scopeGrades: definitions.SCOPE_GRADES.map((grade) => ({ ...grade })),
    policyLabels: Object.fromEntries(
      policies.map((policy) => [policy, { label: definitions.SEND_POLICY_LABEL[policy], help: definitions.SEND_POLICY_HELP[policy] }]),
    ) as views.LlmStatus['policyLabels'],
    // '전체 기본값' 줄(등급마다 하나)을 제품의 처음 값으로 냅니다. 바꾼 값을 적는 자리는 아직 없습니다.
    sendRules: definitions.SCOPE_GRADES.map((grade) => ({ categoryId: null, grade: grade.grade, policy: grade.defaultPolicy })),
    neverSend: [],
  }
}

/** 카테고리 나무: 분류 걸음이 아직 없어 비어 있습니다 */
export function emptyCategoryTree(): views.CategoryTree {
  return {
    groups: [],
    categories: [],
    totals: { confirmed: 0, candidates: 0, repos: 0, classified: 0 },
    unclassified: { count: 0, lines: [] },
    hiddenCandidates: 0,
  }
}
