/**
 * 지어낸 도서관 글(eval/library)로 찾기의 품질을 잽니다.
 *
 *   npm run eval:search                        이 PC의 Ollama 에 있는 bge-m3 로
 *   npm run eval:search -- --model <이름>       다른 모델로
 *   npm run eval:search -- --fake              시험용 가짜 임베딩으로(도구가 도는지만 봅니다. 점수는 품질의 근거가 아닙니다)
 *
 * 늘 새 임시 폴더에서 돌고 끝나면 지웁니다. 사용자의 데이터 폴더를 열지 않고, 이 PC 밖으로 보내지 않으며, 모델을 내려받지 않습니다.
 * 질문은 둘로 갈라 잽니다: 글과 낱말이 겹치는 것(questions-same-words), 겹치지 않는 것(questions-other-words).
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { unwrap } from '@ragdb/core'
import { assembleServices, embeddingOf, evalLines, evaluateSearch, parseQuestions, startBatch } from '@ragdb/server'
import { safeRemove, SERVICE_ROOT } from './lib/safe-write.ts'

const DATA = join(SERVICE_ROOT, 'eval')
const FAKE_ENV = 'RAGDB_EMBEDDER'
const SETS = [
  ['낱말이 겹치는 질문', 'questions-same-words.jsonl'],
  ['낱말이 겹치지 않는 질문', 'questions-other-words.jsonl'],
] as const

const { values } = parseArgs({ options: { model: { type: 'string' }, fake: { type: 'boolean' } } })

async function main(root: string): Promise<number> {
  const env: Record<string, string | undefined> = { RAGDB_HOME: join(root, 'home'), RAGDB_SURVEY_SANDBOX: join(root, 'sandbox'), ...(values.fake === true ? { [FAKE_ENV]: 'fake' } : {}) }
  const services = await assembleServices({ env, init: true })
  try {
    const scope = unwrap(await services.auth.resolve())
    const embedding = embeddingOf(services.embedder)
    if (embedding === null) throw new Error('임베딩을 쓸 수 없습니다.')

    const model = values.model ?? 'bge-m3'
    if (values.fake !== true) {
      const { ollama } = await embedding.state(scope)
      const found = ollama.models.some((one) => !one.cloud && (one.name === model || one.name === `${model}:latest`))
      if (!found) {
        console.error(ollama.running ? `이 PC의 Ollama 에 ${model} 모델이 없습니다. 받은 뒤 다시 돌리거나 --model 로 다른 모델을 고릅니다.` : '이 PC의 Ollama 에 연결되지 않습니다. 켠 뒤 다시 돌립니다.')
        return 1
      }
    }

    const source = unwrap(await services.ingest.registerSource(scope, { path: join(DATA, 'library'), name: '도서관 글', kind: 'folder' }))
    const batch = unwrap(await startBatch({ ingest: services.ingest, queue: services.jobs.queue }, scope, source.sourceId))
    unwrap(await services.jobs.runner.drain(scope, { batchId: batch.batchId }))
    // 받은 뒤에 켭니다. 계산은 이 스레드에서 끝까지 돌립니다.
    await embedding.configure(scope, values.fake === true ? { provider: 'fake' } : { provider: 'ollama', model })
    for (;;) {
      const turn = await embedding.sync(scope, { budgetMs: 60_000 })
      if (turn.stopped !== null) {
        console.error(`벡터를 계산하지 못했습니다: ${turn.stopped}`)
        return 1
      }
      if (turn.next === 'none') break
    }

    const place = await embedding.place(scope)
    console.log(values.fake === true ? '시험용 가짜 임베딩입니다. 점수는 품질의 근거가 아닙니다.' : `모델 ${model}`)
    for (const [name, file] of SETS) {
      const report = await evaluateSearch({ store: services.store, index: services.search, embedding }, scope, parseQuestions(readFileSync(join(DATA, file), 'utf8')), 'cli')
      console.log(['', `[${name}]`, ...evalLines(report, place)].join('\n'))
    }
    return 0
  } finally {
    await services.close()
  }
}

const root = mkdtempSync(join(tmpdir(), 'ragdb-eval-'))
try {
  process.exitCode = await main(root)
} finally {
  safeRemove(root)
}
