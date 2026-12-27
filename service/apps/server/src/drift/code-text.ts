/**
 * 코드의 글에서 주석 걷기 — '주석에만 적힌 이름'을 코드에 있는 것으로 세지 않게 합니다(문법을 풀지 않는 어림).
 *
 * 줄 수와 줄 번호는 그대로 둡니다(걷은 자리는 빈칸). 따옴표 안의 글은 남깁니다 — 경로와 설정 열쇠가 거기에 있습니다.
 * 어느 주석인지 모르는 형식(json 등)은 그대로 돌려줍니다.
 */

const C_LIKE = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'java', 'kt', 'kts', 'scala', 'go', 'rs', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'swift', 'dart', 'php', 'groovy', 'gradle', 'scss', 'less', 'css', 'proto', 'jsonc', 'json5'])
const HASH = new Set(['py', 'pyi', 'rb', 'sh', 'bash', 'zsh', 'yaml', 'yml', 'toml', 'tf', 'mk', 'cmake', 'ex', 'exs', 'graphql', 'ps1', 'psm1'])
const DASH = new Set(['sql', 'lua', 'hs'])
const MARKUP = new Set(['xml', 'html', 'htm', 'vue', 'svelte'])

/** 구분자가 '/' 인 경로의 확장자(점 없이, 소문자). '.env' 처럼 점으로 시작하는 이름은 빈 글 */
export function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot + 1)
}

export function baseOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).toLowerCase()
}

const blank = (text: string): string => text.replace(/[^\n]/g, ' ')

/** 따옴표를 건너뛰며 주석을 빈칸으로 바꿉니다. 홑·겹따옴표는 그 줄 끝에서 닫힌 것으로 봅니다(정규식 글자에 걸려 끝까지 삼키지 않게) */
function strip(text: string, line: readonly string[], block: ReadonlyArray<readonly [string, string]>, quotes: string): string {
  let out = ''
  let from = 0
  let at = 0
  const hide = (end: number): void => {
    out += text.slice(from, at) + blank(text.slice(at, end))
    from = end
    at = end
  }
  outer: while (at < text.length) {
    const char = text[at] as string
    if (quotes.includes(char)) {
      let end = at + 1
      while (end < text.length && text[end] !== char) {
        if (text[end] === '\\') end += 1
        else if (text[end] === '\n' && char !== '`') break
        end += 1
      }
      at = end + 1
      continue
    }
    for (const [open, close] of block) {
      if (!text.startsWith(open, at)) continue
      const end = text.indexOf(close, at + open.length)
      hide(end < 0 ? text.length : end + close.length)
      continue outer
    }
    for (const mark of line) {
      if (!text.startsWith(mark, at)) continue
      // '#' 는 낱말 중간(색 값, 주소의 조각)이면 주석이 아닙니다.
      if (mark === '#' && at > 0 && !/\s/.test(text[at - 1] as string)) continue
      const end = text.indexOf('\n', at)
      hide(end < 0 ? text.length : end)
      continue outer
    }
    at += 1
  }
  return out + text.slice(from)
}

export function withoutComments(path: string, text: string): string {
  const ext = extensionOf(path)
  const base = baseOf(path)
  if (MARKUP.has(ext)) {
    const bare = text.replace(/<!--[\s\S]*?(?:-->|$)/g, blank)
    return ext === 'vue' || ext === 'svelte' ? strip(bare, ['//'], [['/*', '*/']], '"\'`') : bare
  }
  if (C_LIKE.has(ext)) return strip(text, ext === 'css' ? [] : ['//'], [['/*', '*/']], '"\'`')
  if (ext === 'py' || ext === 'pyi') return strip(text.replace(/^[ \t]*[rRuU]?("""|''')[\s\S]*?\1/gm, blank), ['#'], [], '"\'')
  if (HASH.has(ext) || base === 'dockerfile' || base.startsWith('dockerfile.') || base === 'makefile') return strip(text, ['#'], [], '"\'')
  if (DASH.has(ext)) return strip(text, ['--'], [['/*', '*/']], "'\"")
  if (ext === 'properties' || ext === 'ini' || ext === 'cfg' || ext === 'conf') return text.replace(/^[ \t]*[#;!].*$/gm, blank)
  return text
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 이름이 글자 그대로(낱말의 일부가 아니라) 나오는 첫 줄. 없으면 null */
export function lineOfName(code: string, name: string): number | null {
  const found = new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`).exec(code)
  return found === null ? null : code.slice(0, found.index).split('\n').length
}

/** 주소의 마지막 마디('cancel')가 따옴표 안의 길에 적힌 첫 줄. 등록을 규칙이 놓쳤을 수 있는지 봅니다 */
export function lineOfSegment(code: string, segment: string): number | null {
  const found = new RegExp(`["'\`/]${escapeRegExp(segment)}(?=["'\`/?{:\\s])`, 'i').exec(code)
  return found === null ? null : code.slice(0, found.index).split('\n').length
}
