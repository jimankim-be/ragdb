/**
 * 폴더로 내보내는 글에서 이 PC의 경로와 주소 안의 로그인 정보를 가립니다(순수 함수).
 */
import { remoteGroupOf } from '../../remote-url.ts'

const PATH_MASK = '(이 PC의 경로)'
const LOGIN_MASK = '(가림)'

export interface Masked {
  text: string
  /** 가린 곳의 수 */
  paths: number
  logins: number
}

// ───────────────────────────── 로그인 정보 ─────────────────────────────

/** `scheme://` 의 뒤. JSON 안의 `:\/\/` 도 봅니다 */
const AFTER_SCHEME = String.raw`(?<=[a-z0-9])(:(?:\\?\/){2})`
/** 첫 빈칸이나 '/' 앞에 '@' */
const LOGIN = new RegExp(String.raw`${AFTER_SCHEME}([^\s/]*)@`, 'gi')
/** 콜론 뒤가 포트가 아니면 '/' 가 든 암호로 봅니다. '[' 로 시작하는 것은 IPv6 주소. 길이를 묶어 긴 한 줄에서 느려지지 않게 합니다 */
const LOGIN_WITH_SLASH = new RegExp(String.raw`${AFTER_SCHEME}(?!\[)[^\s/:@]*:(?!\d{1,5}(?:\\?\/|\s|$))[^\s@]{0,2000}@(?:[^\s/@]*@)*`, 'gi')

function maskLogins(text: string): { text: string; count: number } {
  let count = 0
  const once = text.replace(LOGIN, (hit: string, scheme: string, who: string) => {
    if (who === 'git' || who === LOGIN_MASK) return hit
    count += 1
    return `${scheme}${LOGIN_MASK}@`
  })
  const twice = once.replace(LOGIN_WITH_SLASH, (_hit: string, scheme: string) => {
    count += 1
    return `${scheme}${LOGIN_MASK}@`
  })
  return { text: twice, count }
}

// ───────────────────────────── 경로 ─────────────────────────────

const SEP = String.raw`[\\/]+`
/** 드라이브 글자 뒤의 콜론. 주소로 바꾼 경로(`file:///d%3A/…`)도 봅니다 */
const COLON = '(?::|%3a)'
/** 이름의 끝: 뒤에 글자나 숫자가 이어지지 않음(문장 끝의 마침표는 이름이 아님) */
const NAME_END = String.raw`(?![\p{L}\p{N}_\-]|\.[\p{L}\p{N}])`
/** 사용자 이름: 빈칸이 들 수 있어 다음 구분자(또는 닫는 따옴표)까지. 구분자가 없으면 첫 낱말만 */
const USER_NAME = String.raw`(?:[^\\/:*?"<>|\r\n\u0060]{1,64}(?=[\\/"\u0060])|[^\s\\/:*?"<>|\u0060]+)`
/** 경로의 맨 앞: 앞에 이름이나 구분자가 붙지 않음 */
const PATH_START = String.raw`(?<![\p{L}\p{N}_.~)}\-\\/])`

/** 드라이브 글자의 앞: Git Bash `/d/…`, WSL `/mnt/d/…`, Cygwin `/cygdrive/d/…` */
const MOUNT = String.raw`\/(?:mnt\/|cygdrive\/)?`

const USER_HOME = new RegExp(
  String.raw`(?:(?<![a-z0-9])[a-z]${COLON}${SEP}(?:Users|사용자)|${PATH_START}${MOUNT}[a-z]\/Users)${SEP}${USER_NAME}`,
  'giu',
)
/** 드라이브 글자로 시작하는 나머지 모두: `X:\첫 조각` 까지. 남기는 것은 어느 PC에나 있는 폴더뿐 */
const DRIVE = new RegExp(
  String.raw`(?<![a-z0-9])[a-z]${COLON}${SEP}(?!(?:Program Files(?: \(x86\))?|ProgramData|Windows)(?![a-z0-9_\-]))[^\s\\/:*?"<>|\u0060][^\s\\/:*?"<>|\u0060'),;\]}]*`,
  'giu',
)

const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`)

/** 뿌리 하나를 찾는 식. 드라이브 글자로 시작하면 `D:/work` 와 `/d/work` 꼴을 함께 봅니다 */
function formPattern(form: string): string {
  const [head, ...rest] = form.split('/').map(escaped) as [string, ...string[]]
  const tail = rest.map((part) => SEP + part).join('')
  if (!/^[a-z]:$/i.test(head)) return (form.startsWith('/') ? PATH_START : '(?<![a-z0-9])') + head + tail
  return `(?<![a-z0-9])${head[0]}${COLON}${tail}|${PATH_START}${MOUNT}${head[0]}${tail}`
}

/** 뿌리들을 긴 것부터 견주는 식 하나. 드라이브 맨 위와 `X:/Users` 는 위의 두 식이 맡습니다 */
function patternOf(roots: readonly string[]): RegExp | null {
  const forms = new Set<string>()
  for (const root of roots) {
    const flat = root.replace(/[\\/]+/g, '/').replace(/\/$/, '')
    if (flat === '' || /^[a-z]:(?:\/users)?$/i.test(flat)) continue
    // 한글 이름은 풀어 쓴 꼴(NFD)로 적혀 있기도 합니다.
    for (const form of ['NFC', 'NFD']) forms.add(flat.normalize(form))
  }
  if (forms.size === 0) return null
  const each = [...forms].sort((a, b) => b.length - a.length).map(formPattern)
  return new RegExp(`(?:${each.join('|')})${NAME_END}`, 'giu')
}

/** 이름마다 부르므로 같은 목록의 식은 한 번만 만듭니다 */
const patterns = new WeakMap<readonly string[], RegExp | null>()

function maskPaths(text: string, roots: readonly string[]): { text: string; count: number } {
  let known = patterns.get(roots)
  if (known === undefined) {
    known = patternOf(roots)
    patterns.set(roots, known)
  }
  let count = 0
  let out = text
  for (const pattern of [known, USER_HOME, DRIVE]) {
    if (pattern === null) continue
    out = out.replace(pattern, () => {
      count += 1
      return PATH_MASK
    })
  }
  return { text: out, count }
}

/** 줄 수를 바꾸지 않습니다. 두 번 돌리면 같은 글이고 두 번째에 센 수는 0 입니다(쓰기 직전의 마지막 그물이 이것에 기댑니다) */
export function maskText(text: string, roots: readonly string[]): Masked {
  const out: Masked = { text, paths: 0, logins: 0 }
  // 가린 자리 옆에서 새로 맞는 것이 생길 수 있어, 더 나오지 않을 때까지 봅니다(보통 두 번).
  for (let round = 0; round < 10; round += 1) {
    const logins = maskLogins(out.text)
    const paths = maskPaths(logins.text, roots)
    if (logins.count + paths.count === 0) break
    out.text = paths.text
    out.logins += logins.count
    out.paths += paths.count
  }
  return out
}

// ───────────────────────────── 원격 주소 ─────────────────────────────

const PUBLIC_PROTOCOLS = new Set(['http:', 'https:', 'ssh:', 'git:'])

function bareRemote(url: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return null
    }
    if (!PUBLIC_PROTOCOLS.has(parsed.protocol)) return null
    if (parsed.protocol !== 'ssh:' || parsed.username !== 'git') parsed.username = ''
    parsed.password = ''
    parsed.search = ''
    parsed.hash = ''
    return parsed.href
  }
  const short = /^(?:([^@\s]+)@)?([^@:/\\\s]+:[^?#]+)/.exec(url)
  if (short === null) return null
  return short[1] === 'git' ? `git@${short[2]}` : (short[2] as string)
}

/** 남에게 보여도 되는 원격 주소. 이 PC의 길이거나, 로그인 정보를 다 떼었는지 알 수 없으면 null */
export function publicRemote(url: string): string | null {
  const from = url.trim()
  if (remoteGroupOf(from) === null) return null
  const bare = bareRemote(from)
  if (bare === null || /[\s|<>\u0060]/.test(bare)) return null
  if (bare.replace(/^(ssh:\/\/)?git@/, '').includes('@')) return null
  const left = maskText(bare, [])
  return left.paths + left.logins === 0 ? bare : null
}

// ───────────────────────────── 통화 · 회의 ─────────────────────────────

const TALK_KO = /회의(?!실)|회의록|통화|녹취|녹음|면담|인터뷰|미팅/
const TALK_EN = /\b(minutes|transcripts?|meeting[-_ ]?(notes?|minutes)|call[-_ ]?(logs?|notes?)|interviews?)\b/i

/** 이름 · 폴더 · 첫 제목 가운데 하나라도 통화나 회의로 보이는가. 놓칠 수 있습니다 */
export function isTalk(...parts: string[]): boolean {
  return parts.some((part) => {
    // '_' 는 정규식에서 낱말의 글자라, 그대로 두면 weekly_minutes 를 놓칩니다.
    const text = part.normalize('NFC').replace(/_/g, ' ')
    return TALK_KO.test(text) || TALK_EN.test(text)
  })
}
