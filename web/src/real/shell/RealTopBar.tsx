import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Menu, Moon, Search, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { isMoving, isStalled, useServerStatus } from '../api/hooks'
import { SEARCH_MAX_LENGTH } from '../constants'
import { searchPath } from '../screens'
import { ProjectPicker } from './ProjectPicker'
import { RunningChip } from './RunningChip'
import { useTheme } from './theme'

/** 위쪽 띠: 본문 찾기, 프로젝트 고르기, 돌고 있는 묶음, LLM·임베딩 상태, 밝기. 좁은 창에서는 메뉴를 여는 단추가 앞에 선다 */
export function RealTopBar({ menuOpen, onMenu }: { menuOpen: boolean; onMenu: () => void }) {
  const theme = useTheme()
  const status = useServerStatus()
  const navigate = useNavigate()
  const [word, setWord] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const q = word.trim()
    if (q === '') return
    void navigate(searchPath(q))
  }

  const batches = status.isSuccess ? status.data.batches : []

  return (
    <header className="flex min-h-13 flex-wrap items-center gap-x-4 gap-y-2 border-b bg-card px-4 py-2" data-testid="real-top-bar">
      <Button type="button" variant="ghost" size="icon" className="md:hidden" aria-label="메뉴" aria-expanded={menuOpen} aria-controls="real-menu" onClick={onMenu}>
        <Menu aria-hidden="true" />
      </Button>
      <form onSubmit={submit} className="relative min-w-0 flex-1 basis-40" role="search">
        <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label="본문에서 찾기"
          placeholder="본문의 낱말로 찾기"
          value={word}
          maxLength={SEARCH_MAX_LENGTH}
          onChange={(event) => setWord(event.target.value)}
          className="max-w-md pl-8.5"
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
          <span className="text-xs text-muted-foreground max-lg:sr-only">
            {status.data.llm.state === 'on' ? 'LLM 연결됨' : 'LLM 연결 없음'} · {status.data.embedding.state === 'ready' ? '임베딩 있음' : '임베딩 없음'}
          </span>
        )}
      </div>
      <Button type="button" variant="ghost" size="icon" aria-label={theme.dark ? '밝은 화면으로' : '어두운 화면으로'} onClick={theme.toggle}>
        {theme.dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
      </Button>
    </header>
  )
}
