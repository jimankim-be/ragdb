import { useState } from 'react'

/** 붙여 넣을 글과 [복사] */
export function CopyBlock({ text, label, testId }: { text: string; label: string; testId: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      setState('failed')
    }
  }

  return (
    <div className="space-y-1">
      <pre
        className="overflow-x-auto rounded-md border bg-muted p-3 text-xs whitespace-pre-wrap break-all"
        aria-label={label}
        data-testid={testId}
      >
        {text}
      </pre>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => void copy()} className="h-8 rounded-md border px-3 text-sm font-medium hover:bg-muted">
          복사
        </button>
        <span className="text-xs text-muted-foreground" role="status">
          {state === 'copied' && '복사했습니다.'}
          {state === 'failed' && '복사하지 못했습니다. 위 글을 직접 골라 복사해 주세요.'}
        </span>
      </div>
    </div>
  )
}
