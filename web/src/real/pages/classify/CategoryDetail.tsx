import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import {
  useAssign,
  useCategoryItems,
  useClassifyOverview,
  useConfirm,
  useCreateCategory,
  useMergeCategory,
  useProjectItems,
  useProjects,
  useRemoveCategory,
  useUpdateCategory,
  useWordRule,
  type ClassifyCategory,
  type ClassifyItemRow,
  type WordRuleResponse,
} from '../../api/classify'
import { useNearCategories, type NearCategory } from '../../api/embedding-more'
import { realErrorText } from '../../api/errors'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../../parts'
import { categoryPath, itemPath, REAL_PATHS } from '../../screens'
import { SlowLoading } from '../embedding/SlowLoading'
import { LlmPolish } from './LlmPolish'
import { CategoryPicker, Chip } from './ui'
import { alikeOf, buttonClass, linkButtonClass, placesOf, smallButtonClass, whyText } from './ui-helpers'

const PAGE_STEP = 100
const PAGE_MAX = 500
const UNPLACED = 'unplaced'

const inputClass = 'h-8 rounded-md border bg-background px-2 text-sm'

/** 이름 바꾸기 · 합치기 · 없애기 · 낱말 규칙 · 다른 프로젝트에 잇기 */
function CategoryTools({ category, others }: { category: ClassifyCategory; others: ClassifyCategory[] }) {
  const navigate = useNavigate()
  const update = useUpdateCategory()
  const merge = useMergeCategory()
  const remove = useRemoveCategory()
  const wordRule = useWordRule()
  const projects = useProjects()
  const link = useProjectItems()
  const [name, setName] = useState(category.name)
  const [into, setInto] = useState('')
  const [askRemove, setAskRemove] = useState(false)
  const [word, setWord] = useState('')
  const [preview, setPreview] = useState<(WordRuleResponse & { word: string }) | null>(null)
  const [projectId, setProjectId] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const busy = update.isPending || merge.isPending || remove.isPending || wordRule.isPending || link.isPending
  const error = update.error ?? merge.error ?? remove.error ?? wordRule.error ?? link.error
  const otherProjects = (projects.data?.projects ?? []).filter((row) => row.id !== projects.data?.currentId)

  return (
    <Section title="이 카테고리 고치기" testId="category-tools">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          const text = name.trim()
          if (text === '' || text === category.name) return
          update.mutate({ id: category.id, name: text }, { onSuccess: () => setNotice(`이름을 '${text}'(으)로 바꿨습니다.`) })
        }}
      >
        <input aria-label="카테고리 이름" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} className={`${inputClass} w-56`} />
        <button type="submit" className={buttonClass()} disabled={busy || name.trim() === '' || name.trim() === category.name}>
          이름 바꾸기
        </button>
        {category.stage === 'candidate' && (
          <button type="button" className={buttonClass()} disabled={busy} onClick={() => update.mutate({ id: category.id, confirm: true })}>
            후보를 카테고리로 두기
          </button>
        )}
      </form>

      {others.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="합칠 카테고리" value={into} onChange={(event) => setInto(event.target.value)} className={inputClass}>
            <option value="">다른 카테고리 고르기</option>
            {others.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} ({row.count})
              </option>
            ))}
          </select>
          <button
            type="button"
            className={buttonClass()}
            disabled={busy || into === ''}
            onClick={() => merge.mutate({ id: category.id, into }, { onSuccess: (merged) => void navigate(categoryPath(merged.id)) })}
          >
            거기에 합치기
          </button>
          <Note>자료와 이름이 고른 카테고리로 넘어갑니다. 이 이름의 폴더에서 새로 오는 자료도 그쪽으로 갑니다.</Note>
        </div>
      )}

      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          const text = word.trim()
          if (text.length < 2) return
          // 규칙을 만들기 전에 그 규칙에 걸리는 자료를 먼저 본다.
          wordRule.mutate(
            { categoryId: category.id, word: text, dryRun: true },
            { onSuccess: (result) => setPreview({ ...result, word: text }) },
          )
        }}
      >
        <input
          aria-label="규칙의 낱말"
          placeholder="이름이나 폴더에 이 낱말이 있으면 여기로"
          value={word}
          maxLength={40}
          onChange={(event) => {
            setWord(event.target.value)
            setPreview(null)
          }}
          className={`${inputClass} w-72`}
        />
        <button type="submit" className={buttonClass()} disabled={busy || word.trim().length < 2}>
          걸리는 자료 보기
        </button>
      </form>
      {preview !== null && (
        <div className="space-y-1 rounded-md border bg-card p-3 text-sm" data-testid="word-rule-preview">
          <p>
            이름이나 폴더에 '{preview.word}'가 있는 자료 {preview.matched}개
          </p>
          <ul className="text-xs text-muted-foreground">
            {preview.samples.map((sample) => (
              <li key={sample.itemId} className="break-all">
                {sample.path}
              </li>
            ))}
          </ul>
          <button
            type="button"
            className={buttonClass(true)}
            disabled={busy || preview.matched === 0}
            onClick={() =>
              wordRule.mutate(
                { categoryId: category.id, word: preview.word, dryRun: false },
                {
                  onSuccess: () => {
                    setNotice(`규칙을 만들었습니다: '${preview.word}'가 있으면 '${category.name}'`)
                    setPreview(null)
                    setWord('')
                  },
                },
              )
            }
          >
            이대로 규칙 만들기
          </button>
        </div>
      )}

      {otherProjects.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="이을 프로젝트" value={projectId} onChange={(event) => setProjectId(event.target.value)} className={inputClass}>
            <option value="">다른 프로젝트 고르기</option>
            {otherProjects.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={buttonClass()}
            disabled={busy || projectId === ''}
            onClick={() =>
              link.mutate(
                { projectId, action: 'link', categoryId: category.id },
                { onSuccess: (result) => setNotice(`자료 ${result.changed}개를 그 프로젝트에도 이었습니다. 자료는 한 번만 보관합니다.`) },
              )
            }
          >
            이 카테고리의 자료를 그 프로젝트에도 잇기
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {askRemove ? (
          <>
            <span className="text-sm">이 카테고리를 없앨까요? 자료는 지워지지 않고 자리만 잃습니다.</span>
            <button
              type="button"
              className={buttonClass(true)}
              disabled={busy}
              onClick={() => remove.mutate(category.id, { onSuccess: () => void navigate(REAL_PATHS.categories) })}
            >
              없애기
            </button>
            <button type="button" className={buttonClass()} onClick={() => setAskRemove(false)}>
              그만두기
            </button>
          </>
        ) : (
          <button type="button" className={linkButtonClass} onClick={() => setAskRemove(true)}>
            이 카테고리 없애기
          </button>
        )}
      </div>

      {notice !== null && (
        <p className="text-sm" role="status" data-testid="category-notice">
          {notice}
        </p>
      )}
      {error !== null && <ErrorNote error={error} />}
    </Section>
  )
}

/** 카테고리 하나의 자료(또는 아직 자리 없는 자료)와 붙인 까닭. 고쳐 붙이기는 끌지 않고 고른다 */
export function CategoryDetail() {
  const { categoryId = '' } = useParams()
  const isUnplaced = categoryId === UNPLACED
  const [limit, setLimit] = useState(PAGE_STEP)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  /** '…에 둘 만한 것'으로 골랐으면 그 자리 */
  const [aim, setAim] = useState<{ id: string; name: string } | null>(null)
  const [picking, setPicking] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const overview = useClassifyOverview()
  const list = useCategoryItems(categoryId, limit)
  // 가까운 자료로 짐작한 자리. 늦거나 안 되어도 목록은 그대로 쓴다
  const near = useNearCategories(isUnplaced && (list.data?.total ?? 0) > 0)
  const assign = useAssign()
  const confirm = useConfirm()
  const create = useCreateCategory()
  const busy = assign.isPending || confirm.isPending || create.isPending
  const categories = overview.data?.categories ?? []
  const title = isUnplaced ? '아직 자리 없음' : (list.data?.category?.name ?? '카테고리')

  if (list.isPending) {
    return (
      <Page title={title} testId="real-category">
        <Loading />
      </Page>
    )
  }
  if (list.isError) {
    return (
      <Page title={title} testId="real-category">
        <ErrorNote error={list.error}>
          <TextLink to={REAL_PATHS.categories}>카테고리로 돌아가기</TextLink>
        </ErrorNote>
      </Page>
    )
  }

  const { rows, total, category } = list.data
  const pickAll = (itemIds: string[], to: { id: string; name: string } | null = null) => {
    setPicked(new Set(itemIds))
    setAim(to)
  }
  const toggle = (itemId: string) => {
    if (picked.size === 0 || (picked.size === 1 && picked.has(itemId))) setAim(null)
    setPicked((before) => {
      const next = new Set(before)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }
  const guesses = new Map<string, NearCategory>((isUnplaced ? (near.data?.items ?? []) : []).map((one) => [one.itemId, one]))
  const alike = alikeOf(rows, guesses)
  const allPicked = rows.length > 0 && rows.every((row) => picked.has(row.itemId))

  /** 고른 자료를 다른 카테고리에 둔다. 카테고리 화면에서 옮기면 지금 카테고리에서는 뗀다 */
  const moveTo = (target: ClassifyCategory | { id: string; name: string }, itemIds: string[]) => {
    if (itemIds.length === 0) return
    setNotice(null)
    assign.mutate(
      { itemIds, add: [target.id], ...(category === null ? {} : { remove: [category.id] }) },
      {
        onSuccess: () => {
          pickAll([])
          setPicking(false)
          setNotice(`${itemIds.length}개를 '${target.name}'에 두었습니다.`)
        },
      },
    )
  }

  const takeOut = (itemIds: string[]) => {
    if (category === null || itemIds.length === 0) return
    setNotice(null)
    assign.mutate(
      { itemIds, remove: [category.id] },
      {
        onSuccess: () => {
          pickAll([])
          setNotice(`${itemIds.length}개를 '${category.name}'에서 뺐습니다. 자료는 그대로 있습니다.`)
        },
      },
    )
  }

  const rowWhy = (row: ClassifyItemRow): string => {
    if (row.byMe && row.origin === 'manual') return '내가 붙임'
    const why = whyText(row.evidence)
    return row.byMe && row.origin !== 'answer' ? `${why} · 내가 확인함` : why
  }

  return (
    <Page title={title} testId="real-category">
      <p className="text-sm">
        <TextLink to={REAL_PATHS.categories}>카테고리</TextLink> ›{' '}
        {isUnplaced ? `어느 카테고리에도 닿지 않은 자료 ${total}개` : `이 프로젝트의 자료 ${total}개`}
        {category !== null && category.assumed > 0 && ` · 확인할 것 ${category.assumed}개`}
      </p>
      {category?.basis != null && <Note>{category.basis}</Note>}
      {category !== null && <LlmPolish category={category} />}

      <Section title="자료" testId="category-items">
        {rows.length === 0 ? (
          <Note>{isUnplaced ? '자리를 찾지 못한 자료가 없습니다.' : '이 프로젝트에는 이 카테고리의 자료가 없습니다.'}</Note>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={allPicked}
                  onChange={() => pickAll(allPicked ? [] : rows.map((row) => row.itemId))}
                />
                보이는 것 모두 고르기
              </label>
              {aim !== null && (
                <button type="button" className={buttonClass(true)} disabled={busy} onClick={() => moveTo(aim, [...picked])}>
                  고른 {picked.size}개를 '{aim.name}'에 두기
                </button>
              )}
              <button type="button" className={buttonClass(aim === null)} disabled={busy || picked.size === 0} onClick={() => setPicking(true)}>
                고른 {picked.size}개를 {isUnplaced ? '카테고리에 두기' : '다른 카테고리로'}
              </button>
              {!isUnplaced && (
                <button type="button" className={buttonClass()} disabled={busy || picked.size === 0} onClick={() => takeOut([...picked])}>
                  여기서 빼기
                </button>
              )}
            </div>
            {isUnplaced && near.isLoading && <SlowLoading text="비슷한 자료가 있는 곳을 찾는 중…" />}
            {isUnplaced && near.isError && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="near-categories-failed">
                <p role="status">비슷한 자료가 있는 곳을 찾지 못했습니다. {realErrorText(near.error)}</p>
                <button type="button" className={linkButtonClass} disabled={near.isFetching} onClick={() => void near.refetch()}>
                  다시 찾기
                </button>
              </div>
            )}
            {alike.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="near-categories">
                {alike.map((one) => (
                  <button key={one.categoryId} type="button" className={smallButtonClass} disabled={busy} onClick={() => pickAll(one.itemIds, { id: one.categoryId, name: one.name })}>
                    '{one.name}'에 둘 만한 것 {one.itemIds.length}개{picked.size === 0 ? '' : '로 바꿔'} 고르기
                  </button>
                ))}
              </div>
            )}
            {picking && (
              <CategoryPicker
                categories={categories}
                {...(category === null ? {} : { exclude: category.id })}
                busy={busy}
                onPick={(target) => moveTo(target, [...picked])}
                onCreate={(name) => create.mutate({ name }, { onSuccess: (made) => moveTo(made, [...picked]) })}
                onClose={() => setPicking(false)}
              />
            )}
            <ul className="divide-y rounded-lg border bg-card">
              {rows.map((row) => (
                <li key={row.itemId} className="flex items-start gap-2 px-3 py-2" data-testid={`category-item-${row.itemId}`}>
                  <input
                    type="checkbox"
                    className="mt-1"
                    aria-label={`${row.fileName} 고르기`}
                    checked={picked.has(row.itemId)}
                    onChange={() => toggle(row.itemId)}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <TextLink to={itemPath(row.itemId)} className="break-all text-sm">
                        {row.fileName}
                      </TextLink>
                      {row.confidence === 'assumed' && <Chip tone="assumed">가정</Chip>}
                    </div>
                    <p className="break-all text-xs text-muted-foreground">
                      {row.sourceName} / {row.path}
                    </p>
                    {!isUnplaced && <p className="text-xs">왜 여기인가요? {rowWhy(row)}</p>}
                    {isUnplaced && placesOf(row, guesses.get(row.itemId)).length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        가까운 곳:
                        {placesOf(row, guesses.get(row.itemId)).map((place) => (
                          <span key={place.categoryId} className="inline-flex flex-wrap items-baseline gap-x-1">
                            <button
                              type="button"
                              className={smallButtonClass}
                              disabled={busy}
                              onClick={() => moveTo({ id: place.categoryId ?? '', name: place.name }, [row.itemId])}
                            >
                              {place.name}에 두기
                            </button>
                            {place.why !== null && <span className="break-all text-muted-foreground">({place.why})</span>}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  {row.confidence === 'assumed' && category !== null && (
                    <div className="flex shrink-0 gap-1.5">
                      <button
                        type="button"
                        className={buttonClass()}
                        disabled={busy}
                        onClick={() => confirm.mutate({ itemIds: [row.itemId], categoryId: category.id, verdict: 'yes' })}
                      >
                        맞음
                      </button>
                      <button
                        type="button"
                        className={buttonClass()}
                        disabled={busy}
                        onClick={() => confirm.mutate({ itemIds: [row.itemId], categoryId: category.id, verdict: 'no' })}
                      >
                        아님
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {category !== null && category.assumed > 1 && (
              <button
                type="button"
                className={buttonClass()}
                disabled={busy}
                onClick={() =>
                  confirm.mutate({
                    itemIds: rows.filter((row) => row.confidence === 'assumed').map((row) => row.itemId),
                    categoryId: category.id,
                    verdict: 'yes',
                  })
                }
              >
                보이는 가정을 모두 맞음으로
              </button>
            )}
            {rows.length < total && limit < PAGE_MAX && (
              <button type="button" className={buttonClass()} onClick={() => setLimit((value) => Math.min(PAGE_MAX, value + PAGE_STEP))}>
                더 보기 ({rows.length} / {total})
              </button>
            )}
          </>
        )}
        {notice !== null && (
          <p className="text-sm" role="status" data-testid="category-items-notice">
            {notice}
          </p>
        )}
        {(assign.isError || confirm.isError || create.isError) && <ErrorNote error={assign.error ?? confirm.error ?? create.error} />}
      </Section>
      {category !== null && category.kind === 'topic' && (
        <CategoryTools key={category.id} category={category} others={categories.filter((row) => row.kind === 'topic' && row.id !== category.id)} />
      )}
    </Page>
  )
}
