/** 판 올리기 시험의 일꾼(시험 전용). 'go' 를 받으면 자기 연결로 같은 파일의 열고 그 뒤의 판을 답합니다. */
import { parentPort, workerData } from 'node:worker_threads'
import { openVectorFile, vectorSchemaState } from './vector-schema.ts'

const port = parentPort
if (port === null) throw new Error('일꾼 스레드에서만 돕니다')

port.once('message', () => {
  void (async () => {
    try {
      const handle = await openVectorFile((workerData as { file: string }).file)
      const state = await vectorSchemaState(handle.db)
      await handle.close()
      port.postMessage(state)
    } catch (error) {
      port.postMessage(String(error))
    }
  })()
})
port.postMessage('ready')
