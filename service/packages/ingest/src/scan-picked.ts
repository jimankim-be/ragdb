/**
 * 고른 파일만 훑기 — 폴더를 걷지 않고, 받은 상대 경로 목록만 살펴(lstat) '훑은 줄'을 만듭니다(IngestOptions.onlyPaths).
 * 살펴보기에서 고른 파일만 받을 때 씁니다. 장부에 쓰지 않습니다(쓰는 것은 index.ts).
 *
 * 폴더 걷기(scan.ts)와 같은 판정을 겁니다: 폴더·파일 이름 규칙, 링크(부모 폴더 포함)는 따라가지 않음, 0바이트 제외.
 * 받은 경로는 데이터입니다(safe-path.ts): `..` · 빈 조각 · 역슬래시 · 드라이브 글자가 든 경로는 열어 보지 않고 '받지 않음'으로 적습니다.
 * .gitignore 는 대지 않습니다(사람이 골라 준 목록입니다).
 */
import { lstat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { RuleId } from '@ragdb/contract'
import { matchNameExclusion, matchSizeExclusion, toDisplayPath, toPathKey, type ExclusionRuleSpec } from '@ragdb/core'
import type { LoadedExclusionRule } from '@ragdb/store'
import { createOwnExports } from './own-export.ts'
import { createLinkGuard, safeRelParts } from './safe-path.ts'
import { DataDirScanRefused, dataDirKeyUnder, reasonOfFsError, UNSAFE_PATH_DETAIL, type ScanLine, type ScanOutput } from './scan.ts'

export interface ScanPickedInput {
  /** 수집 경로의 뿌리(절대 경로, 폴더) */
  rootAbs: string
  rules: readonly LoadedExclusionRule[]
  /** 수집 경로 안의 상대 경로(구분자 /) */
  paths: readonly string[]
  /** 데이터 폴더(RAGDB_HOME). 그 안을 가리키는 경로는 받지 않습니다 */
  dataRoot?: string | null
  /** 이 장부가 폴더로 받은 프로젝트의 번호. 그 폴더에 우리가 쓴 파일은 받지 않습니다 */
  exportOwners?: ReadonlySet<string>
}

export async function scanPicked(input: ScanPickedInput): Promise<ScanOutput> {
  const { rootAbs, rules } = input
  const ruleIds = new Map<ExclusionRuleSpec, RuleId>(rules.map((rule) => [rule.spec, rule.ruleId]))
  const links = createLinkGuard()
  const own = createOwnExports(input.exportOwners ?? new Set())
  const lines: ScanLine[] = []
  const seen = new Set<string>()
  const dataKey = await dataDirKeyUnder(rootAbs, input.dataRoot)
  if (dataKey === '') throw new DataDirScanRefused('이 프로그램의 데이터 폴더(와 그 안)는 받지 않습니다')

  const emit = (line: Partial<ScanLine> & Pick<ScanLine, 'relPath' | 'outcome'>): void => {
    lines.push({ pathKey: toPathKey(line.relPath), isDir: false, sizeBytes: null, mtimeMs: null, reason: null, ruleId: null, detail: null, repoRootKey: null, gitTracked: null, gitBlobId: null, ...line })
  }
  const excludedBy = (rule: ExclusionRuleSpec): Pick<ScanLine, 'outcome' | 'reason' | 'ruleId'> => ({ outcome: 'excluded', reason: rule.reason, ruleId: ruleIds.get(rule) ?? null })

  for (const raw of input.paths) {
    const relPath = toDisplayPath(raw)
    const key = toPathKey(relPath)
    if (relPath === '' || seen.has(key)) continue
    seen.add(key)
    // 역슬래시는 toDisplayPath 가 `/` 로 바꿨습니다. 그 밖의 위험한 모양은 여기서 걸립니다.
    const parts = raw.includes('\0') ? null : safeRelParts(relPath)
    if (parts === null) {
      emit({ relPath, outcome: 'not_received', reason: 'unreadable', detail: UNSAFE_PATH_DETAIL })
      continue
    }
    if (dataKey !== null && (key === dataKey || key.startsWith(`${dataKey}/`))) {
      emit({ relPath, outcome: 'excluded', reason: 'data-dir' })
      continue
    }
    let nameRule: ExclusionRuleSpec | null = null
    for (let at = 0; at < parts.length && nameRule === null; at += 1) {
      const part = parts[at] as string
      const last = at === parts.length - 1
      nameRule = matchNameExclusion(rules, { name: part, isDir: !last || part === '.git', gitTracked: false })
    }
    if (nameRule !== null) {
      emit({ relPath, ...excludedBy(nameRule) })
      continue
    }
    if ((await links.firstLinkDepth(rootAbs, parts, parts.length - 1)) !== null) {
      emit({ relPath, outcome: 'not_received', reason: 'link', detail: '부모 폴더가 링크입니다' })
      continue
    }
    const abs = join(rootAbs, ...parts)
    await own.lookUp(dirname(abs))
    if (await own.has(abs)) {
      emit({ relPath, outcome: 'excluded', reason: 'own-export' })
      continue
    }
    let info
    try {
      info = await lstat(abs)
    } catch (error) {
      emit({ relPath, outcome: 'not_received', reason: reasonOfFsError(error), detail: (error as NodeJS.ErrnoException).code ?? null })
      continue
    }
    if (info.isSymbolicLink()) {
      emit({ relPath, outcome: 'not_received', reason: 'link' })
      continue
    }
    if (!info.isFile()) {
      emit({ relPath, outcome: 'not_received', reason: 'unreadable', detail: info.isDirectory() ? '파일이 아니라 폴더입니다' : '보통 파일이 아닙니다', isDir: info.isDirectory() })
      continue
    }
    const size = { sizeBytes: info.size, mtimeMs: Math.trunc(info.mtimeMs) }
    const empty = matchSizeExclusion(rules, { isDir: false, sizeBytes: info.size })
    if (empty !== null) emit({ relPath, ...excludedBy(empty), ...size })
    else emit({ relPath, outcome: 'pending', ...size })
  }

  lines.sort((a, b) => (a.pathKey < b.pathKey ? -1 : a.pathKey > b.pathKey ? 1 : 0))
  return { scanMode: 'walk', lines, repos: [], walkedRepos: [], fallbacks: [] }
}
