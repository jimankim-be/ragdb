/**
 * 문서 생성 도구가 저장소를 읽고 쓰는 자리.
 *
 * 읽기는 저장소 전체(설치물과 빌드 결과는 뺌), 쓰기와 지우기는 `guide/` 아래뿐입니다.
 * safe-write.ts 의 문은 service 밖에 쓰지 못하게 막으므로, guide/ 로 나가는 문을 여기 하나만 둡니다.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { SERVICE_ROOT } from '../safe-write.ts'

export const REPO_ROOT = resolve(SERVICE_ROOT, '..')
export const GUIDE_DIR = 'guide'
export const GENERATED_NOTE = '프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.'

/** 이름만으로 빼는 폴더와, 저장소 뿌리에서의 자리로 빼는 폴더(service/fixtures 안에는 같은 이름의 폴더가 시험 자료로 들어 있습니다) */
const SKIP_AT = new Set(['.git', 'service/node_modules', 'service/coverage', 'service/.tmp', 'web/node_modules', 'web/dist', 'web/dist-real', 'web/dist-ssr'])

/** 차례가 PC의 언어 설정을 따르지 않게 글자 값으로 견줍니다 */
export const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** 저장소의 파일 경로(뿌리에서의 상대 경로, 구분자 /) */
export function listFiles(root: string = REPO_ROOT): string[] {
  const out: string[] = []
  const walk = (rel: string): void => {
    for (const entry of readdirSync(rel === '' ? root : `${root}/${rel}`, { withFileTypes: true })) {
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) {
        if (!SKIP_AT.has(path)) walk(path)
      } else if (entry.isFile()) out.push(path)
    }
  }
  walk('')
  return out.sort(byText)
}

/** 줄 끝을 LF 로 맞춰 읽습니다 */
export const readText = (path: string): string => readFileSync(`${REPO_ROOT}/${path}`, 'utf8').replace(/\r\n/g, '\n')

function guidePath(path: string): string {
  const abs = resolve(REPO_ROOT, path)
  if (!path.endsWith('.md') || !abs.startsWith(resolve(REPO_ROOT, GUIDE_DIR) + sep)) throw new Error(`guide/ 아래의 .md 만 씁니다: ${path}`)
  return abs
}

export function writeGuide(path: string, text: string): void {
  const abs = guidePath(path)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, text)
}

/** 이 도구가 쓴 파일인가. 아니면 손으로 쓴 것으로 보고 지우지 않습니다 */
export const isGenerated = (path: string, text: string): boolean => path.endsWith('.md') && text.includes(GENERATED_NOTE)

/** 문서가 없어져 남은 생성물을 지웁니다. 생성물의 머리가 없는 파일은 지우지 않습니다 */
export function removeGuide(path: string): void {
  const abs = guidePath(path)
  if (existsSync(abs) && isGenerated(path, readFileSync(abs, 'utf8'))) rmSync(abs)
}

/** 표의 칸에 넣을 글: 줄바꿈과 세로줄이 표를 깨지 않게 */
export const cell = (text: string): string => text.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim()
export const row = (...cells: string[]): string => `| ${cells.map(cell).join(' | ')} |`
export const head = (...names: string[]): string => `${row(...names)}\n|${'---|'.repeat(names.length)}`
