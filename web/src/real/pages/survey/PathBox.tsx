import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useRegisterSource } from '../../api/hooks'
import type { CreateSourceBody, SourceKindChoice } from '../../api/v1'
import { cleanPath, isDriveRoot, isNetworkPath } from '../../lib/path'
import { ErrorNote, Note, Warning } from '../../parts'
import { previewPath } from '../../screens'
import { useSurveyStarter } from './start'

const KIND_CHOICES: ReadonlyArray<{ value: SourceKindChoice; label: string }> = [
  { value: 'auto', label: '알아서 고르기' },
  { value: 'folder', label: '보통 폴더' },
  { value: 'git', label: 'git 저장소' },
  { value: 'sync', label: '동기화 폴더(OneDrive 등)' },
]

const NETWORK_TEXT = '네트워크 위치(\\\\서버\\공유)는 아직 화면에서 넣을 수 없습니다.'

/**
 * 경로를 직접 적기 — 접어 둔 작은 길. 위치를 이미 복사해 둔 사람을 위한 것이다.
 * [살펴보기]가 앞이고, 살펴보지 않고 바로 미리 보기로 가는 길(파일 하나도 이 길)은 그 아래에 남긴다.
 */
export function PathBox() {
  const navigate = useNavigate()
  const register = useRegisterSource()
  const survey = useSurveyStarter()
  const [open, setOpen] = useState(false)
  const [pathText, setPathText] = useState('')
  const [kind, setKind] = useState<SourceKindChoice>('auto')
  const [name, setName] = useState('')
  const [blocked, setBlocked] = useState<string | null>(null)
  const [sentPath, setSentPath] = useState('')
  /** 마지막으로 누른 단추 — 그쪽의 오류만 보인다 */
  const [last, setLast] = useState<'survey' | 'preview' | null>(null)
  const pathId = useId()
  const nameId = useId()

  const path = cleanPath(pathText)
  const busy = register.isPending || survey.isPending

  // 보내는 중인지를 그 자리에서(동기로) 막는 깃발 — isPending 은 화면이 다시 그려진 뒤에야 바뀐다.
  const sending = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const refuse = (): boolean => {
    if (path === '' || busy || sending.current) return true
    if (isNetworkPath(path)) {
      register.reset()
      survey.reset()
      setBlocked(NETWORK_TEXT)
      return true
    }
    return false
  }

  const startSurvey = (event: FormEvent) => {
    event.preventDefault()
    if (refuse()) return
    if (isDriveRoot(path)) {
      register.reset()
      survey.reset()
      setBlocked('드라이브 전체는 살펴보지 않습니다. 그 안의 폴더를 골라 주세요.')
      return
    }
    setBlocked(null)
    setLast('survey')
    register.reset()
    survey.go(path)
  }

  const startPreview = () => {
    if (refuse()) return
    setBlocked(null)
    setLast('preview')
    setSentPath(path)
    survey.reset()
    const body: CreateSourceBody = { path }
    if (kind !== 'auto') body.kind = kind
    if (name.trim() !== '') body.name = name.trim()
    sending.current = true
    void register
      .mutateAsync(body)
      .then(
        (made) => {
          // 경로는 주소에 넣지 않는다. 등록 뒤에는 sourceId 로만 다닌다.
          if (alive.current) void navigate(previewPath(made.sourceId, { scope: made.scope, again: !made.created }))
        },
        () => undefined, // 실패는 register.error 로 화면에 보인다
      )
      .finally(() => {
        sending.current = false
      })
  }

  return (
    <details
      className="rounded-lg border bg-card px-4 py-2 text-sm"
      data-testid="path-box"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer text-muted-foreground">경로를 직접 적기</summary>
      <form onSubmit={startSurvey} className="space-y-3 pt-3 pb-2" noValidate>
        <div className="space-y-1">
          <label htmlFor={pathId} className="text-sm font-medium">
            위치
          </label>
          <div className="flex flex-wrap gap-2">
            <Input
              id={pathId}
              value={pathText}
              onChange={(event) => setPathText(event.target.value)}
              placeholder="예: D:\자료\운영문서"
              autoComplete="off"
              spellCheck={false}
              className="min-w-64 flex-1"
              data-testid="path-input"
            />
            <Button type="submit" disabled={path === '' || busy} data-testid="path-survey">
              {survey.isPending ? '살펴보기를 시작하는 중…' : '살펴보기'}
            </Button>
          </div>
          <Note>
            복사해 둔 위치를 붙여 넣으면 됩니다. 양끝의 따옴표는 지워서 보냅니다. 살펴보기는 읽기만 하고 아무것도 받지
            않습니다.
          </Note>
        </div>

        {blocked !== null && (
          <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
            <p>{blocked}</p>
            <p className="text-xs text-muted-foreground">이 PC에 연결된 드라이브 안의 폴더 위치를 넣어 주세요.</p>
          </div>
        )}
        {blocked === null && last === 'survey' && survey.error !== null && (
          <ErrorNote error={survey.error} place="register" typedPath={survey.sentPath ?? undefined}>
            <p className="text-xs text-muted-foreground">
              살펴보기는 폴더만 됩니다. 파일 하나는 아래의 '살펴보지 않고 바로 넣기'로 넣습니다.
            </p>
          </ErrorNote>
        )}

        <details className="rounded-lg border bg-card px-3 py-2">
          <summary className="cursor-pointer text-muted-foreground">살펴보지 않고 바로 넣기 · 파일 하나 넣기</summary>
          <div className="space-y-3 pt-3">
            <Note>
              위에 적은 위치를 가리지 않고 통째로 받는 길입니다. <strong>파일 하나</strong>의 위치를 적으면 그 파일만
              받습니다(zip 압축 파일은 안의 파일을 꺼내 자료로 만듭니다). 이미 넣은 폴더의 안쪽을 따로 넣으면 다른 수집
              경로로 등록되고 같은 파일이 한 번 더 들어옵니다.
            </Note>
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">종류</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {KIND_CHOICES.map((choice) => (
                  <label key={choice.value} className="flex items-center gap-1.5 text-sm">
                    <input
                      type="radio"
                      name="kind"
                      value={choice.value}
                      checked={kind === choice.value}
                      onChange={() => setKind(choice.value)}
                    />
                    {choice.label}
                  </label>
                ))}
              </div>
              <Note>알아서 고르기: 그 위치에 .git 이 있으면 저장소로, 아니면 보통 폴더로 봅니다.</Note>
            </fieldset>

            <div className="space-y-1">
              <label htmlFor={nameId} className="text-sm font-medium">
                이름(선택)
              </label>
              <Input
                id={nameId}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="비우면 폴더 이름"
                maxLength={200}
                autoComplete="off"
              />
              <Note>이미 등록된 위치에 이름을 적어 보내면 그 수집 경로의 이름이 바뀝니다.</Note>
            </div>

            {isDriveRoot(path) && (
              <Warning testId="drive-root-warning">
                드라이브 전체를 훑습니다. 오래 걸리고 도중에 멈출 수 없습니다. 필요한 폴더만 넣는 것을 권합니다.
              </Warning>
            )}
            {blocked === null && last === 'preview' && register.isError && (
              <ErrorNote error={register.error} place="register" typedPath={sentPath} />
            )}

            <Button
              type="button"
              variant="outline"
              disabled={path === '' || busy}
              onClick={startPreview}
              data-testid="path-preview"
            >
              {register.isPending ? '위치를 확인하는 중…' : '살펴보지 않고 바로 미리 보기'}
            </Button>
          </div>
        </details>
      </form>
    </details>
  )
}
