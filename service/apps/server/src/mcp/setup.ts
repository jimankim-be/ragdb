/**
 * '내 Claude 에 붙이는 법' — 붙여 넣을 설정 글을 이 PC의 실제 경로로 만들어 줍니다.
 * 만드는 것은 글뿐입니다. Claude 의 설정 파일을 읽거나 고치지 않습니다.
 */
import { realpathSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isIdOf, type ProductProjectId } from '@ragdb/contract'
import type { DataHome } from '@ragdb/core'
import { MCP_SERVER_NAME } from './server.ts'
import { MCP_TOOLS, PROJECT_MCP_TOOLS } from './tools.ts'

/** service/bin/ragdb.mjs */
export const RAGDB_BIN = fileURLToPath(new URL('../../../../bin/ragdb.mjs', import.meta.url))

export interface McpSetup {
  name: string
  command: string
  args: string[]
  env: Record<string, string>
  dataHome: string
  /** Claude Code 의 터미널에 붙여 넣을 한 줄 */
  claudeCode: string
  /** Claude Desktop 의 설정 파일(claude_desktop_config.json)이나 작업 폴더의 .mcp.json 에 그대로 넣을 글 */
  json: string
  tools: Array<{ name: string; title: string; description: string }>
}

function quote(text: string): string {
  return `"${text.replace(/"/g, '\\"')}"`
}

/**
 * 링크를 푼 실제 실행 파일. nvm 의 'C:\\Program Files\\nodejs' 같은 링크를 그대로 적으면, Node 판을 바꿨을 때
 * 붙여 둔 것이 다른 판으로 떠서 끊깁니다. 풀지 못하면 받은 그대로 둡니다.
 */
function realNodePath(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

/** 명령줄용 claude 가 있을 때의 파일 이름(Windows: 설치본 .exe, npm 의 .cmd · .ps1) */
const CLAUDE_FILES = process.platform === 'win32' ? ['claude.exe', 'claude.cmd', 'claude.ps1', 'claude.bat'] : ['claude']

/**
 * 이 서버가 물려받은 PATH 에 claude 가 있는지 파일이 있는지만 보고 답합니다(실행하지 않습니다).
 * 네트워크 자리와 상대 경로는 보지 않습니다. 정해 둔 시간 안에 다 보지 못하면 null(모름)입니다.
 */
export async function claudeOnPath(path: string = process.env.PATH ?? '', timeoutMs = 500): Promise<boolean | null> {
  const dirs = path
    .split(delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
    .filter((dir) => dir !== '' && isAbsolute(dir) && !/^[\\/]{2}/.test(dir))
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs)
  })
  const look = Promise.any([...new Set(dirs)].flatMap((dir) => CLAUDE_FILES.map((file) => access(join(dir, file))))).then(
    () => true,
    () => false,
  )
  try {
    return await Promise.race([look, late])
  } finally {
    clearTimeout(timer)
  }
}

const NAME_MAX = 40

// 한글 음절의 첫소리 · 가운뎃소리 · 끝소리를 로마자로(소리의 이어짐은 따지지 않고 글자대로 적습니다)
const INITIALS = 'g kk n d tt r m b pp s ss  j jj ch k t p h'.split(' ')
const VOWELS = 'a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i'.split(' ')
const FINALS = ' k k k n n n t l k m l l l p l m p p t t ng t t k t p t'.split(' ')

/** 한글 음절만 로마자로 바꿉니다. 나머지 글자는 그대로 둡니다 */
function romanize(text: string): string {
  return text.normalize('NFC').replace(/[\uac00-\ud7a3]/g, (char) => {
    const code = char.charCodeAt(0) - 0xac00
    return `${INITIALS[Math.floor(code / 588)]}${VOWELS[Math.floor((code % 588) / 28)]}${FINALS[code % 28]}`
  })
}

/**
 * 프로젝트를 붙일 때의 이름: ragdb-<이름의 낱말>-<ID 끝 6자>. 낱말이 없으면 ragdb-<ID 끝 6자>.
 * Claude Code 는 이름에 영문 · 숫자 · '-' · '_' 만 받습니다. 이름에 영문이 있으면 그 낱말만 쓰고(전에 지은 이름과 같게),
 * 영문이 하나도 없으면 한글을 로마자로 적어 어느 프로젝트인지 가려지게 합니다(대출 개편 → daechul-gaepyeon).
 * 명령에 그대로 들어가므로 [a-z0-9-] 밖의 글자는 하나도 싣지 않습니다. 40자를 넘으면 가운데 낱말을 자릅니다.
 */
export function projectServerName(project: { id: string; name: string }): string {
  const tail = project.id.replace(/^prj_/, '').replace(/[^a-z0-9]/g, '').slice(-6)
  const room = NAME_MAX - `${MCP_SERVER_NAME}--${tail}`.length
  const source = /[a-z]/i.test(project.name) ? project.name : romanize(project.name)
  const words = (source.toLowerCase().match(/[a-z0-9]+/g) ?? []).join('-').slice(0, room).replace(/-+$/, '')
  return [MCP_SERVER_NAME, words, tail].filter((part) => part !== '').join('-')
}

/** project 를 주면 그 프로젝트만 내주는 설정 글을, 주지 않으면 지금까지와 같은 글을 만듭니다 */
export function mcpSetup(home: DataHome, options: { nodePath?: string; binPath?: string; project?: { id: ProductProjectId; name: string } } = {}): McpSetup {
  const command = options.nodePath ?? realNodePath(process.execPath)
  const bin = options.binPath ?? RAGDB_BIN
  const { project } = options
  // ID 는 영문 소문자 · 숫자 · 밑줄뿐일 때만 명령에 싣습니다(따옴표로 감싸지 않습니다).
  if (project !== undefined && !isIdOf('project', project.id)) throw new Error('프로젝트 ID 의 모양이 올바르지 않습니다.')
  const rest = project === undefined ? ['mcp'] : ['mcp', '--project', project.id]
  const args = [bin, ...rest]
  const name = project === undefined ? MCP_SERVER_NAME : projectServerName(project)
  const env = { RAGDB_HOME: home.root }
  return {
    name,
    command,
    args,
    env,
    dataHome: home.root,
    // --env 는 값을 여럿 받으므로 바로 뒤에 이름을 두면 이름까지 값으로 먹힙니다. 다른 선택(--transport)이 뒤를 끊게 맨 앞에 둡니다.
    // "--" 의 따옴표는 PowerShell 이 스크립트(npm 의 claude.ps1)를 부를 때 맨 -- 를 삼키기 때문입니다.
    claudeCode: `claude mcp add --env RAGDB_HOME=${quote(home.root)} --transport stdio --scope user ${name} "--" ${quote(command)} ${[quote(bin), ...rest].join(' ')}`,
    json: JSON.stringify({ mcpServers: { [name]: { command, args, env } } }, null, 2),
    tools: (project === undefined ? MCP_TOOLS : PROJECT_MCP_TOOLS).map((tool) => ({ name: tool.name, title: tool.title, description: tool.description })),
  }
}
