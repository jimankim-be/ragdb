import { useSyncExternalStore } from 'react'
import {
  DISK_LIMITS,
  DISK_RULES,
  fetchFindings,
  type DiskFinding,
  type DiskFindingsResponse,
  type DiskRule,
  type DiskRuleLine,
} from '../api/disk'
import { guardGroups, type PickState } from './selection'
import { CONFIDENCE_LABEL, DISK } from './text'

/**
 * 고른 것으로 하는 두 가지 — 목록을 파일로 내보내기(CSV)와 위치 복사.
 * 둘 다 화면이 한다. 서버는 파일을 쓰지 않고, 원래 파일을 건드리는 길은 여기에도 없다.
 */

export interface ExportRow {
  folderPath: string
  name: string
  path: string
  sizeBytes: number | null
  modifiedAt: string | null
  why: string
  confidence: string
}

/**
 * CSV 한 칸. 표 프로그램이 식으로 읽지 않게, = + - @ 탭 CR LF 로 시작하면 앞에 ' 를 붙인다.
 * 따옴표 · 쉼표 · 줄바꿈이 있으면 따옴표로 싼다.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

const BOM = '\uFEFF'

/** UTF-8 + BOM, 줄 끝은 CRLF */
export function toCsv(rows: readonly ExportRow[]): string {
  const lines = [DISK.tray.csvHead.map(csvCell).join(',')]
  for (const row of rows) {
    lines.push(
      [
        row.folderPath,
        row.name,
        row.path,
        row.sizeBytes === null ? '' : String(row.sizeBytes),
        row.modifiedAt ?? '',
        row.why,
        row.confidence,
      ]
        .map(csvCell)
        .join(','),
    )
  }
  return `${BOM}${lines.join('\r\n')}\r\n`
}

/** 파일 이름의 날짜는 화면의 시계 */
export function csvFileName(now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return DISK.tray.fileName(`${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`)
}

/** 모으는 도중 끝난 찾기가 새것으로 바뀌었다 */
export class ScanChangedError extends Error {
  constructor() {
    super(DISK.tray.scanChanged)
    this.name = 'ScanChangedError'
  }
}

export interface Collected {
  rows: ExportRow[]
  /** 윗선에서 잘렸는가 */
  cut: boolean
  /** 한 벌을 남기려고 줄을 뺀 묶음 수 */
  keptGroups: number
}

type FetchPage = (rule: DiskRule, page: number) => Promise<DiskFindingsResponse>

const defaultFetch: FetchPage = (rule, page) => fetchFindings({ rule }, 'listed', page, DISK_LIMITS.pageSize)

function toExportRow(finding: DiskFinding): ExportRow {
  return {
    folderPath: finding.folderPath,
    name: finding.name,
    path: finding.path,
    sizeBytes: finding.sizeBytes,
    modifiedAt: finding.modifiedAt,
    why: finding.why,
    confidence: CONFIDENCE_LABEL[finding.confidence],
  }
}

/**
 * 고른 줄을 모은다: 체크된 규칙 전체 − 뺀 줄 + 낱개로 고른 줄 + 「크기와 나이로 보기」에서 고른 줄.
 * 규칙의 줄은 서버에서 쪽마다 받는다(GET 뿐이다). 만들기 직전에 온 경로로 한 번 더 겹침을 거른다.
 */
export async function collectPicked(
  state: PickState,
  lines: readonly DiskRuleLine[],
  options: { maxRows?: number; onProgress?: (n: number) => void; fetchPage?: FetchPage } = {},
): Promise<Collected> {
  const maxRows = options.maxRows ?? DISK_LIMITS.exportMaxRows
  const fetchPage = options.fetchPage ?? defaultFetch
  const found: DiskFinding[] = []
  let cut = false

  for (const rule of DISK_RULES) {
    const checked = state.rules[rule]
    const mine = Object.entries(state.rows).filter(([, row]) => row.rule === rule)
    const off = new Set(mine.filter(([, row]) => !row.on).map(([seq]) => Number(seq)))
    const on = new Set(mine.filter(([, row]) => row.on).map(([seq]) => Number(seq)))
    const count = lines.find((line) => line.rule === rule)?.count ?? 0
    if (checked ? count === 0 : on.size === 0) continue
    if (found.length >= maxRows) {
      cut = true
      break
    }

    let left = on.size
    for (let page = 1; ; page += 1) {
      const answer = await fetchPage(rule, page)
      if (state.scanId !== null && answer.scanId !== state.scanId) throw new ScanChangedError()
      for (const row of answer.rows) {
        if (row.state !== 'listed') continue
        if (checked ? off.has(row.seq) : !on.has(row.seq)) continue
        if (found.length >= maxRows) {
          cut = true
          break
        }
        found.push(row)
        if (!checked) left -= 1
      }
      options.onProgress?.(found.length)
      const end = answer.rows.length === 0 || answer.pageSize <= 0 || answer.page * answer.pageSize >= answer.total
      if (cut || end || (!checked && left <= 0)) break
    }
  }

  // 한 묶음의 벌을 모두 고를 수 없다 — 내보내기 직전에 한 번 더 본다.
  const drop = new Set(guardGroups(state, new Set(found.map((row) => row.seq))))
  const rows = found.filter((row) => !drop.has(row.seq)).map(toExportRow)
  for (const entry of Object.values(state.entries)) rows.push({ ...entry, confidence: DISK.tray.picked })

  const seen = new Set<string>()
  const unique = rows.filter((row) => {
    if (seen.has(row.path)) return false
    seen.add(row.path)
    return true
  })
  if (unique.length > maxRows) cut = true
  return { rows: unique.slice(0, maxRows), cut, keptGroups: drop.size }
}

/** 겹치지 않는 폴더 위치(위치 복사). 윗선을 넘으면 앞의 것만 */
export function uniqueFolders(rows: readonly ExportRow[], max: number = DISK_LIMITS.copyPathMax): { paths: string[]; all: number } {
  const paths = [...new Set(rows.map((row) => row.folderPath))]
  return { paths: paths.slice(0, max), all: paths.length }
}

/** 화면이 만든 글을 파일로 내려받게 한다(Blob + a[download]) */
export function saveTextFile(text: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.style.display = 'none'
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

/** 클립보드에 글을 넣는다. 못 쓰면 false */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard === undefined) return false
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

// ── 바뀌는 알림 한 줄(복사됨 따위). 고른 것 판의 늘 있는 role="status" 자리에 보인다 ──

let said = ''
const listeners = new Set<() => void>()

export function sayDisk(text: string): void {
  said = text
  for (const listener of listeners) listener()
}

export function useDiskSaid(): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => said,
  )
}
