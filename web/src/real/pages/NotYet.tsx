import { getScreen } from '@/screens/registry'
import { TextLink } from '../parts'
import { NOT_YET_NOTE } from '../screens'

/**
 * '아직 없음' 화면. 서버에 없는 기능의 화면 자리에 이것 하나를 그린다.
 * 단추·입력 칸·표본 숫자는 하나도 그리지 않는다.
 */
export function NotYet({ screenId }: { screenId: string }) {
  const screen = getScreen(screenId)
  const note = NOT_YET_NOTE[screenId] ?? { kind: 'server' as const }

  return (
    <div className="mx-auto max-w-2xl space-y-3 p-8" data-testid="not-yet" data-kind={note.kind}>
      <h1 className="text-2xl font-bold tracking-tight">{screen.name}</h1>
      {note.kind === 'server' ? (
        <p className="text-sm">
          <strong>아직 서버에 없는 기능입니다.</strong> 여기서 할 수 있는 일은 없습니다.
        </p>
      ) : (
        <p className="text-sm">
          <strong>이 화면은 아직 만들지 않았습니다.</strong> 서버에는 값이 있지만 보여 줄 화면이 없습니다.
        </p>
      )}
      {note.text !== undefined && <p className="text-sm text-muted-foreground">{note.text}</p>}
      {note.to !== undefined && (
        <p className="text-sm">
          <TextLink to={note.to.path}>{note.to.label}</TextLink>
        </p>
      )}
    </div>
  )
}
