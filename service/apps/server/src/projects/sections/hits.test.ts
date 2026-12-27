/**
 * 적중률 — 지어낸 도서관 저장소 둘(TypeScript · 파이썬 · 자바 · C# · SQL)과 문서에서 나온 확실한 이음을 손으로 적은 답과 하나씩 맞춰 봅니다.
 * 하나라도 틀리거나 답에 없는 확실이 나오면 떨어집니다. 틀린 확실이 나오면 답을 고치지 말고 그 까닭의 등급을 내립니다.
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ProductProjectId } from '@ragdb/contract'
import { withProject } from '@ragdb/core'
import { createReceiveKit, type ReceiveKit } from '@ragdb/testkit'
import { buildApp } from '../../app.ts'
import { assembleServices, type Services } from '../../main.ts'
import { linksOfDoc } from './links.ts'
import { SURE_WHY } from './types.ts'

const CODE: Record<string, string> = {
  'loan-api/src/fee/late.ts': `import { holidays } from '../calendar/holidays.ts'

const DAILY = 100

export interface LateFeeRow {
  loanId: string
  overdueDays: number
}

/** calcLateFee 와 달리 휴관일을 뺍니다 */
export function countOverdueDays(from: Date, to: Date): number {
  return holidays(from, to)
}

export const calcLateFee = (days: number): number => {
  return days * DAILY
}
`,
  'loan-api/src/fee/waive.ts': `export async function waiveFee(loanId: string): Promise<void> {
  await calcLateFee(1)
}
export async function calcLateFeeAll(): Promise<void> {}
`,
  'loan-api/src/calendar/holidays.ts': `export function holidays(from: Date, to: Date): number {
  return 0
}
`,
  'loan-api/src/loans/LoanService.ts': `import { waiveFee } from '../fee/waive.ts'

export class LoanService {
  constructor(private readonly repo: LoanRepository) {}

  async renewLoan(id: string): Promise<void> {
    await this.repo.save(id)
  }

  async returnLoan(id: string): Promise<void> {
    await waiveFee(id)
  }
}

export interface LoanRepository {
  save(id: string): Promise<void>
}
`,
  'loan-api/src/loans/routes.ts': `import express from 'express'

const router = express.Router()

router.get('/api/loans', listLoans)
router.post('/api/loans/:id/renew', renew)
router.delete('/api/loans/:id', remove)

function listLoans(): void {}
`,
  'loan-api/src/holds/routes.ts': `import express from 'express'

const router = express.Router()

router.get('/api/holds', listHolds)
router.post('/api/holds', createHold)
`,
  'loan-api/src/holds/queue.ts': `export type HoldQueue = string[]

export function nextInQueue(queue: HoldQueue): string | undefined {
  return queue[0]
}
export function dropFromQueue(queue: HoldQueue, id: string): HoldQueue {
  return queue.filter((one) => one !== id)
}
`,
  'loan-api/db/schema.sql': `create table loan_history (
  loan_id text not null,
  returned_at timestamp
);
`,
  'loan-api/tests/late.test.ts': `export function makeLoan(): void {}
`,
  'loan-batch/jobs/overdue.py': `from datetime import date


class OverdueJob:
    def collect_overdue(self, today: date) -> list:
        return []

    def send_reminders(self, rows: list) -> None:
        pass


def run_overdue_job() -> None:
    OverdueJob().collect_overdue(date.today())
`,
  'loan-batch/jobs/fee_rules.py': `def late_fee_rule(days):
    return days * 100


def grace_period(grade):
    return 0
`,
  'loan-batch/app/api.py': `from fastapi import APIRouter

router = APIRouter(prefix="/api/reports")


@router.get("/overdue")
def overdue_report():
    return []
`,
  'loan-batch/legacy/src/main/java/library/ReservationController.java': `package library;

@RestController
@RequestMapping("/api/reservations")
public class ReservationController {
    @GetMapping("/{id}")
    public Reservation findReservation(@PathVariable String id) {
        return null;
    }

    @PostMapping
    public Reservation createReservation(@RequestBody Reservation body) {
        return null;
    }
}
`,
  'loan-batch/legacy/Shelf/ShelfMover.cs': `namespace Library.Shelf
{
    public class ShelfMover
    {
        public void MoveBook(string id)
        {
        }
    }
}
`,
  'loan-batch/src/fee/late.py': `def calc_late_fee(days):
    return days
`,
}

const DOCS: Record<string, string> = {
  'loan-api/README.md': `# loan-api

## 구조

- \`src/fee/late.ts\` 연체료
- \`src/loans/routes.ts\` 주소
- \`db/schema.sql\` 표
- [예약 줄](src/holds/queue.ts)

## 연체료

\`late.ts\` 의 \`calcLateFee\` 와 \`countOverdueDays()\` 를 씁니다. 한 줄의 꼴은 \`LateFeeRow\` 입니다. 면제는 \`waiveFee\` 입니다.

## 예약

\`src/holds/queue.ts\` 의 \`nextInQueue\` 로 다음 사람을 고르고 \`dropFromQueue(queue, id)\` 로 뺍니다. 줄은 \`HoldQueue\` 입니다.
`,
  'loan-api/docs/대출.md': `# 대출

## 연장과 반납

\`../src/loans/LoanService.ts\` 의 \`LoanService.renewLoan()\` 과 \`returnLoan\` 입니다. 저장은 \`LoanRepository\` 가 맡습니다.

## 주소

| 메서드 | 주소 |
|---|---|
| GET | /api/loans |
| POST | /api/loans/{id}/renew |
| DELETE | /api/loans/{id} |

예약은 GET /api/holds 와 POST /api/holds 입니다.

## 휴관일

\`src/calendar/holidays.ts\` 의 \`holidays()\` 가 셉니다. 기록은 \`schema.sql\` 의 \`loan_history\` 에 남습니다.

## 면제

\`src/fee/waive.ts\` 의 \`waiveFee\` 와 \`src/fee/late.ts\` 의 \`calcLateFee\` 를 함께 봅니다. 한꺼번에는 \`calcLateFeeAll\` 입니다.
`,
  'loan-batch/README.md': `# loan-batch

## 연체 모으기

\`jobs/overdue.py\` 의 \`OverdueJob\` 이 \`collect_overdue\` 로 모으고 \`send_reminders\` 로 알립니다. 시작은 \`run_overdue_job()\` 입니다.

## 규칙

\`fee_rules.py\` 의 \`late_fee_rule\` 과 \`grace_period\` 입니다. \`src/fee/late.ts\` 와 값이 같아야 합니다.

## 주소

GET /api/reports/overdue 와 GET /api/reservations/{id}, POST /api/reservations 가 있습니다. GET /api/loans 는 loan-api 의 것입니다.

## 옛 것

\`ReservationController.java\` 의 \`ReservationController\` 와 \`findReservation\`, \`createReservation\` 입니다. 서가는 \`legacy/Shelf/ShelfMover.cs\` 의 \`ShelfMover.MoveBook\` 이 옮깁니다.
`,
  'guides/업무-흐름.md': `# 업무 흐름

## 연체

\`loan-api/src/fee/late.ts\` 의 \`calcLateFee\` 와 \`loan-batch/src/fee/late.py\` 의 \`calc_late_fee\` 는 같은 값을 냅니다.

## 알림

\`overdue.py\` 의 \`send_reminders\` 가 보냅니다. 화면은 \`GET /api/loans\` 를 부릅니다.
`,
}

/** 손으로 맞춘 답: 문서 | 적힌 이름 → 저장소/경로:줄. `dropFromQueue(queue, id)` 처럼 빈칸이 든 코드 표시는 이름 뽑기(drift/mentions.ts)가 읽지 않아 없습니다 */
const ANSWERS = `
README | src/fee/late.ts → loan-api/src/fee/late.ts
README | src/loans/routes.ts → loan-api/src/loans/routes.ts
README | db/schema.sql → loan-api/db/schema.sql
README | ./src/holds/queue.ts → loan-api/src/holds/queue.ts
README | late.ts → loan-api/src/fee/late.ts
README | calcLateFee → loan-api/src/fee/late.ts:15
README | countOverdueDays → loan-api/src/fee/late.ts:11
README | LateFeeRow → loan-api/src/fee/late.ts:5
README | src/holds/queue.ts → loan-api/src/holds/queue.ts
README | nextInQueue → loan-api/src/holds/queue.ts:3
README | HoldQueue → loan-api/src/holds/queue.ts:1
대출 | ../src/loans/LoanService.ts → loan-api/src/loans/LoanService.ts
대출 | LoanService → loan-api/src/loans/LoanService.ts:3
대출 | renewLoan → loan-api/src/loans/LoanService.ts:6
대출 | returnLoan → loan-api/src/loans/LoanService.ts:10
대출 | LoanRepository → loan-api/src/loans/LoanService.ts:15
대출 | GET /api/loans → loan-api/src/loans/routes.ts:5
대출 | POST /api/loans/{id}/renew → loan-api/src/loans/routes.ts:6
대출 | DELETE /api/loans/{id} → loan-api/src/loans/routes.ts:7
대출 | GET /api/holds → loan-api/src/holds/routes.ts:5
대출 | POST /api/holds → loan-api/src/holds/routes.ts:6
대출 | src/calendar/holidays.ts → loan-api/src/calendar/holidays.ts
대출 | holidays → loan-api/src/calendar/holidays.ts:1
대출 | src/fee/waive.ts → loan-api/src/fee/waive.ts
대출 | waiveFee → loan-api/src/fee/waive.ts:1
대출 | src/fee/late.ts → loan-api/src/fee/late.ts
대출 | calcLateFee → loan-api/src/fee/late.ts:15
대출 | calcLateFeeAll → loan-api/src/fee/waive.ts:4
batch | jobs/overdue.py → loan-batch/jobs/overdue.py
batch | OverdueJob → loan-batch/jobs/overdue.py:4
batch | collect_overdue → loan-batch/jobs/overdue.py:5
batch | send_reminders → loan-batch/jobs/overdue.py:8
batch | run_overdue_job → loan-batch/jobs/overdue.py:12
batch | fee_rules.py → loan-batch/jobs/fee_rules.py
batch | late_fee_rule → loan-batch/jobs/fee_rules.py:1
batch | grace_period → loan-batch/jobs/fee_rules.py:5
batch | GET /api/reports/overdue → loan-batch/app/api.py:6
batch | GET /api/reservations/{id} → loan-batch/legacy/src/main/java/library/ReservationController.java:6
batch | POST /api/reservations → loan-batch/legacy/src/main/java/library/ReservationController.java:11
batch | ReservationController.java → loan-batch/legacy/src/main/java/library/ReservationController.java
batch | ReservationController → loan-batch/legacy/src/main/java/library/ReservationController.java:5
batch | findReservation → loan-batch/legacy/src/main/java/library/ReservationController.java:7
batch | createReservation → loan-batch/legacy/src/main/java/library/ReservationController.java:12
batch | legacy/Shelf/ShelfMover.cs → loan-batch/legacy/Shelf/ShelfMover.cs
batch | ShelfMover → loan-batch/legacy/Shelf/ShelfMover.cs:3
batch | MoveBook → loan-batch/legacy/Shelf/ShelfMover.cs:5
업무 | loan-api/src/fee/late.ts → loan-api/src/fee/late.ts
업무 | calcLateFee → loan-api/src/fee/late.ts:15
업무 | loan-batch/src/fee/late.py → loan-batch/src/fee/late.py
업무 | calc_late_fee → loan-batch/src/fee/late.py:1
업무 | overdue.py → loan-batch/jobs/overdue.py
업무 | send_reminders → loan-batch/jobs/overdue.py:8
업무 | GET /api/loans → loan-api/src/loans/routes.ts:5
`.trim().split('\n')

let kit: ReceiveKit<Services, Awaited<ReturnType<typeof buildApp>>>

beforeAll(async () => {
  kit = await createReceiveKit({ assemble: assembleServices, build: buildApp })
  kit.repo('loan-api')
  kit.repo('loan-batch')
  for (const [path, text] of [...Object.entries(CODE), ...Object.entries(DOCS)]) kit.put(path, text)
}, 120_000)

afterAll(async () => {
  await kit?.close()
})

it('확실한 이음이 손으로 맞춘 답과 하나도 다르지 않습니다', async () => {
  const api = await kit.addSource('loan-api')
  const batch = await kit.addSource('loan-batch')
  const guides = await kit.addSource('guides')
  const scope = withProject(kit.scope, (await kit.project('대출 관리', [api, batch, guides])) as ProductProjectId)
  const got: string[] = []
  const maybe: string[] = []
  for (const [label, path, source] of [['README', 'README.md', api], ['대출', 'docs/대출.md', api], ['batch', 'README.md', batch], ['업무', '업무-흐름.md', guides]] as const) {
    for (const section of await linksOfDoc({ store: kit.services.store, extractor: kit.services.extractor, clock: kit.clock }, scope, await kit.doc(path, source), { from: 1, to: 1000 })) {
      for (const link of section.links) (SURE_WHY.has(link.why) ? got : maybe).push(`${label} | ${link.name} → ${link.at.map((at) => `${at.repoLabel}/${at.path}${at.line === null ? '' : `:${at.line}`}`).join(' ')}`)
    }
  }
  expect(ANSWERS.length).toBeGreaterThanOrEqual(50)
  expect([...got].sort()).toEqual([...ANSWERS].sort())
  // 저장소 사이의 것, 같은 절에 확실한 파일이 없는 이름, 흔한 파일 이름(schema.sql)은 아마로 남습니다.
  expect(maybe.sort()).toEqual(['README | waiveFee → loan-api/src/fee/waive.ts:1', 'batch | GET /api/loans → loan-api/src/loans/routes.ts:5', 'batch | src/fee/late.ts → loan-api/src/fee/late.ts', '대출 | loan_history → loan-api/db/schema.sql:1', '대출 | schema.sql → loan-api/db/schema.sql'])
}, 120_000)
