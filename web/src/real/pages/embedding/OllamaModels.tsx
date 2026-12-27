import { useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCount } from '@/lib/format'
import { useConfigureEmbedding, type EmbeddingState, type OllamaModel } from '../../api/embedding'
import { sizeText } from '../../lib/text'
import { ErrorNote, Note } from '../../parts'
import { CopyCommand } from './CopyCommand'
import { BEST_MODEL, SUGGESTED_MODELS, otherModels, sameModel } from './models'

const KOREAN_LABEL = { good: '좋음', fair: '보통', unknown: '모름' } as const

interface Row {
  name: string
  best: boolean
  size: string
  korean: keyof typeof KOREAN_LABEL
  /** 이 PC에 있으면 그 모델. 없으면 받는 명령을 보인다 */
  have: OllamaModel | null
}

function rowOf(model: OllamaModel): Row {
  return { name: model.name, best: false, size: model.bytes === null ? '모름' : sizeText(model.bytes), korean: model.help?.korean ?? 'unknown', have: model }
}

/** 이 PC의 Ollama 로 계산하기 — 켜는 법이나 모델 표. [고르기]를 누르면 바로 켜지고 계산이 시작된다 */
export function OllamaModels({ data, onRecheck, rechecking, onDone }: { data: EmbeddingState; onRecheck: () => void; rechecking: boolean; onDone: () => void }) {
  const configure = useConfigureEmbedding()
  const [showRest, setShowRest] = useState(false)
  const { models, running, url } = data.ollama
  const current = data.provider === 'ollama' ? data.model : null
  const others = otherModels(models)
  const rows: Row[] = [
    ...SUGGESTED_MODELS.map((one) => {
      const have = models.find((model) => sameModel(model.name, one.name)) ?? null
      return { name: one.name, best: one.name === BEST_MODEL, size: have?.bytes == null ? one.size : sizeText(have.bytes), korean: one.korean, have }
    }),
    ...others.embedding.map(rowOf),
    ...(showRest ? others.rest.map(rowOf) : []),
  ]
  const none = !rows.some(({ have }) => have !== null && !have.cloud)
  const recheck = (
    <Button type="button" size="sm" variant="outline" disabled={rechecking} onClick={onRecheck}>
      다시 확인
    </Button>
  )

  if (!running) {
    return (
      <div className="space-y-2 text-sm" data-testid="embedding-ollama">
        <div className="space-y-2" data-testid="ollama-down">
          <p>이 PC에서 Ollama 가 돌고 있지 않습니다({url}).</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>ollama.com 에서 Windows 용을 받아 설치합니다(약 2GB). 이미 있으면 실행만 합니다.</li>
            <li>
              터미널에서 모델을 받습니다({SUGGESTED_MODELS[0].size}). <CopyCommand text={`ollama pull ${BEST_MODEL}`} />
            </li>
            <li>[다시 확인]을 누릅니다.</li>
          </ol>
        </div>
        {recheck}
      </div>
    )
  }

  return (
    <div className="space-y-3 text-sm" data-testid="embedding-ollama">
      <p>{none ? '터미널에서 모델을 하나 받은 뒤 [다시 확인]을 누르세요.' : '고르면 바로 계산을 시작합니다. 언제든 멈출 수 있습니다.'}</p>
      {data.provider !== 'off' && (
        <Note>
          다른 모델을 고르면 처음부터 다시 계산합니다.{' '}
          {data.provider === 'openai' || !data.ready ? '그동안 계산을 마친 글만 뜻으로 찾고, 나머지는 낱말로 찾습니다.' : '다 될 때까지 앞의 모델로 찾습니다.'}
        </Note>
      )}
      <Table aria-label="Ollama 모델">
        <TableHeader>
          <TableRow>
            <TableHead>모델</TableHead>
            <TableHead>크기</TableHead>
            <TableHead>한국어</TableHead>
            <TableHead>고르기</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const { have } = row
            return (
              <TableRow key={have?.name ?? row.name} data-testid="ollama-model" data-model={row.name} className={cn(have?.cloud === true && 'text-muted-foreground')}>
                <TableCell className="break-all whitespace-normal">
                  {row.name}
                  {row.best && ' · 권함'}
                </TableCell>
                <TableCell>{have?.cloud === true ? '' : row.size}</TableCell>
                <TableCell>{have?.cloud === true ? '' : KOREAN_LABEL[row.korean]}</TableCell>
                <TableCell className="whitespace-normal">
                  {have === null ? (
                    <CopyCommand text={`ollama pull ${row.name}`} />
                  ) : have.cloud ? (
                    '글이 밖으로 나가는 모델이라 고를 수 없습니다'
                  ) : current !== null && sameModel(current, have.name) ? (
                    '지금 쓰는 모델'
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant={row.best ? 'default' : 'outline'}
                      aria-label={`${row.name} 고르기`}
                      disabled={configure.isPending}
                      onClick={() => configure.mutate({ provider: 'ollama', model: have.name }, { onSuccess: onDone })}
                    >
                      고르기
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      {showRest && <Note>대화용 모델로도 계산은 되지만 느리고 덜 맞습니다.</Note>}
      {configure.isError && <ErrorNote error={configure.error} />}
      <div className="flex flex-wrap items-center gap-2">
        {recheck}
        {others.rest.length > 0 && (
          <Button type="button" size="sm" variant="ghost" aria-expanded={showRest} onClick={() => setShowRest(!showRest)}>
            {showRest ? '대화용 모델 접기' : `대화용으로 보이는 모델 ${formatCount(others.rest.length)}개도 보기`}
          </Button>
        )}
      </div>
    </div>
  )
}
