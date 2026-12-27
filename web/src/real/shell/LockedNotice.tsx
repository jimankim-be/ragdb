import { useState, type FormEvent } from 'react'
import { isLocked, keyFrom, useUnlock } from '../api/access'

/**
 * 서버가 잠겨 있을 때(401) 틀 위쪽에 보이는 띠.
 * 서버를 띄운 창에 나온 주소로 한 번 열면 되고, 그 주소(나 열쇠)를 여기에 붙여 넣어도 된다.
 */
export function LockedNotice() {
  const unlock = useUnlock()
  const [pasted, setPasted] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (unlock.isPending) return
    const key = keyFrom(pasted)
    if (key === null) {
      setProblem('열쇠를 찾지 못했습니다. 서버를 띄운 창에 나온 주소를 통째로 붙여 넣어 주세요.')
      return
    }
    setProblem(null)
    unlock.mutate(key, {
      onSuccess: () => setPasted(''),
      onError: (error) => setProblem(isLocked(error) ? '열쇠가 맞지 않습니다. 서버를 띄운 창에 나온 주소를 다시 확인해 주세요.' : '열지 못했습니다. 서버가 떠 있는지 확인해 주세요.'),
    })
  }

  return (
    <div role="alert" data-testid="locked" className="space-y-2 border-b border-amber-500/50 bg-amber-500/10 px-4 py-3 text-sm">
      <p>
        <strong>잠겨 있습니다.</strong> 이 PC의 다른 프로그램이 자료를 함부로 읽지 못하게 잠가 둔 것입니다. 서버를 띄운
        창에 나온 주소(…/api/v1/unlock?key=…)를 브라우저로 한 번 열거나, 그 주소를 아래에 붙여 넣으세요. 한 번만 하면
        됩니다.
      </p>
      <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
        <label htmlFor="unlock-key" className="sr-only">
          열쇠가 든 주소 또는 열쇠
        </label>
        <input
          id="unlock-key"
          type="password"
          autoComplete="off"
          value={pasted}
          onChange={(event) => setPasted(event.target.value)}
          placeholder="서버를 띄운 창에 나온 주소를 붙여 넣기"
          className="h-8 w-96 max-w-full rounded-md border bg-background px-2 text-sm"
        />
        <button type="submit" aria-disabled={unlock.isPending} className="h-8 rounded-md border bg-background px-3 text-sm font-medium hover:bg-muted">
          {unlock.isPending ? '여는 중…' : '열기'}
        </button>
      </form>
      {problem !== null && (
        <p className="text-xs" data-testid="locked-problem">
          {problem}
        </p>
      )}
    </div>
  )
}
