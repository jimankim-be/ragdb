/**
 * '빠진 것'이 헛알림을 내지 않는지 — 지어낸 도서관 저장소를 언어마다 하나씩 실제로 받아(포트는 열지 않음) 일부러 뺀 것만 나오는지 봅니다.
 * 저장소마다 `빠짐`에 적은 것이 정답입니다. 나머지는 모두 문서 어딘가에 다른 꼴로 적혀 있습니다.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { v1 } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { createDrift } from '../drift/drift.ts'
import { assembleServices, type Services } from '../main.ts'
import { pathsIn, repoKey, reposIn } from './doc-text.ts'
import { createNamesMemo, envsRead, isCountedRoute, loadWorkspaceNames, tellableRepo } from './missing.ts'
import { remoteKeyOf } from './repo-links.ts'
import { sectionOf } from './section.ts'
import { projectOverview, projectRepoNames, projectRepos, projectTodo } from './space.ts'

describe('절 제목', () => {
  const text = ['---', 'title: 대출', '---', '# 대출 API', '', '첫 줄', '## `연장` [규칙](a.md) ##', '글', '```', '# 셸 주석', 'npm start', '```', '여기', '', '반납', '----', '글', '', '| a | b |', '|---|---|', '끝'].join('\n')
  it('그 줄보다 위의 가장 가까운 제목이고, 코드 울타리 · 머리말 · 표는 제목이 아닙니다', () => {
    expect([1, 2, 4, 6, 7, 8, 11, 13, 15, 17, 21].map((line) => sectionOf(text, line))).toEqual([null, null, '대출 API', '대출 API', '연장 규칙', '연장 규칙', '연장 규칙', '연장 규칙', '반납', '반납', '반납'])
    expect(sectionOf('글만 있습니다.\n둘째 줄', 2)).toBeNull()
    expect([...(sectionOf(`# ${'가'.repeat(300)}`, 1) as string)]).toHaveLength(120)
  })
})

describe('글에 적힌 것 뽑기', () => {
  it('주소: 호스트 · 변수 앞머리를 떼고, 한글 자리 이름도 자리로 보며, 파일의 자리는 보지 않습니다', () => {
    const keys = (text: string): string[] => pathsIn(text).map((parts) => parts.join('/'))
    expect(keys('curl https://api.library.example/v1/loans/17?x=1')).toEqual(['v1/loans/17'])
    expect(keys('curl {{baseUrl}}/loans/overdue, $API_URL/holds 와 localhost:8080/fees')).toEqual(['loans/overdue', 'holds', 'fees'])
    expect(keys('/loans/{대출번호}/extend 로, /members/:회원/loans 를 봅니다.')).toEqual(['loans/:/extend', 'members/:/loans'])
    expect(keys('src/loans/overdue.ts 와 ./loans/a, docs/loans 를 봅니다')).toEqual([])
    expect(keys('대출/반납')).toEqual([])
  })

  it('저장소 이름: 다른 이름의 일부는 세지 않고, 띄어 쓴 것은 비슷한 것으로만 봅니다', () => {
    const names = new Map(['loan-api', '대출관리'].map((name) => [name, repoKey(name)]))
    const see = (text: string): [boolean, boolean] => [reposIn(text, names).repos.has('loanapi'), reposIn(text, names).near.has('loanapi')]
    expect(see('loan-api를 봅니다')).toEqual([true, true])
    expect(see('team/loan-api.git')).toEqual([true, true])
    expect(see('Loan API 서버')).toEqual([false, true])
    expect(see('loan-api-v2 와 old-loan-api')).toEqual([false, true])
    expect(see('loan 의 api')).toEqual([false, false])
    expect([...reposIn('새 대출관리를 씁니다', names).repos]).toEqual(['대출관리'])
  })

  it('이름만으로 말할 수 없는 저장소와, 알릴 주소가 아닌 것', () => {
    expect(['notice-sender', 'loan-api', '대출관리'].map(tellableRepo)).toEqual([true, true, true])
    expect(['api', 'web-app', 'scheduler', 'loan', '대출', 'api-server', 'app2'].map(tellableRepo)).toEqual([false, false, false, false, false, false, false])
    expect(['/', '/health', '/api/v1/health', '/api/v1', '/actuator/info', '/favicon.ico', '/docs'].filter(isCountedRoute)).toEqual([])
    expect(['/loans', '/api/v1/loans/:', '/loans/health'].filter(isCountedRoute)).toHaveLength(3)
  })

  it('환경 변수: 정말 읽는 것만. 글자열에 넣은 상수와 설정 열쇠에서 지어낸 이름은 아닙니다', () => {
    expect([...envsRead('a.ts', 'const url = process.env.LOAN_DB_URL\nconst t = `${MAX_LOAN}`\n// process.env.OLD_KEY', ['loan_db_url', 'max_loan', 'old_key'])]).toEqual(['loan_db_url'])
    expect([...envsRead('application.yml', 'loan:\n  url: ${LOAN_DB_URL:x}\n  max-days: 3\n', ['loan_db_url', 'loan_max_days', 'loan_url'])]).toEqual(['loan_db_url'])
    expect([...envsRead('a.py', 'import os\nA = os.environ["LOAN_A"]\nB = os.environ.get("LOAN_B")\nC = os.getenv("LOAN_C")\n', ['loan_a', 'loan_b', 'loan_c'])]).toHaveLength(3)
    expect([...envsRead('S.java', 'String u = System.getenv("LOAN_U");', ['loan_u'])]).toEqual(['loan_u'])
    expect([...envsRead('m.go', 'os.Getenv("LOAN_G"); v, ok := os.LookupEnv("LOAN_H")', ['loan_g', 'loan_h'])]).toHaveLength(2)
    expect([...envsRead('config.py', 'class Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="LOAN_")\n    db_url: str\n', ['loan_db_url', 'loan_other'])]).toEqual(['loan_db_url'])
  })

  it('원격 주소는 적는 꼴이 달라도 같은 저장소면 같습니다', () => {
    const same = ['https://git.library.example/loans/loan-api.git', 'git@git.library.example:loans/loan-api.git', 'ssh://git@git.library.example:2222/loans/loan-api', 'https://git.library.example/Loans/loan-api/']
    expect(new Set(same.map(remoteKeyOf))).toEqual(new Set(['git.library.example/loans/loan-api']))
    expect(['D:/repos/loan-api', 'file:///repos/a/b', null].map(remoteKeyOf)).toEqual([null, null, null])
  })
})

// ───────────────────────────── 언어마다 하나씩 ─────────────────────────────

interface Case {
  name: string
  files: Record<string, string>
  /** 일부러 문서에 적지 않은 것 */
  apis: string[]
  envs: string[]
}

const CASES: Case[] = [
  {
    name: 'fastapi-loans',
    files: {
      'app/main.py': 'from fastapi import FastAPI\nfrom app.routers import loans, members\napp = FastAPI()\napp.include_router(loans.router, prefix="/api/v1")\napp.include_router(members.router, prefix="/api/v1")\n\n@app.get("/health")\ndef health():\n    return {}\n',
      'app/routers/loans.py':
        'from fastapi import APIRouter\nrouter = APIRouter(prefix="/loans", tags=["loans"])\n\n@router.get("")\ndef listing(): ...\n\n@router.post("")\ndef create(): ...\n\n@router.get("/overdue")\ndef overdue(): ...\n\n@router.get("/{loan_id}")\ndef show(loan_id): ...\n\n@router.post("/{loan_id}/extend")\ndef extend(loan_id): ...\n\n@router.post(\n    "/{loan_id}/return",\n    status_code=204,\n)\ndef give_back(loan_id): ...\n\n@router.delete("/{loan_id}/fees/{fee_id}")\ndef waive(loan_id, fee_id): ...\n',
      'app/routers/members.py': 'from fastapi import APIRouter\nrouter = APIRouter(prefix="/members")\n\n@router.get("/{member_id}")\ndef show(member_id): ...\n\n@router.get("/{member_id}/loans")\ndef loans(member_id): ...\n\n@router.get("/{member_id}/penalties")\ndef penalties(member_id): ...\n',
      'app/config.py': 'from pydantic_settings import BaseSettings, SettingsConfigDict\n\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="LOAN_")\n    db_url: str\n    max_days: int = 14\n    notice_key: str = ""\n',
      'tests/test_loans.py': 'def test_a(client):\n    client.get("/api/v1/loans/none")\n    app.get("/only-in-test")\n',
      'README.md': '# fastapi-loans\n\n설정은 `LOAN_DB_URL` 과 `LOAN_MAX_DAYS` 로 합니다.\n',
      'docs/api.md': '# 대출 API\n\n모든 주소 앞에 `/api/v1` 이 붙습니다.\n\n| 메서드 | 주소 | 설명 |\n|---|---|---|\n| GET | /loans | 목록 |\n| POST | /loans | 대출 |\n| GET | /loans/{대출번호} | 한 건 |\n| POST | /loans/{대출번호}/extend | 연장 |\n\n## 반납\n\ncurl -X POST https://api.library.example/api/v1/loans/17/return\n\n## 회원\n\n`GET /members/{id}` 와 `/members/{id}/loans` 를 씁니다.\n',
    },
    apis: ['GET /loans/overdue', 'DELETE /loans/{loan_id}/fees/{fee_id}', 'GET /members/{member_id}/penalties'],
    envs: ['LOAN_NOTICE_KEY'],
  },
  {
    name: 'spring-holds',
    files: {
      'src/main/java/ex/HoldController.java':
        'package ex;\n@RestController\n@RequestMapping("/api/holds")\npublic class HoldController {\n  @GetMapping\n  public List<Hold> list() { return null; }\n  @PostMapping\n  public void create() {}\n  @GetMapping("/{holdId}")\n  public Hold show(@PathVariable String holdId) { return null; }\n  @PostMapping("/{holdId}/cancel")\n  public void cancel() {}\n  @RequestMapping(value = "/export", method = RequestMethod.GET)\n  public void export() {}\n  @PutMapping("/{holdId}/priority")\n  public void priority() {}\n}\n',
      'src/main/java/ex/ShelfController.java': 'package ex;\n@RestController\n@RequestMapping(ApiPaths.SHELVES)\npublic class ShelfController {\n  @GetMapping("/{shelfId}/books")\n  public void books() {}\n}\n',
      'src/main/java/ex/ApiPaths.java': 'package ex;\npublic final class ApiPaths {\n  public static final String SHELVES = "/api/shelves";\n}\n',
      'src/main/java/ex/MemberClient.java': 'package ex;\n@FeignClient(name = "members")\npublic interface MemberClient {\n  @GetMapping("/internal/members/{id}")\n  Member find(String id);\n}\n',
      'src/main/java/ex/Env.java': 'package ex;\npublic class Env {\n  static final String TOKEN = System.getenv("HOLD_SMS_TOKEN");\n}\n',
      'src/main/resources/application.yml': 'server:\n  port: ${HOLD_PORT:8080}\nspring:\n  datasource:\n    url: ${HOLD_DB_URL}\nhold:\n  max-count: 5\n  notify:\n    sender: ${HOLD_SENDER_ID:library}\nmanagement:\n  endpoints:\n    web:\n      base-path: /actuator\n',
      'src/test/java/ex/HoldControllerTest.java': 'package ex;\nclass HoldControllerTest {\n  void a() { mvc.perform(get("/api/holds/none")); }\n}\n',
      'README.md': '# spring-holds\n\n예약을 다룹니다. `HOLD_DB_URL`, `HOLD_PORT` 가 있어야 뜹니다.\n',
      'docs/예약 API.md': '# 예약 API\n\n## 목록\n\nGET /api/holds\n\n## 만들기\n\nPOST /api/holds\n\n## 한 건\n\nGET /api/holds/{예약 번호}\n\n## 취소\n\n예전에는 DELETE 였고 지금은 POST /api/holds/{id}/cancel 입니다.\n\n## 서가\n\n`GET /api/shelves/{id}/books`\n',
    },
    apis: ['GET /api/holds/export', 'PUT /api/holds/{holdId}/priority'],
    // HOLD_SENDER_ID 는 놓칩니다: 이름 색인이 '${이름:기본값}' 꼴을 뽑지 않습니다. 헛알림은 아닙니다.
    envs: ['HOLD_SMS_TOKEN'],
  },
  {
    name: 'express-fees',
    files: {
      'package.json': '{ "name": "express-fees", "dependencies": { "express": "5.0.0" } }\n',
      'src/app.ts': "import express from 'express'\nimport { fees } from './routes/fees'\nimport { invoices } from './routes/invoices'\nconst app = express()\napp.use('/fees', fees)\napp.use('/invoices', invoices)\napp.get('/healthz', (_req, res) => res.send('ok'))\napp.get('*', (_req, res) => res.sendStatus(404))\napp.listen(process.env.PORT)\n",
      'src/routes/fees.ts': "import { Router } from 'express'\nexport const fees = Router()\nfees.get('/', list)\nconst router = fees\nrouter.get('/:id', show)\nrouter.post('/:id/pay', pay)\nrouter.post('/:id/refund', refund)\nrouter.route('/rates').get(rates).put(setRates)\nrouter.get('/unpaid-report', report)\n",
      'src/routes/invoices.ts': "import { Router } from 'express'\nconst router = Router()\nrouter.get('/:id/pdf', pdf)\nrouter.post('/bulk-issue', bulk)\nexport const invoices = router\n",
      'src/config.ts': "export const MAX_RETRY = 3\nexport const label = `재시도 ${MAX_RETRY} · ${FEE_UNIT}`\nexport const config = {\n  db: process.env.FEE_DB_URL,\n  webhook: process.env['FEE_WEBHOOK_URL'],\n  trace: process.env.FEE_TRACE_LEVEL ?? 'info',\n}\n",
      'src/mocks/server.ts': "import express from 'express'\nconst app = express()\napp.get('/mock-only', (_req, res) => res.json({}))\n",
      '.env.example': 'FEE_DB_URL=postgres://localhost/fees\nFEE_WEBHOOK_URL=\n',
      'scripts/run.sh': '#!/bin/bash\nOUT_DIR=./out\necho "${OUT_DIR} ${FEE_SCRIPT_ONLY}"\n',
      'README.md': '# express-fees\n\n연체료 서버입니다. `FEE_DB_URL` 을 정하고 켭니다.\n\n```bash\ncurl $BASE_URL/fees/12\ncurl -X POST $BASE_URL/fees/12/pay\n```\n\n- 환불: `POST /fees/:id/refund`\n- 요율: `/fees/rates`\n- 명세서: /invoices/{id}/pdf\n',
    },
    apis: ['GET /unpaid-report', 'POST /bulk-issue'],
    envs: ['FEE_TRACE_LEVEL'],
  },
  {
    name: 'go-notices',
    files: {
      'go.mod': 'module library.example/go-notices\n\ngo 1.23\n',
      'main.go':
        'package main\n\nimport "github.com/gin-gonic/gin"\n\nfunc main() {\n\tr := gin.Default()\n\tv1 := r.Group("/api/v1")\n\tv1.GET("/notices", list)\n\tv1.POST("/notices", create)\n\tv1.GET("/notices/:id", show)\n\tv1.POST("/notices/:id/resend", resend)\n\tv1.GET("/templates", templates)\n\tv1.DELETE("/templates/:name", drop)\n\tr.GET("/metrics", metrics)\n\tr.Run(":" + os.Getenv("NOTICE_PORT"))\n}\n',
      'mail.go': 'package main\n\nimport "os"\n\nvar from = os.Getenv("NOTICE_FROM")\n\nfunc host() string {\n\tif v, ok := os.LookupEnv("NOTICE_SMTP_HOST"); ok {\n\t\treturn v\n\t}\n\treturn ""\n}\n',
      'openapi.yaml': 'openapi: 3.0.0\ninfo:\n  title: 알림\npaths:\n  /api/v1/notices:\n    get: {}\n    post: {}\n  /api/v1/notices/{id}:\n    get: {}\n',
      'docs/guide.md': '# 알림 보내기\n\n다시 보내려면 `/notices/{id}/resend` 를 부릅니다. 틀은 https://notice.library.example/api/v1/templates 에서 봅니다.\n\n`NOTICE_PORT`, `NOTICE_FROM` 을 정합니다. SMTP 는 `NOTICE_SMTP_*` 로 정합니다.\n',
    },
    apis: ['DELETE /templates/:name'],
    envs: [],
  },
  {
    // 문서가 모두 코드와 맞고 꼴만 제각각: 하나도 나오면 안 됩니다.
    name: 'nest-rooms',
    files: {
      'src/rooms.controller.ts': "import { Controller, Get, Post, Patch } from '@nestjs/common'\n@Controller('rooms')\nexport class RoomsController {\n  @Get()\n  list() {}\n  @Get(':id')\n  show() {}\n  @Post(':id/reservations')\n  reserve() {}\n  @Patch(':id/reservations/:reservationId')\n  change() {}\n}\n",
      'src/main.ts': "app.setGlobalPrefix('/api')\nawait app.listen(process.env.ROOM_PORT ?? 3000)\n",
      'src/api/client.ts': "export const load = () => api.get('/partners/list', { params: {} })\nexport const save = () => fetch('/api/partners/save')\n",
      'README.md': '# nest-rooms\n\n기본 주소: https://room.library.example/api/rooms\n\n- (GET) /rooms/1\n- 예약: rooms/{id}/reservations\n- 예약 변경 (deprecated 예정): PATCH /rooms/{id}/reservations/{rid}\n\n포트는 ROOM_PORT 로 정합니다.\n',
    },
    apis: [],
    envs: [],
  },
  {
    // 문서가 주소를 하나도 적지 않음: 주소마다가 아니라 한 줄
    name: 'flask-reports',
    files: {
      'app.py': 'from flask import Flask, Blueprint\nimport os\nbp = Blueprint("reports", __name__, url_prefix="/reports")\n\n@bp.route("/daily")\ndef daily(): ...\n\n@bp.route("/weekly")\ndef weekly(): ...\n\n@bp.route("/monthly", methods=["GET", "POST"])\ndef monthly(): ...\n\n@bp.route("/yearly")\ndef yearly(): ...\n\n@bp.route("/<int:report_id>/file")\ndef file(report_id): ...\n\nKEY = os.environ["REPORT_KEY"]\n',
      'README.md': '# flask-reports\n\n날마다 · 주마다 · 달마다 보고서를 만듭니다. 오류는 `REPORT_NOT_FOUND` 로 냅니다.\n',
    },
    apis: ['none:5'],
    envs: [],
  },
]

/** 규칙을 고친 뒤에 새로 지은 것: 규칙이 앞의 여섯에만 맞춰지지 않았는지 봅니다 */
const MORE: Case[] = [
  {
    name: 'django-members',
    files: {
      'members/urls.py': "from django.urls import path, include\nurlpatterns = [\n    path('members/', views.listing),\n    path('members/<int:pk>/', views.show),\n    path('members/<int:pk>/cards/', views.cards),\n    path('members/<int:pk>/block/', views.block),\n    path('admin/', admin.site.urls),\n    path('reports/', include('reports.urls')),\n]\n",
      'settings.py': "import os\nSECRET = os.environ['MEMBER_SIGN_KEY']\nREGION = os.environ.get('MEMBER_REGION', 'kr')\nHOME = os.environ['HOME']\n",
      'docker-compose.yml': 'services:\n  web:\n    environment:\n      - MEMBER_REGION=kr\n      - MEMBER_DB_HOST=db\n',
      'db.py': "import os\nHOST = os.getenv('MEMBER_DB_HOST')\nPOOL = os.getenv('MEMBER_DB_POOL')\n",
      'README.md': '# 회원\n\n`MEMBER_SIGN_KEY` 가 필요합니다. 관리 화면은 `/admin/*` 아래입니다.\n\n## 주소\n\n* 회원 목록 — GET /members/\n* 회원 한 명 — GET /members/123/\n* 카드 — `GET /members/{회원 ID}/cards`\n',
    },
    apis: ['/members/<int:pk>/block/'],
    envs: ['MEMBER_DB_POOL'],
  },
  {
    name: 'aspnet-books',
    files: {
      'Controllers/BooksController.cs': '[ApiController]\n[Route("api/[controller]")]\npublic class BooksController : ControllerBase\n{\n    [HttpGet]\n    public IActionResult List() => Ok();\n    [HttpGet("{id:int}")]\n    public IActionResult Show(int id) => Ok();\n    [HttpPost("{id}/copies")]\n    public IActionResult AddCopy(int id) => Ok();\n    [HttpDelete("{id}/copies/{copyId}")]\n    public IActionResult Drop(int id, int copyId) => Ok();\n}\n',
      'docs/책.md': '# 책 API\n\n아래 주소는 모두 `/api/books` 뒤에 붙습니다.\n\n| 주소 | 하는 일 |\n|---|---|\n| `/{id}` | 한 권 |\n| `/{id}/copies` | 한 부 더하기 |\n',
    },
    apis: ['DELETE /api/Books/{id}/copies/{copyId}'],
    envs: [],
  },
  {
    name: 'gomux-seats',
    files: {
      'cmd/server/main.go': 'package main\n\nimport "net/http"\n\nfunc main() {\n\tmux := http.NewServeMux()\n\tmux.HandleFunc("GET /seats", list)\n\tmux.HandleFunc("GET /seats/{id}", show)\n\tmux.HandleFunc("POST /seats/{id}/hold", hold)\n\tmux.HandleFunc("POST /seats/{id}/release", release)\n\tmux.HandleFunc("GET /readyz", ready)\n\thttp.ListenAndServe(os.Getenv("SEAT_ADDR"), mux)\n}\n',
      'deploy/k8s/app.yaml': 'kind: Deployment\nspec:\n  env:\n    - name: SEAT_ADDR\n      value: ":8080"\n',
      'README.txt': '좌석 서버\n\n주소\n  GET  /seats\n  GET  /seats/:id\n  POST /seats/:id/hold    잡기\n\n풀기는 release 주소를 부릅니다.\n',
    },
    apis: ['POST /seats/{id}/release'],
    envs: [],
  },
  {
    name: 'next-events',
    files: {
      'app/api/events/route.ts': 'export async function GET() {}\nexport async function POST() {}\n',
      'app/api/events/[id]/route.ts': 'export async function GET() {}\n',
      'app/api/events/[id]/seats/route.ts': 'export async function GET() {}\n',
      'app/api/internal/reindex/route.ts': 'export async function POST() {}\n',
      'lib/env.ts': 'export const site = process.env.NEXT_PUBLIC_EVENT_SITE\nexport const mode = process.env.NODE_ENV\nexport const key = process.env.EVENT_MAIL_KEY!\n',
      'README.md': '# next-events\n\n행사 화면입니다. 배포할 때 NEXT_PUBLIC_EVENT_SITE 를 넣습니다.\n\n```http\nGET /api/events HTTP/1.1\n\nGET /api/events/42 HTTP/1.1\n```\n\n자리는 [`/api/events/:id/seats`](#자리)에서 봅니다.\n',
    },
    apis: ['POST /api/internal/reindex'],
    envs: ['EVENT_MAIL_KEY'],
  },
  {
    name: 'fastify-lockers',
    files: {
      'src/server.ts': "import fastify from 'fastify'\nconst app = fastify()\napp.register(lockers, { prefix: '/v2/lockers' })\napp.route({ method: 'GET', url: '/v2/status-page', handler: page })\n",
      'src/lockers.ts': "import type { FastifyInstance } from 'fastify'\nexport async function lockers(fastify: FastifyInstance) {\n  fastify.get('/', list)\n  fastify.get('/:lockerId', show)\n  fastify.post('/:lockerId/open', open)\n  fastify.get('/usage-by-floor', { schema }, usage)\n}\n",
      'docs/운영.md': '# 사물함\n\n```\nhttp POST :3000/v2/lockers/12/open\nhttp :3000/v2/lockers/12\n```\n\n층별 쓰임은 v2/lockers/usage-by-floor, 상태는 `/v2/status-page` 입니다.\n',
    },
    apis: [],
    envs: [],
  },
]
/** 규칙을 다 정한 뒤에 처음 견준 것(문서를 더 어수선하게) */
const LAST: Case[] = [
  {
    name: 'fastapi-returns',
    files: {
      'main.py': 'from fastapi import FastAPI, APIRouter\nimport os\napp = FastAPI(root_path="/svc")\nrouter = APIRouter()\n\n@router.get("/returns/{return_id}")\nasync def show(return_id: int): ...\n\n@router.patch("/returns/{return_id}/condition")\nasync def condition(return_id: int): ...\n\n@router.get("/returns/{return_id}/photos/{photo_id}.jpg")\nasync def photo(return_id: int, photo_id: int): ...\n\n@router.post("/returns/scan-batch")\nasync def scan(): ...\n\n@router.websocket("/returns/live")\nasync def live(ws): ...\n\napp.include_router(router, prefix=os.getenv("RETURN_PREFIX", "/api"))\nBUCKET = os.environ["RETURN_BUCKET"]\nLIMIT = int(os.getenv("RETURN_LIMIT", "5"))\n',
      'README.md': '# 반납\n\n1. 한 건: `curl -s "$HOST/svc/api/returns/31" | jq .`\n2. 상태 고치기: **PATCH** `/returns/{id}/condition`\n3. 사진: /returns/31/photos/2.jpg\n\n환경: RETURN_PREFIX (앞머리), RETURN_BUCKET=사진을 두는 곳\n',
    },
    apis: ['POST /returns/scan-batch'],
    envs: ['RETURN_LIMIT'],
  },
  {
    name: 'spring-catalog',
    files: {
      'src/main/java/ex/BookApi.java': 'package ex;\n@RequestMapping(path = "/v1/books", produces = "application/json")\npublic interface BookApi {\n  @GetMapping(params = "q")\n  List<Book> search(@RequestParam String q);\n  @GetMapping(path = "/{isbn}")\n  Book one(@PathVariable String isbn);\n  @PostMapping(path = {"/import", "/bulk-import"})\n  void imports();\n  @DeleteMapping("/{isbn}")\n  void drop(@PathVariable String isbn);\n}\n',
      'src/main/java/ex/BookController.java': 'package ex;\n@RestController\npublic class BookController implements BookApi {\n  @Value("${CATALOG_INDEX_URL}")\n  String url;\n}\n',
      'src/main/resources/application.properties': 'spring.datasource.url=${CATALOG_DB_URL}\ncatalog.index.url=${CATALOG_INDEX_URL}\n',
      'docs/목록 서비스.adoc': '= 목록 서비스\n\n== 찾기\n\n`GET /v1/books?q=\ub3c4\uc11c`\n\n== 한 권\n\n책 하나는 /v1/books/{isbn} 으로 봅니다(GET, DELETE).\n\n== 설정\n\nCATALOG_DB_URL:: 장부\n',
      'README.md': '# spring-catalog\n\n목록 서비스입니다. 한꺼번에 넣기는 `/v1/books/import` 입니다.\n찾기: `/v1/books?q=`, 한 권: `/v1/books/{isbn}`. 설정은 `CATALOG_DB_URL` 입니다.\n',
    },
    // 같은 일을 하는 다른 주소입니다. 문서에는 정말로 없으므로 빠진 것으로 셉니다.
    apis: ['POST /v1/books/bulk-import'],
    envs: ['CATALOG_INDEX_URL'],
  },
  {
    name: 'express-stamps',
    files: {
      'server.js': "const express = require('express')\nconst app = express()\nconst BASE = '/stamps'\napp.get(`${BASE}/today`, today)\napp.get(BASE + '/history', history)\napp.post('/stamps/:cardNo/add', add)\napp.get('/stamps/:cardNo/history.csv', csv)\napp.post('/stamps/reset-all', reset)\napp.use('/files', express.static('public'))\nconst { STAMP_SALT } = process.env\nconst ttl = process.env.STAMP_TTL || 60\n",
      'package.json': '{ "name": "express-stamps" }\n',
      'docs/usage.md': '# Stamps\n\n- Today: `GET /stamps/today`\n- Add one: `POST /stamps/{card number}/add`\n- CSV: [download](https://stamp.library.example/stamps/1234/history.csv)\n\nSet `STAMP_SALT`, `STAMP_TTL`.\n',
    },
    apis: ['POST /stamps/reset-all'],
    envs: [],
  },
  {
    name: 'go-reading-rooms',
    files: {
      'api/router.go': 'package api\n\nfunc Routes() http.Handler {\n\tr := chi.NewRouter()\n\tr.Route("/rooms", func(r chi.Router) {\n\t\tr.Get("/", list)\n\t\tr.Route("/{roomID}", func(r chi.Router) {\n\t\t\tr.Get("/", show)\n\t\t\tr.Put("/capacity", capacity)\n\t\t\tr.Post("/close-early", closeEarly)\n\t\t})\n\t})\n\te := echo.New()\n\te.GET("/rooms/calendar", calendar)\n\treturn r\n}\n',
      'config.go': 'package main\n\nvar cfg = os.Getenv("ROOMS_DSN")\nvar tz = os.Getenv("ROOMS_HOLIDAY_FILE")\n',
      'README.md': '# go-reading-rooms\n\n열람실.\n\n    GET /rooms\n    GET /rooms/:roomID\n    PUT /rooms/:roomID/capacity\n\n달력은 `rooms/calendar` 입니다. DB 는 `ROOMS_DSN`.\n',
    },
    apis: ['POST /close-early'],
    envs: ['ROOMS_HOLIDAY_FILE'],
  },
]
CASES.push(...MORE, ...LAST)

let temp: TempHome
let work: TempDir
let services: Services
let app: FastifyInstance
const projects = new Map<string, string>()

function put(rel: string, text: string): void {
  const path = join(work.path, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function repo(rel: string, remote?: string): void {
  put(`${rel}/.git/HEAD`, 'ref: refs/heads/main\n')
  put(`${rel}/.git/config`, `[core]\n\trepositoryformatversion = 0\n${remote === undefined ? '' : `[remote "origin"]\n\turl = ${remote}\n`}`)
  mkdirSync(join(work.path, rel, '.git/objects'), { recursive: true })
  mkdirSync(join(work.path, rel, '.git/refs/heads'), { recursive: true })
}

async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
  const response = await app.inject({ method, url, ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) } : {}) })
  expect([url, response.statusCode < 300 ? 'ok' : response.body.slice(0, 300)]).toEqual([url, 'ok'])
  return response.json() as T
}

async function idle(): Promise<void> {
  for (const begun = Date.now(); ; ) {
    if ((await services.store.db.selectFrom('job').select('id').where('status', 'in', ['queued', 'leased']).limit(1).execute()).length === 0) return
    if (Date.now() - begun > 60_000) throw new Error('뒤의 일이 끝나지 않았습니다')
    await sleep(40)
  }
}

async function settle(): Promise<void> {
  await idle()
  for (let round = 0; round < 50; round += 1) if ((await call<v1.DriftSyncResponse>('POST', '/api/v1/drift/sync', {})).pending === 0) return
  throw new Error('견주기가 끝나지 않았습니다')
}

const REMOTES: Record<string, string> = { 'fastapi-loans': 'https://git.library.example/circulation/fastapi-loans.git', 'spring-holds': 'git@git.library.example:circulation/spring-holds.git' }
const repoIds = new Map<string, string>()

beforeAll(async () => {
  temp = await createTempHome('ragdb-missing-')
  work = createTempDir('ragdb-missing-work-')
  for (const one of CASES) {
    repo(`repos/${one.name}`, REMOTES[one.name])
    for (const [path, text] of Object.entries(one.files)) put(`repos/${one.name}/${path}`, text)
  }
  // 문서가 없는 저장소 둘: 하나는 회의 메모가 이름을 적었습니다.
  repo('repos/notice-sender')
  put('repos/notice-sender/main.go', 'package main\n\nfunc sendAll() {}\n')
  put('repos/notice-sender/LICENSE', 'MIT\n')
  repo('repos/shelf-counter')
  put('repos/shelf-counter/count.go', 'package main\n\nfunc countShelf() {}\n')
  put('memo/9월 회의록.md', '# 9월 회의록\n\nshelf-counter 를 새벽에 돌리기로 했다.\n')
  put('memo/안내.md', '# 안내\n\n이용 시간을 적은 글입니다.\n')
  // README 가 비밀 의심이라 글을 내주지 않는 저장소
  repo('repos/token-keeper')
  put('repos/token-keeper/keep.go', 'package main\n\nfunc keepToken() {}\n')
  put('repos/token-keeper/README.md', '# 보관\n\naws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\nAKIAIOSFODNN7EXAMPLE\n')
  // 같은 저장소의 옛 벌
  repo('old/fastapi-loans', 'git@git.library.example:circulation/fastapi-loans.git')
  put('old/fastapi-loans/app.py', 'from fastapi import FastAPI\napp = FastAPI()\n\n@app.get("/loans/very-old")\ndef old(): ...\n')

  services = await assembleServices({ env: temp.env, init: true })
  app = await buildApp(services)
  await app.ready()
  const source = await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: work.path })
  await call('POST', `/api/v1/sources/${source.sourceId}/receive`, {})
  await idle()
  for (const row of await services.store.db.selectFrom('git_repo').select(['id', 'rel_root']).execute()) repoIds.set(row.rel_root, row.id)
  for (const one of CASES) {
    const made = await call<v1.ProjectRow>('POST', '/api/v1/projects', { name: `일감 ${CASES.indexOf(one) + 1}` })
    projects.set(one.name, made.id)
    await call('POST', `/api/v1/projects/${made.id}/items`, { action: 'link', repoId: repoIds.get(`repos/${one.name}`) })
  }
  const bundle = await call<v1.ProjectRow>('POST', '/api/v1/projects', { name: '알림 모음' })
  projects.set('모음', bundle.id)
  const memos = await services.store.db.selectFrom('item').select('id').where('display_path', 'like', 'memo/%').execute()
  for (const name of ['notice-sender', 'shelf-counter', 'token-keeper']) await call('POST', `/api/v1/projects/${bundle.id}/items`, { action: 'link', repoId: repoIds.get(`repos/${name}`) })
  await call('POST', `/api/v1/projects/${bundle.id}/items`, { action: 'link', itemIds: memos.map((row) => row.id) })
}, 180_000)

afterAll(async () => {
  await app?.close()
  await services?.close()
  work?.cleanup()
  await temp?.cleanup()
})

const overview = (id: string): Promise<v1.ProjectOverviewResponse> => call('GET', `/api/v1/projects/${id}/overview`)
const missing = (id: string, kind: string): Promise<v1.ProjectMissingResponse> => call('GET', `/api/v1/projects/${id}/missing?kind=${kind}`)

describe('지어낸 저장소 열다섯', () => {
  it('견주기가 남아 있는 동안은 빠진 것을 말하지 않습니다', async () => {
    const id = projects.get('fastapi-loans') as string
    await idle()
    await services.store.write((trx) => trx.deleteFrom('drift_scan').execute())
    const view = await overview(id)
    expect(view.drift.pending).toBeGreaterThan(0)
    expect([view.missing, view.checkedAt]).toEqual([{ state: 'pending', total: 0, rows: [] }, null])
    expect(await missing(id, 'apis')).toMatchObject({ state: 'pending', total: 0, rows: [] })
    const names = await call<v1.ProjectRepoNamesResponse>('GET', `/api/v1/projects/${id}/repos/${repoIds.get('repos/fastapi-loans')}/names`)
    expect(names).toMatchObject({ state: 'pending', apis: { missing: 0, inDocs: 0 } })
    expect(names.apis.total).toBeGreaterThan(0)
    expect((await call<v1.ProjectReposResponse>('GET', `/api/v1/projects/${id}/repos`)).pending).toBe(true)
    await settle()
  }, 60_000)

  it.each(CASES)('$name: 일부러 뺀 것만 나옵니다', async ({ name, apis, envs }) => {
    await settle()
    const id = projects.get(name) as string
    const foundApis = await missing(id, 'apis')
    const foundEnvs = await missing(id, 'envs')
    const view = await overview(id)
    if (process.env.MISSING_LOG !== undefined) console.log(name, (await call<v1.ProjectReposResponse>('GET', `/api/v1/projects/${id}/repos`)).repos[0]?.apis, (await call<v1.ProjectRepoNamesResponse>('GET', `/api/v1/projects/${id}/repos/${repoIds.get(`repos/${name}`)}/names`)).envs.total, foundApis.rows.map((row) => row.name), foundEnvs.rows.map((row) => row.name))
    const none = apis[0]?.startsWith('none:') === true ? Number(apis[0].slice(5)) : null
    if (none === null) expect(foundApis.rows.map((row) => row.name).sort()).toEqual([...apis].sort())
    expect(foundEnvs.rows.map((row) => row.name).sort()).toEqual([...envs].sort())
    // 한눈에의 수 · 목록 · 저장소 한 장이 같습니다.
    const sheet = await call<v1.ProjectRepoNamesResponse>('GET', `/api/v1/projects/${id}/repos/${repoIds.get(`repos/${name}`)}/names`)
    const countOf = (kinds: string[]): number => view.missing?.rows.find((row) => kinds.includes(row.kind))?.count ?? 0
    expect([countOf(['apis', 'apis-none']), foundApis.total, sheet.apis.missing]).toEqual(Array.from({ length: 3 }, () => none ?? apis.length))
    expect([countOf(['envs']), foundEnvs.total, sheet.envs.missing]).toEqual(Array.from({ length: 3 }, () => envs.length))
    expect(view.missing?.rows.some((row) => row.kind === 'apis-none')).toBe(none !== null)
    expect(view.missing?.rows.filter((row) => row.kind === 'repo')).toEqual([])
    // 저장소 표의 주소 수와 한 장의 주소 수가 같습니다.
    const [row] = (await call<v1.ProjectReposResponse>('GET', `/api/v1/projects/${id}/repos`)).repos
    expect(row?.apis).toBe(sheet.apis.total)
    expect(view.checkedAt).not.toBeNull()
    expect(view.receivedAt).not.toBeNull()
  }, 60_000)
})

describe('저장소 — 말하는 문서 · 다른 벌 · 같은 그룹', () => {
  it('문서가 없고 이름도 어디에 없는 저장소만 알립니다. 회의 메모가 이름을 적은 것과, 글을 내주지 않는 README 가 있는 것은 아닙니다', async () => {
    const id = projects.get('모음') as string
    const view = await overview(id)
    expect(view.missing).toEqual({ state: 'ready', total: 1, rows: [{ kind: 'repo', count: 1, name: 'notice-sender', repoId: repoIds.get('repos/notice-sender') }] })
    expect((await missing(id, 'repos')).rows).toEqual([{ name: 'notice-sender', repoId: repoIds.get('repos/notice-sender'), repoLabel: 'notice-sender', itemId: null, path: null, line: null }])
    const repos = (await call<v1.ProjectReposResponse>('GET', `/api/v1/projects/${id}/repos`)).repos
    expect(Object.fromEntries(repos.map((row) => [row.name, row.docs]))).toEqual({ 'notice-sender': 0, 'shelf-counter': 1, 'token-keeper': 0 })
    expect(JSON.stringify([view, repos])).not.toMatch(/AKIA|wJalr|보관/)
  })

  it('원격이 같은 다른 벌은 copies 로, 그룹이 같은 이어지지 않은 저장소는 siblings 로 냅니다. 안의 파일 이름은 내지 않습니다', async () => {
    const id = projects.get('fastapi-loans') as string
    const view = await call<v1.ProjectReposResponse>('GET', `/api/v1/projects/${id}/repos`)
    expect(view.pending).toBe(false)
    expect(view.repos[0]).toMatchObject({ docs: 2, source: { scope: 'repos/fastapi-loans' }, copies: [{ id: repoIds.get('old/fastapi-loans'), label: 'old/fastapi-loans', linked: false }] })
    expect(view.siblings).toEqual({ total: 1, rows: [{ id: repoIds.get('repos/spring-holds'), label: 'spring-holds', location: expect.stringMatching(/repos\/spring-holds$/), group: 'circulation', lastCommitAt: null, files: Object.keys(CASES[1]?.files ?? {}).length }] })
    expect(JSON.stringify(view)).not.toMatch(/HoldController|HOLD_|very-old|예약/)
    // 원격이 없으면 그룹도 다른 벌도 없습니다.
    const alone = await call<v1.ProjectReposResponse>('GET', `/api/v1/projects/${projects.get('express-fees')}/repos`)
    expect([alone.siblings, alone.repos[0]?.copies]).toEqual([{ total: 0, rows: [] }, []])
  })

  it('이 프로젝트에 이어지지 않은 저장소의 한 장은 404 이고, 이름을 싣지 않습니다', async () => {
    const response = await app.inject({ method: 'GET', url: `/api/v1/projects/${projects.get('fastapi-loans')}/repos/${repoIds.get('repos/spring-holds')}/names` })
    expect(response.statusCode).toBe(404)
    expect(response.body).not.toMatch(/holds/)
    expect((await app.inject({ method: 'GET', url: `/api/v1/projects/${projects.get('fastapi-loans')}/missing?kind=x` })).statusCode).toBe(400)
  })

  it('다른 프로젝트의 문서에 적혀 있어도 이 프로젝트에서는 빠진 것이고, 문서를 이으면 사라집니다. 문서가 비밀 의심이 되면 다시 나옵니다', async () => {
    const id = projects.get('fastapi-loans') as string
    put('memo/연체 안내.md', '# 연체\n\n연체 목록은 `GET /api/v1/loans/overdue` 입니다.\n')
    const source = (await services.store.db.selectFrom('source').select('id').executeTakeFirstOrThrow()).id
    await call('POST', `/api/v1/sources/${source}/receive`, {})
    await settle()
    const names = async (): Promise<string[]> => (await missing(id, 'apis')).rows.map((row) => row.name)
    expect(await names()).toContain('GET /loans/overdue')
    const doc = await services.store.db.selectFrom('item').select('id').where('display_path', '=', 'memo/연체 안내.md').executeTakeFirstOrThrow()
    await call('POST', `/api/v1/projects/${id}/items`, { action: 'link', itemIds: [doc.id] })
    await settle()
    expect(await names()).not.toContain('GET /loans/overdue')
    await services.store.write((trx) => trx.updateTable('item').set({ secret_suspect: 1 }).where('id', '=', doc.id).execute())
    expect(await names()).toContain('GET /loans/overdue')
    // 코드가 비밀 의심이 되면 그 파일의 주소도 나오지 않습니다.
    await services.store.write((trx) => trx.updateTable('item').set({ secret_suspect: 1 }).where('display_path', 'like', '%routers/loans.py').execute())
    expect(await names()).toEqual(['GET /members/{member_id}/penalties'])
    await services.store.write((trx) => trx.updateTable('item').set({ secret_suspect: 0 }).where('display_path', 'like', '%routers/loans.py').execute())
  }, 60_000)

  it('옛 벌을 함께 이어도 옛 벌의 주소는 빠진 것으로 세지 않습니다', async () => {
    const id = projects.get('fastapi-loans') as string
    // 커밋이 없는 저장소라 마지막 커밋 때를 장부에 적습니다.
    await services.store.write((trx) => trx.updateTable('git_repo').set({ last_commit_at: 1000 }).where('rel_root', '=', 'old/fastapi-loans').execute())
    await services.store.write((trx) => trx.updateTable('git_repo').set({ last_commit_at: 2000 }).where('rel_root', '=', 'repos/fastapi-loans').execute())
    await call('POST', `/api/v1/projects/${id}/items`, { action: 'link', repoId: repoIds.get('old/fastapi-loans') })
    await settle()
    const found = await missing(id, 'apis')
    expect(found.rows.length).toBeGreaterThan(0)
    expect(found.rows.map((row) => row.name)).not.toContain('GET /loans/very-old')
    const old = await call<v1.ProjectRepoNamesResponse>('GET', `/api/v1/projects/${id}/repos/${repoIds.get('old/fastapi-loans')}/names`)
    expect(old.apis).toMatchObject({ total: 1, missing: 0, rows: [{ name: 'GET /loans/very-old', inDocs: 'unsure' }] })
  }, 60_000)
})

describe('한눈에의 나머지와 홈', () => {
  it('마지막으로 읽어 간 때는 이 프로젝트만 붙인 기록만 봅니다', async () => {
    const id = projects.get('spring-holds') as string
    expect((await overview(id)).lastRead).toBeNull()
    const scope = (await services.auth.resolve()) as { status: 'ok'; value: { workspaceId: string; memberId: string } }
    const log = (n: number, at: number, over: Record<string, unknown>): unknown => ({ id: `egr_${n}`, workspace_id: scope.value.workspaceId, at, channel: 'mcp', destination: 'x', action: 'read_item', outcome: 'sent', reason: null, summary: 's', item_count: 0, item_ids_json: '[]', chars: 1, request_json: `{"projectId":"${id}","itemId":"i"}`, decided_by: 'rule', member_id: null, tokens_est: null, tokens_in: null, tokens_out: null, ...over })
    await services.store.write((trx) =>
      trx
        .insertInto('egress_log')
        .values([log(1, 1000, {}), log(2, 5000, { outcome: 'refused' }), log(3, 6000, { request_json: `{"query":"${id}"}` }), log(4, 7000, { channel: 'llm' }), log(5, 8000, { request_json: `{"projectId":"${projects.get('go-notices')}"}` }), log(6, 9000, { request_json: null })] as never)
        .execute(),
    )
    expect((await overview(id)).lastRead).toEqual({ at: new Date(1000).toISOString() })
  })

  it('기본 프로젝트에서는 빠진 것을 세지 않습니다', async () => {
    const base = await services.store.db.selectFrom('project').select('id').where('is_default', '=', 1).executeTakeFirstOrThrow()
    expect((await overview(base.id)).missing).toBeNull()
    expect(await missing(base.id, 'apis')).toMatchObject({ total: 0, rows: [] })
  })

  it('홈: 고정 주소가 먼저 잡히고, 많은 다섯과 모두의 수를 내며, 수가 한눈에와 같습니다', async () => {
    await settle()
    const todo = await call<v1.ProjectTodoResponse>('GET', '/api/v1/projects/todo')
    expect(todo.rows).toHaveLength(5)
    // 할 일이 있는지는 한눈에의 수로 정합니다. nest-rooms · fastify-lockers 는 빈 갈래 말고는 할 일이 없습니다.
    const todoOf = async (name: string): Promise<number> => {
      const view = await overview(projects.get(name) as string)
      return view.drift.docs + (view.missing?.total ?? 0) + view.fresh.files
    }
    expect([await todoOf('nest-rooms'), await todoOf('fastify-lockers')]).toEqual([0, 0])
    let busy = 0
    for (const id of projects.values()) {
      const view = await overview(id)
      if (view.drift.docs + (view.missing?.total ?? 0) + view.fresh.files + (view.docs?.empty.length ?? 0) > 0) busy += 1
    }
    expect(todo.total).toBe(busy)
    const sums = todo.rows.map((row) => row.drift + (row.missing ?? 0) + row.emptyKinds + row.fresh)
    expect([...sums].sort((a, b) => b - a)).toEqual(sums)
    for (const row of todo.rows) {
      const view = await overview(row.projectId)
      expect([row.drift, row.missing, row.fresh, row.emptyKinds]).toEqual([view.drift.docs, view.missing?.total, view.fresh.files, view.docs?.empty.length])
    }
    expect(JSON.stringify(todo)).not.toContain('기본')
    // 장부가 그대로면 같은 답이고, 무엇이든 바뀌면 다시 셉니다.
    expect(await call('GET', '/api/v1/projects/todo')).toEqual(todo)
    const first = todo.rows[0] as v1.ProjectTodoResponse['rows'][number]
    await services.store.write((trx) => trx.updateTable('project').set({ name: '이름 바꿈' }).where('id', '=', first.projectId as never).execute())
    expect((await call<v1.ProjectTodoResponse>('GET', '/api/v1/projects/todo')).rows[0]).toEqual({ ...first, name: '이름 바꿈' })
  }, 60_000)
})

describe('작업 공간의 울타리', () => {
  it('다른 작업 공간의 범위로는 같은 프로젝트 번호를 주어도 아무것도 보이지 않습니다', async () => {
    const mine = (await services.auth.resolve()) as { status: 'ok'; value: Scope }
    const id = projects.get('fastapi-loans') as string
    const other: Scope = { ...mine.value, workspaceId: 'wsp_other' as never, projectId: id as never }
    const drift = createDrift({ store: services.store, extractor: services.extractor, search: services.search, clock: services.clock })
    const deps = { store: services.store, extractor: services.extractor, drift, memo: createNamesMemo(services.extractor) }
    const view = await projectOverview(deps, other, id)
    expect([view.counts.repos, view.counts.code, view.checkedAt, view.receivedAt, view.lastRead, view.missing]).toEqual([0, 0, null, null, null, { state: 'no-code', total: 0, rows: [] }])
    const spring = projects.get('spring-holds') as string
    expect((await projectOverview(deps, { ...other, projectId: spring as never }, spring)).lastRead).toBeNull()
    expect(await projectRepos(deps, other, id)).toMatchObject({ repos: [], siblings: { total: 0, rows: [] } })
    expect(await projectRepoNames(deps, other, id, repoIds.get('repos/fastapi-loans') as string)).toBeNull()
    expect(await loadWorkspaceNames(services.store.db, other)).toEqual({ places: [], rows: [], mentions: [] })
    // 내 작업 공간의 답을 기억한 뒤에도 섞이지 않습니다.
    const each = (scope: Scope) => projectTodo(deps, scope, (projectId) => ({ ...scope, projectId }))
    expect((await each({ ...mine.value, projectId: null })).total).toBeGreaterThan(0)
    expect(await each({ ...other, projectId: null })).toEqual({ rows: [], total: 0 })
  }, 60_000)
})

describe('표나 html 로 적은 명세', () => {
  const ROUTES = ['GET /shelves', 'POST /shelves', 'GET /shelves/{shelf_id}', 'PUT /shelves/{shelf_id}/label', 'GET /floors/{floor_id}/map', 'GET /signs/{sign_id}', 'DELETE /shelves/{shelf_id}']
  const code = ROUTES.map((route, at) => `@app.${(route.split(' ')[0] as string).toLowerCase()}("${route.split(' ')[1]}")\ndef f${at}(): ...\n`).join('\n')
  const spec = (routes: string[]): string => `메서드,주소,설명\n${routes.map((route) => `${route.replace(' ', ',')},설명`).join('\n')}\n`
  const linked = async (name: string, paths: string[]): Promise<string> => {
    const source = (await services.store.db.selectFrom('source').select('id').executeTakeFirstOrThrow()).id
    await call('POST', `/api/v1/sources/${source}/receive`, {})
    await idle()
    const { id } = await call<v1.ProjectRow>('POST', '/api/v1/projects', { name })
    await add(id, paths)
    return id
  }
  const add = async (id: string, paths: string[]): Promise<void> => {
    const rows = await services.store.db.selectFrom('item').select('id').where((eb) => eb.or(paths.map((path) => eb('display_path', 'like', `${path}%`)))).execute()
    await call('POST', `/api/v1/projects/${id}/items`, { action: 'link', itemIds: rows.map((row) => row.id) })
    await settle()
  }
  const kindsOf = async (id: string): Promise<string[]> => (await overview(id)).missing?.rows.map((row) => row.kind) ?? []
  const namesOf = async (id: string): Promise<string[]> => (await missing(id, 'apis')).rows.map((row) => row.name)

  it('명세가 csv 뿐이면 거기 적힌 주소는 빠진 것이 아니고, md 를 하나 더 이어도 같습니다. 주소가 없는 표는 명세로 치지 않습니다', async () => {
    repo('repos/shelf-map')
    put('repos/shelf-map/app.py', `from fastapi import FastAPI\napp = FastAPI()\n\n${code}`)
    put('spec/서가지도_인터페이스정의서.csv', spec(ROUTES.slice(0, 6)))
    put('spec/메모.md', '# 서가\n\n목록은 `GET /shelves` 입니다. shelf-map 저장소에 있습니다.\n')
    put('spec/다른 표.csv', '이름,수\n가,1\n')
    const id = await linked('서가 지도', ['repos/shelf-map', 'spec/서가지도'])
    expect(await namesOf(id)).toEqual([])
    expect(await kindsOf(id)).not.toContain('apis-none')
    await add(id, ['spec/메모.md'])
    // 같은 주소의 다른 메서드는 가르지 않습니다(DELETE /shelves/{shelf_id} 는 GET 으로 적혀 있음).
    expect(await namesOf(id)).toEqual([])
    const other = await linked('서가 지도 둘', ['repos/shelf-map', 'spec/다른 표'])
    expect(await kindsOf(other)).toContain('apis-none')
  }, 60_000)

  it('html 명세도 읽고, 명세가 주소를 일부만 적었으면 나머지만 나오며, 글을 꺼내지 못하는 명세가 있으면 말하지 않습니다', async () => {
    put('spec2/서가 api.html', `<html><body><h1>서가 API</h1><table>${ROUTES.slice(0, 3).map((route) => `<tr><td>${route.split(' ')[0]}</td><td>${route.split(' ')[1]}</td></tr>`).join('')}</table></body></html>`)
    put('spec3/서가 API 명세.xls', 'old')
    const id = await linked('서가 html', ['repos/shelf-map', 'spec/메모', 'spec2/'])
    expect((await namesOf(id)).sort()).toEqual(['GET /floors/{floor_id}/map', 'GET /signs/{sign_id}', 'PUT /shelves/{shelf_id}/label'])
    await add(id, ['spec3/'])
    expect(await namesOf(id)).toEqual([])
  }, 60_000)
})
