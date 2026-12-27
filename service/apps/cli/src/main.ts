/**
 * ragdb 의 진입 파일. `node --experimental-strip-types apps/cli/src/main.ts <명령>` 으로 돕니다
 * (보통은 service/bin/ragdb.mjs 나 `npm run ragdb -- <명령>` 이 이렇게 띄웁니다).
 */
import { runCli } from './cli.ts'

process.exitCode = await runCli(process.argv.slice(2), {
  env: process.env,
  out: (line) => console.log(line),
  err: (line) => console.error(line),
  progress: true,
})
