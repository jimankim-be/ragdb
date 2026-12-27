import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import type { DiskCleanupState, DiskOverview } from '../../api/disk'
import { CLEANED_SEEN_KEY } from '../../disk/cleanup'
import { sayDisk } from '../../disk/export'
import { reloadPick } from '../../disk/selection'
import { DISK, OUTCOME_LABEL } from '../../disk/text'
import {
  CLEANUP_ID,
  CLEANUP_ITEMS,
  DRV_C,
  DRV_E,
  NEW_PLAN_ID,
  PLAN_ID,
  SCAN_ID,
  cleanupDone,
  cleanupInfo,
  cleanupRun,
  cleanupTotals,
  daysAgo,
  diskServer,
  finding,
  overview,
  overviewOn,
  plan,
  result,
  scannedDrive,
  seqOf,
  untouched,
  type DiskFake,
} from '../../test/disk-fixtures'
import { apiAt, fail, renderRealApp } from '../../test/render'

const GB = 1_000_000_000

beforeEach(() => {
  window.sessionStorage.clear()
  reloadPick()
  sayDisk('')
})

function open(path: string, fake: DiskFake = diskServer()) {
  return { fake, ...renderRealApp(path, fake.handlers) }
}

function posts(fake: DiskFake): string[] {
  return fake.asked.filter((line) => !line.startsWith('GET '))
}

function sentTo(fake: DiskFake, path: string): unknown[] {
  return fake.sent.filter((one) => one.path === path).map((one) => one.body)
}

/** 지우기를 켜 둔 서버에서 첫 화면을 열고 [N개 비우기]를 눌러 확인 장까지 간다 */
async function toConfirm(fake: DiskFake = diskServer(overviewOn())) {
  const view = open('/pc/disk', fake)
  await page.findByTestId('disk-result')
  fireEvent.click(page.getByTestId('tray-clean'))
  const dialog = await page.findByTestId('clean-confirm')
  return { ...view, dialog }
}

/** 비우기가 돌고 있는 첫 화면의 값 */
function cleaningOverview(run: DiskCleanupState = cleanupRun()): DiskOverview {
  return overviewOn({ cleanup: cleanupInfo({ enabled: true, enabledAt: daysAgo(3), run }) })
}

function endRun(fake: DiskFake, run: DiskCleanupState): void {
  fake.state.run = run
  fake.state.overview = { ...fake.state.overview, cleanup: { ...fake.state.overview.cleanup, run } }
}

describe('비우기 — 고른 것 판의 단추와 처음 켜기 묻기', () => {
  it('단추는 지우기를 켜기 전에도 늘 보인다. 고른 것이 없으면 흐려지고 글은 「비우기」다', async () => {
    const { fake } = open('/pc/disk')
    await page.findByTestId('disk-result')
    const button = page.getByTestId('tray-clean')
    expect(button).toHaveTextContent(/^58개 비우기$/)
    expect(button).toHaveAttribute('aria-disabled', 'false')
    // 내보내기 · 복사보다 앞에 있다.
    expect(within(page.getByTestId('disk-tray')).getAllByRole('button')[0]).toBe(button)

    // 체크를 모두 풀면 눌리지 않지만 사라지지 않는다. 까닭은 판의 한 줄이 말한다.
    for (const rule of ['parts-dir', 'dup-copy', 'partial-download']) {
      const row = page.getAllByTestId('disk-rule').find((one) => one.getAttribute('data-rule') === rule)!
      fireEvent.click(within(row).getByTestId('disk-rule-check'))
    }
    expect(button).toHaveTextContent(/^비우기$/)
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(page.getByTestId('disk-tray')).toHaveTextContent('고른 것이 있어야 비우거나 내보낼 수 있습니다.')
    fireEvent.click(button)
    expect(page.queryByTestId('clean-enable')).not.toBeInTheDocument()
    expect(posts(fake)).toEqual([])
  })

  it('처음 누르면 지우기를 켤지 한 번 묻는다 — [취소]는 아무것도 보내지 않고, [지우기 켜기]는 켠 뒤 곧바로 확인으로 잇는다', async () => {
    const { fake } = open('/pc/disk')
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('tray-clean'))
    const ask = await page.findByTestId('clean-enable')
    expect(within(ask).getByRole('heading')).toHaveTextContent('이 화면에서 원래 파일을 지울 수 있게 할까요?')
    expect(ask).toHaveTextContent('그 밖의 것은 모두 휴지통으로 보냅니다. 윈도우의 휴지통에서 되살릴 수 있습니다.')
    expect(ask).toHaveTextContent("나중에 '기준'에서 다시 끌 수 있습니다.")
    // 처음 초점은 [취소]다.
    await waitFor(() => expect(within(ask).getByTestId('clean-enable-cancel')).toHaveFocus())
    expect(posts(fake)).toEqual([])
    fireEvent.click(within(ask).getByTestId('clean-enable-cancel'))
    await waitFor(() => expect(page.queryByTestId('clean-enable')).not.toBeInTheDocument())
    expect(posts(fake)).toEqual([])

    fireEvent.click(page.getByTestId('tray-clean'))
    fireEvent.click(within(await page.findByTestId('clean-enable')).getByTestId('clean-enable-go'))
    // 다시 누르게 하지 않는다 — 확인 한 장이 바로 뜬다.
    await page.findByTestId('clean-confirm')
    expect(page.queryByTestId('clean-enable')).not.toBeInTheDocument()
    expect(posts(fake)).toEqual(['POST /v1/disk/cleanup/setting', 'POST /v1/disk/cleanup/plans'])
    expect(sentTo(fake, '/v1/disk/cleanup/setting')).toEqual([{ enabled: true }])
    // 계획 요청에는 찾기 번호와 줄 번호만 싣는다. 경로 글자는 보내지 않는다.
    const body = sentTo(fake, '/v1/disk/cleanup/plans')[0] as { scanId: string; seqs: number[] }
    expect(Object.keys(body).sort()).toEqual(['scanId', 'seqs'])
    expect(body.scanId).toBe(SCAN_ID)
    expect(body.seqs).toHaveLength(58)
    expect(body.seqs.every((seq) => Number.isInteger(seq))).toBe(true)
    expect(JSON.stringify(body)).not.toMatch(/[A-Za-z]:\\\\|node_modules/)
    // 실행 요청은 아직 없다.
    expect(sentTo(fake, '/v1/disk/cleanup/runs')).toEqual([])

    // 이미 켜 둔 뒤에는 묻지 않는다.
    fireEvent.click(within(page.getByTestId('clean-confirm')).getByTestId('clean-confirm-cancel'))
    await waitFor(() => expect(page.queryByTestId('clean-confirm')).not.toBeInTheDocument())
    fireEvent.click(page.getByTestId('tray-clean'))
    await page.findByTestId('clean-confirm')
    expect(page.queryByTestId('clean-enable')).not.toBeInTheDocument()
    expect(sentTo(fake, '/v1/disk/cleanup/setting')).toHaveLength(1)
  })

  it('켜기가 실패하면 대화 상자를 닫고 판에 까닭을 적는다', async () => {
    const fake = diskServer()
    renderRealApp('/pc/disk', [http.post(apiAt('/v1/disk/cleanup/setting'), () => fail(500, '설정을 적지 못했습니다')), ...fake.handlers])
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('tray-clean'))
    fireEvent.click(within(await page.findByTestId('clean-enable')).getByTestId('clean-enable-go'))
    expect(await page.findByTestId('tray-clean-error')).toHaveTextContent('설정을 적지 못했습니다')
    expect(page.queryByTestId('clean-enable')).not.toBeInTheDocument()
    expect(page.queryByTestId('clean-confirm')).not.toBeInTheDocument()
    expect(page.getByTestId('tray-clean')).toHaveTextContent(/^58개 비우기$/)
  })

  it('찾는 중 · 비우는 중 · 오래된 결과에서는 눌리지 않고 까닭을 곁에 적는다', async () => {
    const old = open('/pc/disk', diskServer(overviewOn({ result: result({ finishedAt: daysAgo(40) }) })))
    await page.findByTestId('disk-result')
    // 오래된 결과에서는 처음에 체크해 두지 않는다 — 직접 고른다.
    fireEvent.click(within(page.getAllByTestId('disk-rule').find((one) => one.getAttribute('data-rule') === 'parts-dir')!).getByTestId('disk-rule-check'))
    expect(page.getByTestId('tray-clean')).toHaveAttribute('aria-disabled', 'true')
    expect(page.getByTestId('tray-clean')).toHaveTextContent(/^14개 비우기$/)
    expect(page.getByTestId('tray-clean-why')).toHaveTextContent(/^찾은 지 40일이 지났습니다\. 다시 찾은 뒤에 비워 주세요\.$/)
    expect(page.getByTestId('tray-clean')).toHaveAttribute('aria-describedby', page.getByTestId('tray-clean-why').id)
    fireEvent.click(page.getByTestId('tray-clean'))
    expect(posts(old.fake)).toEqual([])
    old.unmount()

    const busy = open('/pc/disk', diskServer(cleaningOverview()))
    await page.findByTestId('disk-cleaning')
    expect(page.getByTestId('tray-clean')).toHaveAttribute('aria-disabled', 'true')
    expect(page.getByTestId('tray-clean-why')).toHaveTextContent(/^비우는 중입니다\.$/)
    busy.unmount()
  })

  it('「크기와 나이로 보기」에서 켠 올라 있는 줄은 단추의 숫자에 세고, 직접 고른 그 밖의 파일은 세지 않는다', async () => {
    const { fake } = open('/pc/disk/sizes', diskServer(overviewOn()))
    const rows = await page.findAllByTestId('disk-size-row')
    expect(page.getByTestId('tray-clean')).toHaveAttribute('data-count', '58')
    // 올라 있지만 처음에 체크되지 않은 줄(설치 파일)을 켠다 → 비우기에 든다.
    const listed = rows.find((row) => within(row).queryByTestId('disk-size-listed') !== null && !(within(row).getByTestId('disk-size-check') as HTMLInputElement).checked)!
    expect(within(listed).getByTestId('disk-size-listed')).toHaveTextContent('디스크 정리에 올라 있음 · 비우기에 듦')
    fireEvent.click(within(listed).getByTestId('disk-size-check'))
    expect(page.getByTestId('tray-clean')).toHaveTextContent(/^59개 비우기$/)
    expect(page.queryByTestId('tray-clean-own')).not.toBeInTheDocument()
    // 찾은 줄이 아닌 파일을 고르면 숫자는 그대로이고, 비우지 않는다고 적는다.
    const own = rows.find((row) => within(row).queryByTestId('disk-size-listed') === null && within(row).queryByTestId('disk-size-check') !== null)!
    fireEvent.click(within(own).getByTestId('disk-size-check'))
    expect(page.getByTestId('tray-clean')).toHaveTextContent(/^59개 비우기$/)
    expect(page.getByTestId('tray-clean-own')).toHaveTextContent("'크기와 나이로 보기'에서 직접 고른 1개는 여기서 비우지 않습니다. 목록 내보내기로 직접 정리해 주세요.")

    fireEvent.click(page.getByTestId('tray-clean'))
    await page.findByTestId('clean-confirm')
    const body = sentTo(fake, '/v1/disk/cleanup/plans')[0] as { seqs: number[] }
    expect(body.seqs).toHaveLength(59)
    expect(body.seqs).toContain(seqOf('installer'))
  })
})

describe('비우기 — 확인 한 장', () => {
  it('제목의 숫자 · 바로 지움과 휴지통을 가른 표 · 되돌리는 법 · 주의 · 접힌 폴더 목록을 보인다', async () => {
    const { dialog } = await toConfirm()
    expect(within(dialog).getByTestId('clean-confirm-title')).toHaveTextContent(/^비우기 전 확인 — 20개 · 23\.5GB$/)
    expect(within(dialog).getByTestId('clean-confirm-picked')).toHaveTextContent(
      "고른 22개 가운데 20개를 비웁니다. '물어봐야 함' 1개는 아래에서 체크해야 함께 보냅니다. 1개는 지금 비울 수 없어 뺐습니다.",
    )
    const table = within(dialog).getByRole('table', { name: '비우려는 것' })
    expect(within(table).getAllByRole('columnheader').map((one) => one.textContent)).toEqual(['무엇', '있는 곳', '개수', '크기', '어떻게', '되돌리려면'])
    const lines = within(dialog).getAllByTestId('clean-confirm-line')
    expect(lines.map((one) => `${one.getAttribute('data-rule')}:${one.getAttribute('data-way')}`)).toEqual(['parts-dir:purge', 'partial-download:trash', 'parts-dir-unsure:trash'])
    expect(lines[0]).toHaveTextContent('내려받은 부품 폴더')
    expect(lines[0]).toHaveTextContent('reader-app 등 저장소 8곳')
    expect(lines[0]).toHaveTextContent('14개')
    expect(lines[0]).toHaveTextContent('21.4GB')
    expect(within(lines[0]!).getByTestId('clean-way')).toHaveTextContent(/^바로 지움$/)
    expect(lines[0]).toHaveTextContent('되돌릴 수 없습니다. 저장소에서 다시 만듭니다')
    expect(lines[1]).toHaveTextContent('loan-export.csv.crdownload 등')
    expect(within(lines[1]!).getByTestId('clean-way')).toHaveTextContent(/^휴지통으로$/)
    expect(lines[1]).toHaveTextContent('윈도우의 휴지통에서 되살리기')
    // '물어봐야 함' 줄은 체크하기 전에는 흐리고 「체크하면 듦」이라 적는다.
    expect(lines[2]).toHaveAttribute('data-waiting', 'true')
    expect(lines[2]).toHaveTextContent('체크하면 듦')

    const warn = within(dialog).getByTestId('clean-confirm-purge')
    expect(warn.querySelector('strong')).toHaveTextContent(/^바로 지우는 폴더 14개 · 21\.4GB는 휴지통에 남지 않습니다\.$/)
    expect(warn).toHaveTextContent('되돌릴 수 없고, 저장소에서 명령(npm ci 따위)으로 다시 만들어야 합니다.')
    // 바로 지우는 폴더의 목록은 접혀 있고, 저장소 · 경로 · 크기 · 다시 만드는 명령을 적는다.
    const dirs = within(dialog).getByTestId('clean-confirm-dirs')
    expect(dirs).not.toHaveAttribute('open')
    expect(dirs.querySelector('summary')).toHaveTextContent('바로 지우는 폴더 2개 보기')
    const items = within(dirs).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent(/^reader-app — .*\\work\\reader-app\\node_modules · 2\.1GB · npm ci$/)
    expect(items[1]).toHaveTextContent(/^loan-api — .*\\work\\loan-api\\\.venv · 900MB · uv sync$/)
    expect(within(dialog).queryByTestId('clean-confirm-purge-left')).not.toBeInTheDocument()

    expect(within(dialog).getByTestId('clean-confirm-trash')).toHaveTextContent(
      '휴지통으로 보내는 6개 · 2.1GB는 휴지통에서 되살릴 수 있습니다. 공간은 윈도우에서 휴지통을 비워야 생깁니다.',
    )
    expect(within(dialog).getByTestId('clean-confirm-skipped')).toHaveTextContent('지금은 비울 수 없어 뺀 것 1개 — 드라이브 맨 위 바로 아래에 있는 것은 이 화면에서 비우지 않습니다. 직접 정리해 주세요 1개')
    expect(within(dialog).getByTestId('clean-confirm-foot')).toHaveTextContent(
      '찾은 뒤 12시간이 지났습니다. 비우기 직전에 하나씩 다시 확인해, 그 사이 바뀐 것은 건너뜁니다. 이 프로그램이 받은 자료의 원본은 비우지 않습니다.',
    )
    // 단추는 [취소]와 [N개 비우기] 둘이고, 처음 초점은 [취소]다. 몸통만 스크롤된다(단추 줄은 그 밖에 있다).
    const go = within(dialog).getByTestId('clean-confirm-go')
    expect(go).toHaveTextContent(/^20개 비우기$/)
    await waitFor(() => expect(within(dialog).getByTestId('clean-confirm-cancel')).toHaveFocus())
    const body = within(dialog).getByTestId('clean-confirm-body')
    expect(body).toHaveClass('max-h-[70vh]', 'overflow-y-auto')
    expect(body).not.toContainElement(go)
    // 완전 삭제를 고르는 길 · 휴지통 비우기는 없다.
    expect(within(dialog).getAllByRole('button').map((one) => one.textContent)).toEqual(['취소', '20개 비우기'])
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(1)
  })

  it('Esc · [취소]로 켜기 묻는 장 · 확인 장을 닫으면 초점이 판의 [비우기] 단추로 돌아온다', async () => {
    open('/pc/disk')
    await page.findByTestId('disk-result')
    const button = page.getByTestId('tray-clean')
    // 켜기 묻는 장 — Esc
    fireEvent.click(button)
    const ask = await page.findByTestId('clean-enable')
    await waitFor(() => expect(within(ask).getByTestId('clean-enable-cancel')).toHaveFocus())
    fireEvent.keyDown(ask, { key: 'Escape' })
    await waitFor(() => expect(page.queryByTestId('clean-enable')).not.toBeInTheDocument())
    await waitFor(() => expect(button).toHaveFocus())
    // 켜기 묻는 장 — [취소]
    button.blur()
    fireEvent.click(button)
    fireEvent.click(within(await page.findByTestId('clean-enable')).getByTestId('clean-enable-cancel'))
    await waitFor(() => expect(page.queryByTestId('clean-enable')).not.toBeInTheDocument())
    await waitFor(() => expect(button).toHaveFocus())
    // 확인 장 — Esc, 그리고 [취소]
    fireEvent.click(button)
    fireEvent.click(within(await page.findByTestId('clean-enable')).getByTestId('clean-enable-go'))
    for (const how of ['esc', 'cancel'] as const) {
      const dialog = await page.findByTestId('clean-confirm')
      await waitFor(() => expect(within(dialog).getByTestId('clean-confirm-cancel')).toHaveFocus())
      if (how === 'esc') fireEvent.keyDown(dialog, { key: 'Escape' })
      else fireEvent.click(within(dialog).getByTestId('clean-confirm-cancel'))
      await waitFor(() => expect(page.queryByTestId('clean-confirm')).not.toBeInTheDocument())
      await waitFor(() => expect(page.getByTestId('tray-clean')).toHaveFocus())
      if (how === 'esc') fireEvent.click(page.getByTestId('tray-clean'))
    }
  })

  it('[N개 비우기]를 누른 뒤 서버가 답할 때까지 단추는 「확인하는 중…」이다 — 아직 시작 전이라 「비우는 중…」이라 하지 않는다', async () => {
    const fake = diskServer(overviewOn())
    let answer: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      answer = resolve
    })
    // 진짜 서버는 들머리에서 줄마다 다시 확인하느라 몇 초 뒤에 답한다 — 그 사이를 붙잡아 둔다.
    renderRealApp('/pc/disk', [
      http.post(apiAt('/v1/disk/cleanup/runs'), async () => {
        await held
        return fail(409, '이미 비우는 중입니다')
      }),
      ...fake.handlers,
    ])
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('tray-clean'))
    const dialog = await page.findByTestId('clean-confirm')
    const go = within(dialog).getByTestId('clean-confirm-go')
    fireEvent.click(go)
    await waitFor(() => expect(go).toHaveTextContent(/^확인하는 중…$/))
    expect(go).toHaveAttribute('aria-disabled', 'true')
    expect(dialog).not.toHaveTextContent('비우는 중')
    answer()
    await waitFor(() => expect(go).toHaveTextContent(/^20개 비우기$/))
  })

  it('「있는 곳」 칸의 긴 파일 이름은 가운데를 줄이고 온 이름은 title 에 둔다 — 짧은 이름은 그대로', async () => {
    const long = '2026년도_상반기_장서점검_결과보고_최종본_수정3_검토의견반영.xlsx.crdownload'
    const fake = diskServer(overviewOn())
    const base = plan()
    fake.state.plan = plan({ lines: base.lines.map((line) => (line.rule === 'partial-download' ? { ...line, example: long } : line)) })
    const { dialog } = await toConfirm(fake)
    const cells = within(dialog).getAllByTestId('clean-confirm-where')
    expect(cells[1]).toHaveTextContent(/^2026년도_상반기_장서점검_…x\.crdownload 등$/)
    expect(cells[1]).toHaveAttribute('title', `${long} 등`)
    expect(cells[1]!.textContent!.length).toBeLessThan(long.length)
    // 짧은 이름 · 저장소 이름은 줄이지 않고 title 도 달지 않는다.
    expect(cells[0]).toHaveTextContent(/^reader-app 등 저장소 8곳$/)
    expect(cells[0]).not.toHaveAttribute('title')
  })

  it("'물어봐야 함' 체크를 바꾸면 계획을 다시 묻지 않고 숫자 · 알림 · 단추가 바뀐다", async () => {
    const { fake, dialog } = await toConfirm()
    const check = within(dialog).getByTestId('clean-confirm-ask') as HTMLInputElement
    expect(check.checked).toBe(false)
    expect(within(dialog).getByLabelText("'물어봐야 함' 1개 · 500MB도 휴지통으로 보냅니다")).toBe(check)
    const now = within(dialog).getByTestId('clean-confirm-now')
    expect(now).toHaveAttribute('role', 'status')
    expect(now).toHaveTextContent(/^$/)

    fireEvent.click(check)
    expect(within(dialog).getByTestId('clean-confirm-title')).toHaveTextContent(/^비우기 전 확인 — 21개 · 24GB$/)
    expect(now).toHaveTextContent(/^이제 21개 · 24GB를 비웁니다\.$/)
    expect(within(dialog).getByTestId('clean-confirm-go')).toHaveTextContent(/^21개 비우기$/)
    expect(within(dialog).getByTestId('clean-confirm-trash')).toHaveTextContent('휴지통으로 보내는 7개 · 2.6GB는')
    expect(within(dialog).getAllByTestId('clean-confirm-line')[2]).toHaveAttribute('data-waiting', 'false')
    // 폴더를 휴지통으로 보낼 때의 글은 체크해야 나온다(그 한 줄이 폴더다).
    expect(within(dialog).getByTestId('clean-confirm-trash-dirs')).toHaveTextContent('폴더 1개는 보내기 직전에 안을 다시 살핍니다.')

    fireEvent.click(check)
    expect(now).toHaveTextContent(/^이제 20개 · 23\.5GB를 비웁니다\.$/)
    expect(within(dialog).queryByTestId('clean-confirm-trash-dirs')).not.toBeInTheDocument()
    expect(sentTo(fake, '/v1/disk/cleanup/plans')).toHaveLength(1)

    // 보낼 때는 계획 번호와 지금 화면의 숫자를 싣는다. 경로 · 줄 번호는 보내지 않는다.
    fireEvent.click(check)
    fireEvent.click(within(dialog).getByTestId('clean-confirm-go'))
    await page.findByTestId('disk-cleaning')
    expect(sentTo(fake, '/v1/disk/cleanup/runs')).toEqual([
      { planId: PLAN_ID, includeAsk: true, purge: { count: 14, bytes: Math.round(21.4 * GB) }, trash: { count: 7, bytes: Math.round(2.1 * GB) + 500_000_000 } },
    ])
    await waitFor(() => expect(page.queryByTestId('clean-confirm')).not.toBeInTheDocument())
  })

  it('바로 지우는 폴더가 윗선을 넘으면 나머지를 다음에 누르라고 적고, 명령을 모르는 것 · 휴지통을 못 쓰는 드라이브 · 넘친 줄도 적는다', async () => {
    const fake = diskServer(overviewOn())
    fake.state.plan = plan({
      purgeLeft: { count: 37, bytes: 3 * GB },
      noRemake: { count: 2, bytes: 100_000_000 },
      trashDirs: 2,
      trashOff: [{ label: 'E:', text: '이 드라이브에는 휴지통이 없습니다' }],
    })
    const { dialog } = await toConfirm(fake)
    expect(within(dialog).getByTestId('clean-confirm-purge-left')).toHaveTextContent(
      '바로 지우는 폴더는 한 번에 200개까지입니다. 큰 것부터 담았고 나머지 37개 · 3GB는 끝난 뒤 다시 눌러 주세요.',
    )
    expect(within(dialog).getByTestId('clean-confirm-picked')).toHaveTextContent('바로 지우는 폴더 37개는 다음에 다시 눌러 주세요.')
    expect(within(dialog).getByTestId('clean-confirm-no-remake')).toHaveTextContent('다시 만드는 명령을 알지 못하는 부품 폴더 2개는 바로 지우지 않고 휴지통으로 보냅니다.')
    expect(within(dialog).getByTestId('clean-confirm-trash-dirs')).toHaveTextContent('폴더 2개는 보내기 직전에 안을 다시 살핍니다.')
    expect(within(dialog).getByTestId('clean-confirm-trash-off')).toHaveTextContent(
      'E: 에서는 휴지통을 쓸 수 없습니다 — 이 드라이브에는 휴지통이 없습니다. 이 드라이브의 휴지통 대상은 지우지 않습니다.',
    )
  })

  it('비울 수 있는 것이 없으면 [0개 비우기]는 눌리지 않고 까닭을 적는다', async () => {
    const fake = diskServer(overviewOn())
    fake.state.plan = plan({ purge: { count: 0, bytes: 0 }, trash: { count: 0, bytes: 0 }, ask: { count: 0, bytes: 0 }, lines: [], purgeDirs: [], remakeSample: null })
    const { dialog } = await toConfirm(fake)
    const go = within(dialog).getByTestId('clean-confirm-go')
    expect(go).toHaveAttribute('aria-disabled', 'true')
    expect(within(dialog).getByTestId('clean-confirm-nothing')).toHaveTextContent('비울 수 있는 것이 없습니다.')
    expect(within(dialog).queryByTestId('clean-confirm-ask')).not.toBeInTheDocument()
    expect(within(dialog).queryByTestId('clean-confirm-purge')).not.toBeInTheDocument()
    fireEvent.click(go)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(sentTo(fake, '/v1/disk/cleanup/runs')).toEqual([])
  })

  it('확인하는 사이 바뀌었으면(plan-changed) 대화 상자를 닫지 않고 새 계획으로 다시 그린다 — 체크는 처음 값으로 돌아간다', async () => {
    const fake = diskServer(overviewOn())
    const next = plan({ planId: NEW_PLAN_ID, picked: 21, purge: { count: 13, bytes: 20 * GB } })
    let asked = 0
    fake.state.start = () => {
      asked += 1
      return asked === 1 ? { started: false, why: 'plan-changed', plan: next } : { started: true, state: fake.state.run }
    }
    const { dialog } = await toConfirm(fake)
    fireEvent.click(within(dialog).getByTestId('clean-confirm-ask'))
    fireEvent.click(within(dialog).getByTestId('clean-confirm-go'))
    const alert = await within(dialog).findByTestId('clean-confirm-alert')
    expect(alert).toHaveAttribute('role', 'alert')
    expect(alert).toHaveTextContent('확인하는 사이에 바뀐 것이 있습니다. 숫자를 다시 보고 눌러 주세요.')
    expect(page.getByTestId('clean-confirm')).toHaveAttribute('data-plan-id', NEW_PLAN_ID)
    expect((within(dialog).getByTestId('clean-confirm-ask') as HTMLInputElement).checked).toBe(false)
    expect(within(dialog).getByTestId('clean-confirm-title')).toHaveTextContent(/^비우기 전 확인 — 19개 · 22\.1GB$/)
    expect(within(dialog).getByTestId('clean-confirm-now')).toHaveTextContent(/^$/)
    expect(page.queryByTestId('disk-cleaning')).not.toBeInTheDocument()
    // 다시 누르면 새 계획의 번호와 숫자로 보낸다.
    fireEvent.click(within(dialog).getByTestId('clean-confirm-go'))
    await page.findByTestId('disk-cleaning')
    expect((sentTo(fake, '/v1/disk/cleanup/runs') as { planId: string; includeAsk: boolean }[]).map((one) => [one.planId, one.includeAsk])).toEqual([
      [PLAN_ID, true],
      [NEW_PLAN_ID, false],
    ])
  })

  it('오래된 확인(plan-expired) · 실행 요청의 실패는 같은 자리의 알림으로 보이고, 새 계획을 만들 수 없으면 닫고 판에 알린다', async () => {
    const expired = diskServer(overviewOn())
    expired.state.start = () => ({ started: false, why: 'plan-expired', plan: plan({ planId: NEW_PLAN_ID }) })
    const first = await toConfirm(expired)
    fireEvent.click(within(first.dialog).getByTestId('clean-confirm-go'))
    expect(await within(first.dialog).findByTestId('clean-confirm-alert')).toHaveTextContent('확인한 지 오래됐습니다. 다시 확인해 주세요.')
    first.unmount()

    const failing = diskServer(overviewOn())
    const second = renderRealApp('/pc/disk', [http.post(apiAt('/v1/disk/cleanup/runs'), () => fail(409, '지금은 찾는 중입니다. 끝난 뒤에 비워 주세요')), ...failing.handlers])
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('tray-clean'))
    const dialog = await page.findByTestId('clean-confirm')
    fireEvent.click(within(dialog).getByTestId('clean-confirm-go'))
    expect(await within(dialog).findByTestId('clean-confirm-alert')).toHaveTextContent('지금은 찾는 중입니다. 끝난 뒤에 비워 주세요')
    expect(within(dialog).getByTestId('clean-confirm-go')).toHaveTextContent(/^20개 비우기$/)
    second.unmount()

    const gone = diskServer(overviewOn())
    gone.state.start = () => ({ started: false, why: 'plan-changed', plan: null })
    const last = await toConfirm(gone)
    fireEvent.click(within(last.dialog).getByTestId('clean-confirm-go'))
    expect(await page.findByTestId('tray-clean-error')).toHaveTextContent('확인하는 사이에 바뀐 것이 있습니다. 숫자를 다시 보고 눌러 주세요.')
    await waitFor(() => expect(page.queryByTestId('clean-confirm')).not.toBeInTheDocument())
  })

  it('계획 요청이 실패하면 대화 상자를 열지 않고 판 안에 까닭을 그린다 — 단추 글은 제자리로 돌아온다', async () => {
    const refused = diskServer(overviewOn())
    const view = renderRealApp('/pc/disk', [http.post(apiAt('/v1/disk/cleanup/plans'), () => fail(409, '결과가 새로 바뀌었습니다. 화면을 다시 불러 주세요')), ...refused.handlers])
    await page.findByTestId('disk-result')
    const before = refused.asked.filter((one) => one === 'GET /v1/disk').length
    fireEvent.click(page.getByTestId('tray-clean'))
    expect(await page.findByTestId('tray-clean-error')).toHaveTextContent('결과가 새로 바뀌었습니다. 화면을 다시 불러 주세요')
    expect(page.queryByTestId('clean-confirm')).not.toBeInTheDocument()
    expect(page.getByTestId('tray-clean')).toHaveTextContent(/^58개 비우기$/)
    // 결과가 바뀌었다는 거절이면 첫 화면의 값을 다시 받는다.
    await waitFor(() => expect(refused.asked.filter((one) => one === 'GET /v1/disk').length).toBeGreaterThan(before))
    view.unmount()

    // 서버에 닿지 못했을 때의 한 문장.
    const down = diskServer(overviewOn())
    renderRealApp('/pc/disk', [http.post(apiAt('/v1/disk/cleanup/plans'), () => HttpResponse.error()), ...down.handlers])
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('tray-clean'))
    const error = await page.findByTestId('tray-clean-error')
    expect(error).toHaveTextContent(/^서버에 닿지 못했습니다\. 잠시 뒤 다시 눌러 주세요\.$/)
    expect(error).toHaveAttribute('role', 'alert')
    expect(page.queryByTestId('clean-confirm')).not.toBeInTheDocument()
    expect(page.getByTestId('tray-clean')).toHaveAttribute('aria-disabled', 'false')
  })
})

describe('비우기 — 비우는 중', () => {
  it('첫 화면의 그 자리에 단계 · 숫자 · 지금 하는 것을 보이고, [그만]은 멈추라는 요청을 한 번 보낸다', async () => {
    const { fake } = open('/pc/disk', diskServer(cleaningOverview()))
    const box = await page.findByTestId('disk-cleaning')
    // 바뀌는 알림은 단계 글 하나뿐이다(숫자는 초마다 바뀌어 읽개에 알리지 않는다).
    const said = within(box).getAllByRole('status')
    expect(said).toHaveLength(1)
    expect(said[0]).toHaveTextContent(/^휴지통으로 보내는 중…$/)
    expect(within(box).getByTestId('disk-cleaning-progress')).toHaveTextContent(/^3 \/ 20개 · 지금: loan-export\.csv\.crdownload$/)
    expect(box).toHaveTextContent('폴더가 많으면 오래 걸립니다.')
    expect(within(box).getByTestId('disk-cleaning-note')).toHaveTextContent('지금 하던 것까지만 하고 멈춥니다. 이미 비운 것은 그대로입니다 — 휴지통으로 간 것은 휴지통에 있습니다.')
    expect(box.querySelector('progress, [role="progressbar"]')).toBeNull()
    await waitFor(() => expect(fake.asked).toContain(`GET /v1/disk/cleanup/runs/${CLEANUP_ID}`))
    // 진행이 바뀌면 따라 바뀐다.
    fake.state.run = cleanupRun({ step: 'purge', progress: { total: 20, done: 9, current: 'node_modules' } })
    await waitFor(() => expect(within(box).getByTestId('disk-cleaning-step')).toHaveTextContent(/^부품 폴더를 지우는 중…$/))
    expect(within(box).getByTestId('disk-cleaning-progress')).toHaveTextContent(/^9 \/ 20개 · 지금: node_modules$/)

    const stop = within(box).getByTestId('clean-stop')
    expect(stop).toHaveTextContent(/^그만$/)
    fireEvent.click(stop)
    await waitFor(() => expect(stop).toHaveTextContent(/^멈추는 중…$/))
    expect(stop).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(stop)
    await waitFor(() => expect(posts(fake)).toEqual([`POST /v1/disk/cleanup/runs/${CLEANUP_ID}/stop`]))
  })

  it('비우는 동안에는 [다시 찾기] · [비울 것이 아님]이 눌리지 않고 까닭을 적는다. 다른 화면에서는 판 위에 같은 상자가 보인다', async () => {
    const home = open('/pc/disk', diskServer(cleaningOverview()))
    await page.findByTestId('disk-cleaning')
    const again = page.getByTestId('disk-again')
    expect(again).toHaveAttribute('aria-disabled', 'true')
    expect(page.getByTestId('disk-last-took')).toHaveTextContent(/^비우는 중입니다\.$/)
    fireEvent.click(again)
    const row = page.getAllByTestId('disk-rule').find((one) => one.getAttribute('data-rule') === 'installer')!
    fireEvent.click(within(row).getByTestId('disk-rule-open'))
    const findings = await page.findAllByTestId('disk-finding')
    const dismiss = within(findings[0]!).getByTestId('disk-dismiss')
    expect(dismiss).toHaveAttribute('aria-disabled', 'true')
    expect(page.getByTestId('disk-findings-busy')).toHaveTextContent('비우는 중입니다.')
    fireEvent.click(dismiss)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(posts(home.fake)).toEqual([])
    home.unmount()

    for (const path of ['/pc/disk/code', '/pc/disk/same', '/pc/disk/sizes']) {
      const view = open(path, diskServer(cleaningOverview()))
      const box = await page.findByTestId('disk-cleaning')
      const tray = page.getByTestId('disk-tray')
      expect(box.compareDocumentPosition(tray) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(page.getAllByTestId('disk-cleaning')).toHaveLength(1)
      view.unmount()
    }
  })

  it('진행을 받아 오지 못하면 그렇다고 적는다 — 비우기가 멈췄다고 하지 않는다', async () => {
    const fake = diskServer(cleaningOverview())
    renderRealApp('/pc/disk', [http.get(apiAt('/v1/disk/cleanup/runs/:id'), () => fail(500, '진행을 읽지 못했습니다')), ...fake.handlers])
    const lost = await page.findByTestId('disk-cleaning-lost', undefined, { timeout: 5000 })
    expect(lost).toHaveTextContent('진행을 받아 오지 못했습니다. 비우기는 계속 돌고 있을 수 있습니다. 잠시 뒤 저절로 다시 묻습니다.')
    // 상자는 그대로 남고(첫 화면의 값으로), [그만]도 그대로다.
    expect(page.getByTestId('disk-cleaning')).toBeInTheDocument()
    expect(page.getByTestId('clean-stop')).toBeInTheDocument()
  })

  it('멈추라는 요청이 실패하면 다시 누르라고 적는다', async () => {
    const fake = diskServer(cleaningOverview())
    renderRealApp('/pc/disk', [http.post(apiAt('/v1/disk/cleanup/runs/:id/stop'), () => fail(500, '전하지 못했습니다')), ...fake.handlers])
    fireEvent.click(await page.findByTestId('clean-stop'))
    expect(await page.findByTestId('clean-stop-failed')).toHaveTextContent('멈추라는 말을 전하지 못했습니다. 다시 눌러 주세요.')
    expect(page.getByTestId('clean-stop')).toHaveTextContent(/^그만$/)
  })
})

describe('비우기 — 끝난 뒤', () => {
  it('도는 것을 직접 보다가 끝나면 초점이 첫 줄로 가고, 생긴 공간 · 휴지통 · 남은 공간 · 건너뛴 까닭을 적는다', async () => {
    const fake = diskServer(cleaningOverview())
    open('/pc/disk', fake)
    await page.findByTestId('disk-cleaning')
    endRun(fake, cleanupDone())
    const box = await page.findByTestId('disk-cleaned')
    const head = within(box).getByTestId('disk-cleaned-head')
    expect(head).toHaveTextContent(/^19개를 비웠습니다\. 2개는 건너뛰었습니다\.$/)
    await waitFor(() => expect(head).toHaveFocus())
    expect(within(within(box).getByTestId('disk-cleaned-lines')).getAllByRole('listitem').map((one) => one.textContent)).toEqual([
      '방금 생긴 공간 21.4GB — 바로 지운 폴더 14개',
      '윈도우에서 휴지통을 비우면 +1.8GB — 휴지통으로 보낸 5개',
      'C: 남은 공간 62.4GB / 512GB · 비우기 전에는 41GB',
      '아직 남은 비울 것 39.3GB',
      '건너뛴 것 2개 — 드라이브 맨 위 바로 아래에 있는 것은 이 화면에서 비우지 않습니다. 직접 정리해 주세요 1개 · 찾은 뒤에 바뀌었습니다 1개',
    ])
    expect(within(box).getByRole('link', { name: '정리 기록 보기 ›' })).toHaveAttribute('href', '/pc/disk/log')
    expect(within(box).queryByTestId('disk-cleaned-partial')).not.toBeInTheDocument()
    expect(within(box).queryByTestId('disk-cleaned-unverified')).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-cleaning')).not.toBeInTheDocument()
    // 단추가 다시 눌린다.
    await waitFor(() => expect(page.getByTestId('tray-clean')).toHaveAttribute('aria-disabled', 'false'))

    // [닫기]를 누르면 이 탭에서는 다시 보이지 않는다.
    fireEvent.click(within(box).getByTestId('disk-cleaned-close'))
    expect(page.queryByTestId('disk-cleaned')).not.toBeInTheDocument()
    expect(window.sessionStorage.getItem(CLEANED_SEEN_KEY)).toBe(CLEANUP_ID)
  })

  it('이미 끝난 비우기를 나중에 보면 상자는 보이되 초점을 옮기지 않는다. 닫은 것은 다시 열어도 보이지 않는다', async () => {
    const done = cleaningOverview(cleanupDone())
    const first = open('/pc/disk', diskServer(done))
    const head = await page.findByTestId('disk-cleaned-head')
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(head).not.toHaveFocus()
    expect(first.fake.asked.filter((one) => one.startsWith('GET /v1/disk/cleanup/runs/'))).toEqual([])
    first.unmount()

    window.sessionStorage.setItem(CLEANED_SEEN_KEY, CLEANUP_ID)
    open('/pc/disk', diskServer(done))
    await page.findByTestId('disk-result')
    expect(page.queryByTestId('disk-cleaned')).not.toBeInTheDocument()
  })

  it('일부만 지운 폴더 · 확인하지 못한 것은 주의 줄 둘로 따로 적고, 멈춤 · 도중에 멈춤 · 끝내지 못함은 첫 줄이 다르다', async () => {
    const broken = cleanupDone({
      status: 'halted',
      error: '휴지통이 여러 번 잇달아 실패해 멈췄습니다',
      totals: cleanupTotals({
        purged: { count: 3, bytes: 2 * GB },
        partial: { count: 2, bytes: GB },
        unverified: { count: 1, bytes: 1000 },
        failed: { count: 4, bytes: 1000 },
        notRun: { count: 9, bytes: GB },
      }),
      skippedWhy: [],
      drives: [],
    })
    const first = open('/pc/disk', diskServer(cleaningOverview(broken)))
    const box = await page.findByTestId('disk-cleaned')
    const head = within(box).getByTestId('disk-cleaned-head')
    // 서버의 글에 마침표가 없으면 하나 붙인다 — 뒷글과 붙어 보이지 않게.
    expect(head).toHaveTextContent(/^휴지통이 여러 번 잇달아 실패해 멈췄습니다\. 남은 9개는 손대지 않았습니다\.$/)
    expect(head.querySelector('strong')).toHaveTextContent('휴지통이 여러 번 잇달아 실패해 멈췄습니다')
    const partial = within(box).getByTestId('disk-cleaned-partial')
    expect(partial).toHaveTextContent('일부만 지운 폴더 2개 — 저장소에서 다시 만드는 명령을 돌려야 합니다. 정리 기록 보기 ›')
    expect(partial.querySelector('strong')).toHaveTextContent(/^일부만 지운 폴더 2개$/)
    expect(within(box).getByTestId('disk-cleaned-unverified')).toHaveTextContent('휴지통에 들어갔는지 확인하지 못한 것이 1개 있습니다. 정리 기록에서 무엇인지 봐 주세요.')
    for (const one of [head, partial, within(box).getByTestId('disk-cleaned-unverified')]) expect(one.className).toContain('amber')
    const lines = within(within(box).getByTestId('disk-cleaned-lines')).getAllByRole('listitem').map((one) => one.textContent)
    expect(lines).toContain('지우지 못한 것 4개 — 그대로 있습니다')
    // 0인 줄은 적지 않는다.
    expect(lines.some((text) => text?.startsWith('윈도우에서 휴지통을 비우면'))).toBe(false)
    expect(lines.some((text) => text?.startsWith('건너뛴 것'))).toBe(false)
    first.unmount()

    const stopped = open('/pc/disk', diskServer(cleaningOverview(cleanupDone({ status: 'stopped', totals: cleanupTotals({ trashed: { count: 3, bytes: GB }, notRun: { count: 17, bytes: GB } }) }))))
    expect(await page.findByTestId('disk-cleaned-head')).toHaveTextContent(/^멈췄습니다\. 3개를 비웠고 17개는 손대지 않았습니다\.$/)
    stopped.unmount()

    // failed 는 두 가지다 — 서버가 적은 까닭을 그대로 앞세운다. 꺼지지 않았는데 꺼졌다고 알리지 않는다.
    const off = open('/pc/disk', diskServer(cleaningOverview(cleanupDone({ status: 'failed', error: '비우는 중에 프로그램이 꺼졌습니다' }))))
    const offHead = await page.findByTestId('disk-cleaned-head')
    expect(offHead).toHaveTextContent(/^비우는 중에 프로그램이 꺼졌습니다\. 어디까지 했는지는 정리 기록에 있습니다\.$/)
    expect(offHead.querySelector('strong')).toHaveTextContent(/^비우는 중에 프로그램이 꺼졌습니다\.$/)
    expect(offHead.className).toContain('amber')
    off.unmount()

    const crashed = open('/pc/disk', diskServer(cleaningOverview(cleanupDone({ status: 'failed', error: '비우다가 멈췄습니다(장부에 적지 못했습니다)' }))))
    const crashedHead = await page.findByTestId('disk-cleaned-head')
    expect(crashedHead).toHaveTextContent(/^비우다가 멈췄습니다\(장부에 적지 못했습니다\)\. 어디까지 했는지는 정리 기록에 있습니다\.$/)
    expect(crashedHead.querySelector('strong')).toHaveTextContent(/^비우다가 멈췄습니다\(장부에 적지 못했습니다\)\.$/)
    expect(crashedHead).not.toHaveTextContent('꺼졌')
    crashed.unmount()

    // 이미 마침표로 끝난 까닭에는 더 찍지 않는다.
    const dotted = open('/pc/disk', diskServer(cleaningOverview(cleanupDone({ status: 'halted', error: '휴지통 기능을 부를 수 없어 멈췄습니다.', totals: cleanupTotals({ notRun: { count: 4, bytes: GB } }) }))))
    expect(await page.findByTestId('disk-cleaned-head')).toHaveTextContent(/^휴지통 기능을 부를 수 없어 멈췄습니다\. 남은 4개는 손대지 않았습니다\.$/)
    dotted.unmount()

    // 까닭이 없을 때만 굳은 글 — 이것도 꺼졌다고 잘라 말하지 않는다.
    open('/pc/disk', diskServer(cleaningOverview(cleanupDone({ status: 'failed' }))))
    const bare = await page.findByTestId('disk-cleaned-head')
    expect(bare).toHaveTextContent(/^비우기를 끝내지 못했습니다\. 어디까지 했는지는 정리 기록에 있습니다\.$/)
    expect(bare.querySelector('strong')).toBeNull()
  })

  it('정리 기록 — failed 는 「끝내지 못함」으로 적고, 펼치면 서버가 적은 까닭이 꺼짐 · 오류 둘 다 그대로 보인다', async () => {
    const fake = diskServer()
    fake.state.logRuns = [
      cleanupDone({ cleanupId: 'dcl_03example', status: 'failed', error: '비우는 중에 프로그램이 꺼졌습니다' }),
      cleanupDone({ cleanupId: 'dcl_04example', status: 'failed', error: '비우다가 멈췄습니다(장부에 적지 못했습니다)' }),
    ]
    open('/pc/disk/log', fake)
    const runs = await page.findAllByTestId('disk-log-run')
    expect(runs).toHaveLength(2)
    for (const run of runs) {
      expect(within(run).getByTestId('disk-log-status')).toHaveTextContent(/^끝내지 못함$/)
      fireEvent.click(within(run).getByTestId('disk-log-open'))
    }
    await waitFor(() => expect(page.getAllByTestId('disk-log-items')).toHaveLength(2))
    const opened = page.getAllByTestId('disk-log-items')
    expect(opened[0]).toHaveTextContent('비우는 중에 프로그램이 꺼졌습니다.')
    expect(opened[1]).toHaveTextContent('비우다가 멈췄습니다(장부에 적지 못했습니다)')
    expect(opened[1]).not.toHaveTextContent('꺼졌')
  })

  it('결과 표 아래에 비운 것 · 바뀐 것 · 비우다 만 것을 적고, 남은 공간이 비운 뒤의 값이면 그렇게 적는다', async () => {
    const data = overviewOn({ result: result({ removed: { count: 19, bytes: Math.round(23.2 * GB) }, changed: 3, broken: 2, freeAsOf: 'cleanup' }) })
    open('/pc/disk', diskServer(data))
    await page.findByTestId('disk-result')
    expect(page.getByTestId('disk-result-removed')).toHaveTextContent(/^이 결과에서 비운 것 19개 23\.2GB$/)
    const changed = page.getByTestId('disk-result-changed')
    expect(changed).toHaveTextContent('찾은 뒤 바뀌어 고를 수 없게 된 것 3개 — 다시 찾으면 목록이 새로 맞춰집니다.')
    expect(within(changed).getByRole('button', { name: '다시 찾기' })).toBeInTheDocument()
    const broken = page.getByTestId('disk-result-broken')
    expect(broken).toHaveTextContent('이 프로그램이 비우다 만 것 2개 — 정리 기록에서 무엇인지 봐 주세요.')
    expect(broken.className).toContain('amber')
    expect(within(broken).getByRole('link', { name: '정리 기록 ›' })).toHaveAttribute('href', '/pc/disk/log')
    expect(page.getAllByTestId('disk-free')[0]).toHaveTextContent('(마지막으로 비운 뒤의 값)')
  })

  it('규칙을 펼치면 비운 줄 · 바뀐 줄의 접힌 목록이 있고, 펼칠 때 그 상태로 묻는다. 그 줄에는 체크 상자가 없고 까닭을 적는다', async () => {
    const fake = diskServer(overviewOn())
    const group = fake.state.overview.result!.groups.find((one) => one.rules.some((line) => line.rule === 'parts-dir'))!
    const line = group.rules.find((one) => one.rule === 'parts-dir')!
    line.removed = 4
    line.changed = 2
    fake.state.gone = (rule, wanted) => [finding(rule, 20, { state: wanted === 'removed' ? 'removed' : 'partial' }), finding(rule, 21, { state: wanted === 'removed' ? 'removed' : 'changed' })]
    open('/pc/disk', fake)
    await page.findByTestId('disk-result')
    const row = page.getAllByTestId('disk-rule').find((one) => one.getAttribute('data-rule') === 'parts-dir')!
    fireEvent.click(within(row).getByTestId('disk-rule-open'))
    await page.findAllByTestId('disk-finding')
    expect(page.getByTestId('disk-rule-removed')).toHaveTextContent('이 프로그램이 비운 줄 4개')
    expect(page.getByTestId('disk-rule-changed')).toHaveTextContent('바뀌었거나 비우다 만 줄 2개')
    expect(fake.asked.some((one) => one.includes('state=removed') || one.includes('state=changed'))).toBe(false)

    fireEvent.click(page.getByTestId('disk-rule-changed-show'))
    const rows = await within(await page.findByTestId('disk-rule-changed-rows')).findAllByTestId('disk-finding')
    expect(fake.asked.some((one) => one.includes('rule=parts-dir') && one.includes('state=changed'))).toBe(true)
    expect(within(rows[0]!).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(within(rows[0]!).queryByTestId('disk-dismiss')).not.toBeInTheDocument()
    const note = within(rows[0]!).getByTestId('disk-state-note')
    expect(note).toHaveTextContent(DISK.cleanup.logLinkLong)
    expect(note.className).toContain('amber')
    expect(within(note).getByRole('link')).toHaveAttribute('href', '/pc/disk/log')
  })
})

describe('디스크 정리 › 정리 기록', () => {
  it('아직 비운 것이 없으면 그렇게 적고 디스크 정리로 잇는다. 받는 중 · 실패도 구별해 보인다', async () => {
    const empty = open('/pc/disk/log')
    const view = await page.findByTestId('real-disk-log')
    expect(within(view).getByRole('heading', { level: 1 })).toHaveTextContent('디스크 정리 › 정리 기록')
    expect(view).toHaveTextContent('이 프로그램이 이 PC 의 원래 파일에 손댄 것은 모두 여기에 남습니다.')
    // 받는 동안에는 「아직 비운 것이 없습니다」라고 하지 않는다.
    expect(view).toHaveTextContent('정리 기록을 불러오는 중…')
    expect(page.queryByTestId('disk-log-empty')).not.toBeInTheDocument()
    const none = await page.findByTestId('disk-log-empty')
    expect(none).toHaveTextContent('아직 비운 것이 없습니다.')
    expect(within(none).getByRole('link')).toHaveAttribute('href', '/pc/disk')
    expect(empty.fake.asked).toContain('GET /v1/disk/cleanup/runs?page=1&pageSize=20')
    expect(posts(empty.fake)).toEqual([])
    empty.unmount()

    const fake = diskServer()
    renderRealApp('/pc/disk/log', [http.get(apiAt('/v1/disk/cleanup/runs'), () => fail(500, '기록을 읽지 못했습니다')), ...fake.handlers])
    expect(await page.findByText('기록을 읽지 못했습니다')).toBeInTheDocument()
    expect(page.queryByTestId('disk-log-empty')).not.toBeInTheDocument()
    expect(page.getByTestId('disk-log-retry')).toBeInTheDocument()
  })

  it('비우기마다 한 줄 — 다른 작업 공간에서 비운 것에는 그 이름을 적고, 평소와 다른 끝만 상태로 적는다', async () => {
    const fake = diskServer()
    fake.state.logRuns = [
      cleanupDone(),
      cleanupDone({
        cleanupId: 'dcl_02example',
        mine: false,
        workspaceName: '분관 장서 점검',
        status: 'halted',
        totals: cleanupTotals({ trashed: { count: 2, bytes: GB }, skipped: { count: 1, bytes: 1 }, failed: { count: 2, bytes: 1 }, partial: { count: 1, bytes: 1 }, unverified: { count: 1, bytes: 1 } }),
      }),
    ]
    open('/pc/disk/log', fake)
    const table = await page.findByTestId('disk-log-table')
    expect(within(table).getAllByRole('columnheader').map((one) => one.textContent)).toEqual(['언제', '바로 지움', '휴지통으로', '건너뜀 · 못 함', '상태', '펼치기'])
    const runs = within(table).getAllByTestId('disk-log-run')
    expect(runs).toHaveLength(2)
    expect(within(runs[0]!).getByTestId('disk-log-purged')).toHaveTextContent(/^14개 21\.4GB$/)
    expect(within(runs[0]!).getByTestId('disk-log-trashed')).toHaveTextContent(/^5개 1\.8GB$/)
    expect(within(runs[0]!).getByTestId('disk-log-missed')).toHaveTextContent(/^2개$/)
    expect(within(runs[0]!).getByTestId('disk-log-status')).toHaveTextContent(/^$/)
    expect(within(runs[0]!).queryByTestId('disk-log-workspace')).not.toBeInTheDocument()
    expect(within(runs[1]!).getByTestId('disk-log-workspace')).toHaveTextContent(/^작업 공간: 분관 장서 점검$/)
    // 건너뜀 · 못 함 = 건너뜀 + 지우지 못함 + 일부만 지움 + 확인하지 못함
    expect(within(runs[1]!).getByTestId('disk-log-missed')).toHaveTextContent(/^5개$/)
    expect(within(runs[1]!).getByTestId('disk-log-purged')).toHaveTextContent(/^-$|^—$|^–$/)
    expect(within(runs[1]!).getByTestId('disk-log-status')).toHaveTextContent(/^도중에 멈춤$/)
    // 여기서 되살리거나 다시 지우는 단추는 없다.
    expect(within(table).getAllByRole('button').map((one) => one.textContent)).toEqual(['펼치기', '펼치기'])
  })

  it('멈춘 비우기의 「건너뜀 · 못 함」 칸에는 손대지 않은 수를 적는다 — 빈칸(—)으로 두지 않는다', async () => {
    const fake = diskServer()
    fake.state.logRuns = [
      cleanupDone({ cleanupId: 'dcl_05example', status: 'stopped', totals: cleanupTotals({ trashed: { count: 1, bytes: GB }, notRun: { count: 59, bytes: GB } }) }),
      cleanupDone({ cleanupId: 'dcl_06example', status: 'halted', error: '휴지통 기능을 부를 수 없어 멈췄습니다.', totals: cleanupTotals({ skipped: { count: 2, bytes: 1 }, unverified: { count: 1, bytes: 1 }, notRun: { count: 7, bytes: GB } }) }),
      cleanupDone({ cleanupId: 'dcl_07example', totals: cleanupTotals({ trashed: { count: 3, bytes: GB } }) }),
    ]
    open('/pc/disk/log', fake)
    const missed = (await page.findAllByTestId('disk-log-run')).map((run) => within(run).getByTestId('disk-log-missed'))
    expect(missed[0]).toHaveTextContent(/^손대지 않음 59개$/)
    expect(missed[1]).toHaveTextContent(/^3개 · 손대지 않음 7개$/)
    expect(missed[2]).toHaveTextContent(/^—$/)
    expect(missed.map((one) => [one.getAttribute('data-value'), one.getAttribute('data-not-run')])).toEqual([['0', '59'], ['3', '7'], ['0', '0']])
  })

  it('펼치면 그 비우기의 줄을 묻는다 — 끝의 이름표 아홉 · 까닭 · 다시 만드는 명령과 [명령 복사] · 거르개', async () => {
    const fake = diskServer()
    fake.state.logRuns = [cleanupDone()]
    open('/pc/disk/log', fake)
    const run = (await page.findAllByTestId('disk-log-run'))[0]!
    const toggle = within(run).getByTestId('disk-log-open')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(fake.asked.some((one) => one.includes('/items'))).toBe(false)
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveTextContent(/^접기$/)
    const panel = await page.findByTestId('disk-log-items')
    expect(panel).toHaveAttribute('id', toggle.getAttribute('aria-controls'))
    const items = await within(panel).findAllByTestId('disk-log-item')
    expect(fake.asked).toContain(`GET /v1/disk/cleanup/runs/${CLEANUP_ID}/items?page=1&pageSize=100&show=all`)
    expect(items).toHaveLength(CLEANUP_ITEMS.length)
    // 값은 그대로 보이지 않고 이름표로만 보인다 — 아홉 가지 모두.
    const labels = items.map((one) => [one.getAttribute('data-outcome'), within(one).getByTestId('disk-log-outcome').textContent])
    expect(Object.fromEntries(labels)).toEqual(OUTCOME_LABEL)
    expect(new Set(Object.values(OUTCOME_LABEL)).size).toBe(9)
    for (const outcome of Object.keys(OUTCOME_LABEL)) expect(panel).not.toHaveTextContent(new RegExp(`(^|[^a-z-])${outcome}([^a-z-]|$)`))
    // 살펴봐야 하는 끝만 주의 빛이다.
    const marked = items.filter((one) => within(one).getByTestId('disk-log-outcome').className.includes('amber')).map((one) => one.getAttribute('data-outcome'))
    expect(marked.sort()).toEqual(['failed', 'partial', 'started', 'unverified'])

    const purged = items[0]!
    expect(within(purged).getByTestId('disk-log-path')).toHaveTextContent(/\\work\\reader-app\\node_modules$/)
    expect(within(purged).getByTestId('disk-log-path')).toHaveClass('font-mono')
    expect(within(purged).getByTestId('disk-log-remake')).toHaveTextContent(/^다시 만들려면 — reader-app 에서 npm ci명령 복사$/)
    expect(within(items[2]!).getByTestId('disk-log-why')).toHaveTextContent('드라이브 맨 위 바로 아래에 있는 것은 이 화면에서 비우지 않습니다. 직접 정리해 주세요')
    // 일부만 지운 폴더에도 명령이 있다. 휴지통으로 보낸 줄에는 없다.
    expect(within(items[4]!).getByTestId('disk-log-remake')).toHaveTextContent('loan-api 에서 npm ci')
    expect(within(items[1]!).queryByTestId('disk-log-remake')).not.toBeInTheDocument()
    expect(panel).toHaveTextContent('윈도우의 휴지통에서 되살릴 수 있습니다. 이 프로그램이 대신 되살리지는 않습니다.')

    const got: string[] = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => (got.push(text), Promise.resolve()) } })
    const copy = within(purged).getByTestId('disk-log-copy')
    expect(copy).toHaveAccessibleName('node_modules 을(를) 다시 만드는 명령 복사')
    fireEvent.click(copy)
    await waitFor(() => expect(copy).toHaveTextContent(DISK.common.copiedShort))
    expect(got).toEqual(['npm ci'])

    // 거르개 — 누르면 그 갈래로 다시 묻는다.
    const filters = within(panel).getAllByTestId('disk-log-filter')
    expect(filters.map((one) => one.textContent)).toEqual(['모두', '바로 지움', '휴지통으로', '건너뜀', '손대지 않음', '살펴볼 것'])
    expect(filters[0]).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(filters[5]!)
    await waitFor(() => expect(fake.asked).toContain(`GET /v1/disk/cleanup/runs/${CLEANUP_ID}/items?page=1&pageSize=100&show=trouble`))
    await waitFor(() => expect(within(panel).getAllByTestId('disk-log-item')).toHaveLength(4))
    expect(panel).toHaveTextContent('지우지 못했거나, 일부만 지웠거나, 끝을 확인하지 못한 것입니다.')
    expect(posts(fake)).toEqual([])
  })
})

describe('디스크 정리 › 기준 — 지우기를 켜 둔 값', () => {
  it('첫 화면의 값을 받아 켜 둔 때를 보이고, [끄기]를 누르면 끈 뒤 초점을 그 줄로 옮기고 알린다', async () => {
    const { fake } = open('/pc/disk/rules', diskServer(overviewOn()))
    const view = await page.findByTestId('real-disk-rules')
    // 받는 동안에는 켜 둠 · 꺼 둠 어느 쪽으로도 적지 않는다.
    expect(within(view).getByTestId('disk-rules-cleanup')).toHaveTextContent('확인하는 중…')
    const line = await within(view).findByTestId('disk-rules-cleanup-line')
    expect(line).toHaveTextContent(/^이 화면에서 지우기: 켜 둠\(.+\)$/)
    expect(fake.asked).toEqual(['GET /v1/disk'])
    const off = within(view).getByTestId('disk-rules-cleanup-off')
    expect(off).toHaveTextContent(/^끄기$/)
    expect(within(view).getAllByRole('button')).toEqual([off])
    fireEvent.click(off)
    await waitFor(() => expect(line).toHaveTextContent(/^이 화면에서 지우기: 꺼 둠$/))
    expect(sentTo(fake, '/v1/disk/cleanup/setting')).toEqual([{ enabled: false }])
    expect(within(view).queryByTestId('disk-rules-cleanup-off')).not.toBeInTheDocument()
    await waitFor(() => expect(line).toHaveFocus())
    const said = within(view).getByTestId('disk-rules-cleanup-said')
    expect(said).toHaveAttribute('role', 'status')
    expect(said).toHaveTextContent(/^지우기를 껐습니다\.$/)
  })

  it('비우는 중에는 [끄기]가 눌리지 않고 까닭을 적는다. 첫 화면의 값을 받지 못하면 그렇다고 적고 다시 불러올 수 있다', async () => {
    const busy = open('/pc/disk/rules', diskServer(cleaningOverview()))
    const off = await page.findByTestId('disk-rules-cleanup-off')
    expect(off).toHaveAttribute('aria-disabled', 'true')
    expect(page.getByTestId('disk-rules-cleanup-busy')).toHaveTextContent('비우는 중입니다. 끝난 뒤에 끌 수 있습니다.')
    fireEvent.click(off)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(posts(busy.fake)).toEqual([])
    busy.unmount()

    let failing = true
    const fake = diskServer(overviewOn())
    renderRealApp('/pc/disk/rules', [http.get(apiAt('/v1/disk'), () => (failing ? fail(500, '장부를 읽지 못했습니다') : undefined)), ...fake.handlers])
    await page.findByText('장부를 읽지 못했습니다')
    const box = page.getByTestId('disk-rules-cleanup')
    expect(box).toHaveTextContent('장부를 읽지 못했습니다')
    expect(within(box).queryByTestId('disk-rules-cleanup-line')).not.toBeInTheDocument()
    // 기준표는 받지 못해도 그대로 보인다.
    expect(page.getAllByTestId('disk-rules-row')).toHaveLength(11)
    failing = false
    fireEvent.click(within(box).getByTestId('disk-rules-cleanup-retry'))
    expect(await page.findByTestId('disk-rules-cleanup-line')).toHaveTextContent(/켜 둠/)
  })
})

describe('디스크 정리 화면의 작은 확인들', () => {
  it('도중까지만 훑은 드라이브가 있고 훑지 않은 곳이 0군데면 「훑지 않은 곳 0군데」 대신 「도중까지만 훑었습니다」를 적는다', async () => {
    const data = overview({
      result: result({
        drives: [scannedDrive({ walk: 'cut', truncated: true })],
        untouched: untouched({ notEntered: 0, notEnteredTop: [], sizedOnly: { count: 0, bytes: 0 } }),
      }),
    })
    open('/pc/disk', diskServer(data))
    await page.findByTestId('disk-result')
    const head = page.getByTestId('disk-result-head')
    expect(page.getByTestId('disk-result-cut')).toHaveTextContent(/^C: 는 도중까지만 훑었습니다$/)
    expect(head.parentElement).not.toHaveTextContent('훑지 않은 곳 0군데')
    expect(page.queryByTestId('disk-untouched-link')).not.toBeInTheDocument()
  })

  it('답하지 않은 드라이브 · 읽을 수 없는 드라이브는 까닭을 갈라 적는다', async () => {
    const data = overview({
      result: result({
        drives: [scannedDrive(), scannedDrive({ id: DRV_E, label: 'E:', path: 'E:\\', walk: 'no-answer' }), scannedDrive({ id: 'drv_f', label: 'F:', path: 'F:\\', walk: 'unreadable' })],
      }),
    })
    open('/pc/disk', diskServer(data))
    await page.findByTestId('disk-result')
    expect(page.getByTestId('disk-result-head')).toHaveTextContent(/^C: 를 훑어 찾았습니다 · /)
    expect(page.getAllByTestId('disk-result-unseen').map((one) => one.textContent)).toEqual(['E: 가 답하지 않아 훑지 못했습니다', 'F: 는 읽을 수 없어 훑지 못했습니다'])
    expect(page.getAllByTestId('disk-usage').map((one) => one.getAttribute('data-drive-id'))).toEqual([DRV_C])
  })

  it('「크기와 나이로 보기」 — 이름과 드라이브 글자 사이에 구분 글자가 있다(붙여 읽히지 않는다)', async () => {
    open('/pc/disk/sizes')
    const rows = await page.findAllByTestId('disk-size-row')
    for (const row of rows.slice(0, 3)) expect(row.querySelector('th, td:not([data-testid="disk-size-check-cell"])')?.textContent).toMatch(/\S · [A-Z]:/)
    expect(rows[0]!.innerHTML).not.toContain('ml-2')
  })

  it('첫 화면의 「올리지 않는 것 보기 ›」 · 「크기와 나이로 보기 ›」 링크는 글 안에서 갈리지 않는다', async () => {
    open('/pc/disk')
    await page.findByTestId('disk-result')
    for (const id of ['disk-never', 'disk-unjudged']) {
      const line = page.getByTestId(id)
      expect(line).toHaveClass('flex', 'flex-wrap')
      expect(within(line).getByRole('link')).toHaveClass('whitespace-nowrap')
    }
  })

  it('「절대 올리지 않는 것」의 줄마다 까닭이 있다(빈 칸이 없다)', async () => {
    open('/pc/disk/rules')
    const never = await page.findByTestId('disk-rules-never')
    for (const row of within(never).getAllByRole('row').slice(1)) {
      const cells = within(row).getAllByRole('cell')
      expect(cells.at(-1)?.textContent?.trim().length).toBeGreaterThan(5)
    }
  })

  it('크기 문턱은 십진 단위로 딱 떨어지게 적는다 — 10MB · 100MB · 1GB', () => {
    expect(DISK.sizes).toBeDefined()
    const all = JSON.stringify(DISK, (_key, value: unknown) => (typeof value === 'function' ? String(value) : value))
    expect(all).not.toMatch(/10\.5MB|105MB|1\.07GB|1\.1GB/)
  })
})
