import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Input } from '@/components/ui/input'
import { isServerDown } from '../api/errors'
import { isMoving, isStalled, useServerStatus } from '../api/hooks'
import { SEARCH_MAX_LENGTH } from '../constants'
import { searchPath } from '../screens'
import { ProjectPicker } from './ProjectPicker'
import { RunningChip } from './RunningChip'

const NOT_ON_SERVER = '아직 서버에 없는 기능입니다'

function Chip({ children }: { children: string }) {
  return (
    <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground" title={NOT_ON_SERVER}>
      {children}
    </span>
  )
}

/** 위쪽 띠: 연결 표시, 본문 찾기, 돌고 있는 묶음, LLM·임베딩 상태 */
export function RealTopBar() {
  const status = useServerStatus()
  const navigate = useNavigate()
  const [word, setWord] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const q = word.trim()
    if (q === '') return
    void navigate(searchPath(q))
  }

  const connection = status.isSuccess
    ? '이 PC의 서버에 연결됨'
    : status.isError
      ? isServerDown(status.error)
        ? '서버에 닿지 못했습니다'
        : '서버가 요청을 받지 않았습니다'
      : '서버를 확인하는 중…'

  const batches = status.isSuccess ? status.data.batches : []

  return (
    <header className="flex items-center gap-4 border-b px-4 py-2" data-testid="real-top-bar">
      <div className="flex shrink-0 items-baseline gap-2">
        <span className="text-sm font-semibold">자료 정리 도우미</span>
        <span className="text-xs text-muted-foreground" data-testid="real-connection">
          {connection}
        </span>
      </div>
      <form onSubmit={submit} className="min-w-0 flex-1" role="search">
        <Input
          aria-label="본문에서 찾기"
          placeholder="본문의 낱말로 찾기"
          value={word}
          maxLength={SEARCH_MAX_LENGTH}
          onChange={(event) => setWord(event.target.value)}
          className="max-w-md"
        />
      </form>
      <ProjectPicker />
      <div className="flex shrink-0 items-center gap-2" data-testid="real-top-status">
        {batches.map((batch) => (
          <RunningChip
            key={batch.batchId}
            batch={batch}
            stalled={isStalled(status.data, batch.batchId) && !isMoving(batch)}
          />
        ))}
        {status.isSuccess && (
          <>
            <Chip>{status.data.llm.state === 'on' ? 'LLM 연결됨' : 'LLM 연결 없음'}</Chip>
            <Chip>{status.data.embedding.state === 'ready' ? '임베딩 있음' : '임베딩 없음'}</Chip>
          </>
        )}
      </div>
    </header>
  )
}
