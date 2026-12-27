import { describe, expect, it } from 'vitest'

/**
 * 섞임 방지 — 앱의 소스가 시험용 가짜 서버를 가져오지 않고, src/real 밖의 것을 정한 길로만 쓰는지 소스를 읽어 본다.
 * 빌드한 묶음에 시험용 응답이 들어가지 않게 하는 약속이다.
 */
const sources = import.meta.glob<string>('./**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true })

/** 앱의 소스가 가져오지 않는 것: 시험용 가짜 서버, src/api 의 훅만 쓰는 조회 설정 */
const FORBIDDEN = ['@/test/', '@/app/']

function isTestFile(file: string): boolean {
  return file.startsWith('./test/') || /\.test\.tsx?$/.test(file)
}

/** 가져오기 문장마다 [문장 전체, 가져오는 곳] */
function importsOf(code: string): Array<{ statement: string; from: string }> {
  const found: Array<{ statement: string; from: string }> = []
  const statics = /^\s*(import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/gm
  for (const match of code.matchAll(statics)) found.push({ statement: match[0], from: match[2] ?? '' })
  const bare = /^\s*import\s+['"]([^'"]+)['"]/gm
  for (const match of code.matchAll(bare)) found.push({ statement: match[0], from: match[1] ?? '' })
  const dynamic = /import\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const match of code.matchAll(dynamic)) found.push({ statement: match[0], from: match[1] ?? '' })
  return found
}

describe('섞임 방지', () => {
  const files = Object.entries(sources)

  it('살펴볼 소스가 있다', () => {
    expect(files.length).toBeGreaterThan(20)
    expect(files.some(([file]) => file === './pages/Home.tsx')).toBe(true)
  })

  it('src/real 은 시험용 가짜 서버를 가져오지 않고, 밖의 것은 @/ 로만 가져온다', () => {
    const problems: string[] = []
    for (const [file, code] of files) {
      for (const { statement, from } of importsOf(code)) {
        // 시험 파일만 시험용 가짜 서버 일꾼(msw 의 server)을 가져올 수 있다 — 응답은 시험이 직접 준다.
        if (isTestFile(file) && from === '@/test/server') continue
        const hit = FORBIDDEN.find((word) => from.includes(word))
        if (hit !== undefined) problems.push(`${file}: ${from}`)
        if (from === '@/demo/state' && !/^\s*import\s+type\s/.test(statement)) {
          problems.push(`${file}: @/demo/state 는 형식(import type)으로만 가져올 수 있습니다`)
        }
        // 상대 경로로 src/real 밖을 가리키는 것도 막는다(@/… 로만 다시 쓴다).
        if (from.startsWith('.')) {
          const depth = file.split('/').length - 2
          const ups = from.split('/').filter((part) => part === '..').length
          if (ups > depth) problems.push(`${file}: ${from} (src/real 밖을 상대 경로로 가리킴)`)
        }
      }
    }
    expect(problems).toEqual([])
  })

  it('화면 글에 개발용 환경 값 이름과 지원하지 않는 로그인 방식이 없다', () => {
    const problems: string[] = []
    for (const [file, code] of files) {
      if (isTestFile(file)) continue
      // 주석은 빼고 본다.
      const body = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
      for (const word of ['VITE_USE_MOCKS', 'Claude 구독', '구독으로 로그인']) {
        if (body.includes(word)) problems.push(`${file}: ${word}`)
      }
    }
    expect(problems).toEqual([])
  })
})
