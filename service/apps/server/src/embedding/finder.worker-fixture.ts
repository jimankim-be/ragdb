/** 찾기 일꾼의 대역(시험 전용). counts 에는 답하지 않고, near 에는 죽고, gone 에는 스레드 번호를 답합니다. close 는 곱게 끝납니다. */
import { parentPort, threadId } from 'node:worker_threads'
import type { FinderRequest } from './finder-protocol.ts'

const port = parentPort
if (port === null) throw new Error('일꾼 스레드에서만 돕니다')

port.on('message', ({ id, op }: FinderRequest) => {
  if (op === 'close') port.close()
  if (op === 'near') process.exit(1)
  if (op === 'gone') port.postMessage({ id, ok: true, value: [String(threadId)] })
})
