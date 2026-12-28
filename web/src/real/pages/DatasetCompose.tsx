import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatCount } from '@/lib/format'
import {
  EMPTY_RECIPE,
  useDataset,
  useDatasetOptions,
  useDatasetPreview,
  useSaveDataset,
  type DatasetOptionLine,
  type DatasetRecipe,
} from '../api/datasets'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../parts'
import { REAL_PATHS, datasetPath } from '../screens'

type PickKey = 'sourceIds' | 'groups' | 'exts' | 'categoryIds'
const EXT_SHOWN = 12

function Picks({
  title,
  hint,
  lines,
  picked,
  onToggle,
  limit,
}: {
  title: string
  hint: string
  lines: DatasetOptionLine[]
  picked: string[]
  onToggle: (key: string) => void
  limit?: number
}) {
  const [all, setAll] = useState(false)
  if (lines.length === 0) return null
  // 고른 값은 접혀 있어도 보이게 한다.
  const shown = limit === undefined || all ? lines : lines.filter((line, index) => index < limit || picked.includes(line.key))
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">{title}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {shown.map((line) => (
          <label key={line.key} className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={picked.includes(line.key)} onChange={() => onToggle(line.key)} />
            {line.label} <span className="text-xs text-muted-foreground">{formatCount(line.count)}</span>
          </label>
        ))}
        {limit !== undefined && lines.length > shown.length && (
          <button type="button" className="text-sm text-link hover:underline" onClick={() => setAll(true)}>
            더 보기({formatCount(lines.length - shown.length)})
          </button>
        )}
      </div>
      <Note>{hint}</Note>
    </fieldset>
  )
}

/**
 * 데이터세트 만들기·조건 고치기 — 조건을 고르면 몇 건이 잡히는지 바로 보인다(POST /api/v1/datasets/preview).
 * 아무것도 고르지 않으면 볼 수 있는 자료 전부다. 주소에 ?edit=<데이터세트 ID> 가 있으면 그 묶음을 고친다.
 */
export function DatasetCompose() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const editId = params.get('edit') ?? ''
  const editing = useDataset(editId)
  const options = useDatasetOptions()
  const save = useSaveDataset(editId === '' ? undefined : editId)

  const [recipe, setRecipe] = useState<DatasetRecipe>(EMPTY_RECIPE)
  const [name, setName] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [qApplied, setQApplied] = useState('')
  const nameId = useId()
  const noteId = useId()
  const qId = useId()

  // 고칠 묶음의 값을 한 번 채운다.
  const filled = useRef(false)
  useEffect(() => {
    if (filled.current || editing.data === undefined) return
    filled.current = true
    setRecipe(editing.data.recipe)
    setName(editing.data.name)
    setNote(editing.data.note)
    setQApplied(editing.data.recipe.q)
  }, [editing.data])

  // 글자를 치는 동안에는 묻지 않고, 멈추면 묻는다.
  useEffect(() => {
    const timer = setTimeout(() => setQApplied(recipe.q.trim()), 300)
    return () => clearTimeout(timer)
  }, [recipe.q])

  const preview = useDatasetPreview({ ...recipe, q: qApplied }, editId === '' || editing.data !== undefined)
  const sending = useRef(false)

  const title = editId === '' ? '새 데이터세트' : '데이터세트 조건 고치기'
  if (options.isPending || (editId !== '' && editing.isPending)) {
    return (
      <Page title={title} testId="real-dataset-compose">
        <Loading />
      </Page>
    )
  }
  if (options.isError || (editId !== '' && editing.isError)) {
    return (
      <Page title={title} testId="real-dataset-compose">
        <ErrorNote error={options.error ?? editing.error} />
      </Page>
    )
  }

  const data = options.data
  const toggle = (key: PickKey) => (value: string) =>
    setRecipe((now) => ({ ...now, [key]: now[key].includes(value) ? now[key].filter((one) => one !== value) : [...now[key], value] }))

  // 이름을 적지 않았으면 고른 것에서 이름을 지어 둔다(그대로 저장할 수 있게).
  const labelsOf = (lines: DatasetOptionLine[], keys: string[]) => lines.filter((line) => keys.includes(line.key)).map((line) => line.label)
  const suggested = [...labelsOf(data.categories, recipe.categoryIds), ...labelsOf(data.sources, recipe.sourceIds), ...labelsOf(data.groups, recipe.groups)]
    .slice(0, 2)
    .join(' · ')
  const finalName = (name ?? suggested).trim()

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (finalName === '' || save.isPending || sending.current) return
    sending.current = true
    void save
      .mutateAsync({ name: finalName, note: note.trim(), recipe: { ...recipe, q: recipe.q.trim() } })
      .then(
        (made) => void navigate(datasetPath(made.id)),
        () => undefined, // 실패는 save.error 로 보인다
      )
      .finally(() => {
        sending.current = false
      })
  }

  const readiness = preview.data?.readiness

  return (
    <Page title={title} testId="real-dataset-compose">
      {data.total === 0 ? (
        <Section title="먼저 자료를 넣어 주세요">
          <p className="text-sm">
            묶을 자료가 아직 없습니다. <TextLink to={REAL_PATHS.drop}>넣기</TextLink>
          </p>
        </Section>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <p className="text-sm">
            넣을 자료를 조건으로 고릅니다. <strong>아무것도 고르지 않으면 전부</strong>이고, 칸을 여러 개 고르면 모두에 맞는
            자료만 들어갑니다. 조건을 저장하므로, 나중에 자료를 더 받으면 맞는 것이 따라 들어옵니다.
          </p>

          <div className="space-y-4 rounded-lg border bg-card p-4">
            <Picks
              title="수집 경로"
              hint="자료를 받아 온 폴더·저장소입니다."
              lines={data.sources}
              picked={recipe.sourceIds}
              onToggle={toggle('sourceIds')}
            />
            <Picks
              title="카테고리"
              hint="분류해 둔 카테고리입니다. 아직 분류되지 않은 자료는 카테고리를 고르면 빠집니다."
              lines={data.categories}
              picked={recipe.categoryIds}
              onToggle={toggle('categoryIds')}
            />
            <Picks
              title="종류"
              hint="RAG 에는 글이 있는 종류(문서 · 표 · 발표 자료 · 소스코드)가 쓰입니다. 그림 · 영상 같은 것은 골라도 글이 없어 빠집니다."
              lines={data.groups}
              picked={recipe.groups}
              onToggle={toggle('groups')}
            />
            <Picks
              title="확장자"
              hint="종류보다 더 좁게 고를 때 씁니다."
              lines={data.exts}
              picked={recipe.exts}
              onToggle={toggle('exts')}
              limit={EXT_SHOWN}
            />
            <div className="space-y-1">
              <label htmlFor={qId} className="text-sm font-medium">
                이름·경로에 든 글자(선택)
              </label>
              <Input
                id={qId}
                value={recipe.q}
                onChange={(event) => setRecipe((now) => ({ ...now, q: event.target.value }))}
                placeholder="예: 규정 2026"
                maxLength={200}
                autoComplete="off"
              />
              <Note>파일 이름이나 폴더 이름에 이 글자가 든 자료만 넣습니다. 띄어 쓴 낱말은 모두 들어 있어야 합니다.</Note>
            </div>
          </div>

          <Section title="이 조건에 잡히는 자료" testId="compose-preview">
            {preview.isError ? (
              <ErrorNote error={preview.error} />
            ) : readiness === undefined ? (
              <Loading text="세는 중…" />
            ) : (
              <>
                <p className="text-sm" data-testid="compose-count">
                  자료 <strong>{formatCount(readiness.items)}건</strong> · 그 가운데 내보낼 글{' '}
                  <strong>{formatCount(readiness.usable)}건</strong> · 조각 {formatCount(readiness.chunkEstimate)}개쯤
                </p>
                <Note>{preview.data?.recipeText.join(' · ')}</Note>
                {readiness.verdict !== 'ready' && <p className="text-sm">{readiness.verdictText}</p>}
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  {preview.data?.sample.slice(0, 8).map((line) => (
                    <li key={line.id} className="break-all">
                      {line.sourceName}:/{line.path}
                      {line.state !== 'text' && ` — ${line.stateLabel}`}
                    </li>
                  ))}
                  {readiness.items > 8 && <li>… 그 밖에 {formatCount(readiness.items - 8)}건</li>}
                </ul>
              </>
            )}
          </Section>

          <div className="space-y-3 rounded-lg border bg-card p-4">
            <div className="space-y-1">
              <label htmlFor={nameId} className="text-sm font-medium">
                이름
              </label>
              <Input
                id={nameId}
                value={name ?? suggested}
                onChange={(event) => setName(event.target.value)}
                placeholder="예: 운영 규정 모음"
                maxLength={80}
                autoComplete="off"
              />
              {name === null && suggested !== '' && <Note>고른 것에서 이름을 지어 두었습니다. 바꿔도 됩니다.</Note>}
            </div>
            <div className="space-y-1">
              <label htmlFor={noteId} className="text-sm font-medium">
                한 줄 소개(선택)
              </label>
              <Input id={noteId} value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} autoComplete="off" />
            </div>
            {save.isError && <ErrorNote error={save.error} />}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={finalName === '' || save.isPending}>
                {save.isPending ? '저장하는 중…' : editId === '' ? '만들고 점검표 보기' : '저장'}
              </Button>
              <TextLink to={editId === '' ? REAL_PATHS.datasets : datasetPath(editId)}>그만두기</TextLink>
              {finalName === '' && <Note>이름을 적으면 만들 수 있습니다.</Note>}
            </div>
          </div>
        </form>
      )}
    </Page>
  )
}
