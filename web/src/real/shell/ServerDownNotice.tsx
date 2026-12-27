import { NOT_JSON_TEXT, SERVER_DOWN_TEXT, isNotJsonAnswer } from '../api/errors'

/** 이 PC의 서버에 닿지 못했을 때 틀 위쪽에 보이는 띠 */
export function ServerDownNotice({ error }: { error: unknown }) {
  return (
    <div
      role="alert"
      data-testid="server-down"
      className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm"
    >
      {SERVER_DOWN_TEXT}
      {isNotJsonAnswer(error) && ` ${NOT_JSON_TEXT}`}
    </div>
  )
}
