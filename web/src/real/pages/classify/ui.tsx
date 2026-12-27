import { useState } from 'react'
import { cn } from 'cn'
import type { ClassifyCategory } from '../../api/classify'
import { buttonClass, linkButtonClass } from './ui-helpers'

/** 분류 화면이 함께 쓰는 작은 부품 */

export function Chip({ children, tone = 'plain' }: { children: string; tone?: 'plain' | 'assumed' }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full border px-2 py-0.5 text-xs',
        tone === 'assumed' ? 'border-amber-500/60 bg-amber-500/10' : 'text-muted-foreground',
      )}
    >
      {children}
    </span>
  )
}

/** 단추에 적는 키 표시 */
export function Key({ children }: { children: string }) {
  return (
    <kbd className="mr-1.5 rounded border bg-background/20 px-1 font-mono text-[0.7rem]" aria-hidden="true">
      {children}
    </kbd>
  )
}

/**
 * 카테고리 고르기 — 끌지 않고 목록에서 고른다. 고르면 바로 그 카테고리가 붙는다.
 * 목록에 없으면 이름을 적어 새로 만든다.
 */
export function CategoryPicker({
  categories,
  exclude,
  busy,
  onPick,
  onCreate,
  onClose,
}: {
  categories: ClassifyCategory[]
  /** 목록에서 뺄 카테고리(지금 보고 있는 것) */
  exclude?: string
  busy: boolean
  onPick: (category: ClassifyCategory) => void
  onCreate: (name: string) => void
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const topics = categories.filter((row) => row.kind === 'topic' && row.id !== exclude)
  return (
    <div className="space-y-2 rounded-lg border bg-background p-3" data-testid="category-picker">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">어느 카테고리에 둘까요?</p>
        <button type="button" className={linkButtonClass} onClick={onClose}>
          닫기
        </button>
      </div>
      {topics.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {topics.map((row) => (
            <li key={row.id}>
              <button type="button" className={buttonClass()} disabled={busy} onClick={() => onPick(row)}>
                {row.name} <span className="text-muted-foreground">{row.count}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          const text = name.trim()
          if (text !== '') onCreate(text)
        }}
      >
        <input
          aria-label="새 카테고리 이름"
          placeholder="새 카테고리 이름"
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          className="h-8 w-56 rounded-md border bg-background px-2 text-sm"
        />
        <button type="submit" className={buttonClass()} disabled={busy || name.trim() === ''}>
          새로 만들어 넣기
        </button>
      </form>
    </div>
  )
}
