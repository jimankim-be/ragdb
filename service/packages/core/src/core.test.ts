import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  blobKey,
  blobPath,
  compileExclusionRules,
  dataHomeAt,
  dedupeKeys,
  DEFAULT_EXCLUSION_RULES,
  derivedTextRelPath,
  findSecrets,
  findSecretsInBytes,
  httpStatusOf,
  isWithinScope,
  JOB_KINDS,
  matchExclusion,
  matchPathExclusion,
  notImplemented,
  NOT_IMPLEMENTED_TEXT,
  PIPELINE_STEPS,
  pipelineJob,
  RagdbError,
  resolveDataHome,
  toErrorInfo,
  toPathKey,
  toRootKey,
  unwrap,
  WORKER_EXEC_ARGV,
} from './index.ts'

describe('경로 열쇠', () => {
  it('NFC 로 모으고, 구분자를 / 로, 소문자로 접습니다(운영체제와 무관)', () => {
    const nfd = '회의록/예약 정책 회의록.md'.normalize('NFD')
    expect(toPathKey(nfd)).toBe('회의록/예약 정책 회의록.md')
    expect(toPathKey('Src\\Loan\\LoanCancelService.ts')).toBe('src/loan/loancancelservice.ts')
    expect(toPathKey('/docs//연체료 정책.md/')).toBe('docs/연체료 정책.md')
  })

  it('뿌리 열쇠는 끝의 구분자와 대소문자를 가리지 않습니다', () => {
    expect(toRootKey('D:\\Library\\Docs\\')).toBe(toRootKey('d:/library/docs'))
  })

  it('범위 안인지: 범위가 비면 전체, 폴더면 그 아래, 파일이면 그 파일만', () => {
    expect(isWithinScope('docs/a.md', null)).toBe(true)
    expect(isWithinScope('docs/a.md', 'docs')).toBe(true)
    expect(isWithinScope('docs/a.md', 'docs/a.md')).toBe(true)
    expect(isWithinScope('docs2/a.md', 'docs')).toBe(false)
  })
})

describe('데이터 폴더', () => {
  it('RAGDB_HOME 이 있으면 그것, 없으면 <사용자 홈>/.ragdb', () => {
    expect(resolveDataHome({ RAGDB_HOME: join('X:', 'library-data') })).toMatchObject({ from: 'env' })
    const fallback = resolveDataHome({})
    expect(fallback.from).toBe('default')
    expect(fallback.root).toBe(join(homedir(), '.ragdb'))
  })

  it('원본과 읽어 낸 글의 자리', () => {
    const home = dataHomeAt(join('X:', 'library-data'))
    const sha = `abcd${'0'.repeat(60)}`
    expect(blobKey('ws_1', sha)).toBe(`ws_1/sha256/${sha}`)
    expect(blobPath(home, 'ws_1', sha)).toBe(join(home.blobsDir, 'ws_1', 'sha256', 'ab', 'cd', sha))
    expect(derivedTextRelPath({ workspaceId: 'ws_1', sha256: sha, processor: 'text', processorVersion: '1', configHash: '0123456789abcdef' })).toBe(`derived/ws_1/text/ab/${sha}.text@1.01234567.md`)
    expect(() => blobKey('ws_1', '../etc')).toThrow()
  })
})

describe('기본 제외 규칙', () => {
  const rules = compileExclusionRules(DEFAULT_EXCLUSION_RULES)
  const reasonOf = (relPath: string, gitTracked = false): string | null => matchPathExclusion(rules, { relPath, gitTracked })?.rule.reason ?? null

  it('폴더 이름 → 파일 이름의 순서로 처음 걸린 규칙', () => {
    expect(reasonOf('.git/config')).toBe('vcs-dir')
    expect(reasonOf('node_modules/left-pad/index.js')).toBe('dependency-dir')
    expect(reasonOf('pkg/__pycache__/x.pyc')).toBe('dependency-dir')
    expect(reasonOf('dist/bundle.js')).toBe('build-dir')
    expect(reasonOf('.env')).toBe('secret-file')
    expect(reasonOf('config/.env.production')).toBe('secret-file')
    expect(reasonOf('.env.example')).toBe(null)
    expect(reasonOf('keys/id_rsa.pub')).toBe('secret-file')
    expect(reasonOf('package-lock.json')).toBe('lock-file')
    expect(reasonOf('규정/~$연체료 규정.docx')).toBe('os-temp-file')
    expect(reasonOf('src/loan/late_fee_rule.ts')).toBe(null)
  })

  it('git 이 추적 중인 파일에는 빌드 폴더 이름 규칙을 걸지 않습니다(다른 규칙은 그대로)', () => {
    expect(reasonOf('build/release-notes.md', true)).toBe(null)
    expect(reasonOf('build/release-notes.md', false)).toBe('build-dir')
    expect(reasonOf('node_modules/x/index.js', true)).toBe('dependency-dir')
    expect(reasonOf('package-lock.json', true)).toBe('lock-file')
  })

  it('0바이트는 이름 규칙 다음입니다', () => {
    expect(matchExclusion(rules, { name: '__init__.py', isDir: false, sizeBytes: 0 })?.reason).toBe('empty-file')
    expect(matchExclusion(rules, { name: '.env', isDir: false, sizeBytes: 0 })?.reason).toBe('secret-file')
    expect(matchExclusion(rules, { name: 'a.txt', isDir: false, sizeBytes: 3 })).toBe(null)
  })
})

describe('비밀 값 규칙', () => {
  it('PEM 개인 키 머리글과 널리 알려진 토큰 접두어를 찾습니다(값은 지어낸 것)', () => {
    expect(findSecrets('-----BEGIN RSA PRIVATE KEY-----\nEXAMPLE\n').map((found) => found.ruleId)).toEqual(['pem-private-key'])
    expect(findSecrets(`aws_access_key_id = AKIA${'EXAMPLE0'.repeat(2)}`).length).toBe(1)
    expect(findSecrets('LIBRARY_API_KEY=EXAMPLE\n연체료는 하루에 100원입니다.')).toEqual([])
    expect(findSecretsInBytes(new Uint8Array(Buffer.from('x\n-----BEGIN OPENSSH PRIVATE KEY-----\n'))).length).toBe(1)
  })
})

describe('흐름의 걸음과 결과', () => {
  it('걸음은 넷이고 종류 이름이 겹치지 않습니다', () => {
    expect(PIPELINE_STEPS.map((step) => step.kind)).toEqual([JOB_KINDS.scanSource, JOB_KINDS.receiveFiles, JOB_KINDS.extractBlob, JOB_KINDS.indexText])
    const job = pipelineJob(JOB_KINDS.extractBlob, { sha256: 'a'.repeat(64), fileName: 'a.md', sizeBytes: 1 } as never, { dedupeKey: dedupeKeys.extractBlob('a'.repeat(64)) })
    expect(job).toMatchObject({ kind: 'extract_blob', executor: 'node', dedupeKey: `extract_blob:${'a'.repeat(64)}` })
    expect(job.maxAttempts).toBeGreaterThan(0)
  })

  it('일꾼의 실행 인자에 형식 지우기가 들어 있습니다', () => {
    expect(WORKER_EXEC_ARGV).toContain('--experimental-strip-types')
  })

  it("빈 구현의 결과는 예외가 아니라 '막힘'입니다", () => {
    const result = notImplemented('ingest.scan')
    expect(result).toEqual({ status: 'blocked', reason: `ingest.scan: ${NOT_IMPLEMENTED_TEXT}`, needs: 'implementation:ingest' })
    expect(() => unwrap(result)).toThrow(NOT_IMPLEMENTED_TEXT)
  })

  it('오류 갈래와 HTTP 상태', () => {
    expect(httpStatusOf('not_found')).toBe(404)
    expect(httpStatusOf('conflict')).toBe(409)
    expect(httpStatusOf('invalid_input')).toBe(400)
    expect(toErrorInfo(new RagdbError('busy', '장부가 잠겨 있습니다'))).toMatchObject({ kind: 'busy', message: '장부가 잠겨 있습니다' })
    expect(toErrorInfo(new Error('x')).kind).toBe('internal')
  })
})
