#!/usr/bin/env node
/**
 * ragdb 실행기 — Node 를 형식 지우기(--experimental-strip-types)로 다시 띄워 apps/cli/src/main.ts 를 돌립니다.
 *
 *     node bin/ragdb.mjs doctor
 *     npm run ragdb -- doctor
 *     bin\ragdb.cmd doctor            (Windows)
 *
 * 인자와 표준 입출력, 끝 번호를 그대로 넘깁니다. 셸을 거치지 않습니다.
 * Node 판이 낮으면 알아보기 어려운 오류 대신 까닭을 표준 오류로 적고 1 로 끝납니다(표준 출력은 mcp 의 메시지 자리라 쓰지 않습니다).
 */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const NEEDED = [22, 17]
const [major, minor] = process.versions.node.split('.').map(Number)
if (major < NEEDED[0] || (major === NEEDED[0] && minor < NEEDED[1])) {
  console.error(`ragdb 는 Node ${NEEDED.join('.')} 이상에서 돕니다. 지금은 Node ${process.versions.node} 입니다(${process.execPath}). Node 판을 바꾼 뒤 다시 띄우고, Claude 에 붙여 둔 것이면 붙이기 화면의 명령으로 다시 붙입니다.`)
  process.exit(1)
}

const serviceRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const entry = join(serviceRoot, 'apps', 'cli', 'src', 'main.ts')

const child = spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', entry, ...process.argv.slice(2)], {
  stdio: 'inherit',
  shell: false,
  windowsHide: true,
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (!child.killed) child.kill(signal)
  })
}

child.on('error', (error) => {
  console.error(`ragdb 를 띄우지 못했습니다: ${error.message}`)
  process.exit(1)
})

child.on('exit', (code, signal) => {
  process.exit(code ?? (signal === null ? 1 : 130))
})
