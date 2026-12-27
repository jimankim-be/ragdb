import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigationType } from 'react-router'
import { formatCount } from '@/lib/format'
import { useQueryClient } from '@tanstack/react-query'
import { DISK_LIMITS, diskKeys, isCleaning, useCancelDiskScan, useDiskWatch, useStartDiskScan, type DiskDrive, type DiskLimits, type DiskOverview, type DiskResult, type DiskScanState, type DiskScanStep, type DiskScannedDrive } from '../../api/disk'
import { usePick, type PickState } from '../../disk/selection'
import { DISK } from '../../disk/text'
import { sizeText } from '../../lib/text'

/** 「디스크 정리」 화면들이 함께 쓰는 훅과 작은 셈(부품은 parts.tsx) */

const C = DISK.common

/** 다른 화면에서 넘어왔으면(주소로 바로 연 것이 아니면) 초점을 제목으로 옮긴다 — 누른 링크가 사라졌기 때문이다 */
export function useTitleFocus(testId: string): void {
  const arrived = useNavigationType() === 'PUSH'
  useEffect(() => {
    if (!arrived) return
    const title = document.querySelector<HTMLElement>(`[data-testid="${testId}"] h1`)
    if (title === null) return
    title.tabIndex = -1
    title.focus()
  }, [arrived, testId])
}

/**
 * 표의 칸 사이 — 첫 칸이 아닌 칸은 모두 왼쪽에 이만큼 띈다.
 * 띄지 않으면 오른쪽으로 붙인 숫자 칸 둘(개수 「1」과 크기 「70.2KB」)이 한 숫자(「170.2KB」)로 읽힌다.
 */
export const CELL_GAP = 'pl-3'

/**
 * 좁은 화면: 표를 감싼 화면 몸통에 DISK_BOX(@container)를 두고, 그 너비가 42rem 보다 좁으면 좁은 꼴로 그린다
 * (창 너비가 아니라 몸통 너비로 잰다 — 옆 메뉴가 자리를 차지하기 때문이다).
 */
export const DISK_BOX = '@container'

/**
 * 두 토막짜리 칸(날짜 「해 · 날」, 「1개 · 496KB」). 넓으면 한 줄, 좁으면 토막 사이에서만 줄이 바뀐다.
 * 칸 너비는 든 글만큼만 잡는다(w-px) — 남는 자리는 이름 칸이 쓴다.
 */
export const WIDE_NOWRAP = 'w-px @2xl:whitespace-nowrap'

/** 글 · 단추 너비만큼만 잡는 칸(개수 · 확실함 · 단추). 남는 자리는 이름 칸이 쓴다 */
export const TIGHT = 'w-px'

/** 크기 칸 — 넓을 때만 글 너비만큼 잡는다(좁을 때 그러면 크기 아래의 덧말이 낱말마다 접힌다) */
export const SIZE_CELL = '@2xl:w-px'

/**
 * 눌리지 않는 단추의 모양. 이 화면의 단추는 초점을 잃지 않게 disabled 대신 aria-disabled 를 쓰는데,
 * 공용 Button 에는 disabled: 꼴의 모양만 있다 — 그래서 디스크 정리의 단추에만 이 모양을 붙인다(다른 화면에 닿지 않게).
 */
export const OFF_LOOK = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50'

/** 표 머리 줄 — 넓으면 머리 글을 접지 않는다(좁으면 접혀서 칸을 넓히지 않는다) */
export const HEAD_ROW = 'border-b text-xs text-muted-foreground @2xl:whitespace-nowrap'

export function sizeOrDash(bytes: number | null): string {
  return bytes === null ? C.unknown : sizeText(bytes)
}

/**
 * 디스크 정리의 날짜 표시. 올해 것은 「12월 6일 07:46」, 올해가 아닌 것은 「2023년 12월 22일」.
 * 다른 화면의 formatWhen 은 해를 적지 않는다 — 여기서는 몇 해 묵은 파일을 보여 주므로 해가 없으면 올해 것으로 읽힌다.
 * 두 토막으로 돌려준다(좁은 화면에서 토막 사이에서만 줄이 바뀌게). 읽지 못한 값은 그대로 한 토막.
 */
export function diskWhenParts(value: string | null, now: Date = new Date()): string[] {
  if (value === null || value === '') return [C.unknown]
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return [value]
  const day = C.dayThisYear(time.getMonth() + 1, time.getDate())
  if (time.getFullYear() !== now.getFullYear()) return [C.dayOtherYear(time.getFullYear()), day]
  const two = (n: number) => String(n).padStart(2, '0')
  return [day, `${two(time.getHours())}:${two(time.getMinutes())}`]
}

/** 디스크 정리의 날짜를 한 줄 글로(문장 안에 넣을 때) */
export function diskWhen(value: string | null, now: Date = new Date()): string {
  return diskWhenParts(value, now).join(' ')
}

// ── 찾은 지 오래된 결과 ──

const DAY_MS = 86_400_000

/**
 * 끝난 찾기가 며칠 전 것인가. 윗선(limits.staleResultDays)을 넘었을 때만 날 수를 돌려주고,
 * 아니면 null. 결과가 없거나 끝난 때를 읽지 못해도 null.
 */
export function oldResultDays(overview: Pick<DiskOverview, 'result' | 'limits'> | undefined, now: number = Date.now()): number | null {
  const finished = overview?.result?.finishedAt
  if (finished === undefined || finished === null) return null
  const at = new Date(finished).getTime()
  if (Number.isNaN(at)) return null
  const days = Math.floor((now - at) / DAY_MS)
  return days > limitsOf(overview).staleResultDays ? days : null
}

/** 고른 것 — 찾은 지 오래된 결과면 확실한 줄도 처음에 체크하지 않는다. overview 를 아직 모르면 기억한 것을 그대로 돌려준다 */
export function useDiskPick(overview: DiskOverview | undefined): PickState {
  return usePick(overview === undefined ? undefined : (overview.result?.scanId ?? null), oldResultDays(overview) !== null)
}

// ── 드라이브 ──

/** 쓴 양 = 전체 − 남은 공간. 못 쟀으면 null */
export function usedBytes(drive: { freeBytes: number | null; totalBytes: number | null } | undefined): number | null {
  if (drive === undefined || drive.freeBytes === null || drive.totalBytes === null) return null
  return Math.max(0, drive.totalBytes - drive.freeBytes)
}

/**
 * 끝난 찾기의 드라이브를 "실제로 훑은 것"과 "훑지 못한 것"으로 가른다. 서버는 둘 다 result.drives 에 넣어 준다.
 * 드라이브마다 어디까지 훑었는지(walk)만 본다: 끝까지(full) · 도중까지(cut)는 훑은 것 — 본 데까지의 줄이 있다.
 * 시작하지 않음 · 답하지 않음 · 읽지 못함 · 도중에 끊김은 훑지 못한 것이다(그 드라이브의 줄이 없다).
 */
export function splitDrives(result: Pick<DiskResult, 'drives'> | null | undefined): { seen: DiskScannedDrive[]; unseen: DiskScannedDrive[] } {
  const seen: DiskScannedDrive[] = []
  const unseen: DiskScannedDrive[] = []
  for (const drive of result?.drives ?? []) {
    if (drive.walk === 'full' || drive.walk === 'cut') seen.push(drive)
    else unseen.push(drive)
  }
  return { seen, unseen }
}

/**
 * 드라이브 고르개 · 드라이브마다의 줄에 올릴 드라이브 — 끝난 찾기가 실제로 훑은 것만.
 * 도중에 끊겨 버린 것과 훑지 않은 것은 뺀다(그 드라이브의 줄이 없다).
 */
export function filterDrives(overview: Pick<DiskOverview, 'result'> | undefined): DiskScannedDrive[] {
  return splitDrives(overview?.result).seen
}

/** 주소 · 고르개의 드라이브 번호를 지금 결과에 있는 것으로만 맞춘다. 없으면 빈 글자(모든 드라이브) */
export function driveIn(drives: readonly DiskScannedDrive[], id: string | null): string {
  return id !== null && drives.some((drive) => drive.id === id) ? id : ''
}

// ── 지난 찾기가 끝나지 못했다는 알림 — 닫으면 그 찾기는 이 탭에서 다시 보이지 않는다 ──

export const FAILED_SEEN_KEY = 'ragdb.disk.failed-seen.v1'

function readFailedSeen(): string | null {
  try {
    return window.sessionStorage.getItem(FAILED_SEEN_KEY)
  } catch {
    return null
  }
}

/**
 * 끝나지 못한 지난 찾기. 이 화면에서 시작한 것이 아니어도 보인다(수십 분 뒤 돌아왔을 때 아무 말 없이 찾기 전 상자만 보이지 않게).
 * 끝난 결과가 없거나 그 찾기가 결과보다 뒤일 때만, 그리고 닫지 않았을 때만 돌려준다.
 */
export function useLastFailed(overview: DiskOverview | undefined, scan: DiskScanState | null) {
  const [seen, setSeen] = useState<string | null>(readFailedSeen)
  const result = overview?.result ?? null
  const failed =
    scan !== null &&
    scan.status === 'failed' &&
    scan.scanId !== seen &&
    (result === null || new Date(scan.finishedAt ?? scan.startedAt).getTime() > new Date(result.finishedAt).getTime())
      ? scan
      : null
  const close = () => {
    if (scan === null) return
    try {
      window.sessionStorage.setItem(FAILED_SEEN_KEY, scan.scanId)
    } catch {
      // 적지 못해도 이 화면에서는 닫는다.
    }
    setSeen(scan.scanId)
  }
  return { failed, close }
}

// ── 「버리고 그만」으로 멈춘 찾기 — 다른 화면에 갔다 와서 멈춰도 「찾기를 멈췄습니다」가 보이게 번호를 적어 둔다 ──

export const CANCELED_KEY = 'ragdb.disk.canceled'

function readCanceled(): string | null {
  try {
    return window.sessionStorage.getItem(CANCELED_KEY)
  } catch {
    return null
  }
}

function writeCanceled(scanId: string | null): void {
  try {
    if (scanId === null) window.sessionStorage.removeItem(CANCELED_KEY)
    else window.sessionStorage.setItem(CANCELED_KEY, scanId)
  } catch {
    // 적지 못해도 이 화면에서는 알린다.
  }
}

// ── 찾기: 시작 · 진행 · 멈추기 ──

const NO_DRIVES: readonly DiskDrive[] = []

/**
 * 첫 화면의 값 + 훑을 드라이브 고르기 + 찾기의 시작과 멈춤.
 * - 고른 드라이브: 손대기 전에는 서버가 준 처음 체크(selected), 손댄 뒤에는 이 화면이 기억한 것. 고를 수 있는 것은 local 뿐이다.
 *   start() 는 늘 그 번호들을 보낸다(빈 본문을 보내지 않는다). 하나도 없으면 시작하지 않는다.
 * - 멈춤은 둘이다: cancel(true) = 「여기까지만 보고 끝내기」(찾은 데까지로 결과를 낸다), cancel(false) = 「버리고 그만」.
 * - canceledId 는 「버리고 그만」을 부른 찾기의 번호(이 탭이 기억한다) — 「찾기를 멈췄습니다」는 그 찾기에만 보이고,
 *   다음 찾기를 시작하면 지운다. 이 화면에서 시작한 찾기가 아니어도(다른 화면에 갔다 와서 멈췄어도) 보인다.
 * - 비우는 중에는 찾기를 시작하지 않는다(서버도 거절한다).
 * - 초점: 누른 단추가 사라져도 초점이 남게, 누른 적이 있을 때만 새로 나타난 것(focusIt)으로 옮긴다.
 *   찾기가 끝나 새 결과가 나타났을 때는, 초점이 갈 곳을 잃었으면(누른 단추가 사라졌으면) 결과의 머리 줄(focusDone)로 옮긴다.
 */
export function useScanControl() {
  const watch = useDiskWatch()
  const startScan = useStartDiskScan()
  const cancelScan = useCancelDiskScan()
  const [canceledId, setCanceledId] = useState<string | null>(readCanceled)
  const cleaning = isCleaning(watch.overview.data)
  // 「여기까지만 보고 끝내기」를 누른 찾기와 그때의 걸음. 서버는 훑는 중에 받은 것을 훑기를 끝내는 데 쓰고 견주기는 그대로 하므로,
  // 걸음이 바뀌면(훑는 중 → 견주는 중) 단추를 다시 살린다 — 한 번 더 눌러야 남은 견주기를 건너뛴다.
  const [kept, setKept] = useState<{ scanId: string; step: DiskScanStep } | null>(null)
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null)
  const drives = watch.overview.data?.drives ?? NO_DRIVES
  const local = drives.filter((drive) => drive.kind === 'local')
  const chosen = local.filter((drive) => (picked === null ? drive.selected : picked.has(drive.id))).map((drive) => drive.id)
  const toggleDrive = (id: string, on: boolean) => {
    const next = new Set(chosen)
    if (on) next.add(id)
    else next.delete(id)
    setPicked(next)
  }

  const touched = useRef(false)
  const engaged = useRef(false)
  const focusIt = useCallback((element: HTMLElement | null) => {
    if (element !== null && touched.current) {
      touched.current = false
      element.focus()
    }
  }, [])
  const focusDone = useCallback((element: HTMLElement | null) => {
    if (element === null || !engaged.current) return
    engaged.current = false
    // 초점이 갈 곳을 잃었을 때만 옮긴다: 아무 데도 없거나, 사라질 찾는 중 상자 안에 남아 있을 때.
    // 그 사이 다른 것을 누르고 있었다면 건드리지 않는다.
    const active = document.activeElement
    if (active === null || active === document.body || active.closest('[data-testid="disk-status-box"]') !== null) element.focus()
  }, [])
  const start = () => {
    if (startScan.isPending || chosen.length === 0 || cleaning) return
    touched.current = true
    engaged.current = true
    startScan.mutate(
      { drives: chosen },
      {
        onSuccess: () => {
          writeCanceled(null)
          setCanceledId(null)
        },
        onError: () => {
          touched.current = false
          engaged.current = false
        },
      },
    )
  }
  const cancel = (keep: boolean) => {
    const scan = watch.scan
    if (scan === null || cancelScan.isPending) return
    if (keep) {
      if (kept !== null && kept.scanId === scan.scanId && kept.step === scan.step) return
      engaged.current = true
    } else {
      touched.current = true
      engaged.current = false
    }
    const step = scan.step
    cancelScan.mutate(
      { scanId: scan.scanId, keep },
      {
        onSuccess: () => {
          if (keep) {
            setKept({ scanId: scan.scanId, step })
            return
          }
          writeCanceled(scan.scanId)
          setCanceledId(scan.scanId)
        },
      },
    )
  }
  const pendingKeep = cancelScan.isPending && cancelScan.variables.keep
  return {
    ...watch,
    drives,
    /** 고를 수 있는 드라이브(local)가 하나라도 있는가 */
    canPick: local.length > 0,
    /** 지금 체크된 드라이브 번호 */
    chosen,
    toggleDrive,
    start,
    starting: startScan.isPending,
    startError: startScan.isError ? startScan.error : null,
    cancel,
    /** 「버리고 그만」을 보내는 중 */
    canceling: cancelScan.isPending && !pendingKeep,
    /** 「여기까지만 보고 끝내기」를 눌렀다 — 그 걸음이 끝날 때까지(걸음이 바뀌면 다시 누를 수 있다) */
    keeping: pendingKeep || (kept !== null && watch.scan?.scanId === kept.scanId && watch.scan.step === kept.step),
    /** 이 찾기에서 「여기까지만 보고 끝내기」를 누른 적이 있다(걸음이 바뀌었어도) */
    keptOnce: kept !== null && watch.scan?.scanId === kept.scanId,
    cancelError: cancelScan.isError ? cancelScan.error : null,
    canceledId,
    /** 비우는 중 — 그동안 찾기를 시작하지 못한다 */
    cleaning,
    focusIt,
    focusDone,
  }
}
export type ScanControl = ReturnType<typeof useScanControl>

/**
 * 받은 줄 목록(쪽들)이 지금 결과와 같은 찾기의 것인지 지킨다 — 「똑같은 파일」 · 「크기와 나이로 보기」가 쓴다.
 * 목록을 연 채 새 찾기가 끝나면 [더 보기]가 새 찾기의 쪽을 옛 쪽 뒤에 이을 수 있다(줄 번호가 겹친다).
 * - 쪽마다의 찾기 번호가 서로 다르면 목록을 처음부터 다시 받는다.
 * - 목록의 찾기 번호가 첫 화면의 결과와 다르면 첫 화면의 값과 줄 목록을 다시 받는다(같은 짝에는 한 번만).
 * 돌려주는 값은 "섞여 있는가" — 그동안 화면은 첫 쪽과 같은 찾기의 줄만 그린다.
 */
export function useSameScan(scanIds: readonly string[], resultScanId: string | null, busy: boolean, refetch: () => unknown): boolean {
  const client = useQueryClient()
  const first = scanIds[0]
  const mixed = first !== undefined && scanIds.some((id) => id !== first)
  const stale = first !== undefined && resultScanId !== null && first !== resultScanId
  const asked = useRef('')
  // refetch 는 그릴 때마다 새로 지어진다 — 가장 최근 것을 따로 쥐고 쓴다.
  const again = useRef(refetch)
  useEffect(() => {
    again.current = refetch
  })
  useEffect(() => {
    if (busy) return
    if (mixed) {
      void again.current()
      return
    }
    if (!stale) return
    const pair = `${first}>${resultScanId}`
    if (asked.current === pair) return
    asked.current = pair
    void client.invalidateQueries({ queryKey: diskKeys.overview })
    void client.invalidateQueries({ queryKey: diskKeys.lists })
  }, [busy, mixed, stale, first, resultScanId, client])
  return mixed
}

/** 걸음의 이름 — 걸음이 바뀔 때만 달라진다 */
export function stepHead(scan: DiskScanState): string {
  return DISK.home.stepHead[scan.step]
}

/**
 * 걸음 이름 뒤의 숫자 — 1초마다 바뀐다. 없는 걸음은 빈 글자.
 * 훑는 중의 「쓴 양」은 드라이브 목록에서 그 드라이브를 찾아 셈한다(못 찾으면 그 마디를 뺀다).
 */
export function stepDetail(scan: DiskScanState, drives: readonly DiskDrive[] = NO_DRIVES): string {
  const p = scan.progress
  const D = DISK.home.stepDetail
  switch (scan.step) {
    case 'walking': {
      if (p.drive === null) return ''
      const used = usedBytes(drives.find((drive) => drive.id === p.driveId))
      return D.walking({
        drive: p.drive,
        n: formatCount(Math.min(p.drivesDone + 1, Math.max(1, p.drivesTotal))),
        total: formatCount(Math.max(1, p.drivesTotal)),
        used: used === null ? null : sizeText(used),
        seen: sizeText(p.driveScannedBytes),
        entries: formatCount(p.entries),
        found: sizeText(p.foundBytes),
      })
    }
    case 'comparing':
      return D.comparing({ candidates: formatCount(p.candidates), compared: formatCount(p.compared) })
    case 'reading':
    case 'saving':
      return ''
  }
}

/** 화면이 문장에 쓰는 값. 첫 화면의 값을 받았으면 그것, 아니면 화면의 사본 */
export function limitsOf(overview: { limits: DiskLimits } | undefined): DiskLimits {
  return overview?.limits ?? DISK_LIMITS
}
