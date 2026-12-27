import { useState } from 'react'
import { Button } from '@/components/ui/button'

/** 터미널에 붙여 넣을 명령 한 줄과 [복사] */
export function CopyCommand({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      setState('failed')
    }
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <code className="rounded bg-muted px-1 font-mono text-xs break-all whitespace-normal">{text}</code>
      <Button type="button" size="xs" variant="outline" aria-label={`${text} 복사`} onClick={() => void copy()}>
        복사
      </Button>
      <span className="text-xs text-muted-foreground" role="status">
        {state === 'copied' && '복사했습니다.'}
        {state === 'failed' && '복사하지 못했습니다. 글을 직접 골라 복사해 주세요.'}
      </span>
    </span>
  )
}
