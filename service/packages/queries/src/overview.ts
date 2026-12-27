/**
 * 요약 숫자(GET /api/summary)와 홈(GET /api/home).
 *
 * 둘 다 같은 셈(countItems)에서 나와 숫자가 같습니다. 저장해 둔 숫자를 읽지 않고 지금 장부를 셉니다.
 * 주의가 필요한 것과 다음 할 일도 적어 둔 글이 아니라 지금 상태에서 계산합니다.
 * 가짜 서버 전용 칸(scene, moment)은 contract 의 mock-fields 값만 씁니다.
 */
import { MOCK_MOMENT, mockScene, type AttentionLine, type NextAction, type views } from '@ragdb/contract'
import { withProject, type Scope } from '@ragdb/core'
import { sql } from 'kysely'
import { listActivity } from './activity.ts'
import { visibleItems } from '@ragdb/store'
import { dateTimeOf, num, type Db, type QueryContext } from './base.ts'
import { countItems, countSources, etaMinutesOf, funnelOf, jobOf, listRunningBatches, sourceLines, type RunningBatch } from './sources.ts'

/** 홈 화면에 보이는 최근 활동의 줄 수 */
export const HOME_ACTIVITY_LINES = 5

async function countMembers(db: Db, scope: Scope): Promise<number> {
  const row = await db
    .selectFrom('membership')
    .select((eb) => eb.fn.countAll().as('n'))
    .where('workspace_id', '=', scope.workspaceId)
    .executeTakeFirst()
  return num(row?.n)
}

async function countVisible(db: Db, scope: Scope): Promise<number> {
  // 건수만 셉니다. 지금 판이 있는 자료 = itemBase 가 내는 자료(읽기 결과를 붙일 필요가 없어 자료 표만 봅니다).
  const row = await visibleItems(db, scope)
    .where('i.current_revision_id', 'is not', null)
    .select((eb) => eb.fn.countAll().as('n'))
    .executeTakeFirst()
  return num(row?.n)
}

export async function getSummary(ctx: QueryContext, scope: Scope): Promise<views.Summary> {
  const { db } = ctx
  const counts = await countItems(db, scope)
  const projects = await db
    .selectFrom('project')
    .select(['id', 'name'])
    .where('workspace_id', '=', scope.workspaceId)
    .orderBy('created_at')
    .orderBy('id')
    .execute()
  const summaryProjects: views.SummaryProject[] = []
  for (const project of projects) {
    summaryProjects.push({ id: project.id, name: project.name, itemCount: await countVisible(db, withProject(scope, project.id)) })
  }
  const job = jobOf(await listRunningBatches(ctx, scope))
  return {
    scene: mockScene(counts.total.raw),
    projects: summaryProjects,
    counts: {
      sources: await countSources(db, scope),
      rawItems: counts.total.raw,
      // 정리 공간에 자리가 잡힌 자료(분류된 것). 분류 걸음이 아직 없습니다.
      curatedItems: 0,
      questions: 0,
      outbox: 0,
      categoriesConfirmed: 0,
      categoryCandidates: 0,
      datasets: 0,
      portalConnected: 0,
      members: await countMembers(db, scope),
    },
    job: job === null ? null : { label: job.label, percent: job.percent },
  }
}

interface AttentionCounts {
  secretSuspects: number
  /** 민감정보 의심으로 격리했고 아직 결정하지 않은 자료 */
  sensitivePending: number
  vanished: number
  unrecoverable: number
  blockedJobs: number
}

async function countAttention(db: Db, scope: Scope): Promise<AttentionCounts> {
  // 읽기 결과는 쓰지 않으므로 자료와 지금 판만 잇습니다(itemBase 의 자료별 하위 질의를 돌리지 않습니다).
  const flags = await visibleItems(db, scope)
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .select([
      sql<number>`sum(case when ${sql.ref('i.secret_suspect')} = 1 then 1 else 0 end)`.as('secret_suspects'),
      sql<number>`sum(case when ${sql.ref('i.quarantine_reason')} = 'sensitive' and ${sql.ref('i.sensitivity_decision')} = 'pending' then 1 else 0 end)`.as('sensitive_pending'),
      sql<number>`sum(case when ${sql.ref('i.vanished_at')} is not null then 1 else 0 end)`.as('vanished'),
      sql<number>`sum(case when ${sql.ref('r.recoverable')} = 0 then 1 else 0 end)`.as('unrecoverable'),
    ])
    .executeTakeFirst()
  const blocked = await db
    .selectFrom('job')
    .select((eb) => eb.fn.countAll().as('n'))
    .where('workspace_id', '=', scope.workspaceId)
    .where('status', '=', 'blocked')
    .executeTakeFirst()
  return {
    secretSuspects: num(flags?.secret_suspects),
    sensitivePending: num(flags?.sensitive_pending),
    vanished: num(flags?.vanished),
    unrecoverable: num(flags?.unrecoverable),
    blockedJobs: num(blocked?.n),
  }
}

function attentionLines(readFailed: number, counts: AttentionCounts): AttentionLine[] {
  const lines: AttentionLine[] = []
  const add = (key: string, count: number, text: string, goto: string): void => {
    if (count > 0) lines.push({ key, text, goto, onlyWhenLlmOn: false })
  }
  add('read-failed', readFailed, `읽기 실패 ${readFailed}건`, '/organize/quarantine')
  add('secret-suspect', counts.secretSuspects, `비밀 값 의심 ${counts.secretSuspects}건(낱말 색인과 발췌에서 뺌)`, '/organize/quarantine')
  add('sensitive-suspect', counts.sensitivePending, `민감정보 의심 ${counts.sensitivePending}건(결정 전 — 검색에서 빠져 있음)`, '/organize/quarantine')
  add('vanished', counts.vanished, `원본에서 사라진 자료 ${counts.vanished}건`, '/ingest/sources')
  add('unrecoverable', counts.unrecoverable, `위치만 기억했고 되살릴 수 없는 판 ${counts.unrecoverable}건`, '/ingest/sources')
  add('blocked-jobs', counts.blockedJobs, `막힌 작업 ${counts.blockedJobs}건(이 서버가 아직 처리하지 못하는 작업)`, '/ingest/sources')
  return lines
}

function nextActionOf(raw: number, readFailed: number, running: readonly RunningBatch[], now: number): { next: NextAction; after: string | null } {
  if (raw === 0 && running.length === 0) {
    return {
      next: { text: '첫 자료 던져 넣기', effectText: '폴더 하나만 넣어도 정리가 시작됩니다', effortText: '약 1분', goto: '/start' },
      after: null,
    }
  }
  const first = running[0]
  if (first !== undefined) {
    const eta = etaMinutesOf(first, now)
    return {
      next: {
        text: '받기와 읽어 내기가 끝날 때까지 기다리기',
        effectText: '끝나면 영수증과 읽기 결과가 채워집니다',
        effortText: eta > 0 ? `약 ${eta}분` : '남은 시간을 아직 모름',
        goto: '/ingest/drop',
      },
      after: '다른 수집 경로 연결하기',
    }
  }
  if (readFailed > 0) {
    return {
      next: {
        text: `읽기 실패 ${readFailed}건 살펴보기`,
        effectText: '암호·손상·지원하지 않는 형식을 가려 다시 넣을 수 있습니다',
        effortText: '약 3분',
        goto: '/organize/quarantine',
      },
      after: '다른 수집 경로 연결하기',
    }
  }
  return {
    next: { text: '다른 폴더나 저장소 넣기', effectText: '넣은 만큼 찾을 수 있는 자료가 늘어납니다', effortText: '약 1분', goto: '/ingest/sources' },
    after: null,
  }
}

export async function getHome(ctx: QueryContext, scope: Scope): Promise<views.HomeOverview> {
  const { db } = ctx
  const now = ctx.clock.now()
  const counts = await countItems(db, scope)
  const funnel = funnelOf(counts.total)
  const sources = await sourceLines(ctx, scope, counts)
  const running = await listRunningBatches(ctx, scope)
  const activity = await listActivity(ctx, scope, { limit: HOME_ACTIVITY_LINES })
  const action = nextActionOf(funnel.raw, funnel.readFailed, running, now)

  return {
    scene: mockScene(funnel.raw),
    moment: MOCK_MOMENT,
    now: dateTimeOf(now),
    funnel,
    raw: { total: funnel.raw, sourceCount: sources.length, sources },
    waiting: {
      total: funnel.pendingRead + funnel.pendingClassify + funnel.unclassified,
      pendingRead: funnel.pendingRead,
      pendingClassify: funnel.pendingClassify,
      unclassified: funnel.unclassified,
    },
    // 질문함과 데이터세트는 아직 없는 기능입니다.
    questions: { total: 0, mandatory: 0, itemCount: 0, items: [] },
    datasets: [],
    inDatasets: funnel.inDatasets,
    job: jobOf(running),
    activity: activity.rows,
    activityTotal: activity.total,
    attention: attentionLines(funnel.readFailed, await countAttention(db, scope)),
    nextAction: action.next,
    thenAction: action.after,
  }
}
