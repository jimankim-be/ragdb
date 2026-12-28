import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { delay, http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { sayDisk } from '../../disk/export'
import { PICK_KEY, reloadPick } from '../../disk/selection'
import { DISK } from '../../disk/text'
import { status } from '../../test/fixtures'
import {
  DRV_C,
  DRV_E,
  DRV_S,
  DRV_Z,
  DUP_GROUPS,
  FOLDER_LOCKED,
  IDLE_REPOS,
  NEW_SCAN_ID,
  SIZE_ROWS,
  codeResponse,
  codeRepo,
  findingsOf,
  SCAN_ID,
  daysAgo,
  diskServer,
  drives,
  dupsResponse,
  finding,
  overview,
  readyOverview,
  result,
  runningScan,
  scan,
  scannedDrive,
  scannedDrives,
  seqOf,
  sizeRow,
  stats,
  untouched,
  type DiskFake,
} from '../../test/disk-fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../../test/render'
import { SURVEY_ID, estimate, surveyDone, surveyList } from '../../test/survey-fixtures'
import { SMALL, WALK_ID, doneAt, fakeWalk, runningAt, seedWalk } from '../../test/walk-fixtures'
import { clearWalk } from '../survey/walk-memory'
import { CANCELED_KEY, FAILED_SEEN_KEY, diskWhen, diskWhenParts, oldResultDays } from './helpers'

const GB = 1_000_000_000
const PATHS = ['/pc/disk', '/pc/disk/rules', '/pc/disk/code', '/pc/disk/same', '/pc/disk/sizes'] as const

beforeEach(() => {
  window.sessionStorage.clear()
  reloadPick()
  sayDisk('')
})

function open(path: string, fake: DiskFake = diskServer()) {
  return { fake, ...renderRealApp(path, fake.handlers) }
}

function ruleRow(rule: string): HTMLElement {
  const found = page.getAllByTestId('disk-rule').find((row) => row.getAttribute('data-rule') === rule)
  if (found === undefined) throw new Error(`규칙 줄이 없습니다: ${rule}`)
  return found
}

function findingRow(seq: number): HTMLElement {
  const found = page.getAllByTestId('disk-finding').find((row) => row.getAttribute('data-seq') === String(seq))
  if (found === undefined) throw new Error(`줄이 없습니다: ${seq}`)
  return found
}

function traySum(): { count: number; bytes: number } {
  const sum = page.getByTestId('tray-sum')
  return { count: Number(sum.getAttribute('data-count')), bytes: Number(sum.getAttribute('data-bytes')) }
}

function posts(fake: DiskFake): string[] {
  return fake.asked.filter((line) => !line.startsWith('GET '))
}

/** 클립보드를 가짜로 둔다. 받은 글을 적는다 */
function fakeClipboard(works = true): string[] {
  const got: string[] = []
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: (text: string) => {
        if (!works) return Promise.reject(new Error('denied'))
        got.push(text)
        return Promise.resolve()
      },
    },
  })
  return got
}

/** 내려받기를 가짜로 둔다. 만든 파일의 이름과 내용(Blob)을 적는다 */
function fakeDownload(): Array<{ name: string; blob: Blob }> {
  const made: Array<{ name: string; blob: Blob }> = []
  let last: Blob | null = null
  URL.createObjectURL = vi.fn((blob: Blob) => {
    last = blob
    return 'blob:disk-test'
  }) as typeof URL.createObjectURL
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (last !== null) made.push({ name: this.download, blob: last })
  })
  return made
}

function readBlob(blob: Blob): Promise<{ text: string; head: number[] }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('읽지 못했습니다'))
    reader.onload = () => {
      const bytes = new Uint8Array(reader.result as ArrayBuffer)
      resolve({ text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes), head: [...bytes.slice(0, 3)] })
    }
    reader.readAsArrayBuffer(blob)
  })
}

describe('디스크 정리 — 메뉴와 주소', () => {
  it('「내 PC」 묶음이 ⑤ 와 기록 사이에 번호 없이 있고, 아래 주소에서도 「디스크 정리」가 켜진다', async () => {
    const first = open('/pc/disk')
    const menu = await page.findByTestId('real-menu')
    const groups = within(menu).getAllByTestId('real-menu-group').map((group) => group.textContent)
    expect(groups.slice(-3)).toEqual(['⑤ 연결·설정', '내 PC', '기록'])
    const link = within(menu).getByRole('link', { name: '디스크 정리' })
    expect(link).toHaveAttribute('href', '/pc/disk')
    await waitFor(() => expect(link).toHaveAttribute('aria-current', 'page'))
    expect(await page.findByTestId('real-disk')).toBeInTheDocument()
    first.unmount()

    for (const [path, testId] of [
      ['/pc/disk/rules', 'real-disk-rules'],
      ['/pc/disk/code', 'real-disk-code'],
      ['/pc/disk/same', 'real-disk-dups'],
      ['/pc/disk/sizes', 'real-disk-sizes'],
    ] as const) {
      const view = open(path)
      expect(await page.findByTestId(testId)).toBeInTheDocument()
      await waitFor(() => expect(within(page.getByTestId('real-menu')).getByRole('link', { name: '디스크 정리' })).toHaveAttribute('aria-current', 'page'))
      view.unmount()
    }
  })

  it('아래 화면은 제목 아래 첫 줄에 부스러기와 [기준 보기]가 있고, 링크로 옮기면 초점이 제목으로 간다', async () => {
    open('/pc/disk/code')
    const crumb = await page.findByTestId('disk-crumb')
    expect(within(crumb).getByRole('link', { name: '디스크 정리' })).toHaveAttribute('href', '/pc/disk')
    expect(within(crumb).getByRole('link', { name: '기준 보기' })).toHaveAttribute('href', '/pc/disk/rules')
    // 주소로 바로 열었을 때는 초점을 옮기지 않는다.
    expect(page.getByRole('heading', { level: 1 })).not.toHaveFocus()
    fireEvent.click(within(crumb).getByRole('link', { name: '디스크 정리' }))
    const home = await page.findByTestId('real-disk')
    await waitFor(() => expect(within(home).getByRole('heading', { level: 1 })).toHaveFocus())
    expect(within(home).getByRole('heading', { level: 1 })).toHaveTextContent('디스크 정리')
  })
})

describe('디스크 정리 — 세 상태', () => {
  it('불러오는 중에는 그렇게 적고, 값이 오면 결과를 그린다', async () => {
    const fake = diskServer()
    renderRealApp('/pc/disk', [
      http.get(apiAt('/v1/disk'), async () => {
        await delay(150)
        return HttpResponse.json(overview())
      }),
      ...fake.handlers,
    ])
    const view = await page.findByTestId('real-disk')
    expect(within(view).getByText('불러오는 중…')).toBeInTheDocument()
    expect(page.queryByTestId('disk-totals')).not.toBeInTheDocument()
    expect(await page.findByTestId('disk-result')).toBeInTheDocument()
  })

  it('실패하면 서버가 적은 문장만 보이고, 합계에 0 을 보이지 않는다', async () => {
    renderRealApp('/pc/disk', [getJson('/v1/status', status()), http.get(apiAt('/v1/disk'), () => fail(500, '장부를 읽지 못했습니다'))])
    const view = await page.findByTestId('real-disk')
    expect(await within(view).findByRole('alert')).toHaveTextContent('장부를 읽지 못했습니다')
    expect(page.queryByTestId('disk-totals')).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-tray')).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-ready')).not.toBeInTheDocument()
  })

  it('서버가 아직 이 길을 모르면(404) 다시 켜라는 한 문장을 보인다', async () => {
    for (const path of ['/pc/disk', '/pc/disk/code', '/pc/disk/same', '/pc/disk/sizes']) {
      const view = renderRealApp(path, [getJson('/v1/status', status()), http.get(apiAt('/v1/disk'), () => fail(404, 'Route GET:/api/v1/disk not found'))])
      const alert = await page.findByRole('alert')
      expect(alert).toHaveTextContent('서버를 다시 켜면 디스크 정리를 쓸 수 있습니다.')
      expect(alert).not.toHaveTextContent('not found')
      view.unmount()
    }
  })

  it('넣기에서 살펴본 것이 없어도 찾기 전 상자가 뜬다 — 이끄는 글 바로 아래에 드라이브 고르기와 단추', async () => {
    const { fake } = open('/pc/disk', diskServer(readyOverview()))
    const ready = await page.findByTestId('disk-ready')
    expect(ready).toHaveTextContent('고른 드라이브를 통째로 훑어 비워도 되는 것을 찾습니다. 찾는 동안에는 읽기만 합니다.')
    const picker = within(ready).getByRole('group', { name: '훑을 드라이브' })
    expect(picker).toHaveAttribute('data-testid', 'disk-drives')
    // 차례: 이끄는 글 → 드라이브 → 단추
    const lead = within(ready).getByText(/^고른 드라이브를 통째로/)
    const start = within(ready).getByTestId('disk-start')
    expect(lead.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(picker.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(start).toHaveTextContent('비울 것 찾기')
    expect(page.getByTestId('disk-start-note')).toHaveTextContent('파일이 많으면 수십 분 걸릴 수 있습니다. 도중에 멈출 수 있고 다른 화면으로 가도 됩니다.')
    expect(within(ready).getAllByRole('button').map((one) => one.textContent)).toEqual(['비울 것 찾기'])
    // 넣기로 보내는 링크도, 살펴본 곳의 이름도 없다.
    expect(within(ready).queryByRole('link')).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-empty')).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-result')).not.toBeInTheDocument()
    expect(page.getByTestId('tray-none')).toHaveTextContent('고른 것이 없습니다.')
    expect(page.getByTestId('tray-export')).toBeDisabled()
    expect(page.getByTestId('tray-copy')).toBeDisabled()
    expect(fake.asked).toEqual(['GET /v1/disk'])
  })

  it('드라이브 줄 — 이 PC에 붙은 것은 체크 상자와 쓴 양 · 남은 공간, 네트워크 · 별명은 상자 없이 까닭만 적는다', async () => {
    open('/pc/disk', diskServer(readyOverview()))
    await page.findByTestId('disk-ready')
    const rows = page.getAllByTestId('disk-drive')
    expect(rows.map((row) => row.getAttribute('data-drive-id'))).toEqual([DRV_C, DRV_E, DRV_S, DRV_Z])
    expect(rows[0]).toHaveTextContent('C:쓴 양 471GB · 남은 공간 41GB')
    expect(within(rows[0]!).getByRole('checkbox', { name: 'C:' })).toBeChecked()
    expect(within(rows[1]!).getByRole('checkbox', { name: 'E:' })).toBeChecked()
    expect(within(rows[2]!).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(rows[2]).toHaveTextContent('C:\\sandbox\\shelf 의 다른 이름입니다. 훑지 않습니다.')
    expect(within(rows[3]!).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(rows[3]).toHaveTextContent('네트워크 드라이브는 훑지 않습니다.')
    expect(page.getByTestId('disk-drives')).toHaveTextContent('USB · 외장 디스크도 목록에 나옵니다. 훑지 않을 것은 체크를 빼 주세요.')
    // 경로를 적는 칸은 없다.
    expect(within(page.getByTestId('real-disk')).queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('드라이브를 하나도 고르지 않으면 시작하지 않고 까닭을 곁에 적는다. 고를 드라이브가 없으면 그 한 문장뿐이다', async () => {
    const { fake, unmount } = open('/pc/disk', diskServer(readyOverview()))
    await page.findByTestId('disk-ready')
    for (const box of page.getAllByTestId('disk-drive-check')) fireEvent.click(box)
    const start = page.getByTestId('disk-start')
    expect(start).toHaveAttribute('aria-disabled', 'true')
    expect(start).not.toBeDisabled()
    expect(start).toHaveAttribute('aria-describedby', 'disk-start-note')
    // 눌리지 않는 단추는 그렇게 보인다(공용 Button 에는 aria-disabled 의 모양이 없어 이 화면이 붙인다).
    expect(start.className).toMatch(/aria-disabled:opacity-50/)
    expect(start.className).toMatch(/aria-disabled:cursor-not-allowed/)
    expect(page.getByTestId('disk-start-note')).toHaveTextContent('드라이브를 하나 이상 골라 주세요.')
    fireEvent.click(start)
    await new Promise((done) => setTimeout(done, 80))
    expect(posts(fake)).toEqual([])
    expect(fake.sent).toEqual([])
    unmount()

    open('/pc/disk', diskServer(readyOverview({ drives: drives().filter((one) => one.kind !== 'local') })))
    expect(await page.findByTestId('disk-no-drives')).toHaveTextContent('훑을 수 있는 드라이브를 찾지 못했습니다.')
    expect(page.queryByTestId('disk-start')).not.toBeInTheDocument()
    expect(within(page.getByTestId('disk-ready')).queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('끝난 찾기가 없으면 줄 · 저장소 · 묶음 · 크기 목록을 묻지 않는다', async () => {
    for (const path of ['/pc/disk', '/pc/disk/code', '/pc/disk/same', '/pc/disk/sizes']) {
      const { fake, unmount } = open(path, diskServer(readyOverview()))
      if (path === '/pc/disk') await page.findByTestId('disk-ready')
      else expect(await page.findByTestId('disk-not-scanned')).toHaveTextContent('아직 비울 것을 찾아보지 않았습니다.')
      if (path !== '/pc/disk') expect(within(page.getByTestId('disk-not-scanned')).getByRole('link', { name: '디스크 정리로 가기' })).toHaveAttribute('href', '/pc/disk')
      await new Promise((done) => setTimeout(done, 80))
      expect(fake.asked).toEqual(['GET /v1/disk'])
      unmount()
    }
  })
})

describe('디스크 정리 — 결과', () => {
  it('부제 · 합계 줄 · 묶음 넷의 표를 보인다. 수는 서버가 준 그대로다', async () => {
    open('/pc/disk')
    const view = await page.findByTestId('disk-result')
    expect(view).toHaveTextContent('C: · E: 를 훑어 찾았습니다 · 항목 1,500,000개 · 3분 12초 걸림')
    expect(within(view).getByRole('link', { name: '기준 보기' })).toHaveAttribute('href', '/pc/disk/rules')
    // 넣기로 보내는 길은 없다.
    expect(within(view).queryByRole('link', { name: '살펴볼 곳 더하기' })).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-left')).not.toBeInTheDocument()
    for (const link of within(view).getAllByRole('link')) expect(link.getAttribute('href')).not.toMatch(/^\/ingest/)

    const sure = page.getByTestId('disk-total-sure')
    expect(sure).toHaveAttribute('data-value', '24700000000')
    expect(sure).toHaveAttribute('data-count', '58')
    expect(sure).toHaveTextContent('24.7GB · 58개 — 처음부터 체크돼 있습니다')
    expect(page.getByTestId('disk-total-likely')).toHaveTextContent('12.2GB · 210개 — 보고 고르세요')
    expect(page.getByTestId('disk-total-ask')).toHaveTextContent('2.4GB · 10개')
    // 남은 공간은 훑은 드라이브마다, 찾은 때의 값으로.
    expect(page.getAllByTestId('disk-free').map((one) => one.textContent)).toEqual(['C: 남은 공간41GB / 512GB(찾은 때의 값)', 'E: 남은 공간200GB / 1TB(찾은 때의 값)'])

    const groups = page.getAllByTestId('disk-group')
    expect(groups.map((group) => group.getAttribute('data-group'))).toEqual(['remake', 'redownload', 'duplicate', 'leftover'])
    expect(groups[0]).toHaveTextContent('다시 만들 수 있는 것 — 코드 폴더에서 · 명령 한 줄이면 다시 생깁니다')
    expect(groups[0]).toHaveTextContent('최근에 손댄 저장소의 것 1.8GB는 올리지 않았습니다')
    expect(groups[3]).toHaveTextContent('쓰다 만 것 · 빈 것')

    const parts = ruleRow('parts-dir')
    expect(parts).toHaveTextContent('내려받은 부품 폴더')
    expect(parts).toHaveTextContent('잠금 파일이 있고, 30일 넘게 손대지 않은 저장소')
    expect(within(parts).getByTestId('disk-confidence')).toHaveTextContent('확실')
    expect(within(parts).getByTestId('disk-rule-count')).toHaveAttribute('data-value', '14')
    expect(within(parts).getByTestId('disk-rule-bytes')).toHaveAttribute('data-value', String(21.4 * GB))
    expect(within(parts).getByRole('link', { name: '저장소별로 보기 ›' })).toHaveAttribute('href', '/pc/disk/code')
    expect(within(ruleRow('dup-elsewhere')).getByRole('link', { name: '묶음으로 보기 ›' })).toHaveAttribute('href', '/pc/disk/same')
    // 값의 이름(parts-dir · sure 따위)을 글로 내지 않는다.
    expect(view).not.toHaveTextContent('parts-dir')
    expect(view).not.toHaveTextContent('listed')

    expect(page.getByTestId('disk-never')).toHaveTextContent(
      '여기에 올리지 않는 것 — 개인 서류로 보이는 것 · 비밀 값 파일 · 받은 자료의 원본 · 저장소 안의 소스 · 프로그램이 깔린 폴더 · 프로그램이 자료를 두는 자리',
    )
    expect(within(page.getByTestId('disk-never')).getByRole('link', { name: '왜 없나요' })).toHaveAttribute('href', '/pc/disk/rules#never')
    const unjudged = page.getByTestId('disk-unjudged')
    expect(unjudged).toHaveTextContent('판정하지 않은 것 — 큰 파일 12개 8.2GB · 2년 넘게 그대로인 큰 파일 310개 4.1GB · 화면 갈무리 96개 220MB')
    expect(within(unjudged).getByRole('link', { name: '크기와 나이로 보기 ›' })).toHaveAttribute('href', '/pc/disk/sizes')
  })

  it('0개인 규칙은 그리지 않고, 줄이 없는 묶음은 그렇게 적는다. 남은 공간을 모르면 그 칸이 없다', async () => {
    const base = result()
    const groups = base.groups.map((group) => (group.group === 'redownload' ? { ...group, count: 0, bytes: 0, rules: group.rules.map((line) => ({ ...line, count: 0, bytes: 0 })) } : group))
    const blind = scannedDrives().map((one) => ({ ...one, freeBytes: null, totalBytes: null, otherBytes: null }))
    open('/pc/disk', diskServer(overview({ result: { ...base, groups, drives: blind } })))
    await page.findByTestId('disk-result')
    expect(page.getAllByTestId('disk-rule').some((row) => row.getAttribute('data-rule') === 'installer')).toBe(false)
    expect(page.getAllByTestId('disk-group')[1]).toHaveTextContent('찾은 것이 없습니다')
    expect(page.queryByTestId('disk-free')).not.toBeInTheDocument()
    // 그 밖(대략)도 셈하지 못했으면 적지 않는다.
    expect(page.getAllByTestId('disk-usage')[0]).toHaveTextContent(/^C: — 훑은 파일 380GB큰 폴더 보기 ›$/)
    expect(page.queryByTestId('disk-usage-note')).not.toBeInTheDocument()
  })

  it('처음 체크는 확실한 규칙 셋뿐이고(임시 파일은 「아마」라 체크해 두지 않는다), 아마 · 물어봐야 함의 줄에는 상자 대신 「보고 고르기」가 있다', async () => {
    open('/pc/disk')
    await page.findByTestId('disk-result')
    const checks = page.getAllByTestId('disk-rule-check') as HTMLInputElement[]
    expect(checks).toHaveLength(3)
    expect(checks.every((check) => check.checked)).toBe(true)
    expect(checks.map((check) => check.getAttribute('aria-label'))).toEqual([
      '내려받은 부품 폴더 모두 고르기',
      '같은 폴더의 복사본 모두 고르기',
      '받다 만 파일 모두 고르기',
    ])
    for (const rule of ['build-dir', 'build-dir-unsure', 'parts-dir-unsure', 'installer', 'dup-elsewhere', 'archive-extracted', 'temp-file', 'empty-file']) {
      const row = ruleRow(rule)
      expect(within(row).queryByRole('checkbox')).not.toBeInTheDocument()
      expect(row).toHaveTextContent('보고 고르기')
    }
    expect(within(ruleRow('build-dir')).getByTestId('disk-confidence')).toHaveTextContent('아마')
    expect(within(ruleRow('archive-extracted')).getByTestId('disk-confidence')).toHaveTextContent('물어봐야 함')
    // 임시 파일(~$… 잠금 파일 · 프로그램이 쓰는 .tmp)은 열어 둔 문서의 것일 수 있다 — 「확실」이 아니다.
    expect(within(ruleRow('temp-file')).getByTestId('disk-confidence')).toHaveTextContent('아마')
  })

  it('열고 펼치고 고르는 동안 나가는 요청은 모두 GET 이다', async () => {
    const { fake } = open('/pc/disk')
    await page.findByTestId('disk-result')
    const opener = within(ruleRow('installer')).getByTestId('disk-rule-open')
    expect(opener).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(opener)
    expect(opener).toHaveAttribute('aria-expanded', 'true')
    const rows = await page.findByTestId('disk-rule-rows')
    expect(rows).toHaveAttribute('id', opener.getAttribute('aria-controls'))
    const first = await within(rows).findAllByTestId('disk-finding')
    expect(first).toHaveLength(41)
    fireEvent.click(within(first[0]!).getByRole('checkbox', { name: 'scanner-setup-2.1.exe 고르기' }))
    fireEvent.click(within(ruleRow('partial-download')).getByTestId('disk-rule-check'))
    await waitFor(() => expect(traySum().count).toBe(58 + 1 - 6))
    expect(fake.asked.every((line) => line.startsWith('GET '))).toBe(true)
    expect(fake.asked).toContain('GET /v1/disk/findings?page=1&pageSize=50&rule=installer&state=listed')
    // 고른 것은 이 브라우저의 탭에만 있다.
    expect(JSON.parse(window.sessionStorage.getItem(PICK_KEY) ?? '{}')).toMatchObject({ scanId: SCAN_ID, rules: { 'partial-download': false } })
  })

  it('줄이 쪽보다 많으면 [더 보기]로 잇는다', async () => {
    const { fake } = open('/pc/disk')
    await page.findByTestId('disk-result')
    fireEvent.click(within(ruleRow('empty-file')).getByTestId('disk-rule-open'))
    const rows = await page.findByTestId('disk-rule-rows')
    expect(await within(rows).findAllByTestId('disk-finding')).toHaveLength(50)
    fireEvent.click(within(rows).getByTestId('disk-more'))
    await waitFor(() => expect(within(rows).getAllByTestId('disk-finding')).toHaveLength(100))
    expect(fake.asked).toContain('GET /v1/disk/findings?page=2&pageSize=50&rule=empty-file&state=listed')
  })

  it('폴더 줄은 다 재지 못했으면 「이보다 큽니다」, 함께 쓰는 크기가 있으면 그만큼 돌아오지 않는다고 적는다', async () => {
    const fake = diskServer(overview({ result: result({ sharedBytes: 600_000_000 }) }))
    fake.state.findings = (rule) => (rule === 'parts-dir' ? [finding('parts-dir', 0, { sizeIsFloor: true, sharedBytes: 600_000_000 })] : [])
    open('/pc/disk', fake)
    await page.findByTestId('disk-result')
    expect(page.getByTestId('disk-shared-note')).toHaveTextContent('부품 폴더 가운데 600MB는 다른 곳과 함께 쓰는 파일이라 합계에 넣지 않았습니다.')
    fireEvent.click(within(ruleRow('parts-dir')).getByTestId('disk-rule-open'))
    const row = (await page.findAllByTestId('disk-finding'))[0]!
    expect(row).toHaveTextContent('이보다 큽니다')
    expect(row).toHaveTextContent('잠금 파일(package-lock.json)이 있고, 30일 넘게 손대지 않은 저장소')
    expect(page.getByTestId('disk-finding-shared')).toHaveTextContent('이 가운데 600MB는 다른 곳과 함께 써서 지워도 돌아오지 않습니다')
  })

  it('표 위의 알림은 합계를 믿지 못하게 하는 것뿐이다: 도중에 끝냄 · 넘친 줄 · 끊긴 드라이브 · 지금 없는 드라이브 · 그 뒤에 받은 자료', async () => {
    const data = overview({
      result: result({
        receivedSince: true,
        drives: [scannedDrive({ present: false }), scannedDrive({ id: DRV_E, label: 'E:', path: 'E:\\', interrupted: true, walk: 'interrupted', present: false })],
        stats: stats({ stoppedBy: 'limit', stoppedAt: 'C:', overflow: { count: 1200, bytes: 300_000_000 }, unreadable: 3, truncated: true, partialRepos: 2, changed: 4, vanished: 1 }),
      }),
    })
    const first = open('/pc/disk', diskServer(data))
    await page.findByTestId('disk-result')
    expect(page.getByTestId('disk-stopped-limit')).toHaveTextContent(
      '항목이 20,000,000개를 넘어 C: 에서 훑기를 끝냈습니다. 그 뒤는 보지 못했습니다. 합계는 실제보다 작습니다.',
    )
    expect(page.getByTestId('disk-overflow')).toHaveTextContent('찾은 줄이 너무 많아 큰 것부터 담았습니다. 작은 것 1,200개(300MB)는 합계에 들지 않았습니다.')
    const cut = page.getByTestId('disk-interrupted')
    expect(cut).toHaveTextContent('E: 는 훑는 도중 연결이 끊겨 뺐습니다. 아래에는 그 드라이브의 것이 없습니다.')
    expect(cut.querySelector('strong')).toHaveTextContent(/^E: 는 훑는 도중 연결이 끊겨 뺐습니다\.$/)
    // 끊겨서 뺀 드라이브에는 「지금 연결돼 있지 않습니다」를 겹쳐 적지 않는다.
    const absent = page.getAllByTestId('disk-absent')
    expect(absent).toHaveLength(1)
    expect(absent[0]).toHaveTextContent('C: 는 지금 연결돼 있지 않습니다. 아래에는 그 드라이브에서 찾은 것도 들어 있습니다.')
    const received = page.getByTestId('disk-received-since')
    expect(received).toHaveTextContent('그 뒤에 받은 자료가 있습니다. 받은 것은 목록에서 뺐습니다. 합계는 다시 찾아야 맞습니다.')
    expect(within(received).getByRole('button', { name: '다시 찾기' })).toBeInTheDocument()
    // 읽지 못한 곳 · 다 재지 못한 저장소 · 바뀐 것은 띠로 올리지 않는다(아래 「훑지 않았거나 덜 본 곳」 안에 있다).
    for (const id of ['disk-unreadable', 'disk-truncated', 'disk-gone', 'disk-skipped', 'disk-stale', 'disk-resurveyed', 'disk-stopped-user']) {
      expect(page.queryByTestId(id)).not.toBeInTheDocument()
    }
    // 끊긴 드라이브는 쓰임 줄에도 없다.
    expect(page.getAllByTestId('disk-usage').map((one) => one.getAttribute('data-drive-id'))).toEqual([DRV_C])
    // 머리 줄도 끊긴 드라이브를 "훑었다"고 적지 않는다.
    expect(page.getByTestId('disk-result-head')).toHaveTextContent(/^C: 를 훑어 찾았습니다 · /)
    expect(page.getByTestId('disk-result-unseen')).toHaveTextContent(/^E: 는 훑지 못했습니다$/)
    first.unmount()

    open('/pc/disk', diskServer(overview({ result: result({ stats: stats({ stoppedBy: 'user', stoppedAt: 'E:' }) }) })))
    expect(await page.findByTestId('disk-stopped-user')).toHaveTextContent(
      'E: 를 훑다가 여기까지만 보고 끝냈습니다. 그 뒤는 보지 못했습니다. 합계는 실제보다 작습니다.',
    )
    expect(page.queryByTestId('disk-stopped-limit')).not.toBeInTheDocument()
  })

  it('도중에 끝낸 결과 — 머리 줄에는 실제로 훑은 드라이브만 적고, 그 뒤의 드라이브는 「훑지 못했습니다」로 따로 적는다', async () => {
    // C: 를 훑다가 「여기까지만 보고 끝내기」: 서버는 훑지 않은 E: 도 drives 에 넣어 준다(항목 0 · truncated).
    const unseen = scannedDrive({ id: DRV_E, label: 'E:', path: 'E:\\', entries: 0, files: 0, bytes: 0, found: { count: 0, bytes: 0 }, truncated: true, walk: 'not-started', freeBytes: 200 * GB, totalBytes: 1000 * GB, otherBytes: 800 * GB })
    const data = overview({ result: result({ drives: [scannedDrive({ truncated: true, walk: 'cut' }), unseen], stats: stats({ stoppedBy: 'user', stoppedAt: 'C:', truncated: true }) }) })
    const first = open('/pc/disk', diskServer(data))
    await page.findByTestId('disk-result')
    expect(page.getByTestId('disk-result-head')).toHaveTextContent(/^C: 를 훑어 찾았습니다 · 항목 1,500,000개 · /)
    expect(page.getByTestId('disk-result-head')).not.toHaveTextContent('E:')
    expect(page.getByTestId('disk-result-unseen')).toHaveTextContent(/^E: 는 훑지 못했습니다$/)
    // 도중까지만 훑은 드라이브는 훑은 것으로 치되 그렇다고 따로 적는다.
    expect(page.getByTestId('disk-result-cut')).toHaveTextContent(/^C: 는 도중까지만 훑었습니다$/)
    expect(page.getByTestId('disk-stopped-user')).toHaveTextContent('C: 를 훑다가 여기까지만 보고 끝냈습니다.')
    // 훑지 않은 드라이브는 「훑은 파일 0B」 줄로도, 드라이브 고르개에도 나오지 않는다.
    expect(page.getAllByTestId('disk-usage').map((one) => one.getAttribute('data-drive-id'))).toEqual([DRV_C])
    fireEvent.click(within(ruleRow('installer')).getByTestId('disk-rule-open'))
    await within(await page.findByTestId('disk-rule-rows')).findAllByTestId('disk-finding')
    expect(page.queryByTestId('disk-findings-drive')).not.toBeInTheDocument()
    first.unmount()

    // 아래 화면의 고르개에도 없다.
    const sizes = open('/pc/disk/sizes?d=drv_e', diskServer(data))
    await page.findAllByTestId('disk-size-row')
    expect(page.queryByTestId('disk-sizes-drive')).not.toBeInTheDocument()
    expect(sizes.fake.asked.some((one) => one.includes('drive=drv_e'))).toBe(false)
    sizes.unmount()

    // 마지막 드라이브에서 끝냈으면 훑지 못한 드라이브가 없다. 끝까지 훑었을 때도 없다.
    const last = open('/pc/disk', diskServer(overview({ result: result({ stats: stats({ stoppedBy: 'user', stoppedAt: 'E:' }) }) })))
    await page.findByTestId('disk-result')
    expect(page.getByTestId('disk-result-head')).toHaveTextContent(/^C: · E: 를 훑어 찾았습니다 · /)
    expect(page.queryByTestId('disk-result-unseen')).not.toBeInTheDocument()
    last.unmount()
    open('/pc/disk')
    await page.findByTestId('disk-result')
    expect(page.queryByTestId('disk-result-unseen')).not.toBeInTheDocument()
  })

  it('눌리지 않는 [다시 찾기]는 흐리게 보이고, 알림 띠 안에서는 까닭을 단추 곁에 적는다', async () => {
    const { fake } = open('/pc/disk', diskServer(overview({ result: result({ finishedAt: daysAgo(9.2), receivedSince: true }) })))
    await page.findByTestId('disk-result')
    // 고른 드라이브가 있을 때는 까닭이 없다.
    expect(page.queryByTestId('disk-again-why')).not.toBeInTheDocument()
    for (const button of page.getAllByTestId('disk-again')) expect(button).toHaveAttribute('aria-disabled', 'false')
    fireEvent.click(page.getByTestId('disk-drives-toggle'))
    for (const box of page.getAllByTestId('disk-drive-check')) fireEvent.click(box)
    const buttons = page.getAllByTestId('disk-again')
    expect(buttons).toHaveLength(3)
    for (const button of buttons) {
      expect(button).toHaveAttribute('aria-disabled', 'true')
      expect(button.className).toMatch(/aria-disabled:opacity-50/)
      expect(button.className).toMatch(/aria-disabled:cursor-not-allowed/)
    }
    // 띠 둘(오래된 결과 · 그 뒤에 받은 자료)에는 까닭이 단추 곁에 있고, 머리 줄에는 그 줄의 곁글이 말한다.
    for (const id of ['disk-old-result', 'disk-received-since']) {
      expect(within(page.getByTestId(id)).getByTestId('disk-again-why')).toHaveTextContent('드라이브를 하나 이상 골라 주세요.')
    }
    expect(page.getAllByTestId('disk-again-why')).toHaveLength(2)
    expect(page.getByTestId('disk-last-took')).toHaveTextContent('드라이브를 하나 이상 골라 주세요.')
    for (const button of buttons) fireEvent.click(button)
    await new Promise((done) => setTimeout(done, 80))
    expect(posts(fake)).toEqual([])
  })

  it('평소에는 알림이 없다', async () => {
    open('/pc/disk')
    await page.findByTestId('disk-result')
    for (const id of ['disk-stopped-limit', 'disk-stopped-user', 'disk-overflow', 'disk-interrupted', 'disk-absent', 'disk-received-since', 'disk-resurveyed', 'disk-unreadable', 'disk-truncated', 'disk-gone', 'disk-skipped', 'disk-stale', 'disk-shared-note', 'disk-held-cloud', 'disk-dismissed', 'disk-canceled', 'disk-last-failed']) {
      expect(page.queryByTestId(id)).not.toBeInTheDocument()
    }
  })

  it('머리 줄에 늘 「훑지 않은 곳 N군데 ›」가 있고, 누르면 아래의 줄을 펼치고 그리로 초점을 옮긴다', async () => {
    open('/pc/disk')
    const view = await page.findByTestId('disk-result')
    expect(page.getByTestId('disk-result-head')).toHaveTextContent(/^C: · E: 를 훑어 찾았습니다 · 항목 1,500,000개 · 3분 12초 걸림 · .+에 찾음$/)
    // 들어가지 않은 곳 3 + 크기만 잰 곳 4
    const link = within(view).getByRole('button', { name: '훑지 않은 곳 7군데 ›' })
    const line = page.getByTestId('disk-untouched')
    expect(line).toHaveTextContent('훑지 않았거나 덜 본 곳 7군데')
    const toggle = within(line).getByRole('button', { name: '보이기' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(page.queryByTestId('disk-untouched-rows')).not.toBeInTheDocument()
    fireEvent.click(link)
    const rows = await page.findByTestId('disk-untouched-rows')
    expect(rows).toHaveAttribute('id', toggle.getAttribute('aria-controls'))
    await waitFor(() => expect(toggle).toHaveFocus())
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveTextContent('접기')
    // 0 인 줄은 그리지 않는다.
    expect(within(rows).getAllByTestId('disk-untouched-line').map((one) => one.getAttribute('data-key'))).toEqual(['notEntered', 'sizedOnly'])
    expect(rows).toHaveTextContent('들어가지 않은 곳 3군데 — 윈도우 · 프로그램 폴더 · 휴지통 · 다른 사용자의 폴더 · 이 프로그램의 폴더')
    expect(within(rows).getByTestId('disk-not-entered-paths')).toHaveTextContent('C:\\Windows')
    expect(rows).toHaveTextContent('크기만 잰 곳 4군데 52GB — 프로그램 · 도구가 자료를 두는 자리. 비울 것으로 올리지 않습니다.')
    expect(page.getByTestId('disk-last-took')).toHaveTextContent('지난번에는 3분 12초 걸렸습니다.')
    fireEvent.click(toggle)
    expect(page.queryByTestId('disk-untouched-rows')).not.toBeInTheDocument()
  })

  it('「훑지 않았거나 덜 본 곳」을 펼치면 0 이 아닌 줄을 모두 적고, 드라이브마다 훑은 파일과 그 밖을 한 줄로 보인다', async () => {
    const top = Array.from({ length: 12 }, (_, index) => ({ path: `C:\\sandbox\\skip-${index + 1}`, area: 'system' as const }))
    const data = overview({
      result: result({
        untouched: untouched({ notEntered: 40, notEnteredTop: top, sizedOnly: { count: 4, bytes: 52 * GB }, programDirs: 6, otherUsers: 1, links: 9 }),
        stats: stats({ unreadable: 3, hugeDirs: 2, partialRepos: 1, leftoverElsewhere: { count: 77, bytes: 1000 }, changed: 4, vanished: 1 }),
      }),
    })
    open('/pc/disk', diskServer(data))
    await page.findByTestId('disk-result')
    expect(page.getByTestId('disk-untouched-link')).toHaveTextContent('훑지 않은 곳 44군데 ›')
    const line = page.getByTestId('disk-untouched')
    expect(line).toHaveTextContent('훑지 않았거나 덜 본 곳 50군데')
    fireEvent.click(within(line).getByRole('button', { name: '보이기' }))
    const rows = page.getByTestId('disk-untouched-rows')
    expect(within(rows).getAllByTestId('disk-untouched-line').map((one) => one.getAttribute('data-key'))).toEqual([
      'notEntered',
      'sizedOnly',
      'programDirs',
      'otherUsers',
      'unreadable',
      'hugeDirs',
      'partialRepos',
      'leftoverElsewhere',
      'gone',
      'links',
    ])
    for (const text of [
      '들어가지 않은 곳 40군데 — 윈도우 · 프로그램 폴더 · 휴지통 · 다른 사용자의 폴더 · 이 프로그램의 폴더',
      '프로그램이 깔린 것으로 보이는 폴더 6군데',
      '다른 사용자의 폴더 1군데 — 들어가지 않았습니다.',
      '권한이 없어 읽지 못한 곳 3군데',
      '항목이 너무 많아 크기만 센 폴더 2군데',
      '다 재지 못한 저장소 1개',
      '다운로드 · 바탕 화면 · 문서 밖의 빈 파일 · 임시 파일 77개는 올리지 않았습니다.',
      '견주기 전에 바뀌었거나 없어진 것 5개',
      '링크 · 접합점 9개는 따라가지 않았습니다.',
    ]) {
      expect(rows).toHaveTextContent(text)
    }
    // 경로는 처음에 열만 보이고, [더 보기]로 받은 것을 모두 편다. 받지 못한 나머지는 「… 외 N군데」.
    expect(within(rows).getByTestId('disk-not-entered-paths').querySelectorAll('li')).toHaveLength(10)
    expect(within(rows).queryByTestId('disk-not-entered-beyond')).not.toBeInTheDocument()
    fireEvent.click(within(rows).getByTestId('disk-not-entered-more'))
    expect(within(rows).getByTestId('disk-not-entered-paths').querySelectorAll('li')).toHaveLength(13)
    expect(within(rows).getByTestId('disk-not-entered-beyond')).toHaveTextContent('… 외 28군데')
    expect(within(rows).queryByTestId('disk-not-entered-more')).not.toBeInTheDocument()

    const usage = page.getAllByTestId('disk-usage')
    expect(usage.map((one) => one.getAttribute('data-drive-id'))).toEqual([DRV_C, DRV_E])
    expect(usage[0]).toHaveTextContent('C: — 훑은 파일 380GB · 그 밖 약 91GB')
    expect(within(usage[0]!).getByRole('link', { name: '큰 폴더 보기 ›' })).toHaveAttribute('href', '/pc/disk/sizes?d=drv_c&tab=folders')
    expect(within(usage[1]!).getByRole('link', { name: '큰 폴더 보기 ›' })).toHaveAttribute('href', '/pc/disk/sizes?d=drv_e&tab=folders')
    expect(page.getByTestId('disk-usage-note')).toHaveTextContent('그 밖 = 훑지 않은 곳 · 읽지 못한 곳 · 디스크가 스스로 쓰는 자리')
  })

  it('동기화 폴더에 있어 올리지 않은 것은 한 줄로 알리고, [보이기]로 체크 상자 없는 표를 연다', async () => {
    const { fake } = open('/pc/disk', diskServer(overview({ result: result({ heldCloud: { count: 1, bytes: 700_000_000 }, dismissed: 2 }) })))
    await page.findByTestId('disk-result')
    expect(page.getByTestId('disk-dismissed')).toHaveTextContent('비울 것이 아니라고 뺀 것 2개')
    const line = page.getByTestId('disk-held-cloud')
    expect(line).toHaveTextContent('동기화 폴더에 있어 올리지 않은 것 1개 700MB — 지우면 다른 기기에서도 지워집니다')
    const show = within(line).getByRole('button', { name: '보이기' })
    expect(show).toHaveAttribute('aria-expanded', 'false')
    expect(fake.asked.some((one) => one.includes('held-cloud'))).toBe(false)
    fireEvent.click(show)
    const rows = await page.findByTestId('disk-held-cloud-rows')
    const row = await within(rows).findByTestId('disk-finding')
    expect(row).toHaveTextContent('old-setup.exe.crdownload')
    expect(row).toHaveAttribute('data-state', 'held-cloud')
    expect(within(rows).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(within(rows).queryByTestId('disk-dismiss')).not.toBeInTheDocument()
    expect(fake.asked).toContain('GET /v1/disk/findings?page=1&pageSize=50&rule=partial-download&state=held-cloud')
    expect(posts(fake)).toEqual([])
  })
})

describe('디스크 정리 — 원래 파일을 바꾸는 단추는 고른 것 판의 [비우기] 하나다', () => {
  it('어느 화면에도 그 밖의 「비우기」 · 「휴지통」 · 「지우기」 단추가 없고, 약속 문장은 고른 것 판에 한 번만 있다', async () => {
    for (const path of PATHS) {
      const view = open(path)
      const main = await page.findByTestId('main')
      if (path === '/pc/disk') {
        await page.findByTestId('disk-result')
        fireEvent.click(within(ruleRow('parts-dir')).getByTestId('disk-rule-open'))
        await page.findAllByTestId('disk-finding')
      } else if (path === '/pc/disk/code') await page.findByTestId('disk-code-table')
      else if (path === '/pc/disk/same') await page.findByTestId('disk-dups-table')
      else if (path === '/pc/disk/sizes') await page.findByTestId('disk-sizes-table')
      else await page.findByTestId('disk-rules-table')

      const buttons = within(main).queryAllByRole('button')
      const clean = buttons.filter((one) => one.getAttribute('data-testid') === 'tray-clean')
      // 단추는 숨기지 않는다 — 판이 있는 화면마다 하나씩 늘 보인다(지우기를 켜기 전에도).
      expect(clean).toHaveLength(path === '/pc/disk/rules' ? 0 : 1)
      const names = buttons.filter((one) => !clean.includes(one)).map((one) => `${one.textContent ?? ''} ${one.getAttribute('aria-label') ?? ''}`)
      for (const name of names) expect(name).not.toMatch(/비우기|비웁니다|휴지통|지우기|삭제|탐색기/)
      const links = within(main).queryAllByRole('link').map((one) => one.textContent ?? '')
      for (const name of links) expect(name).not.toMatch(/비우기|휴지통|지우기|삭제/)

      const promises = within(main).queryAllByText(DISK.tray.promise)
      if (path === '/pc/disk/rules') {
        expect(promises).toHaveLength(0)
        expect(page.queryByTestId('disk-tray')).not.toBeInTheDocument()
      } else {
        expect(promises).toHaveLength(1)
        const tray = page.getByTestId('disk-tray')
        expect(within(tray).getByTestId('disk-promise')).toHaveTextContent(
          '원래 파일을 바꾸는 곳은 이 화면의 [비우기] 하나뿐입니다. 누를 때만 지우고, 저절로 지우지 않으며, 한 일은 모두 정리 기록에 남습니다.',
        )
        expect(within(tray).getByRole('link', { name: '정리 기록 ›' })).toHaveAttribute('href', '/pc/disk/log')
        // 옛 약속은 어디에도 남지 않았다.
        expect(main).not.toHaveTextContent('원래 파일을 지우지 않습니다')
      }
      view.unmount()
    }
  })
})

describe('디스크 정리 — 고른 것 판', () => {
  it('규칙을 끄면 합계가 줄고, 낱개를 더하면 는다', async () => {
    open('/pc/disk')
    await page.findByTestId('disk-result')
    expect(traySum()).toEqual({ count: 58, bytes: 24_700_000_000 })
    expect(page.getByTestId('tray-sum')).toHaveTextContent('58개 · 24.7GB')
    expect(page.getByTestId('tray-parts')).toHaveTextContent('내려받은 부품 폴더 14개 21.4GB')

    fireEvent.click(within(ruleRow('parts-dir')).getByTestId('disk-rule-check'))
    expect(traySum()).toEqual({ count: 44, bytes: 3_300_000_000 })
    expect(page.getByTestId('tray-parts')).not.toHaveTextContent('내려받은 부품 폴더')

    fireEvent.click(within(ruleRow('build-dir')).getByTestId('disk-rule-open'))
    const row = (await page.findAllByTestId('disk-finding'))[0]!
    const size = Number(within(row).getByTestId('disk-finding-size').getAttribute('data-value'))
    fireEvent.click(within(row).getByRole('checkbox'))
    expect(traySum()).toEqual({ count: 45, bytes: 3_300_000_000 + size })
    expect(page.getByTestId('tray-parts')).toHaveTextContent('빌드 결과 폴더 1개 400MB')
    // 단추는 셋뿐이다 — 비우기가 맨 앞이고, 숫자는 고른 줄 수를 따른다.
    const tray = page.getByTestId('disk-tray')
    expect(within(tray).getAllByRole('button').map((one) => one.textContent)).toEqual(['45개 비우기', '목록을 파일로 내보내기', '위치 복사'])
  })

  it('다른 폴더에 있는 똑같은 파일의 낱개는 첫 화면에서 고르지 않고 묶음 화면으로 잇는다', async () => {
    open('/pc/disk')
    await page.findByTestId('disk-result')
    fireEvent.click(within(ruleRow('dup-elsewhere')).getByTestId('disk-rule-open'))
    const rows = await page.findByTestId('disk-rule-rows')
    const first = (await within(rows).findAllByTestId('disk-finding'))[0]!
    expect(within(first).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(within(first).getByRole('link', { name: '묶음으로 보기 ›' })).toHaveAttribute('href', '/pc/disk/same')
  })

  it('[목록을 파일로 내보내기] — 고른 줄을 쪽마다 모아 CSV 를 만들어 내려받게 한다', async () => {
    const made = fakeDownload()
    const { fake } = open('/pc/disk')
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('tray-export'))
    await waitFor(() => expect(made).toHaveLength(1))
    expect(made[0]!.name).toMatch(/^디스크-정리-고른-것-\d{8}\.csv$/)
    const { text, head } = await readBlob(made[0]!.blob)
    expect(head).toEqual([0xef, 0xbb, 0xbf])
    const rows = text.slice(1).split('\r\n')
    expect(rows[0]).toBe('폴더,이름,온 경로,크기(바이트),고친 날,까닭,확실함')
    expect(rows).toHaveLength(1 + 58 + 1)
    // 식으로 읽히는 이름 앞에 작은따옴표, 쉼표 · 따옴표가 든 칸은 따옴표로 싼다.
    expect(rows.some((row) => row.includes(",'=대출규정 (1).txt,"))).toBe(true)
    expect(rows.some((row) => row.includes(',"\'\t연체자, ""통계"" (1).xlsx",'))).toBe(true)
    // 폴더 줄은 그 폴더 자신, 파일 줄은 든 폴더.
    expect(rows[1]).toMatch(/^C:\\sandbox\\work\\reader-app\\node_modules,node_modules,C:\\sandbox\\work\\reader-app\\node_modules,\d+,/)
    expect(rows.some((row) => row.startsWith('C:\\sandbox\\Downloads,loan-export.csv.crdownload,C:\\sandbox\\Downloads\\loan-export.csv.crdownload,'))).toBe(true)
    expect(rows[1]).toMatch(/,확실$/)
    expect(await page.findByTestId('disk-status')).toHaveTextContent('58줄을 파일로 내보냈습니다')
    expect(posts(fake)).toEqual([])
    expect(fake.asked).toContain('GET /v1/disk/findings?page=1&pageSize=200&rule=parts-dir&state=listed')
    expect(fake.asked.some((one) => one.includes('rule=installer'))).toBe(false)
  })

  it('윗선을 넘으면 거기까지만 담고 그렇게 알린다', async () => {
    const made = fakeDownload()
    open('/pc/disk', diskServer(overview({ limits: { ...overview().limits, exportMaxRows: 20 } })))
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('tray-export'))
    await waitFor(() => expect(made).toHaveLength(1))
    expect((await readBlob(made[0]!.blob)).text.split('\r\n')).toHaveLength(1 + 20 + 1)
    expect(page.getByTestId('disk-status')).toHaveTextContent('20줄까지만 담았습니다')
  })

  it('모으는 도중 결과가 새로 바뀌었으면 파일을 만들지 않고 알린 뒤 다시 받는다', async () => {
    const made = fakeDownload()
    const { fake } = open('/pc/disk')
    await page.findByTestId('disk-result')
    fake.state.findingsScanId = NEW_SCAN_ID
    const before = fake.asked.filter((one) => one === 'GET /v1/disk').length
    fireEvent.click(page.getByTestId('tray-export'))
    await waitFor(() => expect(page.getByTestId('disk-status')).toHaveTextContent('결과가 새로 바뀌었습니다. 다시 골라 주세요.'))
    expect(made).toHaveLength(0)
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    await waitFor(() => expect(fake.asked.filter((one) => one === 'GET /v1/disk').length).toBeGreaterThan(before))
  })

  it('모으다 실패하면 오류를 보이고 파일을 만들지 않는다', async () => {
    const made = fakeDownload()
    const fake = diskServer()
    renderRealApp('/pc/disk', [http.get(apiAt('/v1/disk/findings'), () => fail(500, '줄을 읽지 못했습니다')), ...fake.handlers])
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('tray-export'))
    expect(await within(page.getByTestId('disk-tray')).findByRole('alert')).toHaveTextContent('줄을 읽지 못했습니다')
    expect(made).toHaveLength(0)
  })

  it('[위치 복사](판) — 고른 줄의 폴더를 겹치지 않게 줄마다 하나씩 넣는다', async () => {
    const got = fakeClipboard()
    const fake = diskServer()
    fake.state.findings = (rule) =>
      rule === 'parts-dir' ? [finding('parts-dir', 0)] : rule === 'partial-download' ? [finding('partial-download', 0), finding('partial-download', 1)] : []
    open('/pc/disk', fake)
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('tray-copy'))
    await waitFor(() => expect(got).toHaveLength(1))
    expect(got[0]).toBe('C:\\sandbox\\work\\reader-app\\node_modules\nC:\\sandbox\\Downloads')
    expect(page.getByTestId('disk-status')).toHaveTextContent('폴더 2곳의 위치를 복사했습니다')
    expect(page.getByTestId('disk-status')).toHaveAttribute('role', 'status')
  })

  it('[위치 복사](판) — 윗선에서 잘리면 몇 곳 가운데 몇 곳인지 적는다', async () => {
    const got = fakeClipboard()
    open('/pc/disk', diskServer(overview({ limits: { ...overview().limits, copyPathMax: 3 } })))
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('tray-copy'))
    await waitFor(() => expect(got).toHaveLength(1))
    expect(got[0]!.split('\n')).toHaveLength(3)
    expect(page.getByTestId('disk-status')).toHaveTextContent('15곳 가운데 3곳만 복사했습니다')
  })

  it('클립보드를 못 쓰면 내보내기를 권한다', async () => {
    fakeClipboard(false)
    open('/pc/disk')
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('tray-copy'))
    await waitFor(() => expect(page.getByTestId('disk-status')).toHaveTextContent('복사하지 못했습니다. 목록을 파일로 내보내 주세요.'))
  })

  it('줄의 [위치 복사] — 파일 줄은 든 폴더, 폴더 줄은 그 폴더 자신', async () => {
    const got = fakeClipboard()
    open('/pc/disk')
    await page.findByTestId('disk-result')
    fireEvent.click(within(ruleRow('installer')).getByTestId('disk-rule-open'))
    const file = await page.findByRole('button', { name: 'scanner-setup-2.1.exe이(가) 있는 폴더의 위치 복사' })
    fireEvent.click(file)
    await waitFor(() => expect(got).toEqual(['C:\\sandbox\\Downloads']))
    // 누른 자리에서 알린다: 단추 글이 잠깐 「복사했습니다」가 된다(이름표는 그대로). 읽개용 문장에는 이름이 든다.
    await waitFor(() => expect(file).toHaveTextContent('복사했습니다'))
    expect(file).toHaveAttribute('aria-label', 'scanner-setup-2.1.exe이(가) 있는 폴더의 위치 복사')
    expect(page.getByTestId('disk-status')).toHaveTextContent('scanner-setup-2.1.exe이(가) 있는 폴더의 위치를 복사했습니다')
    // 누른 단추는 그 자리에 그대로 있다.
    expect(file).toBeInTheDocument()
    // 다른 줄을 이어 누르면 문장이 달라진다(같은 글이라 읽히지 않는 일이 없다).
    const next = page.getByRole('button', { name: 'loan-installer-2.bin이(가) 있는 폴더의 위치 복사' })
    fireEvent.click(next)
    await waitFor(() => expect(page.getByTestId('disk-status')).toHaveTextContent('loan-installer-2.bin이(가) 있는 폴더의 위치를 복사했습니다'))
    expect(next).toHaveTextContent('복사했습니다')
    got.length = 1

    fireEvent.click(within(ruleRow('installer')).getByTestId('disk-rule-open'))
    fireEvent.click(within(ruleRow('parts-dir')).getByTestId('disk-rule-open'))
    const dirs = await page.findAllByRole('button', { name: 'node_modules 폴더의 위치 복사' })
    fireEvent.click(dirs[0]!)
    await waitFor(() => expect(got).toHaveLength(2))
    expect(got[1]).toBe('C:\\sandbox\\work\\reader-app\\node_modules')
    expect(page.getByTestId('disk-status')).toHaveTextContent('node_modules 폴더의 위치를 복사했습니다')
  })

  it('줄의 [위치 복사] — 잠깐 뒤 단추 글이 [위치 복사]로 돌아온다', async () => {
    fakeClipboard()
    open('/pc/disk')
    await page.findByTestId('disk-result')
    fireEvent.click(within(ruleRow('installer')).getByTestId('disk-rule-open'))
    const file = await page.findByRole('button', { name: 'scanner-setup-2.1.exe이(가) 있는 폴더의 위치 복사' })
    fireEvent.click(file)
    await waitFor(() => expect(file).toHaveTextContent('복사했습니다'))
    await waitFor(() => expect(file).toHaveTextContent('위치 복사'), { timeout: 4000 })
    expect(file).not.toHaveTextContent('복사했습니다')
  })

  it('줄의 [위치 복사] — 클립보드를 못 쓰면 누른 단추 곁에 실패를 알린다(화면 아래의 판이 아니다)', async () => {
    fakeClipboard(false)
    open('/pc/disk')
    await page.findByTestId('disk-result')
    fireEvent.click(within(ruleRow('installer')).getByTestId('disk-rule-open'))
    const file = await page.findByRole('button', { name: 'scanner-setup-2.1.exe이(가) 있는 폴더의 위치 복사' })
    fireEvent.click(file)
    const row = findingRow(seqOf('installer', 0))
    const failed = await within(row).findByTestId('disk-copy-failed')
    expect(failed).toHaveAttribute('role', 'alert')
    expect(failed).toHaveTextContent('복사하지 못했습니다')
    expect(failed).toHaveTextContent('scanner-setup-2.1.exe의 위치를 복사하지 못했습니다')
    // 복사된 것처럼 보이지 않는다.
    expect(file).toHaveTextContent('위치 복사')
    expect(file).not.toHaveTextContent('복사했습니다')
    expect(page.getByTestId('disk-status')).toBeEmptyDOMElement()
    // 다른 줄에는 실패 알림이 없다.
    expect(page.getAllByTestId('disk-copy-failed')).toHaveLength(1)
  })

  it('규칙 상자는 낱개로 바꾼 줄이 있으면 반쯤 고른 모습이 되고, 몇 개 가운데 몇 개를 골랐는지 적는다', async () => {
    open('/pc/disk')
    await page.findByTestId('disk-result')
    const row = ruleRow('parts-dir')
    const box = within(row).getByTestId('disk-rule-check') as HTMLInputElement
    expect(box.indeterminate).toBe(false)
    expect(within(row).queryByTestId('disk-rule-picked')).not.toBeInTheDocument()
    fireEvent.click(within(row).getByTestId('disk-rule-open'))
    const dirs = await within(page.getByTestId('disk-rule-rows')).findAllByTestId('disk-finding')
    expect(dirs).toHaveLength(14)
    for (const dir of dirs.slice(0, 3)) fireEvent.click(within(dir).getByRole('checkbox'))
    expect(traySum().count).toBe(58 - 3)
    // 상자가 말하는 것과 합계가 어긋나지 않는다.
    await waitFor(() => expect(box.indeterminate).toBe(true))
    expect(box).toHaveAttribute('data-mixed', 'true')
    const picked = within(row).getByTestId('disk-rule-picked')
    expect(picked).toHaveTextContent('14개 가운데 11개 고름')
    expect(picked).toHaveAttribute('data-value', '11')
    // 접어도 그대로 보인다.
    fireEvent.click(within(row).getByTestId('disk-rule-open'))
    expect(box.indeterminate).toBe(true)
    expect(within(row).getByTestId('disk-rule-picked')).toHaveTextContent('14개 가운데 11개 고름')
    // 반쯤 고른 상자를 누르면 모두 고른다 — 글이 사라지고 합계가 14개로 돌아온 것이 보인다.
    fireEvent.click(box)
    await waitFor(() => expect(box.indeterminate).toBe(false))
    expect(box.checked).toBe(true)
    expect(within(row).queryByTestId('disk-rule-picked')).not.toBeInTheDocument()
    expect(traySum().count).toBe(58)
    // 체크 상자가 없는 규칙도 낱개로 고른 수를 적는다.
    const build = ruleRow('build-dir')
    fireEvent.click(within(build).getByTestId('disk-rule-open'))
    const first = (await within(page.getByTestId('disk-rule-rows')).findAllByTestId('disk-finding'))[0]!
    fireEvent.click(within(first).getByRole('checkbox'))
    expect(within(build).getByTestId('disk-rule-picked')).toHaveTextContent('9개 가운데 1개 고름')
  })

  it('올리지 않은 것(동기화 폴더 · 최근에 손댄 저장소)은 펼쳐 봐도 고른 것의 합계에 들지 않는다', async () => {
    const first = open('/pc/disk', diskServer(overview({ result: result({ heldCloud: { count: 1, bytes: 700_000_000 } }) })))
    await page.findByTestId('disk-result')
    expect(traySum()).toEqual({ count: 58, bytes: 24_700_000_000 })
    fireEvent.click(page.getByTestId('disk-held-cloud-show'))
    const cloud = await within(await page.findByTestId('disk-held-cloud-rows')).findByTestId('disk-finding')
    expect(cloud).toHaveAttribute('data-state', 'held-cloud')
    expect(within(cloud).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(traySum()).toEqual({ count: 58, bytes: 24_700_000_000 })
    expect(page.getByTestId('tray-parts')).not.toHaveTextContent('old-setup')
    first.unmount()

    open('/pc/disk/code')
    fireEvent.click(within(await page.findByTestId('disk-code-recent')).getByRole('button', { name: '보이기' }))
    const rows = await page.findByTestId('disk-code-recent-rows')
    fireEvent.click(within(await within(rows).findByTestId('disk-repo')).getByTestId('disk-repo-open'))
    const held = await within(rows).findByTestId('disk-finding')
    expect(held).toHaveAttribute('data-state', 'held-recent')
    expect(within(rows).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(traySum()).toEqual({ count: 58, bytes: 24_700_000_000 })
  })
})

describe('디스크 정리 — 비울 것이 아님', () => {
  it('누르면 그 줄 번호만 보내고, 줄이 흐려지며 [되돌리기]가 된다. 합계는 다시 받아 맞춘다', async () => {
    const sent: unknown[] = []
    const fake = diskServer()
    renderRealApp('/pc/disk', [
      http.post(apiAt('/v1/disk/dismissals'), async ({ request }) => {
        const body = (await request.json()) as { scanId: string; seq: number; dismissed: boolean }
        sent.push(body)
        fake.state.overview = overview({ result: result({ dismissed: body.dismissed ? 1 : 0 }) })
        return HttpResponse.json({ scanId: body.scanId, seq: body.seq, state: body.dismissed ? 'dismissed' : 'listed' })
      }),
      ...fake.handlers,
    ])
    await page.findByTestId('disk-result')
    fireEvent.click(within(ruleRow('temp-file')).getByTestId('disk-rule-open'))
    await page.findAllByTestId('disk-finding')
    const seq = seqOf('temp-file', 0)
    const button = within(findingRow(seq)).getByTestId('disk-dismiss')
    expect(button).toHaveTextContent('비울 것이 아님')
    button.focus()
    fireEvent.click(button)
    await waitFor(() => expect(findingRow(seq)).toHaveAttribute('data-state', 'dismissed'))
    expect(sent).toEqual([{ scanId: SCAN_ID, seq, dismissed: true }])
    // 같은 단추가 [되돌리기]가 되고 초점을 잃지 않는다.
    expect(within(findingRow(seq)).getByTestId('disk-dismiss')).toBe(button)
    expect(button).toHaveTextContent('되돌리기')
    expect(button).toHaveFocus()
    expect(within(findingRow(seq)).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(page.getByTestId('disk-rule-rows')).toHaveTextContent('다음에 찾을 때 이 자리는 다시 올리지 않습니다.')
    expect(await page.findByTestId('disk-dismissed')).toHaveTextContent('비울 것이 아니라고 뺀 것 1개')

    fireEvent.click(button)
    await waitFor(() => expect(findingRow(seq)).toHaveAttribute('data-state', 'listed'))
    expect(sent[1]).toEqual({ scanId: SCAN_ID, seq, dismissed: false })
    expect(button).toHaveTextContent('비울 것이 아님')
    expect(posts(fake).every((line) => line === 'POST /v1/disk/dismissals')).toBe(true)
  })

  it('서버가 거절하면 그 문장을 보인다', async () => {
    const fake = diskServer()
    renderRealApp('/pc/disk', [http.post(apiAt('/v1/disk/dismissals'), () => fail(409, '결과가 새로 바뀌었습니다. 화면을 다시 불러 주세요')), ...fake.handlers])
    await page.findByTestId('disk-result')
    fireEvent.click(within(ruleRow('temp-file')).getByTestId('disk-rule-open'))
    const rows = await page.findByTestId('disk-rule-rows')
    fireEvent.click((await within(rows).findAllByTestId('disk-dismiss'))[0]!)
    expect(await within(rows).findByRole('alert')).toHaveTextContent('결과가 새로 바뀌었습니다. 화면을 다시 불러 주세요')
    expect(findingRow(seqOf('temp-file', 0))).toHaveAttribute('data-state', 'listed')
  })
})

describe('디스크 정리 — 뺀 줄을 되돌릴 길', () => {
  /** 규칙 하나의 줄이 n개뿐인 결과 */
  function few(rule: 'archive-extracted' | 'temp-file', count: number): DiskFake {
    const rows = findingsOf(rule).slice(0, count)
    const bytes = rows.reduce((n, row) => n + (row.sizeBytes ?? 0), 0)
    const base = result()
    const line = base.groups.flatMap((group) => group.rules).find((one) => one.rule === rule)!
    const dCount = line.count - count
    const dBytes = line.bytes - bytes
    const groups = base.groups.map((group) =>
      group.rules.some((one) => one.rule === rule)
        ? { ...group, count: group.count - dCount, bytes: group.bytes - dBytes, rules: group.rules.map((one) => (one.rule === rule ? { ...one, count, bytes } : one)) }
        : group,
    )
    const fake = diskServer(overview({ result: { ...base, groups } }))
    fake.state.findings = (asked) => (asked === rule ? rows : findingsOf(asked))
    return fake
  }

  it('규칙의 마지막 줄을 빼도 펼쳐 둔 규칙 줄과 [되돌리기]가 그 자리에 남는다', async () => {
    const { fake } = open('/pc/disk', few('archive-extracted', 1))
    await page.findByTestId('disk-result')
    const seq = seqOf('archive-extracted', 0)
    fireEvent.click(within(ruleRow('archive-extracted')).getByTestId('disk-rule-open'))
    await page.findAllByTestId('disk-finding')
    fireEvent.click(within(findingRow(seq)).getByTestId('disk-dismiss'))
    // 서버는 올린 줄이 없는 규칙을 더는 내지 않는다(가짜 서버도 그렇게 답한다).
    await waitFor(() => expect(page.getByTestId('disk-dismissed')).toHaveAttribute('data-value', '1'))
    expect(fake.state.overview.result!.groups.flatMap((group) => group.rules).some((one) => one.rule === 'archive-extracted')).toBe(false)
    const row = ruleRow('archive-extracted')
    expect(within(row).getByTestId('disk-rule-count')).toHaveAttribute('data-value', '0')
    expect(within(row).getByTestId('disk-rule-open')).toHaveAttribute('aria-expanded', 'true')
    expect(findingRow(seq)).toHaveAttribute('data-state', 'dismissed')
    expect(page.getByTestId('disk-rule-rows')).toHaveTextContent('다음에 찾을 때 이 자리는 다시 올리지 않습니다.')
    const back = within(findingRow(seq)).getByTestId('disk-dismiss')
    expect(back).toHaveTextContent('되돌리기')

    fireEvent.click(back)
    await waitFor(() => expect(findingRow(seq)).toHaveAttribute('data-state', 'listed'))
    await waitFor(() => expect(within(ruleRow('archive-extracted')).getByTestId('disk-rule-count')).toHaveAttribute('data-value', '1'))
    expect(posts(fake)).toEqual(['POST /v1/disk/dismissals', 'POST /v1/disk/dismissals'])
  })

  it('뺀 줄은 접었다 펼치면 목록에서 빠지지만, 「뺀 것 N개」의 [보이기]에서 되돌릴 수 있다', async () => {
    const { fake } = open('/pc/disk')
    await page.findByTestId('disk-result')
    const seq = seqOf('temp-file', 0)
    const opener = () => within(ruleRow('temp-file')).getByTestId('disk-rule-open')
    fireEvent.click(opener())
    await page.findAllByTestId('disk-finding')
    fireEvent.click(within(findingRow(seq)).getByTestId('disk-dismiss'))
    await waitFor(() => expect(findingRow(seq)).toHaveAttribute('data-state', 'dismissed'))
    await waitFor(() => expect(page.getByTestId('disk-dismissed')).toHaveAttribute('data-value', '1'))

    // 접었다 펼친다 — 다시 받기 전의 잠깐도 '올라 있음 · 체크됨'으로 보이지 않고, 다시 받으면 목록에서 빠진다.
    fireEvent.click(opener())
    fireEvent.click(opener())
    const again = page.getAllByTestId('disk-finding').find((one) => one.getAttribute('data-seq') === String(seq))
    if (again !== undefined) {
      expect(again).toHaveAttribute('data-state', 'dismissed')
      expect(within(again).queryByRole('checkbox')).not.toBeInTheDocument()
    }
    await waitFor(() => expect(within(page.getByTestId('disk-rule-rows')).getAllByTestId('disk-finding')).toHaveLength(22))
    expect(within(page.getByTestId('disk-rule-rows')).queryByText('~$loan-notice.docx')).not.toBeInTheDocument()

    // 되돌릴 길: 「뺀 것 1개」 [보이기]
    const line = page.getByTestId('disk-dismissed')
    const show = within(line).getByRole('button', { name: '보이기' })
    expect(show).toHaveAttribute('aria-expanded', 'false')
    expect(fake.asked.some((one) => one.includes('rule=temp-file&state=dismissed'))).toBe(false)
    fireEvent.click(show)
    expect(show).toHaveAttribute('aria-expanded', 'true')
    const rows = await page.findByTestId('disk-dismissed-rows')
    expect(rows).toHaveAttribute('id', show.getAttribute('aria-controls'))
    const gone = await within(rows).findByTestId('disk-finding')
    expect(gone).toHaveAttribute('data-seq', String(seq))
    expect(gone).toHaveAttribute('data-state', 'dismissed')
    expect(gone).toHaveTextContent('~$loan-notice.docx')
    expect(within(gone).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(rows).toHaveTextContent('[되돌리기]를 누르면 다시 올립니다.')
    expect(fake.asked).toContain('GET /v1/disk/findings?page=1&pageSize=50&rule=temp-file&state=dismissed')

    fireEvent.click(within(gone).getByRole('button', { name: '되돌리기' }))
    // 올린 목록을 다시 받아 그 줄이 돌아오고, 합계도 맞는다. 펼쳐 둔 「뺀 것」 줄은 0개가 돼도 자리를 지킨다.
    await waitFor(() => expect(within(page.getByTestId('disk-rule-rows')).getAllByTestId('disk-finding')).toHaveLength(23))
    expect(within(page.getByTestId('disk-rule-rows')).getByText('~$loan-notice.docx')).toBeInTheDocument()
    await waitFor(() => expect(page.getByTestId('disk-dismissed')).toHaveAttribute('data-value', '0'))
    expect(within(ruleRow('temp-file')).getByTestId('disk-rule-count')).toHaveAttribute('data-value', '23')
    expect(posts(fake)).toEqual(['POST /v1/disk/dismissals', 'POST /v1/disk/dismissals'])
  })

  it('화면을 새로 열어도 앞서 뺀 줄을 [보이기]로 보고 되돌릴 수 있다', async () => {
    const fake = diskServer(overview({ result: result({ dismissed: 2 }) }))
    fake.state.dismissed = new Set([seqOf('installer', 3), seqOf('temp-file', 1)])
    open('/pc/disk', fake)
    await page.findByTestId('disk-result')
    fireEvent.click(page.getByTestId('disk-dismissed-show'))
    const rows = await page.findByTestId('disk-dismissed-rows')
    await waitFor(() => expect(within(rows).getAllByTestId('disk-finding')).toHaveLength(2))
    const tables = within(rows).getAllByRole('table').map((table) => table.getAttribute('aria-label'))
    expect(tables).toEqual(['설치 파일 · 디스크 이미지', '임시 파일'])
    expect(within(rows).getAllByRole('button', { name: '되돌리기' })).toHaveLength(2)
    // 모두 GET 이다.
    expect(posts(fake)).toEqual([])
  })

  it('줄을 뺀 뒤 [더 보기]를 눌러도 줄이 건너뛰어지지 않는다 — 받은 쪽을 먼저 다시 받는다', async () => {
    const { fake } = open('/pc/disk')
    await page.findByTestId('disk-result')
    fireEvent.click(within(ruleRow('empty-file')).getByTestId('disk-rule-open'))
    const rows = await page.findByTestId('disk-rule-rows')
    expect(await within(rows).findAllByTestId('disk-finding')).toHaveLength(50)
    for (const index of [0, 1, 2]) {
      const seq = seqOf('empty-file', index)
      fireEvent.click(within(findingRow(seq)).getByTestId('disk-dismiss'))
      await waitFor(() => expect(findingRow(seq)).toHaveAttribute('data-state', 'dismissed'))
    }
    const firstPage = 'GET /v1/disk/findings?page=1&pageSize=50&rule=empty-file&state=listed'
    expect(fake.asked.filter((one) => one === firstPage)).toHaveLength(1)
    fireEvent.click(within(rows).getByTestId('disk-more'))
    await waitFor(() => expect(within(rows).getAllByTestId('disk-finding')).toHaveLength(100))
    // 첫 쪽을 다시 받은 뒤에 둘째 쪽을 받았다.
    expect(fake.asked.filter((one) => one === firstPage)).toHaveLength(2)
    const seqs = within(rows).getAllByTestId('disk-finding').map((one) => Number(one.getAttribute('data-seq')))
    // 남은 117줄의 앞 100줄이 빠짐없이, 한 번씩만 있다(원래 51~53번째였던 줄 포함).
    expect(seqs).toEqual(Array.from({ length: 100 }, (_, index) => seqOf('empty-file', index + 3)))
    expect(new Set(seqs).size).toBe(100)
  })

  it('코드를 두는 폴더 — 저장소의 폴더를 모두 뺀 뒤에도 펼치면 뺀 폴더와 [되돌리기]가 보인다', async () => {
    const fake = diskServer(overview({ result: result({ dismissed: 2 }) }))
    fake.state.dismissed = new Set([seqOf('parts-dir', 0), seqOf('build-dir', 0)])
    // 서버는 뺀 폴더만 남은 저장소도 줄로 낸다(폴더 수 · 크기는 올린 것만 센다).
    fake.state.code = (show) => (show === 'idle' ? codeResponse('idle', [codeRepo({ dirs: 0, bytes: 0, sure: { count: 0, bytes: 0 } })]) : codeResponse('recent'))
    open('/pc/disk/code', fake)
    const repo = await page.findByTestId('disk-repo')
    fireEvent.click(within(repo).getByTestId('disk-repo-open'))
    const rows = await page.findByTestId('disk-repo-rows')
    const dirs = await within(rows).findAllByTestId('disk-finding')
    expect(dirs).toHaveLength(2)
    expect(dirs.map((one) => one.getAttribute('data-state'))).toEqual(['dismissed', 'dismissed'])
    expect(within(rows).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(rows).not.toHaveTextContent('줄이 없습니다')
    expect(fake.asked).toContain('GET /v1/disk/findings?page=1&pageSize=50&repo=1&state=dismissed')
    fireEvent.click(within(dirs[0]!).getByRole('button', { name: '되돌리기' }))
    // 되돌린 폴더는 올린 줄로 돌아와 다시 고를 수 있다.
    await waitFor(() => expect(findingRow(seqOf('parts-dir', 0))).toHaveAttribute('data-state', 'listed'))
    await waitFor(() => expect(within(findingRow(seqOf('parts-dir', 0))).getByRole('checkbox')).toBeChecked())
    expect(findingRow(seqOf('build-dir', 0))).toHaveAttribute('data-state', 'dismissed')
    expect(within(rows).getAllByTestId('disk-finding')).toHaveLength(2)
  })
})

describe('디스크 정리 — 줄 · 저장소 · 묶음 · 크기 목록의 실패', () => {
  it('목록의 404 는 「서버를 다시 켜면…」으로 바꾸지 않고 서버가 적은 문장을 그대로 보인다', async () => {
    const fake = diskServer()
    const lost = '아직 비울 것을 찾아보지 않았습니다'
    const handlers = [
      http.get(apiAt('/v1/disk/findings'), () => fail(404, lost)),
      http.get(apiAt('/v1/disk/code'), () => fail(404, lost)),
      http.get(apiAt('/v1/disk/dups'), () => fail(404, lost)),
      ...fake.handlers,
    ]
    const home = renderRealApp('/pc/disk', handlers)
    await page.findByTestId('disk-result')
    fireEvent.click(within(ruleRow('installer')).getByTestId('disk-rule-open'))
    const alert = await within(await page.findByTestId('disk-rule-rows')).findByRole('alert')
    expect(alert).toHaveTextContent(lost)
    expect(alert).not.toHaveTextContent('서버를 다시 켜면')
    home.unmount()
    for (const path of ['/pc/disk/code', '/pc/disk/same']) {
      const view = renderRealApp(path, handlers)
      const note = await within(await page.findByTestId('main')).findByRole('alert')
      expect(note).toHaveTextContent(lost)
      expect(note).not.toHaveTextContent('서버를 다시 켜면')
      view.unmount()
    }
  })

  it('크기와 나이 — 주소의 드라이브 번호가 지금 결과에 없으면 모든 드라이브로 본다', async () => {
    const { fake } = open('/pc/disk/sizes?d=drv_q&tab=big')
    await page.findAllByTestId('disk-size-row')
    expect(fake.asked).toContain('GET /v1/disk/sizes?page=1&pageSize=50&tab=big')
    expect(fake.asked.some((one) => one.includes('drv_q'))).toBe(false)
    expect((page.getByTestId('disk-sizes-drive') as HTMLSelectElement).value).toBe('')
  })

  it('크기와 나이 — 목록의 404 도 서버 문장을 그대로 보인다', async () => {
    const fake = diskServer()
    const lost = '아직 비울 것을 찾아보지 않았습니다'
    renderRealApp('/pc/disk/sizes', [http.get(apiAt('/v1/disk/sizes'), () => fail(404, lost)), ...fake.handlers])
    const alert = await within(await page.findByTestId('disk-sizes')).findByRole('alert')
    expect(alert).toHaveTextContent(lost)
    expect(alert).not.toHaveTextContent('서버를 다시 켜면')
  })
})

describe('디스크 정리 — 찾는 중', () => {
  it('[비울 것 찾기]를 눌러야 시작하고 체크된 드라이브 번호를 보낸다. 걸음마다 문장을 보이다가 끝나면 결과를 다시 받는다', async () => {
    const fake = diskServer(readyOverview())
    open('/pc/disk', fake)
    const start = await page.findByTestId('disk-start')
    expect(posts(fake)).toEqual([])
    // E: 의 체크를 빼고 시작한다.
    fireEvent.click(within(page.getAllByTestId('disk-drive')[1]!).getByRole('checkbox'))
    start.focus()
    fireEvent.click(start)
    const box = await page.findByTestId('disk-running')
    expect(posts(fake)).toEqual(['POST /v1/disk/scans'])
    expect(fake.sent).toEqual([{ path: '/v1/disk/scans', body: { drives: [DRV_C] } }])
    expect(box).toHaveTextContent('준비하는 중…')
    // 읽개에 알리는 것은 걸음의 이름뿐이다. 상자 전체와 멈추는 단추는 알림 자리 밖에 있다.
    const step = within(box).getByRole('status')
    expect(step).toHaveTextContent(/^준비하는 중…$/)
    expect(box.closest('[role="status"]')).toBeNull()
    expect(within(box).getByRole('button', { name: '버리고 그만' }).closest('[role="status"]')).toBeNull()
    // 누른 단추가 사라져도 초점은 찾는 중 상자에 남는다(멈추는 단추 위가 아니다 — 잘못 눌러 버리지 않게).
    await waitFor(() => expect(box).toHaveFocus())
    expect(page.queryByTestId('disk-ready')).not.toBeInTheDocument()
    // 준비하는 중에는 「여기까지만 보고 끝내기」가 없다(훑은 것이 없다). 두 단추의 다른 점은 늘 적혀 있다.
    expect(within(box).getAllByRole('button').map((one) => one.textContent)).toEqual(['버리고 그만'])
    expect(page.getByTestId('disk-running-note')).toHaveTextContent(
      "'여기까지만 보고 끝내기'는 지금까지 훑은 것으로 결과를 내고 앞선 결과를 대신합니다. '버리고 그만'은 이번 것을 버리고 앞선 결과를 남깁니다.",
    )

    fake.state.scan = runningScan('walking')
    await waitFor(() =>
      expect(page.getByTestId('disk-running-text')).toHaveTextContent(
        '드라이브를 훑는 중… E: (2/2) · 쓴 양 800GB 가운데 약 120GB 봄 · 항목 1,261,200개 · 지금까지 찾은 것 31.5GB',
      ),
    )
    // 1초마다 바뀌는 숫자는 알림 자리 밖에 있다 — 알림 자리의 글은 걸음이 바뀔 때만 달라진다. 자리는 같은 것이 그대로다.
    expect(page.getByTestId('disk-running-step')).toBe(step)
    expect(step).toHaveTextContent(/^드라이브를 훑는 중…$/)
    expect(page.getByTestId('disk-running-detail').closest('[role="status"]')).toBeNull()
    expect(page.getByTestId('disk-running-current')).toHaveTextContent('지금 보는 곳: work\\reader-app\\src')
    // 끝난 드라이브는 한 줄씩 쌓인다.
    expect(within(page.getByTestId('disk-running-done')).getAllByRole('listitem').map((one) => one.textContent)).toEqual(['C: 끝 · 항목 1,200,000개 · 찾은 것 30.1GB'])
    expect(within(box).getAllByRole('button').map((one) => one.textContent)).toEqual(['여기까지만 보고 끝내기', '버리고 그만'])
    // 막대는 그리지 않는다(들어가지 않는 곳 때문에 끝까지 차지 않는다).
    expect(within(box).queryByRole('progressbar')).not.toBeInTheDocument()
    fake.state.scan = runningScan('comparing')
    await waitFor(() => expect(page.getByTestId('disk-running-text')).toHaveTextContent('내용이 같은 파일을 견주는 중… 64개 가운데 12개'))
    expect(page.queryByTestId('disk-running-current')).not.toBeInTheDocument()
    expect(page.getByTestId('disk-keep')).toBeInTheDocument()
    fake.state.scan = runningScan('saving')
    await waitFor(() => expect(page.getByTestId('disk-running-text')).toHaveTextContent('결과를 적는 중…'))
    expect(page.queryByTestId('disk-keep')).not.toBeInTheDocument()
    expect(fake.asked).toContain(`GET /v1/disk/scans/${NEW_SCAN_ID}`)

    fake.state.overview = overview({ scan: scan({ scanId: NEW_SCAN_ID }), result: result({ scanId: NEW_SCAN_ID }) })
    fake.state.scan = scan({ scanId: NEW_SCAN_ID })
    const done = await page.findByTestId('disk-result')
    expect(done).toHaveAttribute('data-scan-id', NEW_SCAN_ID)
    expect(page.queryByTestId('disk-running')).not.toBeInTheDocument()
    // 알림 자리는 늘 있고(끝나면 비어 있다), 찾기 앞뒤로 같은 것이다.
    expect(page.getByTestId('disk-running-step')).toBe(step)
    expect(step).toBeEmptyDOMElement()
    // 찾는 중 상자가 사라져도 초점은 새 결과의 머리 줄로 간다.
    await waitFor(() => expect(page.getByTestId('disk-result-head')).toHaveFocus())
    // 끝난 뒤에는 진행을 더 묻지 않는다.
    const asked = fake.asked.length
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(fake.asked.length).toBe(asked)
    expect(posts(fake)).toEqual(['POST /v1/disk/scans'])
  })

  it('훑는 드라이브의 쓴 양을 모르면 「약 … 봄」만 적는다', async () => {
    const blind = drives().map((one) => (one.id === DRV_E ? { ...one, freeBytes: null, totalBytes: null } : one))
    const fake = diskServer(readyOverview({ drives: blind, scan: runningScan('walking') }))
    fake.state.scan = runningScan('walking')
    open('/pc/disk', fake)
    expect(await page.findByTestId('disk-running-detail')).toHaveTextContent(/^E: \(2\/2\) · 약 120GB 봄 · 항목 1,261,200개 · 지금까지 찾은 것 31\.5GB$/)
    // 앞선 결과가 없으면 다시 훑는다는 문장도 없다.
    expect(page.queryByTestId('disk-running-again')).not.toBeInTheDocument()
  })

  it('다른 화면에 갔다 와도 찾는 중 상자가 이어서 보인다(시작 요청을 다시 보내지 않는다)', async () => {
    const fake = diskServer(readyOverview())
    const { router } = open('/pc/disk', fake)
    fireEvent.click(await page.findByTestId('disk-start'))
    await page.findByTestId('disk-running')
    fake.state.scan = runningScan('walking')
    await router.navigate('/pc/disk/rules')
    await page.findByTestId('real-disk-rules')
    expect(page.queryByTestId('disk-running')).not.toBeInTheDocument()
    await router.navigate('/pc/disk')
    await waitFor(() => expect(page.getByTestId('disk-running')).toHaveAttribute('data-step', 'walking'))
    expect(page.getByTestId('disk-running-done')).toHaveTextContent('C: 끝 · 항목 1,200,000개 · 찾은 것 30.1GB')
    expect(within(page.getByTestId('disk-running')).getByRole('button', { name: '버리고 그만' })).toBeInTheDocument()
    expect(posts(fake)).toEqual(['POST /v1/disk/scans'])
  })

  it('[다시 찾기]는 펼치지 않아도 체크된 드라이브 번호를 보낸다. 도는 동안 앞선 결과가 그대로 보이고, 처음부터 다시 훑는다는 한 문장이 곁에 있다', async () => {
    const fake = diskServer()
    open('/pc/disk', fake)
    await page.findByTestId('disk-result')
    expect(page.queryByTestId('disk-running')).not.toBeInTheDocument()
    // 드라이브 고르기는 접혀 있다.
    expect(page.queryByTestId('disk-drives')).not.toBeInTheDocument()
    const toggle = page.getByTestId('disk-drives-toggle')
    expect(toggle).toHaveTextContent('훑을 드라이브 바꾸기')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(page.getByRole('button', { name: '다시 찾기' }))
    const box = await page.findByTestId('disk-running')
    // 빈 본문이 아니다 — 서버가 처음에 체크해 준 드라이브의 번호가 들어 있다.
    expect(fake.sent).toEqual([{ path: '/v1/disk/scans', body: { drives: [DRV_C, DRV_E] } }])
    expect(page.getByTestId('disk-running-again')).toHaveTextContent('드라이브를 처음부터 다시 훑습니다 · 지난번에는 3분 12초 걸렸습니다.')
    await waitFor(() => expect(box).toHaveFocus())
    expect(page.getByTestId('disk-earlier')).toHaveTextContent('아래는 앞서 찾은 결과입니다')
    expect(page.getByTestId('disk-result')).toHaveAttribute('data-scan-id', SCAN_ID)
    expect(page.queryByRole('button', { name: '다시 찾기' })).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-drives-toggle')).not.toBeInTheDocument()
  })

  it('「훑을 드라이브 바꾸기」를 펼쳐 체크를 바꾸면 [다시 찾기]가 그 번호만 보내고, 모두 빼면 보내지 않는다', async () => {
    const fake = diskServer()
    open('/pc/disk', fake)
    await page.findByTestId('disk-result')
    const toggle = page.getByTestId('disk-drives-toggle')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const picker = page.getByTestId('disk-drives')
    expect(picker).toHaveAttribute('id', toggle.getAttribute('aria-controls'))
    const boxes = within(picker).getAllByRole('checkbox')
    expect(boxes).toHaveLength(2)
    fireEvent.click(boxes[0]!)
    fireEvent.click(boxes[1]!)
    const again = page.getByTestId('disk-again')
    expect(again).toHaveAttribute('aria-disabled', 'true')
    expect(page.getByTestId('disk-last-took')).toHaveTextContent('드라이브를 하나 이상 골라 주세요.')
    fireEvent.click(again)
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(fake.sent).toEqual([])
    fireEvent.click(boxes[1]!)
    expect(page.getByTestId('disk-last-took')).toHaveTextContent('지난번에는 3분 12초 걸렸습니다.')
    fireEvent.click(again)
    await page.findByTestId('disk-running')
    expect(fake.sent).toEqual([{ path: '/v1/disk/scans', body: { drives: [DRV_E] } }])
  })

  it('멈추는 단추는 둘이다 — 「버리고 그만」은 빈 본문을, 「여기까지만 보고 끝내기」는 keep 을 보낸다', async () => {
    const fake = diskServer(readyOverview())
    const first = open('/pc/disk', fake)
    fireEvent.click(await page.findByTestId('disk-start'))
    fireEvent.click(await page.findByTestId('disk-stop'))
    const canceled = await page.findByTestId('disk-canceled')
    expect(canceled).toHaveTextContent('찾기를 멈췄습니다.')
    await waitFor(() => expect(canceled).toHaveFocus())
    expect(posts(fake)).toEqual(['POST /v1/disk/scans', `POST /v1/disk/scans/${NEW_SCAN_ID}/cancel`])
    expect(fake.sent[1]).toEqual({ path: '/v1/disk/scans/cancel', body: {} })
    expect(page.queryByTestId('disk-running')).not.toBeInTheDocument()
    expect(page.getByTestId('disk-start')).toBeInTheDocument()
    first.unmount()

    // 다른 화면에 갔다 와도(같은 탭) 멈춘 그 찾기라면 알림이 보인다 — 이 화면에서 시작한 찾기가 아니어도 된다.
    expect(window.sessionStorage.getItem(CANCELED_KEY)).toBe(NEW_SCAN_ID)
    const second = open('/pc/disk', diskServer(fake.state.overview))
    await page.findByTestId('disk-ready')
    expect(page.getByTestId('disk-canceled')).toHaveTextContent('찾기를 멈췄습니다.')
    second.unmount()
    // 다른 찾기를 멈춘 것이면 보이지 않는다. 새 탭(기억이 없는 곳)에서도 보이지 않는다.
    window.sessionStorage.setItem(CANCELED_KEY, 'dsc_other')
    const third = open('/pc/disk', diskServer(fake.state.overview))
    await page.findByTestId('disk-ready')
    expect(page.queryByTestId('disk-canceled')).not.toBeInTheDocument()
    third.unmount()
    window.sessionStorage.removeItem(CANCELED_KEY)
    const fourth = open('/pc/disk', diskServer(fake.state.overview))
    await page.findByTestId('disk-ready')
    expect(page.queryByTestId('disk-canceled')).not.toBeInTheDocument()
    // 다음 찾기를 시작하면 기억을 지운다.
    window.sessionStorage.setItem(CANCELED_KEY, NEW_SCAN_ID)
    fireEvent.click(page.getByTestId('disk-start'))
    await page.findByTestId('disk-running')
    expect(window.sessionStorage.getItem(CANCELED_KEY)).toBeNull()
    fourth.unmount()

    const other = diskServer(overview({ scan: runningScan('walking') }))
    other.state.scan = runningScan('walking')
    open('/pc/disk', other)
    const keep = await page.findByTestId('disk-keep')
    expect(keep).toHaveTextContent('여기까지만 보고 끝내기')
    fireEvent.click(keep)
    await waitFor(() => expect(other.sent).toEqual([{ path: '/v1/disk/scans/cancel', body: { keep: true } }]))
    // 훑는 동안에는 「끝내는 중…」이고 다시 눌리지 않는다(흐리게 보인다).
    await waitFor(() => expect(page.getByTestId('disk-keep')).toHaveTextContent('끝내는 중…'))
    expect(page.getByTestId('disk-keep')).toHaveAttribute('aria-disabled', 'true')
    expect(page.getByTestId('disk-keep').className).toMatch(/aria-disabled:opacity-50/)
    fireEvent.click(page.getByTestId('disk-keep'))
    expect(page.queryByTestId('disk-running-kept')).not.toBeInTheDocument()
    // 서버는 훑기만 끝내고 똑같은 파일 견주기는 그대로 한다 — 걸음이 바뀌면 단추가 다시 살아나고 글이 사실대로 바뀐다.
    other.state.scan = runningScan('comparing')
    await waitFor(() => expect(page.getByTestId('disk-running')).toHaveAttribute('data-step', 'comparing'))
    const skip = page.getByTestId('disk-keep')
    expect(skip).toHaveTextContent('남은 견주기는 건너뛰고 끝내기')
    expect(skip).toHaveAttribute('aria-disabled', 'false')
    expect(page.getByTestId('disk-running-kept')).toHaveTextContent('훑기는 끝냈습니다. 지금은 찾은 데까지의 파일을 견주고 있습니다 — 이것도 건너뛰려면 한 번 더 누르세요.')
    expect(other.sent).toHaveLength(1)
    // 한 번 더 눌러야 남은 견주기를 건너뛴다.
    fireEvent.click(skip)
    await waitFor(() => expect(other.sent).toHaveLength(2))
    expect(other.sent[1]).toEqual({ path: '/v1/disk/scans/cancel', body: { keep: true } })
    // 버리지 않았다 — 멈췄다는 알림은 없고, 결과를 적을 때까지 찾는 중 상자가 남는다.
    await waitFor(() => expect(page.getByTestId('disk-running')).toHaveAttribute('data-step', 'saving'))
    expect(page.queryByTestId('disk-keep')).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-canceled')).not.toBeInTheDocument()
    // 끝나면 찾은 데까지의 결과가 앞선 결과를 대신하고, 도중에 끝냈다고 알린다.
    other.state.overview = overview({ scan: scan({ scanId: NEW_SCAN_ID }), result: result({ scanId: NEW_SCAN_ID, stats: stats({ stoppedBy: 'user', stoppedAt: 'E:' }) }) })
    other.state.scan = scan({ scanId: NEW_SCAN_ID })
    await waitFor(() => expect(page.getByTestId('disk-result')).toHaveAttribute('data-scan-id', NEW_SCAN_ID))
    expect(page.getByTestId('disk-stopped-user')).toBeInTheDocument()
    expect(other.sent).toHaveLength(2)
  })

  it('견주는 중에 처음 누르면 그 한 번으로 남은 견주기를 건너뛴다 — 글이 처음부터 그렇게 적혀 있다', async () => {
    const fake = diskServer(overview({ scan: runningScan('comparing') }))
    fake.state.scan = runningScan('comparing')
    open('/pc/disk', fake)
    const keep = await page.findByTestId('disk-keep')
    expect(keep).toHaveTextContent('남은 견주기는 건너뛰고 끝내기')
    // 이 찾기에서 훑기를 끝낸 적이 없다 — 그 덧말은 없다.
    expect(page.queryByTestId('disk-running-kept')).not.toBeInTheDocument()
    fireEvent.click(keep)
    await waitFor(() => expect(page.getByTestId('disk-running')).toHaveAttribute('data-step', 'saving'))
    expect(fake.sent).toEqual([{ path: '/v1/disk/scans/cancel', body: { keep: true } }])
  })

  it('이 화면에서 시작한 찾기가 실패하면 까닭과 [다시 찾기]를 보인다', async () => {
    const fake = diskServer(readyOverview())
    open('/pc/disk', fake)
    fireEvent.click(await page.findByTestId('disk-start'))
    await page.findByTestId('disk-running')
    const failed = scan({ scanId: NEW_SCAN_ID, status: 'failed', error: '서버가 꺼져 멈췄습니다', stats: null })
    fake.state.overview = readyOverview({ scan: failed })
    fake.state.scan = failed
    const note = await page.findByTestId('disk-last-failed')
    expect(note).toHaveTextContent('지난 찾기가 끝나지 못했습니다 — 서버가 꺼져 멈췄습니다')
    expect(within(note).getByRole('button', { name: '다시 찾기' })).toBeInTheDocument()
  })

  it('이 화면에서 시작하지 않은 찾기가 실패해 있어도 알린다. [닫기]를 누르면 그 찾기는 다시 보이지 않는다', async () => {
    const failed = scan({ scanId: NEW_SCAN_ID, status: 'failed', error: '서버가 꺼져 멈췄습니다', stats: null, finishedAt: daysAgo(0.1) })
    // 끝난 결과가 없을 때 — 찾기 전 상자 위에 알린다.
    const first = open('/pc/disk', diskServer(readyOverview({ scan: failed })))
    const note = await page.findByTestId('disk-last-failed')
    expect(note).toHaveTextContent('지난 찾기가 끝나지 못했습니다 — 서버가 꺼져 멈췄습니다')
    expect(within(note).getByRole('button', { name: '다시 찾기' })).toBeInTheDocument()
    expect(page.getByTestId('disk-ready')).toBeInTheDocument()
    expect(posts(first.fake)).toEqual([])
    fireEvent.click(within(note).getByRole('button', { name: '닫기' }))
    expect(page.queryByTestId('disk-last-failed')).not.toBeInTheDocument()
    expect(window.sessionStorage.getItem(FAILED_SEEN_KEY)).toBe(NEW_SCAN_ID)
    first.unmount()

    // 닫은 뒤에는 새로 열어도 없다.
    const second = open('/pc/disk', diskServer(readyOverview({ scan: failed })))
    await page.findByTestId('disk-ready')
    expect(page.queryByTestId('disk-last-failed')).not.toBeInTheDocument()
    second.unmount()
    window.sessionStorage.removeItem(FAILED_SEEN_KEY)

    // 앞선 결과보다 뒤에 실패한 찾기 — 결과 위에 알린다.
    const third = open('/pc/disk', diskServer(overview({ scan: failed })))
    await page.findByTestId('disk-result')
    expect(page.getByTestId('disk-last-failed')).toBeInTheDocument()
    third.unmount()

    // 결과보다 앞서 실패한 찾기는 알리지 않는다.
    open('/pc/disk', diskServer(overview({ scan: { ...failed, finishedAt: daysAgo(3) } })))
    await page.findByTestId('disk-result')
    expect(page.queryByTestId('disk-last-failed')).not.toBeInTheDocument()
  })

  it('시작을 거절하면 서버가 적은 문장을 보인다', async () => {
    const fake = diskServer(readyOverview())
    renderRealApp('/pc/disk', [http.post(apiAt('/v1/disk/scans'), () => fail(409, '이미 찾는 중입니다. 끝난 뒤에 다시 눌러 주세요')), ...fake.handlers])
    fireEvent.click(await page.findByTestId('disk-start'))
    expect(await within(page.getByTestId('real-disk')).findByRole('alert')).toHaveTextContent('이미 찾는 중입니다. 끝난 뒤에 다시 눌러 주세요')
    expect(page.getByTestId('disk-start')).toBeInTheDocument()
  })

  it('진행 요청이 실패해도 묻기를 멈추지 않는다 — 서버에서 끝나면 화면을 새로 열지 않아도 결과가 나온다', async () => {
    const fake = diskServer(overview({ scan: runningScan('walking') }))
    fake.state.scan = runningScan('walking')
    let failing = true
    let failed = 0
    renderRealApp('/pc/disk', [
      http.get(apiAt('/v1/disk/scans/:id'), () => {
        if (!failing) return undefined
        failed += 1
        return fail(500, '진행을 읽지 못했습니다')
      }),
      ...fake.handlers,
    ])
    const retry = await page.findByTestId('disk-progress-retry')
    expect(retry).toHaveTextContent('다시 불러오기')
    const note = retry.closest('[role="alert"]') as HTMLElement
    expect(note).toHaveTextContent('진행을 읽지 못했습니다')
    expect(note).toHaveTextContent('찾기는 서버에서 계속 돌고 있을 수 있습니다.')
    // 찾는 중 상자와 [그만]은 그대로다.
    expect(page.getByTestId('disk-running')).toBeInTheDocument()
    // 실패한 뒤에도 (느리게) 계속 묻는다.
    await waitFor(() => expect(failed).toBeGreaterThanOrEqual(2), { timeout: 3000 })
    // 실패할 때마다 첫 화면의 값을 다시 받아 상태를 맞춘다.
    expect(fake.asked.filter((one) => one === 'GET /v1/disk').length).toBeGreaterThanOrEqual(2)

    // 그 사이 서버에서는 찾기가 끝났다(진행 요청은 여전히 실패한다).
    fake.state.overview = overview({ scan: scan({ scanId: NEW_SCAN_ID }), result: result({ scanId: NEW_SCAN_ID }) })
    const done = await page.findByTestId('disk-result', undefined, { timeout: 3000 })
    await waitFor(() => expect(page.getByTestId('disk-result')).toHaveAttribute('data-scan-id', NEW_SCAN_ID), { timeout: 3000 })
    expect(done).toBeInTheDocument()
    await waitFor(() => expect(page.queryByTestId('disk-running')).not.toBeInTheDocument())
    expect(page.queryByTestId('disk-progress-retry')).not.toBeInTheDocument()
    failing = false
  })

  it('진행 요청이 실패했을 때 [다시 불러오기]를 누르면 바로 다시 묻고, 되면 오류가 사라진다', async () => {
    const fake = diskServer(overview({ scan: runningScan('walking') }))
    fake.state.scan = runningScan('walking')
    let failing = true
    renderRealApp('/pc/disk', [http.get(apiAt('/v1/disk/scans/:id'), () => (failing ? fail(500, '진행을 읽지 못했습니다') : undefined)), ...fake.handlers])
    const retry = await page.findByTestId('disk-progress-retry')
    failing = false
    fake.state.scan = runningScan('comparing')
    fireEvent.click(retry)
    await waitFor(() => expect(page.queryByTestId('disk-progress-retry')).not.toBeInTheDocument())
    await waitFor(() => expect(page.getByTestId('disk-running-text')).toHaveTextContent('내용이 같은 파일을 견주는 중… 64개 가운데 12개'))
    expect(posts(fake)).toEqual([])
  })

  it('다른 데서 시작한 찾기가 돌고 있으면 열자마자 진행을 보인다(시작 요청은 보내지 않는다)', async () => {
    const fake = diskServer(overview({ scan: runningScan('walking') }))
    fake.state.scan = runningScan('walking')
    open('/pc/disk', fake)
    const box = await page.findByTestId('disk-running')
    expect(box).toHaveAttribute('data-step', 'walking')
    // 앞선 결과가 있으면, 어디서 시작했든 처음부터 다시 훑는 중이라고 적는다.
    expect(box).toHaveTextContent('드라이브를 처음부터 다시 훑습니다')
    expect(posts(fake)).toEqual([])
  })
})

describe('디스크 정리 › 기준', () => {
  it('기준표(비우면 어느 길로 가는지까지) · 판정하지 않는 것 · 절대 올리지 않는 것 열네 줄 · 지금 값을 보인다', async () => {
    const { fake } = open('/pc/disk/rules')
    const view = await page.findByTestId('real-disk-rules')
    expect(within(view).getByRole('heading', { level: 1 })).toHaveTextContent('디스크 정리 › 기준')
    expect(view).toHaveTextContent('"불필요한 파일"이라는 한 낱말 대신 비워도 되는 까닭으로 나눕니다.')
    const rows = within(view).getAllByTestId('disk-rules-row')
    expect(rows).toHaveLength(11)
    const first = Object.fromEntries(rows.map((row) => [row.getAttribute('data-rule'), within(row).getByTestId('disk-rules-first').textContent]))
    // 여섯째 칸 「비우면」 — 바로 지우는 것은 내려받은 부품 폴더 하나뿐이고 그 밖은 모두 휴지통으로 간다.
    expect(within(within(view).getByTestId('disk-rules-table')).getAllByRole('columnheader').filter((one) => one.getAttribute('scope') === 'col').map((one) => one.textContent)).toEqual(['무엇', '무엇으로 알아보나', '확실함', '틀리면 잃는 것', '처음에', '비우면'])
    const way = Object.fromEntries(rows.map((row) => [row.getAttribute('data-rule'), within(row).getByTestId('disk-rules-way').textContent]))
    expect(Object.entries(way).filter(([, text]) => text !== '휴지통으로').map(([rule]) => rule).sort()).toEqual(['parts-dir'])
    expect(way['build-dir']).toBe('휴지통으로')
    expect(way['parts-dir']).toBe('바로 지움 (명령을 모르면 휴지통으로)')
    expect(way['parts-dir-unsure']).toBe('휴지통으로')
    expect(within(view).getByTestId('disk-rules-unjudged')).toHaveTextContent('비우지 않음')
    for (const head of within(view).getAllByRole('columnheader').filter((one) => one.getAttribute('scope') === 'colgroup')) expect(head).toHaveAttribute('colspan', '6')
    expect(within(view).getByTestId('disk-rules-ways')).toHaveTextContent('휴지통')
    expect(Object.entries(first).filter(([, text]) => text === '체크').map(([rule]) => rule).sort()).toEqual(['dup-copy', 'partial-download', 'parts-dir'])
    expect(Object.values(first).filter((text) => text === '보여만')).toHaveLength(8)
    expect(first['temp-file']).toBe('보여만')
    expect(within(view).getByTestId('disk-rules-unjudged')).toHaveTextContent('올리지 않음')
    const never = within(view).getByTestId('disk-rules-never')
    expect(never).toHaveAttribute('id', 'never')
    expect(within(never).getAllByRole('row')).toHaveLength(1 + 14)
    for (const text of [
      '링크와 접합점따라가지 않습니다. 가리키는 곳이 다른 드라이브나 네트워크일 수 있습니다',
      '프로그램이 깔린 폴더 · 운영체제 폴더 · 휴지통 · 백업 폴더들어가지 않습니다. 지우면 프로그램이 깨집니다',
      '프로그램이 깔린 것으로 보이는 폴더(게임 보관함 · 파이썬 · 실행 파일과 DLL 이 함께 든 폴더)크기만 잽니다',
      '프로그램 · 도구가 자료를 두는 자리(AppData · 홈의 .gradle · .nuget 따위)크기만 잽니다. 그 프로그램의 정리 기능으로 비워야 합니다',
      '프로그램이 쓰는 자료 파일(가상 머신 디스크 · 데이터베이스 · 메일 저장 파일)고를 수 없습니다. 그 프로그램에서 정리해야 합니다',
      '다른 사용자의 폴더들어가지 않습니다. 안의 파일 이름도 읽지 않습니다',
      '저장소 안의 파일저장소 안에서는 부품 · 빌드 폴더만 봅니다',
      '이름(OneDrive · Dropbox · Google Drive · iCloud Drive · Synology Drive · MEGA · Nextcloud · Box · MYBOX)과 동기화 표식으로 알아봅니다',
    ]) {
      expect(never).toHaveTextContent(text)
    }
    const row = (rule: string) => rows.find((one) => one.getAttribute('data-rule') === rule)!
    expect(row('installer')).toHaveTextContent('다운로드 폴더 안(내 다운로드 폴더, 또는 드라이브 바로 아래의 Downloads · 다운로드 폴더)')
    for (const rule of ['empty-file', 'temp-file', 'partial-download']) expect(row(rule)).toHaveTextContent('다운로드 · 바탕 화면 · 문서 폴더 안에서만 올립니다')
    for (const rule of ['parts-dir', 'build-dir']) expect(row(rule)).toHaveTextContent("사용자 폴더 밖의 저장소는 '물어봐야 함'으로 올립니다")
    expect(row('dup-copy')).toHaveTextContent('이름 꼴 + 같은 폴더에 크기가 같은 본디 파일 + 내용을 끝까지 견줘 같음')
    expect(within(view).getByTestId('disk-rules-unjudged')).toHaveTextContent('큰 파일 · 오래된 큰 파일 · 화면 갈무리')
    expect(view).toHaveTextContent('내용을 견주는 파일은 읽기 직전에 한 번 더 봅니다. 그 사이 바뀌었거나 없어진 것은 올리지 않습니다.')
    expect(within(view).getByTestId('disk-rules-values')).toHaveTextContent(
      '지금 값 — 저장소를 30일 넘게 손대지 않으면 올립니다 · 받다 만 파일과 임시 파일은 하루 넘게 그대로면 올립니다. 이 두 값은 아직 바꿀 수 없습니다.',
    )
    expect(view).not.toHaveTextContent('parts-dir')
    // 지우기가 꺼져 있으면 단추가 없다(켜는 것은 [비우기]를 누를 때 묻는다). 첫 화면의 값만 받아 온다.
    expect(await within(view).findByTestId('disk-rules-cleanup-line')).toHaveTextContent('이 화면에서 지우기: 꺼 둠')
    expect(within(view).queryAllByRole('button')).toHaveLength(0)
    expect(fake.asked).toEqual(['GET /v1/disk'])
    expect(fake.sent).toEqual([])
  })
})

describe('디스크 정리 › 코드를 두는 폴더', () => {
  it('저장소 한 줄씩 보이고, 펼치면 그 저장소의 폴더를 한 번만 묻는다', async () => {
    const { fake } = open('/pc/disk/code')
    const sub = await page.findByTestId('disk-code-sub')
    expect(sub).toHaveTextContent('저장소 9개 · 부품 · 빌드 폴더 28개 26.9GB · 드라이브를 훑는 데 3분 12초')
    expect(page.getByTestId('disk-code-idle-head')).toHaveTextContent('30일 넘게 손대지 않은 저장소 · 8개 가운데 부품 · 빌드 폴더가 있는 것 7개')
    const repos = page.getAllByTestId('disk-repo')
    expect(repos).toHaveLength(IDLE_REPOS.length)
    expect(repos[0]).toHaveTextContent('reader-app')
    expect(repos[0]).toHaveTextContent('1개 · 2.1GB')
    expect(fake.asked.some((one) => one.includes('/findings'))).toBe(false)

    const opener = within(repos[0]!).getByTestId('disk-repo-open')
    fireEvent.click(opener)
    expect(opener).toHaveAttribute('aria-expanded', 'true')
    const rows = await page.findByTestId('disk-repo-rows')
    expect(rows).toHaveAttribute('id', opener.getAttribute('aria-controls'))
    const dirs = await within(rows).findAllByTestId('disk-finding')
    expect(dirs).toHaveLength(2)
    // 올린 폴더와 뺀 폴더를 한 번씩만 묻는다(뺀 폴더만 남은 저장소도 줄로 나오기 때문에 함께 보인다).
    expect(fake.asked.filter((one) => one.includes('/findings')).sort()).toEqual([
      'GET /v1/disk/findings?page=1&pageSize=50&repo=1&state=dismissed',
      'GET /v1/disk/findings?page=1&pageSize=50&repo=1&state=listed',
    ])
    // 확실한 줄만 처음에 체크. 그 밖은 비어 있고 직접 고를 수 있다.
    expect(within(dirs[0]!).getByRole('checkbox')).toBeChecked()
    expect(within(dirs[1]!).getByRole('checkbox')).not.toBeChecked()
    expect(within(dirs[0]!).getByText('npm ci').tagName).toBe('CODE')
    expect(rows).toHaveTextContent('명령은 적어 드리기만 합니다. 이 프로그램은 실행하지 않습니다.')
    // 체크는 첫 화면의 것과 한 몸이다.
    expect(traySum().count).toBe(58)
    fireEvent.click(within(dirs[0]!).getByRole('checkbox'))
    expect(traySum().count).toBe(57)
    fireEvent.click(within(dirs[1]!).getByRole('checkbox'))
    expect(traySum().count).toBe(58)
    expect(posts(fake)).toEqual([])
  })

  it('다 재지 못한 저장소와 함께 쓰는 크기를 글로 적는다', async () => {
    open('/pc/disk/code')
    const repo = (await page.findAllByTestId('disk-repo'))[1]!
    expect(repo).toHaveTextContent('shelf-mono')
    expect(within(repo).getByTestId('disk-repo-partial')).toHaveTextContent('다 재지 못함 — 이보다 큽니다')
    expect(page.getByTestId('disk-repo-shared')).toHaveTextContent('이 가운데 600MB는 다른 곳과 함께 써서 지워도 돌아오지 않습니다')
    fireEvent.click(within(repo).getByTestId('disk-repo-open'))
    const row = await page.findByTestId('disk-finding')
    // 다시 만드는 법을 모르면 까닭 문장을 적는다.
    expect(row).toHaveTextContent('저장소를 다 살피지 못함 — 요즘 손댔는지 확인하지 못함')
    expect(within(row).getByTestId('disk-confidence')).toHaveTextContent('물어봐야 함')
  })

  it('최근에 손댄 저장소는 [보이기]를 눌러야 묻고, 체크 상자 없이 보인다', async () => {
    const { fake } = open('/pc/disk/code')
    const line = await page.findByTestId('disk-code-recent')
    expect(line).toHaveTextContent('최근 30일 안에 손댄 저장소 · 1개 · 여기 것은 올리지 않았습니다(지우면 내일 다시 깔아야 합니다)')
    expect(fake.asked.some((one) => one.includes('show=recent'))).toBe(false)
    expect(page.getByTestId('disk-code-table')).not.toHaveTextContent('loan-api')
    fireEvent.click(within(line).getByRole('button', { name: '보이기' }))
    const rows = await page.findByTestId('disk-code-recent-rows')
    const repo = await within(rows).findByTestId('disk-repo')
    expect(repo).toHaveTextContent('loan-api')
    expect(fake.asked).toContain('GET /v1/disk/code?page=1&pageSize=50&show=recent')
    fireEvent.click(within(repo).getByTestId('disk-repo-open'))
    const dir = await within(rows).findByTestId('disk-finding')
    expect(dir).toHaveAttribute('data-state', 'held-recent')
    expect(within(rows).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(fake.asked).toContain('GET /v1/disk/findings?page=1&pageSize=50&repo=5&state=held-recent')
  })

  it('도구에 맡길 것은 글 상자 하나이고, 명령은 적어 주기만 한다', async () => {
    open('/pc/disk/code')
    const tools = await page.findByTestId('disk-code-tools')
    expect(tools).toHaveTextContent('이 프로그램이 비울 것으로 올리지 않는 것 — 도구의 정리 명령을 쓰세요')
    // 옛 판의 「재지 않는 것」이라는 말은 없다 — 이 자리들의 크기는 이제 「큰 폴더」에서 본다.
    expect(tools).not.toHaveTextContent('재지 않')
    expect(within(page.getByTestId('disk-code-tools-sizes')).getByRole('link', { name: '「큰 폴더」에서 볼 수 있습니다 ›' })).toHaveAttribute('href', '/pc/disk/sizes?tab=folders')
    expect(page.queryByTestId('disk-code-commands')).not.toBeInTheDocument()
    fireEvent.click(within(tools).getByRole('button', { name: '명령 보기' }))
    const commands = page.getByTestId('disk-code-commands')
    expect([...commands.querySelectorAll('code')].map((one) => one.textContent)).toEqual(['docker system df', 'docker image prune', 'npm cache verify', 'pip cache info', 'pip cache purge'])
    expect(commands).not.toHaveTextContent('volume')
    expect(commands).toHaveTextContent("윈도우의 임시 파일은 윈도우의 '설정 › 시스템 › 저장소'에서 정리합니다.")
    expect(page.getByTestId('disk-code-windows-old')).toHaveTextContent("윈도우의 옛 판(Windows.old)과 휴지통은 윈도우의 '설정 › 시스템 › 저장소'에서 비웁니다.")
    expect(within(commands).queryByRole('link')).not.toBeInTheDocument()
  })

  it('저장소를 하나도 찾지 못했으면 그렇게만 알리고(넣기로 잇지 않는다), 찾는 중이면 진행 상자를 보인다', async () => {
    // 찾아본 적이 없다 — 저장소를 묻지 않는다.
    const never = open('/pc/disk/code', diskServer(readyOverview()))
    expect(await page.findByTestId('disk-not-scanned')).toHaveTextContent('아직 비울 것을 찾아보지 않았습니다.')
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(never.fake.asked.some((one) => one.includes('/code'))).toBe(false)
    never.unmount()

    // 끝난 찾기가 있고, 저장소도 올린 폴더도 하나도 없다.
    const blank = diskServer()
    blank.state.code = (show) => ({ ...codeResponse(show, []), summary: { repos: 0, idleRepos: 0, idleReposWithDirs: 0, recentRepos: 0, partialRepos: 0, dirs: 0, bytes: 0, elapsedMs: 4_000 } })
    const first = open('/pc/disk/code', blank)
    const none = await page.findByTestId('disk-code-no-repos')
    expect(none).toHaveTextContent(/^저장소\(\.git 이 든 폴더\)를 찾지 못했습니다\.$/)
    expect(within(none).queryByRole('link')).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-code-table')).not.toBeInTheDocument()
    first.unmount()

    // 저장소는 없지만(.git 없는 프로젝트 폴더뿐), 저장소 밖의 부품 폴더가 올라 있다 — 표를 숨기지 않는다.
    const loose = diskServer()
    loose.state.code = (show) =>
      show === 'idle'
        ? { ...codeResponse('idle', [codeRepo({ no: 7, name: 'notes-tool', path: 'C:\\sandbox\\work\\notes-tool', lastTouchedAt: null, dirs: 1, bytes: 300_000_000, sure: { count: 0, bytes: 0 } })]), summary: { repos: 0, idleRepos: 0, idleReposWithDirs: 0, recentRepos: 0, partialRepos: 0, dirs: 1, bytes: 300_000_000, elapsedMs: 4_000 } }
        : codeResponse('recent', [])
    const second = open('/pc/disk/code', loose)
    const repo = await page.findByTestId('disk-repo')
    expect(repo).toHaveTextContent('notes-tool')
    expect(page.queryByTestId('disk-code-no-repos')).not.toBeInTheDocument()
    expect(second.fake.asked).toContain('GET /v1/disk/code?page=1&pageSize=50&show=idle')
    second.unmount()

    const fake = diskServer(overview({ scan: runningScan('walking') }))
    fake.state.scan = runningScan('walking')
    open('/pc/disk/code', fake)
    expect(await page.findByTestId('disk-running')).toHaveTextContent('드라이브를 훑는 중…')
    await page.findByTestId('disk-code-table')
    expect(page.queryByTestId('disk-code-sub')).not.toBeInTheDocument()
  })

  it('드라이브를 고르면 그 번호를 실어 다시 묻는다 — 저장소 · 똑같은 파일 · 규칙을 펼친 줄. 드라이브가 하나면 고르개가 없다', async () => {
    const codeFake = diskServer()
    // 진짜 서버처럼: 드라이브로 거르면 저장소 수 · 폴더 수 · 크기가 모두 그 드라이브 것이다.
    codeFake.state.code = (show, driveId) =>
      driveId === DRV_E
        ? { ...codeResponse(show, show === 'idle' ? [IDLE_REPOS[1]!] : []), summary: { repos: 2, idleRepos: 2, idleReposWithDirs: 1, recentRepos: 0, partialRepos: 1, dirs: 3, bytes: 1_200_000_000, elapsedMs: 192_000 } }
        : codeResponse(show)
    const code = open('/pc/disk/code', codeFake)
    await page.findAllByTestId('disk-repo')
    const select = page.getByTestId('disk-code-drive') as HTMLSelectElement
    expect(page.getByLabelText('드라이브')).toBe(select)
    expect([...select.options].map((one) => one.textContent)).toEqual(['모든 드라이브', 'C:', 'E:'])
    expect(select.value).toBe('')
    select.focus()
    fireEvent.change(select, { target: { value: DRV_E } })
    await waitFor(() => expect(code.fake.asked).toContain('GET /v1/disk/code?drive=drv_e&page=1&pageSize=50&show=idle'))
    await page.findAllByTestId('disk-repo')
    // 다시 받는 동안에도 고르개는 그 자리에 남는다(초점을 잃지 않는다).
    expect(page.getByTestId('disk-code-drive')).toBe(select)
    expect(select).toHaveFocus()
    // 드라이브로 거르면 저장소 수도 그 드라이브 것이다 — 문장 앞에 드라이브 이름을 적고, 찾기 전체의 걸린 시간은 뺀다.
    const sub = page.getByTestId('disk-code-sub')
    expect(sub).toHaveTextContent(/^E: · 저장소 2개 · 부품 · 빌드 폴더 3개 1\.2GB$/)
    expect(page.getByTestId('disk-code-idle-head')).toHaveTextContent(/^30일 넘게 손대지 않은 저장소 · 2개 가운데 부품 · 빌드 폴더가 있는 것 1개$/)
    expect(page.getAllByTestId('disk-repo')).toHaveLength(1)
    // 그 드라이브에 최근에 손댄 저장소가 없으면 [보이기]도 없다(눌러서 빈 표를 보게 하지 않는다).
    const recent = page.getByTestId('disk-code-recent')
    expect(recent).toHaveTextContent('최근 30일 안에 손댄 저장소 · 0개')
    expect(within(recent).queryByRole('button')).not.toBeInTheDocument()
    // 모든 드라이브로 되돌리면 전체의 수와 걸린 시간이 다시 보인다.
    fireEvent.change(select, { target: { value: '' } })
    await waitFor(() => expect(page.getByTestId('disk-code-sub')).toHaveTextContent('저장소 9개 · 부품 · 빌드 폴더 28개 26.9GB · 드라이브를 훑는 데 3분 12초'))
    expect(page.getByTestId('disk-code-idle-head')).toHaveTextContent('30일 넘게 손대지 않은 저장소 · 8개 가운데 부품 · 빌드 폴더가 있는 것 7개')
    fireEvent.click(page.getByTestId('disk-code-recent-show'))
    await waitFor(() => expect(code.fake.asked).toContain('GET /v1/disk/code?page=1&pageSize=50&show=recent'))
    code.unmount()

    const dups = open('/pc/disk/same')
    await page.findAllByTestId('disk-dup-group')
    fireEvent.change(page.getByTestId('disk-dups-drive'), { target: { value: DRV_C } })
    await waitFor(() => expect(dups.fake.asked).toContain('GET /v1/disk/dups?drive=drv_c&filter=all&page=1&pageSize=20'))
    dups.unmount()

    const home = open('/pc/disk')
    await page.findByTestId('disk-result')
    fireEvent.click(within(ruleRow('installer')).getByTestId('disk-rule-open'))
    const rows = await page.findByTestId('disk-rule-rows')
    await within(rows).findAllByTestId('disk-finding')
    const filter = within(rows).getByTestId('disk-findings-drive')
    fireEvent.change(filter, { target: { value: DRV_E } })
    await waitFor(() => expect(home.fake.asked).toContain('GET /v1/disk/findings?drive=drv_e&page=1&pageSize=50&rule=installer&state=listed'))
    await within(rows).findAllByTestId('disk-finding')
    expect(within(rows).getByTestId('disk-findings-drive')).toBe(filter)
    expect(posts(home.fake)).toEqual([])
    home.unmount()

    // 끊겨서 뺀 드라이브는 고르개에 없고, 남은 드라이브가 하나면 고르개를 그리지 않는다.
    open('/pc/disk/code', diskServer(overview({ result: result({ drives: [scannedDrive(), scannedDrive({ id: DRV_E, label: 'E:', interrupted: true, walk: 'interrupted' })] }) })))
    await page.findAllByTestId('disk-repo')
    expect(page.queryByTestId('disk-code-drive')).not.toBeInTheDocument()
  })
})

describe('디스크 정리 › 다른 폴더에 있는 똑같은 파일', () => {
  it('묶음마다 머리 줄과 벌을 보인다. 남길 벌은 고를 수 없고, 나머지는 확실한 복사본만 처음에 체크돼 있다', async () => {
    const { fake } = open('/pc/disk/same')
    expect(await page.findByTestId('disk-dups-sub')).toHaveTextContent(
      '31묶음 · 55개 3.6GB · 내용이 같다는 것은 확실하고, 어느 자리가 필요 없는지는 짐작입니다',
    )
    const groups = await page.findAllByTestId('disk-dup-group')
    expect(groups).toHaveLength(2)
    expect(groups[0]).toHaveTextContent('묶음 1 · 3벌 · 내용이 같음 · 2벌이면 600MB')
    const members = within(groups[0]!).getAllByTestId('disk-dup-member')
    expect(within(members[0]!).getByTestId('disk-dup-keep')).toHaveTextContent('남김')
    expect(members[0]).toHaveTextContent('정돈된 폴더에 있음')
    expect(within(members[0]!).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(within(members[1]!).getByRole('checkbox')).not.toBeChecked()
    expect(within(members[2]!).getByRole('checkbox')).toBeChecked()
    expect(within(groups[0]!).queryByTestId('disk-dismiss')).not.toBeInTheDocument()
    expect(page.getByTestId('disk-dups-not-compared')).toHaveTextContent(
      '동기화 폴더 · 프로그램 폴더의 파일과 1MB 보다 작은 파일은 견주지 않았습니다. 같은 폴더의 복사본은 작아도 견줍니다.',
    )
    expect(fake.asked).toContain('GET /v1/disk/dups?filter=all&page=1&pageSize=20')
  })

  it('남길 벌을 못 정한 묶음은 까닭을 적고, 마지막 남은 벌은 고를 수 없다', async () => {
    open('/pc/disk/same')
    const group = (await page.findAllByTestId('disk-dup-group'))[1]!
    expect(within(group).getByTestId('disk-dup-undecided')).toHaveTextContent('어느 쪽을 남길지 정하지 못했습니다 — 고친 날이 같음')
    const boxes = within(group).getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes.map((box) => box.checked)).toEqual([false, false])
    expect(boxes.every((box) => !box.disabled)).toBe(true)
    fireEvent.click(boxes[0]!)
    expect(boxes[0]).toBeChecked()
    expect(boxes[1]).toBeDisabled()
    expect(within(group).getByTestId('disk-dup-last')).toHaveTextContent('한 벌은 남깁니다')
    expect(traySum().count).toBe(59)
    // 고른 것을 풀면 다시 고를 수 있다.
    fireEvent.click(boxes[0]!)
    expect(boxes[1]).not.toBeDisabled()
    expect(within(group).queryByTestId('disk-dup-last')).not.toBeInTheDocument()
  })

  it('거르개를 누르면 그 조건으로 다시 묻는다', async () => {
    const { fake } = open('/pc/disk/same')
    await page.findAllByTestId('disk-dup-group')
    const filters = page.getAllByTestId('disk-dups-filter')
    expect(filters.map((one) => one.textContent)).toEqual(['모두', '남길 벌을 못 정한 것 1', '다운로드에 있는 것'])
    expect(filters.map((one) => one.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false'])
    fireEvent.click(filters[1]!)
    await waitFor(() => expect(fake.asked).toContain('GET /v1/disk/dups?filter=undecided&page=1&pageSize=20'))
    expect(filters[1]).toHaveAttribute('aria-pressed', 'true')
    expect(filters[0]).toHaveAttribute('aria-pressed', 'false')
    expect(posts(fake)).toEqual([])
  })

  it('읽을 양이 많아 견주지 못한 묶음이 있으면 알린다', async () => {
    const fake = diskServer()
    fake.state.dups = { ...fake.state.dups, summary: { ...fake.state.dups.summary, skippedGroups: 2 } }
    open('/pc/disk/same', fake)
    expect(await page.findByTestId('disk-dups-skipped')).toHaveTextContent('크기가 같은 묶음 2개는 읽을 양이 많아 내용을 견주지 않았습니다.')
  })
})

describe('디스크 정리 › 크기와 나이로 보기', () => {
  it('드라이브와 갈래를 골라 끝난 찾기의 줄을 본다. 처음에 체크된 것은 없고, 주소에는 드라이브 번호와 갈래 이름만 실린다', async () => {
    const prepared = diskServer()
    // 디스크 정리에 올라 있지 않은 줄만 둔다. 훑으며 센 것(12개)이 담아 둔 줄보다 많다.
    prepared.state.sizeRows = SIZE_ROWS.filter((row) => row.findingSeq === null)
    prepared.state.sizeTotal = { count: 12, bytes: 8.2 * GB }
    const { fake, router } = open('/pc/disk/sizes', prepared)
    const view = await page.findByTestId('real-disk-sizes')
    // 「처음에는 아무것도 골라 두지 않는다」는 말은 한 번만 한다.
    expect(view).toHaveTextContent(
      "판정하지 않고 크기와 나이만 보여 줍니다. 처음에는 아무것도 골라 두지 않습니다. '디스크 정리에 올라 있음'이라 적힌 줄은 [비우기]에 함께 들고, 그 밖에 여기서 직접 고른 파일은 목록 내보내기에만 담깁니다.",
    )
    expect(view.textContent.match(/처음에는 아무것도|처음 체크되는 것은 없/g)).toHaveLength(1)
    expect(await page.findByTestId('disk-sizes-sum')).toHaveTextContent(/^모든 드라이브 · 큰 파일 12개 · 8\.2GB 큰 것부터 4개만 담아 두었습니다\.$/)
    expect(fake.asked).toContain('GET /v1/disk/sizes?page=1&pageSize=50&tab=big')
    const select = within(view).getByLabelText('드라이브') as HTMLSelectElement
    expect([...select.options].map((one) => one.textContent)).toEqual(['모든 드라이브', 'C:', 'E:'])
    const tabs = page.getAllByTestId('disk-sizes-tab')
    expect(tabs.map((one) => one.textContent)).toEqual(['큰 파일', '오래된 큰 파일', '화면 갈무리', '큰 폴더'])
    expect(tabs.map((one) => one.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false'])
    const boxes = within(view).getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes.some((box) => box.checked)).toBe(false)
    expect(page.queryByTestId('disk-sizes-desc')).not.toBeInTheDocument()

    fireEvent.click(tabs[1]!)
    await waitFor(() => expect(fake.asked).toContain('GET /v1/disk/sizes?page=1&pageSize=50&tab=old'))
    expect(router.state.location.search).toBe('?tab=old')
    expect(page.getByTestId('disk-sizes-desc')).toHaveTextContent(/^2년 넘게 고치지 않은 10MB 이상의 파일입니다\. 큰 것부터 보입니다\.$/)
    expect(await page.findByTestId('disk-sizes-media')).toHaveTextContent('이 프로그램은 영상 · 그림의 내용을 모릅니다.')

    fireEvent.change(select, { target: { value: DRV_E } })
    await waitFor(() => expect(fake.asked).toContain('GET /v1/disk/sizes?drive=drv_e&page=1&pageSize=50&tab=old'))
    expect(router.state.location.search).toBe('?tab=old&d=drv_e')
    expect(router.state.location.search).not.toMatch(/sandbox|Downloads|%5C|%3A/)
    await waitFor(() => expect(page.getByTestId('disk-sizes-sum')).toHaveTextContent(/^E: · 오래된 큰 파일 12개 · 8\.2GB 큰 것부터 1개만 담아 두었습니다\.$/))
    expect(page.getAllByTestId('disk-size-row').map((row) => row.getAttribute('data-no'))).toEqual(['16'])
    // 드라이브를 다시 훑지 않는다: 끝난 찾기의 줄을 읽을 뿐이고, 줄 · 저장소 · 묶음은 묻지 않는다.
    expect(fake.asked.some((one) => /findings|code|dups|scans/.test(one))).toBe(false)
    expect(posts(fake)).toEqual([])
  })

  it('고를 수 없는 줄(개인 서류 · 프로그램이 쓰는 자료 파일)은 상자 대신 까닭을 적고, 고른 줄은 고른 것 판에 더해진다', async () => {
    // 찾은 지 오래된 결과라 처음에 체크된 것이 없다 — 고른 것 판이 비어 있다.
    open('/pc/disk/sizes', diskServer(overview({ result: result({ finishedAt: daysAgo(30) }) })))
    const rows = await page.findAllByTestId('disk-size-row')
    expect(rows.map((row) => row.getAttribute('data-no'))).toEqual(['11', '12', '13', '14', '15', '16'])
    for (const [index, why] of [
      [3, '개인 서류로 보이는 것 — 고를 수 없습니다'],
      [4, '프로그램이 쓰는 자료 파일 — 그 프로그램에서 정리해야 합니다'],
    ] as const) {
      expect(within(rows[index]!).queryByRole('checkbox')).not.toBeInTheDocument()
      const locked = within(rows[index]!).getByTestId('disk-size-locked')
      expect(locked).toHaveTextContent(why)
      // 까닭은 첫 칸이 아니라 경로 아랫줄에 있다 — 첫 칸은 체크 상자 너비만 쓴다(비어 있다).
      expect(locked.closest('td')).toBe(within(rows[index]!).getByTestId('disk-size-path').closest('td'))
      const cell = within(rows[index]!).getByTestId('disk-size-check-cell')
      expect(cell).toBeEmptyDOMElement()
      expect(cell.className).toMatch(/\bw-6\b/)
      expect(cell.className).not.toMatch(/max-w-/)
    }
    expect(page.getByTestId('tray-none')).toBeInTheDocument()
    fireEvent.click(within(rows[0]!).getByRole('checkbox', { name: '수서회의_녹화_원본.mp4 고르기' }))
    expect(traySum()).toEqual({ count: 1, bytes: 900_000_000 })
    expect(page.getByTestId('tray-parts')).toHaveTextContent('큰 파일 1개 900MB')
    // 고른 줄의 열쇠는 갈래와 그 안의 번호다.
    expect(Object.keys(JSON.parse(window.sessionStorage.getItem(PICK_KEY) ?? '{}').entries)).toEqual(['big:11'])
  })

  it('「큰 폴더」 — 폴더 줄에는 체크 상자가 없고, 크기 · 든 파일 수 · [위치 복사]만 있다', async () => {
    const got = fakeClipboard()
    const { fake } = open('/pc/disk/sizes?d=drv_c&tab=folders')
    const rows = await page.findAllByTestId('disk-size-row')
    expect(fake.asked).toContain('GET /v1/disk/sizes?drive=drv_c&page=1&pageSize=50&tab=folders')
    expect((page.getByTestId('disk-sizes-drive') as HTMLSelectElement).value).toBe(DRV_C)
    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.getAttribute('data-kind') === 'dir')).toBe(true)
    const table = page.getByTestId('disk-sizes-table') as HTMLTableElement
    expect(within(table).queryByRole('checkbox')).not.toBeInTheDocument()
    // 고르기 칸이 아예 없다 — 머리에도 줄에도.
    expect([...table.tHead!.rows[0]!.cells].map((cell) => cell.textContent)).toEqual(['폴더', '크기', '든 파일', '위치 복사'])
    expect(within(table).queryByTestId('disk-size-check-cell')).not.toBeInTheDocument()
    expect(page.getByTestId('disk-sizes-sum')).toHaveTextContent(/^C: · 큰 폴더 2개$/)
    expect(page.getByTestId('disk-sizes-desc')).toHaveTextContent(
      /^드라이브 바로 아래 두 층과, 사용자 폴더 아래 세 층\(AppData 는 네 층\)까지의 폴더 가운데 100MB 넘는 것입니다\. 폴더는 여기서 고르지 않습니다\.$/,
    )
    expect(rows[0]).toHaveTextContent('210GB')
    expect(within(rows[0]!).getByTestId('disk-size-files')).toHaveTextContent(/^파일 640,000개$/)
    expect(within(rows[0]!).queryByTestId('disk-size-floor')).not.toBeInTheDocument()
    // 「폴더는 여기서 고르지 않습니다」는 표 위 설명에 한 번만 있다 — 줄마다 되풀이하지 않는다.
    expect(rows[0]).not.toHaveTextContent(FOLDER_LOCKED)
    expect(within(rows[0]!).queryByTestId('disk-size-locked')).not.toBeInTheDocument()
    // 자리의 까닭이 있는 폴더(프로그램 폴더 따위): 까닭을 경로 아랫줄에 작은 글로 적고, 크기는 아랫값이다.
    const why = within(rows[1]!).getByTestId('disk-size-locked')
    expect(why).toHaveTextContent('프로그램이 깔린 폴더 — 들어가지 않았습니다')
    expect(why.closest('td')).toBe(within(rows[1]!).getByTestId('disk-size-path').closest('td'))
    expect(why.className).toMatch(/text-xs/)
    expect(within(rows[1]!).getByTestId('disk-size-floor')).toHaveTextContent('이보다 큽니다')
    fireEvent.click(within(rows[0]!).getByTestId('disk-copy'))
    await waitFor(() => expect(got).toEqual(['C:\\Users']))
    expect(page.queryByTestId('disk-sizes-media')).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-sizes-stored')).not.toBeInTheDocument()
    expect(posts(fake)).toEqual([])
  })

  it('디스크 정리에 올라 있는 줄은 그 규칙 줄과 한 몸이다 — 두 번 세지 않는다', async () => {
    const prepared = diskServer()
    prepared.state.sizeRows = [...SIZE_ROWS, sizeRow({ no: 17, name: '연체자_통계.xlsx', path: 'C:\\sandbox\\Downloads\\연체자_통계.xlsx', sizeBytes: 101_000_000, findingSeq: seqOf('dup-elsewhere'), findingRule: 'dup-elsewhere' })]
    const { fake } = open('/pc/disk/sizes', prepared)
    const rows = await page.findAllByTestId('disk-size-row')
    expect(within(rows[1]!).getByTestId('disk-size-listed')).toHaveTextContent('디스크 정리에 올라 있음')
    expect(within(rows[0]!).queryByTestId('disk-size-listed')).not.toBeInTheDocument()
    // 받다 만 파일은 확실한 규칙이라 이미 체크돼 있고, 설치 파일은 비어 있다.
    const partial = (await within(rows[1]!).findByRole('checkbox')) as HTMLInputElement
    const installer = within(rows[2]!).getByRole('checkbox') as HTMLInputElement
    expect(partial.checked).toBe(true)
    expect(installer.checked).toBe(false)
    // 체크된 까닭이 곁에 있다: 확실함 딱지와 디스크 정리로 가는 글 링크.
    const mark = within(rows[1]!).getByTestId('disk-size-listed')
    expect(within(mark).getByTestId('disk-confidence')).toHaveTextContent('확실')
    expect(within(mark).getByRole('link', { name: '디스크 정리에서 보기 ›' })).toHaveAttribute('href', '/pc/disk')
    expect(within(within(rows[2]!).getByTestId('disk-size-listed')).getByTestId('disk-confidence')).toHaveTextContent('아마')
    expect(traySum().count).toBe(58)
    fireEvent.click(partial)
    expect(traySum().count).toBe(57)
    fireEvent.click(partial)
    expect(traySum().count).toBe(58)
    fireEvent.click(installer)
    expect(traySum().count).toBe(59)
    expect(JSON.parse(window.sessionStorage.getItem(PICK_KEY) ?? '{}')).toMatchObject({ entries: {}, rows: { [seqOf('installer')]: { on: true, rule: 'installer' } } })
    // 묶음으로만 고르는 규칙(다른 폴더에 있는 똑같은 파일)의 줄은 여기서 고르지 않는다 — 표시와 가는 길만 있다.
    expect(within(rows[6]!).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(within(rows[6]!).getByTestId('disk-size-listed')).toBeInTheDocument()
    // 그 줄의 규칙은 줄에 실려 온다 — 규칙을 알아내려고 줄 목록을 따로 묻지 않는다.
    expect(fake.asked.some((one) => one.includes('/findings'))).toBe(false)
    expect(posts(fake)).toEqual([])
  })

  it('디스크 정리에서 「비울 것이 아님」으로 뺀 줄은 체크돼 보이지 않는다 — 상자도 「올라 있음」도 없이 까닭만 적는다', async () => {
    const prepared = diskServer()
    // 진짜 서버는 뺀 줄을 고를 수 없는 줄로 준다: findingSeq 는 null, 까닭은 lockedWhy.
    const gone = sizeRow({ no: 12, name: 'loan-export.csv.crdownload', path: 'C:\\sandbox\\Downloads\\loan-export.csv.crdownload', sizeBytes: 2_000_000_000, selectable: false, lockedWhy: '비울 것이 아니라고 뺀 것 — 고를 수 없습니다' })
    prepared.state.sizeRows = [sizeRow(), gone]
    open('/pc/disk/sizes', prepared)
    const rows = await page.findAllByTestId('disk-size-row')
    expect(within(rows[1]!).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(within(rows[1]!).queryByTestId('disk-size-listed')).not.toBeInTheDocument()
    expect(within(rows[1]!).queryByTestId('disk-confidence')).not.toBeInTheDocument()
    expect(within(rows[1]!).getByTestId('disk-size-locked')).toHaveTextContent('비울 것이 아니라고 뺀 것 — 고를 수 없습니다')
    // 고른 것 판의 합계는 올린 줄만 센 그대로다.
    expect(traySum().count).toBe(58)
  })

  it('「크기와 나이」에서 고른 줄의 경로가 내보낸 목록에 들어 있다', async () => {
    const made = fakeDownload()
    open('/pc/disk/sizes', diskServer(overview({ result: result({ finishedAt: daysAgo(30) }) })))
    const rows = await page.findAllByTestId('disk-size-row')
    fireEvent.click(within(rows[0]!).getByRole('checkbox'))
    fireEvent.click(page.getByTestId('tray-export'))
    await waitFor(() => expect(made).toHaveLength(1))
    const lines = (await readBlob(made[0]!.blob)).text.slice(1).split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toMatch(/^C:\\sandbox\\Downloads,수서회의_녹화_원본\.mp4,C:\\sandbox\\Downloads\\수서회의_녹화_원본\.mp4,900000000,.*,큰 파일,직접 고름$/)
  })

  it('끝난 찾기가 없으면 「아직 비울 것을 찾아보지 않았습니다」와 디스크 정리로 가는 링크만 보인다', async () => {
    const { fake } = open('/pc/disk/sizes', diskServer(readyOverview()))
    const none = await page.findByTestId('disk-not-scanned')
    expect(none).toHaveTextContent('아직 비울 것을 찾아보지 않았습니다.')
    expect(within(none).getByRole('link', { name: '디스크 정리로 가기' })).toHaveAttribute('href', '/pc/disk')
    expect(page.queryByTestId('disk-sizes')).not.toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(fake.asked).toEqual(['GET /v1/disk'])
  })

  /** 쪽(50줄)보다 많은 줄 — 이름으로 어느 찾기의 것인지 가린다 */
  function manyRows(tag: string, count = 60) {
    return Array.from({ length: count }, (_, index) =>
      sizeRow({ no: index + 1, name: `loan-${tag}-${index + 1}.bin`, path: `C:\\sandbox\\Downloads\\loan-${tag}-${index + 1}.bin`, sizeBytes: (900 - index) * 1_000_000 }),
    )
  }

  it('목록을 연 채 찾기가 돌면 한 줄로 알리고, 끝나면 줄을 다시 받는다 — [더 보기]가 옛 쪽 뒤에 새 쪽을 잇지 않는다', async () => {
    const fake = diskServer(overview({ scan: runningScan('walking') }))
    fake.state.scan = runningScan('walking')
    fake.state.sizeRows = manyRows('old')
    open('/pc/disk/sizes', fake)
    expect(await page.findAllByTestId('disk-size-row')).toHaveLength(50)
    const note = page.getByTestId('disk-rescanning')
    expect(note).toHaveTextContent('드라이브를 다시 훑는 중입니다 — 아래는 앞서 찾은 결과입니다.')
    expect(note).toHaveAttribute('role', 'status')
    expect(within(note).getByRole('link', { name: '진행 보기 ›' })).toHaveAttribute('href', '/pc/disk')
    // 이 화면은 찾기를 시작하거나 멈추지 않는다.
    expect(page.queryByTestId('disk-keep')).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-stop')).not.toBeInTheDocument()

    // 찾기가 끝났다 — 줄 번호는 새 찾기의 것으로 바뀐다.
    fake.state.sizeRows = manyRows('new')
    fake.state.sizesScanId = NEW_SCAN_ID
    fake.state.overview = overview({ scan: scan({ scanId: NEW_SCAN_ID }), result: result({ scanId: NEW_SCAN_ID }) })
    fake.state.scan = scan({ scanId: NEW_SCAN_ID })
    await waitFor(() => expect(page.queryByTestId('disk-rescanning')).not.toBeInTheDocument())
    await waitFor(() => expect(page.getAllByTestId('disk-size-row')[0]).toHaveTextContent('loan-new-1.bin'))
    expect(page.getByTestId('disk-sizes')).not.toHaveTextContent('loan-old-')
    fireEvent.click(page.getByTestId('disk-more'))
    await waitFor(() => expect(page.getAllByTestId('disk-size-row')).toHaveLength(60))
    const rows = page.getAllByTestId('disk-size-row')
    expect(rows.every((row) => /loan-new-\d+\.bin/.test(row.textContent ?? ''))).toBe(true)
    expect(new Set(rows.map((row) => row.getAttribute('data-no'))).size).toBe(60)
    // 고른 줄은 새 찾기 번호에 묶인다.
    fireEvent.click(within(rows[0]!).getByRole('checkbox'))
    expect(JSON.parse(window.sessionStorage.getItem(PICK_KEY) ?? '{}')).toMatchObject({ scanId: NEW_SCAN_ID })
    expect(posts(fake)).toEqual([])
  })

  it('이 화면이 모르는 사이 새 찾기가 끝났어도 — 이은 쪽의 찾기 번호가 첫 쪽과 다르면 처음부터 다시 받는다', async () => {
    const fake = diskServer()
    fake.state.sizeRows = manyRows('old')
    open('/pc/disk/sizes', fake)
    expect(await page.findAllByTestId('disk-size-row')).toHaveLength(50)
    // 다른 창에서 다시 찾았다. 이 화면은 진행을 본 적이 없다.
    fake.state.sizeRows = manyRows('new')
    fake.state.sizesScanId = NEW_SCAN_ID
    fake.state.overview = overview({ scan: scan({ scanId: NEW_SCAN_ID }), result: result({ scanId: NEW_SCAN_ID }) })
    fireEvent.click(page.getByTestId('disk-more'))
    await waitFor(() => {
      const rows = page.getAllByTestId('disk-size-row')
      expect(rows).toHaveLength(60)
      expect(rows.every((row) => /loan-new-\d+\.bin/.test(row.textContent ?? ''))).toBe(true)
    })
    // 한 표에 같은 번호의 줄이 둘 있지 않다.
    expect(new Set(page.getAllByTestId('disk-size-row').map((row) => row.getAttribute('data-no'))).size).toBe(60)
    // 첫 화면의 값도 다시 받아, 고른 줄이 새 찾기 번호에 묶인다.
    await waitFor(() => expect(fake.asked.filter((one) => one === 'GET /v1/disk').length).toBeGreaterThanOrEqual(2))
    fireEvent.click(within(page.getAllByTestId('disk-size-row')[0]!).getByRole('checkbox'))
    await waitFor(() => expect(JSON.parse(window.sessionStorage.getItem(PICK_KEY) ?? '{}')).toMatchObject({ scanId: NEW_SCAN_ID }))
  })

  it('똑같은 파일 — 찾기가 도는 동안 한 줄로 알리고, 끝나면 묶음을 다시 받는다', async () => {
    const fake = diskServer(overview({ scan: runningScan('comparing') }))
    fake.state.scan = runningScan('comparing')
    open('/pc/disk/same', fake)
    await page.findAllByTestId('disk-dup-group')
    expect(page.getByTestId('disk-rescanning')).toHaveTextContent('드라이브를 다시 훑는 중입니다 — 아래는 앞서 찾은 결과입니다.')
    const before = fake.asked.filter((one) => one.startsWith('GET /v1/disk/dups')).length
    fake.state.dups = { ...dupsResponse([DUP_GROUPS[1]!]), scanId: NEW_SCAN_ID }
    fake.state.overview = overview({ scan: scan({ scanId: NEW_SCAN_ID }), result: result({ scanId: NEW_SCAN_ID }) })
    fake.state.scan = scan({ scanId: NEW_SCAN_ID })
    await waitFor(() => expect(page.queryByTestId('disk-rescanning')).not.toBeInTheDocument())
    await waitFor(() => expect(page.getAllByTestId('disk-dup-group')).toHaveLength(1))
    expect(fake.asked.filter((one) => one.startsWith('GET /v1/disk/dups')).length).toBeGreaterThan(before)
    expect(posts(fake)).toEqual([])
  })

  it('끝난 찾기가 아직 없는데 첫 찾기가 도는 중이면 그것을 알린다(「찾아보지 않았습니다」가 아니다)', async () => {
    const fake = diskServer(readyOverview({ scan: runningScan('walking') }))
    fake.state.scan = runningScan('walking')
    open('/pc/disk/sizes', fake)
    const note = await page.findByTestId('disk-first-running')
    expect(within(note).getByRole('link', { name: '디스크 정리가 드라이브를 훑는 중입니다 ›' })).toHaveAttribute('href', '/pc/disk')
    expect(page.queryByTestId('disk-not-scanned')).not.toBeInTheDocument()
    expect(fake.asked.some((one) => one.includes('/sizes'))).toBe(false)
  })

  it('새로 찾아 결과가 바뀌면 직접 고른 줄을 버리고 그렇게 알린다', async () => {
    const fake = diskServer()
    const { router } = open('/pc/disk/sizes', fake)
    const rows = await page.findAllByTestId('disk-size-row')
    fireEvent.click(within(rows[0]!).getByRole('checkbox'))
    expect(traySum().count).toBe(59)
    expect(page.getByTestId('disk-status')).toBeEmptyDOMElement()
    // 그 사이 새로 찾았다 — 줄 번호는 찾기 하나 안에서만 뜻이 있다.
    fake.state.overview = overview({ scan: scan({ scanId: NEW_SCAN_ID }), result: result({ scanId: NEW_SCAN_ID }) })
    await router.navigate('/pc/disk')
    await waitFor(() => expect(page.getByTestId('disk-result')).toHaveAttribute('data-scan-id', NEW_SCAN_ID))
    await waitFor(() => expect(page.getByTestId('disk-status')).toHaveTextContent('결과가 새로 바뀌었습니다. 다시 골라 주세요.'))
    expect(traySum().count).toBe(58)
    expect(JSON.parse(window.sessionStorage.getItem(PICK_KEY) ?? '{}')).toMatchObject({ scanId: NEW_SCAN_ID, entries: {}, rows: {} })
  })
})

describe('알림 한 줄(DiskNotice)', () => {
  const left = (fake: DiskFake) => renderRealApp('/ingest/left', [getJson('/v1/surveys', surveyList), ...fake.handlers])

  it('「둔 것」 — 드라이브를 확인하지 않는 길(drives=0)로 묻고, 끝난 찾기가 1GB 이상이면 크기가 든 한 줄', async () => {
    const fake = diskServer()
    left(fake)
    const notice = await page.findByTestId('disk-notice')
    expect(notice).toHaveTextContent(/^이 PC 드라이브에서 찾은 비워도 되는 것 39\.3GB · 디스크 정리에서 보기 ›$/)
    expect(notice).toHaveAttribute('data-value', String(39.3 * GB))
    expect(within(notice).getByRole('link', { name: '디스크 정리에서 보기 ›' })).toHaveAttribute('href', '/pc/disk')
    expect(within(notice).queryByRole('button')).not.toBeInTheDocument()
    expect(fake.asked).toEqual(['GET /v1/disk?drives=0'])
    // 본 화면은 그대로다. 알림은 목록 아래에, 테두리 없는 글 한 줄로 있다(늦게 와도 줄을 밀지 않는다).
    const row = await page.findByTestId('left-row')
    expect(row.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(notice.className).not.toMatch(/border/)
  })

  it('「둔 것」 — 찾기가 돌고 있으면 그것을 알리고, 그 밖(찾아본 적 없음 · 1GB 가 안 됨)에는 아무것도 그리지 않는다', async () => {
    const running = diskServer(overview({ scan: runningScan('walking') }))
    const first = left(running)
    const notice = await page.findByTestId('disk-notice')
    expect(notice).toHaveTextContent(/^디스크 정리가 드라이브를 훑는 중입니다 ›$/)
    expect(within(notice).getByRole('link', { name: '디스크 정리가 드라이브를 훑는 중입니다 ›' })).toHaveAttribute('href', '/pc/disk')
    expect(running.asked).toEqual(['GET /v1/disk?drives=0'])
    first.unmount()

    for (const fake of [diskServer(readyOverview()), diskServer(overview({ result: result({ all: { count: 3, bytes: 900_000_000 } }) }))]) {
      const view = left(fake)
      await page.findByTestId('left-row')
      await waitFor(() => expect(fake.asked).toEqual(['GET /v1/disk?drives=0']))
      await new Promise((resolve) => setTimeout(resolve, 80))
      expect(page.queryByTestId('disk-notice')).not.toBeInTheDocument()
      view.unmount()
    }
  })

  it('「둔 것」 — 요청이 실패하면(404 포함) 아무것도 그리지 않고, 본 화면의 오류로 보이지 않는다', async () => {
    for (const code of [404, 500]) {
      const view = renderRealApp('/ingest/left', [getJson('/v1/status', status()), getJson('/v1/surveys', surveyList), http.get(apiAt('/v1/disk'), () => fail(code, '없음'))])
      await page.findByTestId('left-row')
      await new Promise((resolve) => setTimeout(resolve, 80))
      expect(page.queryByTestId('disk-notice')).not.toBeInTheDocument()
      expect(within(page.getByTestId('real-left')).queryByRole('alert')).not.toBeInTheDocument()
      view.unmount()
    }
  })

  it('넣기 걸음 ③ — 디스크 정리의 알림이 없고, 디스크 정리의 길을 부르지 않는다', async () => {
    const asked: string[] = []
    renderRealApp(`/ingest/surveys/${SURVEY_ID}`, [
      getJson('/v1/status', status()),
      http.all(apiAt('/v1/disk*'), ({ request }) => {
        asked.push(request.url)
      }),
      getJson(`/v1/surveys/${SURVEY_ID}`, surveyDone()),
      getJson(`/v1/surveys/${SURVEY_ID}/estimate`, estimate),
    ])
    await page.findByTestId('survey-bundles')
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(page.queryByTestId('disk-notice-plain')).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-notice')).not.toBeInTheDocument()
    expect(page.getByTestId('main')).not.toHaveTextContent('디스크 정리에서 보기')
    expect(asked).toEqual([])
  })

  it('여러 곳을 살펴본 걸음 ③ — 살펴보는 중에도, 고르는 중에도 디스크 정리의 알림이 없다', async () => {
    clearWalk()
    const A = WALK_ID.downloads
    const B = WALK_ID['desktop-onedrive']
    const asked: string[] = []
    const fake = fakeWalk({ [A]: doneAt('downloads'), [B]: runningAt('desktop-onedrive') })
    seedWalk([
      ['downloads', A],
      ['desktop-onedrive', B],
    ])
    renderRealApp('/ingest/surveys', [
      http.all(apiAt('/v1/disk*'), ({ request }) => {
        asked.push(request.url)
      }),
      ...fake.handlers,
    ])
    await page.findByTestId('group-progress')
    expect(page.queryByTestId('disk-notice-plain')).not.toBeInTheDocument()
    fake.states[B] = doneAt('desktop-onedrive', SMALL)
    await page.findByTestId('group-lead')
    expect(page.getByTestId('group-rows')).toBeInTheDocument()
    expect(page.getByTestId('group-receive-bar')).toBeInTheDocument()
    expect(page.queryByTestId('disk-notice-plain')).not.toBeInTheDocument()
    expect(page.queryByTestId('disk-notice')).not.toBeInTheDocument()
    expect(page.getByTestId('main')).not.toHaveTextContent('디스크 정리에서 보기')
    expect(asked).toEqual([])
    clearWalk()
  })

  it('문구 — 디스크 정리의 글 어디에도 「살펴본 곳」 · 「살펴보기」 · 「넣기에서」가 없다', () => {
    const all: string[] = []
    const walk = (value: unknown): void => {
      if (typeof value === 'string') all.push(value)
      // 문장을 짓는 함수는 그 글(원문)을 본다.
      else if (typeof value === 'function') all.push(String(value))
      else if (Array.isArray(value)) value.forEach(walk)
      else if (value !== null && typeof value === 'object') Object.values(value).forEach(walk)
    }
    walk(DISK)
    expect(all.length).toBeGreaterThan(150)
    expect(all.some((text) => text.includes('훑'))).toBe(true)
    // 하나만 예외다 — 지우기를 켤지 묻는 장의 「넣기와 살펴보기는 … 건드리지 않습니다」는 다른 기능의 이름을 부르는 글이다.
    for (const text of all) if (text !== DISK.cleanup.enableNote) expect(text).not.toMatch(/살펴본 곳|살펴보기|넣기에서/)
  })
})

describe('디스크 정리 — 걸어 보기에서 나온 것(화면 읽기)', () => {
  /**
   * 표의 줄마다: 글이 든 칸 다음의 칸은 모두 왼쪽에 여백이 있다(칸을 합친 줄은 빼고 본다).
   * 첫 칸이 체크 상자뿐인 좁은 칸(머리가 「고르기」)이면 그다음 칸은 보지 않는다 — 상자와 이름은 이어 읽히지 않는다.
   */
  function expectGaps(table: HTMLElement): number {
    let seen = 0
    const from = table.querySelector('thead > tr > th')?.textContent === '고르기' ? 2 : 1
    for (const row of table.querySelectorAll<HTMLTableRowElement>(':scope > thead > tr, :scope > tbody > tr')) {
      const cells = [...row.cells]
      if (cells.length < 3 || cells.some((cell) => cell.colSpan > 1)) continue
      for (const cell of cells.slice(from)) {
        expect(cell.className.split(/\s+/), `${table.getAttribute('data-testid') ?? table.getAttribute('aria-label')} · ${cell.textContent}`).toContain('pl-3')
        seen += 1
      }
    }
    return seen
  }

  it('첫 화면 — 개수에는 단위가 붙고(「14개」), 표의 칸은 모두 떨어져 있다', async () => {
    open('/pc/disk')
    await page.findByTestId('disk-result')
    expect(within(ruleRow('parts-dir')).getByTestId('disk-rule-count')).toHaveTextContent(/^14개$/)
    expect(within(ruleRow('temp-file')).getByTestId('disk-rule-count').className).toMatch(/whitespace-nowrap/)
    fireEvent.click(within(ruleRow('installer')).getByTestId('disk-rule-open'))
    const rows = await page.findByTestId('disk-rule-rows')
    await within(rows).findAllByTestId('disk-finding')
    expect(expectGaps(page.getByTestId('disk-table'))).toBeGreaterThan(20)
    expect(expectGaps(within(rows).getByRole('table'))).toBeGreaterThan(6)
  })

  it('코드를 두는 폴더 — 폴더 수에 단위가 붙고(「1개」), 올린 저장소 · 최근 저장소 · 펼친 폴더 표의 칸이 모두 떨어져 있다', async () => {
    open('/pc/disk/code')
    const repos = await page.findAllByTestId('disk-repo')
    expect(within(repos[0]!).getByTestId('disk-repo-dirs')).toHaveTextContent(/^2개$/)
    expect(within(repos[0]!).getByTestId('disk-repo-dirs')).toHaveAttribute('data-value', '2')
    fireEvent.click(within(repos[0]!).getByTestId('disk-repo-open'))
    await within(await page.findByTestId('disk-repo-rows')).findAllByTestId('disk-finding')
    fireEvent.click(page.getByTestId('disk-code-recent-show'))
    const recent = await within(await page.findByTestId('disk-code-recent-rows')).findByTestId('disk-repo')
    // 최근 저장소 줄: 「1개」 다음 칸의 크기가 이어 읽히지 않는다.
    expect(within(recent).getByTestId('disk-repo-dirs')).toHaveTextContent(/^1개$/)
    const tables = page.getAllByTestId('disk-code-table')
    expect(tables).toHaveLength(2)
    for (const table of tables) expect(expectGaps(table)).toBeGreaterThan(5)
    expect(expectGaps(within(page.getByTestId('disk-repo-rows')).getByRole('table'))).toBeGreaterThan(5)
  })

  it('똑같은 파일 · 크기와 나이 — 표의 칸이 모두 떨어져 있다', async () => {
    const first = open('/pc/disk/same')
    await page.findAllByTestId('disk-dup-member')
    expect(expectGaps(page.getByTestId('disk-dups-table'))).toBeGreaterThan(10)
    first.unmount()
    open('/pc/disk/sizes')
    await page.findAllByTestId('disk-size-row')
    expect(expectGaps(page.getByTestId('disk-sizes-table'))).toBeGreaterThan(8)
  })

  it('날짜 — 올해 것은 날과 때, 올해가 아닌 것은 해와 날을 적는다', () => {
    const now = new Date(2026, 11, 26, 9, 0)
    expect(diskWhenParts(new Date(2023, 11, 22, 7, 46).toISOString(), now)).toEqual(['2023년', '12월 22일'])
    expect(diskWhenParts(new Date(2026, 11, 6, 7, 46).toISOString(), now)).toEqual(['12월 6일', '07:46'])
    expect(diskWhen(new Date(2025, 0, 3, 23, 5).toISOString(), now)).toBe('2025년 1월 3일')
    expect(diskWhen(new Date(2026, 0, 3, 23, 5).toISOString(), now)).toBe('1월 3일 23:05')
    expect(diskWhenParts(null, now)).toEqual(['—'])
    expect(diskWhenParts('알 수 없는 값', now)).toEqual(['알 수 없는 값'])
  })

  it('크기와 나이 › 오래된 것 — 몇 해 전 파일의 날짜에 해가 보인다', async () => {
    const fake = diskServer()
    fake.state.sizeRows = [
      sizeRow({ no: 21, name: '장서점검_결과_2023.txt', modifiedAt: new Date(2023, 11, 22, 7, 46).toISOString() }),
      sizeRow({ no: 22, name: '반납함_점검표.txt', modifiedAt: new Date().toISOString() }),
    ]
    open('/pc/disk/sizes?tab=old', fake)
    const rows = await page.findAllByTestId('disk-size-row')
    expect(within(rows[0]!).getByTestId('disk-when')).toHaveTextContent(/^2023년 12월 22일$/)
    // 올해 것은 해 없이 날과 때.
    expect(within(rows[1]!).getByTestId('disk-when')).toHaveTextContent(/^\d{1,2}월 \d{1,2}일 \d{2}:\d{2}$/)
  })

  it('저장소의 「마지막으로 고친 날」 · 낱개 줄의 「고친 날」 · 벌의 「고친 날」 · 찾은 때에도 해가 보인다', async () => {
    const old = new Date(2024, 2, 9, 14, 30).toISOString()
    const fake = diskServer(overview({ result: result({ finishedAt: old }) }))
    fake.state.code = (show) => codeResponse(show, [codeRepo({ lastTouchedAt: old })])
    fake.state.findings = (rule) => [finding(rule, 0, { modifiedAt: old })]
    const first = open('/pc/disk/code', fake)
    expect(within(await page.findByTestId('disk-repo')).getByTestId('disk-when')).toHaveTextContent(/^2024년 3월 9일$/)
    first.unmount()

    const second = open('/pc/disk', fake)
    expect(await page.findByTestId('disk-result')).toHaveTextContent('2024년 3월 9일에 찾음')
    fireEvent.click(within(ruleRow('installer')).getByTestId('disk-rule-open'))
    const row = await within(await page.findByTestId('disk-rule-rows')).findByTestId('disk-finding')
    expect(within(row).getByTestId('disk-when')).toHaveTextContent(/^2024년 3월 9일$/)
    second.unmount()

    open('/pc/disk/same', fake)
    // 지어낸 벌은 200일 · 40일 · 39일 전 것이다 — 해가 바뀌었으면 해를, 아니면 날과 때를 적는다.
    const whens = (await page.findAllByTestId('disk-dup-member')).map((member) => within(member).getByTestId('disk-when').textContent)
    for (const when of whens) expect(when).toMatch(/^(\d{4}년 \d{1,2}월 \d{1,2}일|\d{1,2}월 \d{1,2}일 \d{2}:\d{2})$/)
  })

  it('좁은 화면 — 화면 몸통의 너비로 재고, 「왜 비워도 되나」 칸은 넓을 때만 너비를 지킨다', async () => {
    open('/pc/disk')
    const view = await page.findByTestId('disk-result')
    expect(view.className.split(/\s+/)).toContain('@container')
    const why = (ruleRow('parts-dir') as HTMLTableRowElement).cells[2]!
    expect(why).toHaveTextContent('잠금 파일이 있고')
    expect(why.className.split(/\s+/)).toContain('@2xl:min-w-[14rem]')
    expect(why.className.split(/\s+/)).not.toContain('min-w-[14rem]')
  })

  it('좁은 화면 — 낱개 줄의 경로와 까닭은 이름 칸이 아니라 그 아랫줄에 표 너비를 다 써서 적고, 단추 둘은 한 칸에 둔다', async () => {
    open('/pc/disk')
    await page.findByTestId('disk-result')
    fireEvent.click(within(ruleRow('installer')).getByTestId('disk-rule-open'))
    const row = (await within(await page.findByTestId('disk-rule-rows')).findAllByTestId('disk-finding'))[0]!
    const where = within(row).getByTestId('disk-finding-where') as HTMLTableCellElement
    expect(where.colSpan).toBe(4)
    expect(where).toHaveTextContent('C:\\sandbox\\Downloads')
    const nameCell = within(row).getByTestId('disk-finding-name').closest('td')!
    expect(nameCell).not.toHaveTextContent('C:\\sandbox')
    expect(where.parentElement).not.toBe(nameCell.parentElement)
    // [위치 복사]와 [비울 것이 아님]은 한 칸 안에서 접힌다(칸이 따로면 좁을 때 표가 옆으로 넘친다).
    const copy = within(row).getByTestId('disk-copy')
    const dismiss = within(row).getByTestId('disk-dismiss')
    expect(copy.closest('td')).toBe(dismiss.closest('td'))
    expect(copy.closest('td')!.firstElementChild!.className).toMatch(/flex-wrap/)
    // 날짜 칸은 넓을 때만 한 줄로 묶는다.
    expect(within(row).getByTestId('disk-when').closest('td')!.className.split(/\s+/)).toContain('@2xl:whitespace-nowrap')
  })

  it('좁은 화면 — 저장소 · 벌 · 크기 줄의 경로도 아랫줄에 따로 적는다', async () => {
    const first = open('/pc/disk/code')
    const repo = (await page.findAllByTestId('disk-repo'))[0]!
    expect(repo).not.toHaveTextContent('C:\\sandbox')
    const path = page.getAllByTestId('disk-repo-path')[0] as HTMLTableCellElement
    expect(path).toHaveTextContent('C:\\sandbox\\work\\reader-app')
    expect(path.colSpan).toBe(6)
    expect(repo.nextElementSibling).toBe(path.parentElement)
    expect(page.getByTestId('disk-code').className.split(/\s+/)).toContain('@container')
    first.unmount()

    const second = open('/pc/disk/same')
    const member = (await page.findAllByTestId('disk-dup-member'))[1]!
    expect(member).not.toHaveTextContent('C:\\sandbox')
    expect(within(member.nextElementSibling as HTMLElement).getByTestId('disk-dup-path')).toHaveTextContent('C:\\sandbox\\Downloads\\장서점검_교육영상.mp4')
    expect(page.getByTestId('disk-dups').className.split(/\s+/)).toContain('@container')
    second.unmount()

    open('/pc/disk/sizes')
    const size = (await page.findAllByTestId('disk-size-row'))[0]!
    const sizePath = within(size).getByTestId('disk-size-path')
    expect(sizePath).toHaveTextContent('C:\\sandbox\\Downloads\\수서회의_녹화_원본.mp4')
    expect((sizePath.closest('td') as HTMLTableCellElement).colSpan).toBe(4)
    expect(page.getByTestId('disk-sizes').className.split(/\s+/)).toContain('@container')
  })

  it('코드를 두는 폴더 — 「다시 만드는 법」의 덧말은 표 머리 밖에 한 줄로 있고, 머리 칸은 서로 떨어져 있다', async () => {
    open('/pc/disk/code')
    const repo = (await page.findAllByTestId('disk-repo'))[0]!
    fireEvent.click(within(repo).getByTestId('disk-repo-open'))
    const rows = await page.findByTestId('disk-repo-rows')
    await within(rows).findAllByTestId('disk-finding')
    const inner = within(rows).getByRole('table') as HTMLTableElement
    const heads = [...inner.tHead!.rows[0]!.cells]
    expect(heads.map((head) => head.textContent)).toEqual(['고르기', '폴더', '크기', '다시 만드는 법', '확실함', '위치 복사 · 비울 것이 아님'])
    expect(inner).not.toHaveTextContent(DISK.code.remakeNote)
    expect(rows).toHaveTextContent(DISK.code.remakeNote)
    // 저장소 표의 머리: 「저장소를 마지막으로 고친 날」과 「확실한 것」이 붙어 읽히지 않는다.
    const outer = [...(page.getAllByTestId('disk-code-table')[0] as HTMLTableElement).tHead!.rows[0]!.cells]
    expect(outer.map((head) => head.textContent)).toEqual(['저장소', '폴더 수', '크기', '저장소를 마지막으로 고친 날', '확실한 것', '위치 복사'])
    for (const head of outer.slice(1)) expect(head.className.split(/\s+/)).toContain('pl-3')
  })

  it('찾은 지 오래된 결과인지는 끝난 때와 윗선(limits.staleResultDays)으로 정한다', () => {
    const now = Date.parse('2026-12-26T00:00:00Z')
    const at = (days: number) => new Date(now - days * 86_400_000).toISOString()
    expect(oldResultDays(overview({ result: result({ finishedAt: at(8) }) }), now)).toBe(8)
    expect(oldResultDays(overview({ result: result({ finishedAt: at(7.9) }) }), now)).toBeNull()
    expect(oldResultDays(overview({ result: result({ finishedAt: at(0.5) }) }), now)).toBeNull()
    expect(oldResultDays(overview({ result: result({ finishedAt: at(4) }), limits: { ...overview().limits, staleResultDays: 3 } }), now)).toBe(4)
    expect(oldResultDays(readyOverview(), now)).toBeNull()
    expect(oldResultDays(undefined, now)).toBeNull()
  })

  it('찾은 지 7일이 넘은 결과 — 확실한 줄도 처음에 체크하지 않고, 한 줄과 [다시 찾기]를 보인다', async () => {
    const { fake } = open('/pc/disk', diskServer(overview({ result: result({ finishedAt: daysAgo(9.2) }) })))
    await page.findByTestId('disk-result')
    const note = page.getByTestId('disk-old-result')
    expect(note).toHaveTextContent('찾은 지 9일 지났습니다. 그래서 처음에 체크해 둔 것이 없습니다. 다시 찾은 뒤에 고르세요.')
    const checks = page.getAllByTestId('disk-rule-check') as HTMLInputElement[]
    expect(checks).toHaveLength(3)
    expect(checks.every((check) => !check.checked)).toBe(true)
    expect(page.getByTestId('tray-none')).toBeInTheDocument()
    expect(page.getByTestId('disk-total-sure')).toHaveTextContent('24.7GB · 58개 — 찾은 지 오래돼 체크해 두지 않았습니다')
    expect(JSON.parse(window.sessionStorage.getItem(PICK_KEY) ?? '{}')).toMatchObject({ old: true, rules: { 'parts-dir': false, 'temp-file': false } })
    // 직접 고르는 것은 막지 않는다.
    fireEvent.click(checks[0]!)
    expect(traySum().count).toBe(14)
    // 낱개 줄도 처음에 체크돼 있지 않다.
    fireEvent.click(within(ruleRow('temp-file')).getByTestId('disk-rule-open'))
    const rows = await within(await page.findByTestId('disk-rule-rows')).findAllByTestId('disk-finding-check')
    expect((rows as HTMLInputElement[]).every((box) => !box.checked)).toBe(true)
    // 여기까지 보낸 것은 GET 뿐이고, [다시 찾기]를 눌러야 찾기가 시작된다.
    expect(posts(fake)).toEqual([])
    fireEvent.click(within(note).getByRole('button', { name: '다시 찾기' }))
    await waitFor(() => expect(posts(fake)).toEqual(['POST /v1/disk/scans']))
    expect(fake.sent).toEqual([{ path: '/v1/disk/scans', body: { drives: [DRV_C, DRV_E] } }])
  })

  it('찾은 지 7일이 넘지 않은 결과에는 그 줄이 없고, 확실한 줄이 처음부터 체크돼 있다', async () => {
    open('/pc/disk', diskServer(overview({ result: result({ finishedAt: daysAgo(6.5) }) })))
    await page.findByTestId('disk-result')
    expect(page.queryByTestId('disk-old-result')).not.toBeInTheDocument()
    expect((page.getAllByTestId('disk-rule-check') as HTMLInputElement[]).every((check) => check.checked)).toBe(true)
    expect(traySum().count).toBe(58)
  })

  it('오래된 결과 — 코드 폴더 · 똑같은 파일 · 크기와 나이에서도 처음 체크가 없고 같은 한 줄을 보인다', async () => {
    const fake = diskServer(overview({ result: result({ finishedAt: daysAgo(30) }) }))
    const first = open('/pc/disk/code', fake)
    const repo = (await page.findAllByTestId('disk-repo'))[0]!
    expect(within(page.getByTestId('disk-old-result')).getByRole('button', { name: '다시 찾기' })).toBeInTheDocument()
    expect(page.getByTestId('disk-old-result-days')).toHaveAttribute('data-value', '30')
    fireEvent.click(within(repo).getByTestId('disk-repo-open'))
    const boxes = await within(await page.findByTestId('disk-repo-rows')).findAllByTestId('disk-finding-check')
    expect((boxes as HTMLInputElement[]).every((box) => !box.checked)).toBe(true)
    expect(page.getByTestId('tray-none')).toBeInTheDocument()
    first.unmount()

    const second = open('/pc/disk/same', fake)
    const members = await page.findAllByTestId('disk-dup-member')
    // 새 결과였다면 체크돼 있을 확실한 복사본(셋째 벌)도 체크돼 있지 않다.
    expect(within(members[2]!).getByRole('checkbox')).not.toBeChecked()
    expect(within(page.getByTestId('disk-old-result')).getByRole('link', { name: '디스크 정리로 가기' })).toHaveAttribute('href', '/pc/disk')
    expect(within(page.getByTestId('disk-old-result')).queryByRole('button')).not.toBeInTheDocument()
    second.unmount()

    open('/pc/disk/sizes', fake)
    const sizes = await page.findAllByTestId('disk-size-row')
    expect(page.getByTestId('disk-old-result')).toBeInTheDocument()
    // 디스크 정리에 올라 있는 확실한 줄(받다 만 파일)도 그쪽의 체크를 따라 꺼져 있다.
    await waitFor(() => expect(within(sizes[1]!).getByRole('checkbox')).not.toBeChecked())
    expect(posts(fake)).toEqual([])
  })
})
