import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { keyFrom, type EgressList, type McpSetup } from '../api/access'
import { status } from '../test/fixtures'
import { apiAt, fail, getJson, quietServer, renderRealApp } from '../test/render'

/** 잠금 띠 · 내 Claude 에 붙이기 · 전송 기록. 값은 모두 가상이다 */

const KEY = 'ab'.repeat(32)

const SETUP: McpSetup = {
  name: 'ragdb',
  command: 'C:/tools/node/node.exe',
  args: ['D:/apps/ragdb/service/bin/ragdb.mjs', 'mcp'],
  env: { RAGDB_HOME: 'D:/data/ragdb.example' },
  dataHome: 'D:/data/ragdb.example',
  claudeCode: 'claude mcp add --transport stdio --scope user --env RAGDB_HOME="D:/data/ragdb.example" ragdb -- "C:/tools/node/node.exe" "D:/apps/ragdb/service/bin/ragdb.mjs" mcp',
  json: '{\n  "mcpServers": {\n    "ragdb": {}\n  }\n}',
  tools: [
    { name: 'search_text', title: '낱말 검색', description: '본문에서 낱말을 찾습니다.' },
    { name: 'read_item', title: '자료 글 읽기', description: '자료의 글을 돌려줍니다.' },
  ],
}

const EGRESS: EgressList = {
  total: 2,
  sent: 1,
  refused: 1,
  chars: 1234,
  limit: 50,
  offset: 0,
  rows: [
    { id: 'egr_2', at: '2026-12-25T02:00:00.000Z', channel: 'mcp', destination: 'claude-code 9.9.9', action: 'read_item', outcome: 'refused', reason: '비밀 값 의심이거나 격리 구역에 있는 자료라서 글을 내주지 않습니다.', summary: '자료 글 읽기 — 막음', itemCount: 1, itemIds: ['itm_secret1'], chars: 0 },
    { id: 'egr_1', at: '2026-12-25T01:00:00.000Z', channel: 'mcp', destination: 'claude-code 9.9.9', action: 'read_item', outcome: 'sent', reason: null, summary: '자료 글 읽기 — 규정/연체료 정책.md (줄 1~40)', itemCount: 1, itemIds: ['itm_policy1'], chars: 1234 },
  ],
}

describe('잠금 띠', () => {
  it('붙여 넣은 글에서 열쇠를 꺼냅니다(열쇠만, 또는 열쇠가 든 주소)', () => {
    expect(keyFrom(KEY)).toBe(KEY)
    expect(keyFrom(`  http://127.0.0.1:5273/api/v1/unlock?key=${KEY}  `)).toBe(KEY)
    expect(keyFrom('열쇠 아님')).toBeNull()
    expect(keyFrom(`${KEY}ab`)).toBeNull()
  })

  it('서버가 401 을 내면 잠금 띠가 보이고, 주소를 붙여 넣어 열면 사라집니다', async () => {
    let open = false
    const sent: unknown[] = []
    renderRealApp('/connect/claude', [
      http.get(apiAt('/v1/status'), () => (open ? HttpResponse.json(status()) : fail(401, '잠겨 있습니다.'))),
      http.get(apiAt('/v1/mcp/setup'), () => (open ? HttpResponse.json(SETUP) : fail(401, '잠겨 있습니다.'))),
      http.post(apiAt('/v1/unlock'), async ({ request }) => {
        const body = (await request.json()) as { key: string }
        sent.push(body)
        if (body.key !== KEY) return fail(401, '열쇠가 맞지 않습니다.')
        open = true
        return HttpResponse.json({ ok: true })
      }),
    ])
    const band = await page.findByTestId('locked')
    expect(page.queryByTestId('server-down')).not.toBeInTheDocument()
    const input = within(band).getByLabelText('열쇠가 든 주소 또는 열쇠')

    fireEvent.change(input, { target: { value: '아무 글' } })
    fireEvent.click(within(band).getByRole('button', { name: '열기' }))
    expect((await page.findByTestId('locked-problem')).textContent).toContain('열쇠를 찾지 못했습니다')
    expect(sent).toEqual([])

    fireEvent.change(input, { target: { value: `http://127.0.0.1:5273/api/v1/unlock?key=${KEY}` } })
    fireEvent.click(within(band).getByRole('button', { name: '열기' }))
    await waitFor(() => expect(page.queryByTestId('locked')).not.toBeInTheDocument())
    expect(sent).toEqual([{ key: KEY }])
    expect((await page.findByTestId('copy-claude-code')).textContent).toContain('claude mcp add')
  })
})

describe('내 Claude에 붙이기', () => {
  it('메뉴에서 들어가면 Claude Code 명령과 Claude Desktop 설정 글, 도구 목록이 보이고 전송 기록으로 이어집니다', async () => {
    renderRealApp('/connect/claude', [...quietServer(), getJson('/v1/mcp/setup', SETUP)])
    const menu = await page.findByTestId('real-menu')
    expect(within(menu).getByRole('link', { name: '내 Claude에 붙이기' }).getAttribute('href')).toBe('/connect/claude')
    fireEvent.click(within(menu).getByRole('button', { name: '기록' }))
    expect(within(menu).getByRole('link', { name: '전송 기록' }).getAttribute('href')).toBe('/outbox')

    expect((await page.findByTestId('copy-claude-code')).textContent).toBe(SETUP.claudeCode)
    expect(page.getByTestId('copy-claude-desktop').textContent).toBe(SETUP.json)
    expect(page.getAllByTestId('connect-tool').map((line) => line.textContent)).toEqual(['낱말 검색 search_text', '자료 글 읽기 read_item'])
    const main = page.getByTestId('main')
    expect(within(main).getByRole('link', { name: '전송 기록' }).getAttribute('href')).toBe('/outbox')
    expect(main.textContent).toContain('D:/data/ragdb.example')
    expect(main.textContent).not.toContain('구독')
  })
})

describe('전송 기록', () => {
  it('나간 것과 막은 것을 새것부터 보이고, 자료로 이어집니다', async () => {
    renderRealApp('/outbox', [...quietServer(), getJson('/v1/egress', EGRESS)])
    expect((await page.findByTestId('egress-summary')).textContent).toBe('밖으로 나간 것 1건(글자 1,234자) · 막은 것 1건')
    const rows = page.getAllByTestId('egress-row')
    expect(rows.map((row) => row.getAttribute('data-outcome'))).toEqual(['refused', 'sent'])
    expect(rows[0]?.textContent).toContain('막음')
    expect(rows[0]?.textContent).toContain('비밀 값 의심')
    expect(rows[1]?.textContent).toContain('내 Claude(MCP) → claude-code 9.9.9')
    expect(within(rows[1] as HTMLElement).getByRole('link', { name: '이 자료 보기' }).getAttribute('href')).toBe('/organize/items/itm_policy1')
  })

  it('비어 있으면 붙이는 곳을 알려 줍니다', async () => {
    renderRealApp('/outbox', [...quietServer(), getJson('/v1/egress', { ...EGRESS, total: 0, sent: 0, refused: 0, chars: 0, rows: [] })])
    const empty = await page.findByTestId('egress-empty')
    expect(within(empty).getByRole('link', { name: '내 Claude에 붙이기' }).getAttribute('href')).toBe('/connect/claude')
  })
})
