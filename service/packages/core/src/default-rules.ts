/**
 * 기본 제외 규칙 — 파일 이름과 폴더 이름으로 판정하는 것.
 *
 * 이 표가 첫 실행 씨앗으로 rule 표에 들어가고(store), 수집이 rule 표를 읽어 판정합니다(ingest).
 * 판정 함수도 여기 한 곳에 둡니다. 내용을 보고 하는 '비밀 의심' 판정은 secret-rules.ts 에 있습니다.
 *
 * 판정 순서(앞의 것이 이깁니다):
 *   1. 폴더 이름 규칙   vcs-dir → dependency-dir → build-dir
 *        · 폴더 걷기: 걸린 폴더는 한 줄(폴더 줄)로 적고 안으로 들어가지 않습니다.
 *        · git 목록: 줄이 파일 단위라, 경로의 폴더 마디가 걸리면 그 파일 줄을 제외로 적습니다.
 *        · build-dir 은 git 이 추적 중인 파일에는 걸지 않습니다(이름만 같은 소스 폴더가 통째로 빠지기 때문).
 *   2. 파일 이름 규칙   secret-file(예외 이름은 받습니다) → lock-file → os-temp-file
 *   3. .gitignore       폴더 걷기일 때만. git 목록에는 처음부터 나오지 않습니다(ingest 가 판정)
 *   4. 0바이트          empty-file
 *
 * 이름 규칙에 걸려 받지 않은 비밀 값 파일도 영수증의 제외 사유(secret-file)로 목록에 보입니다.
 */
import type { ExcludeReason } from '@ragdb/contract'

export interface ExclusionRuleSpec {
  /** 작업 공간 안에서 하나뿐인 열쇠. 씨앗을 두 번 넣어도 한 벌만 남게 합니다 */
  key: string
  /** 규칙집에 보이는 이름 */
  name: string
  reason: ExcludeReason
  /** 무엇의 이름을 보나 */
  target: 'dir' | 'file'
  /** 이름(마지막 마디)에 대는 모양. `*` 만 씁니다. 대소문자를 가리지 않습니다 */
  patterns: string[]
  /** 모양에 걸려도 받는 이름 */
  except: string[]
  /** 'zero' 면 이름이 아니라 크기 0 을 봅니다 */
  size?: 'zero'
  /** true 면 git 이 추적 중인 파일에는 걸지 않습니다 */
  skipWhenTracked?: boolean
}

/**
 * 자격 증명 파일의 이름 모양 — 비밀 값 파일 규칙(default:secret-file)에 더합니다.
 * 규칙 표는 첫 실행 때 한 번 심으므로, 예전에 만든 데이터 폴더에도 듣도록 규칙을 읽어 들일 때(compileExclusionRules)에도 더합니다.
 */
export const CREDENTIAL_FILE_PATTERNS: readonly string[] = [
  '.git-credentials',
  '.netrc',
  '_netrc',
  '.pgpass',
  '*.ppk',
  '*.kdbx',
  '*.kdb',
  '*.jks',
  '*.keystore',
  'wallet.dat',
  'credentials',
  'credentials.csv',
  '*accessKeys.csv',
]
export const SECRET_FILE_RULE_KEY = 'default:secret-file'

export const DEFAULT_EXCLUSION_RULES: readonly ExclusionRuleSpec[] = [
  { key: 'default:vcs-dir', name: 'git 폴더는 받지 않음', reason: 'vcs-dir', target: 'dir', patterns: ['.git'], except: [] },
  {
    key: 'default:dependency-dir',
    name: '의존성·캐시 폴더는 받지 않음',
    reason: 'dependency-dir',
    target: 'dir',
    patterns: ['node_modules', '.venv', 'venv', 'vendor', '__pycache__', '.gradle', '.idea', '.vs'],
    except: [],
  },
  {
    key: 'default:build-dir',
    name: '빌드 폴더는 받지 않음(git 이 추적 중인 파일은 받음)',
    reason: 'build-dir',
    target: 'dir',
    patterns: ['dist', 'build', 'target', '.next', 'out'],
    except: [],
    skipWhenTracked: true,
  },
  {
    key: 'default:secret-file',
    name: '비밀 값 파일은 받지 않음',
    reason: 'secret-file',
    target: 'file',
    patterns: ['.env', '.env.*', '*.pem', '*.key', 'id_rsa*', 'id_ed25519*', 'credentials.json', '.npmrc', '*.pfx', '*.p12', ...CREDENTIAL_FILE_PATTERNS],
    except: ['.env.example', '.env.sample', '.env.template', '.env.dist', '.env.*.example'],
  },
  {
    key: 'default:lock-file',
    name: '잠금 파일은 받지 않음',
    reason: 'lock-file',
    target: 'file',
    patterns: [
      'package-lock.json',
      'npm-shrinkwrap.json',
      'yarn.lock',
      'pnpm-lock.yaml',
      'bun.lockb',
      'poetry.lock',
      'uv.lock',
      'Pipfile.lock',
      'Cargo.lock',
      'go.sum',
      'composer.lock',
      'Gemfile.lock',
      'gradle.lockfile',
    ],
    except: [],
  },
  {
    key: 'default:os-temp-file',
    name: '운영체제·편집기 임시 파일은 받지 않음',
    reason: 'os-temp-file',
    target: 'file',
    patterns: ['Thumbs.db', '.DS_Store', 'desktop.ini', '~$*'],
    except: [],
  },
  {
    key: 'default:empty-file',
    name: '0바이트 파일은 받지 않음',
    reason: 'empty-file',
    target: 'file',
    patterns: [],
    except: [],
    size: 'zero',
  },
]

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`, 'i')
}

export interface CompiledExclusionRule {
  spec: ExclusionRuleSpec
  patterns: RegExp[]
  except: RegExp[]
}

export function compileExclusionRules(specs: readonly ExclusionRuleSpec[]): CompiledExclusionRule[] {
  return specs.map((spec) => ({
    spec,
    // 비밀 값 파일 규칙에는 자격 증명 파일의 이름 모양을 언제나 더합니다(예전에 심은 규칙에도 듣도록).
    patterns: (spec.key === SECRET_FILE_RULE_KEY ? [...new Set([...spec.patterns, ...CREDENTIAL_FILE_PATTERNS])] : spec.patterns).map(globToRegExp),
    except: spec.except.map(globToRegExp),
  }))
}

export interface ExclusionProbe {
  /** 경로의 마지막 마디(파일 이름 또는 폴더 이름) */
  name: string
  isDir: boolean
  /** 파일 크기. 아직 모르면 null (크기 규칙은 건너뜁니다) */
  sizeBytes: number | null
  /** git 이 추적 중인 파일(또는 그 파일이 든 폴더)이면 true. 폴더 걷기에서는 false */
  gitTracked?: boolean
}

/** 이름 규칙만(폴더 이름, 파일 이름). 규칙 목록의 순서대로 처음 걸린 것 */
export function matchNameExclusion(
  rules: readonly CompiledExclusionRule[],
  probe: Pick<ExclusionProbe, 'name' | 'isDir' | 'gitTracked'>,
): ExclusionRuleSpec | null {
  const name = probe.name.normalize('NFC')
  for (const rule of rules) {
    if (rule.spec.size !== undefined) continue
    if ((rule.spec.target === 'dir') !== probe.isDir) continue
    if (rule.spec.skipWhenTracked === true && probe.gitTracked === true) continue
    if (!rule.patterns.some((pattern) => pattern.test(name))) continue
    if (rule.except.some((pattern) => pattern.test(name))) continue
    return rule.spec
  }
  return null
}

/** 크기 규칙만(0바이트) */
export function matchSizeExclusion(
  rules: readonly CompiledExclusionRule[],
  probe: Pick<ExclusionProbe, 'isDir' | 'sizeBytes'>,
): ExclusionRuleSpec | null {
  if (probe.isDir || probe.sizeBytes !== 0) return null
  return rules.find((rule) => rule.spec.size === 'zero')?.spec ?? null
}

/**
 * 이름 규칙(1·2단계)과 0바이트 규칙(4단계)을 한 번에 봅니다.
 * .gitignore(3단계)를 사이에 넣어야 하면 matchNameExclusion 과 matchSizeExclusion 을 따로 부릅니다.
 */
export function matchExclusion(rules: readonly CompiledExclusionRule[], probe: ExclusionProbe): ExclusionRuleSpec | null {
  return matchNameExclusion(rules, probe) ?? matchSizeExclusion(rules, probe)
}

export interface PathExclusionMatch {
  rule: ExclusionRuleSpec
  /** 규칙에 걸린 마디까지의 상대 경로(구분자 /). 폴더 규칙이면 그 폴더, 파일 규칙이면 파일 자신 */
  matchedPath: string
}

/**
 * 파일의 상대 경로 전체를 봅니다(git 목록처럼 줄이 파일 단위일 때).
 * 앞쪽 폴더 마디부터 폴더 이름 규칙을 대고, 마지막 마디에 파일 이름 규칙을 댑니다. 크기 규칙은 보지 않습니다.
 */
export function matchPathExclusion(
  rules: readonly CompiledExclusionRule[],
  probe: { relPath: string; gitTracked?: boolean },
): PathExclusionMatch | null {
  const parts = probe.relPath.replace(/\\/g, '/').split('/').filter((part) => part !== '')
  for (let index = 0; index < parts.length; index += 1) {
    const isDir = index < parts.length - 1
    const rule = matchNameExclusion(rules, { name: parts[index] as string, isDir, gitTracked: probe.gitTracked })
    if (rule !== null) return { rule, matchedPath: parts.slice(0, index + 1).join('/') }
  }
  return null
}
