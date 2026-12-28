import { useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { useDirs } from '../../api/survey'
import { ErrorNote, Loading, Note } from '../../parts'
import { useSurveyStarter } from './start'
import { DIR_MARK_LABEL } from './text'

/**
 * 다른 곳 고르기 — 화면 안의 폴더 탐색기. 서버가 폴더 이름만 한 층씩 알려 준다(파일 이름·개수·내용은 오지 않는다).
 * 드라이브 목록 → 폴더 → 하위 폴더로 내려가서 [이 폴더 살펴보기].
 */
export function FolderBrowser({ onClose }: { onClose: () => void }) {
  const [path, setPath] = useState<string | null>(null)
  const dirs = useDirs(path, true)
  const survey = useSurveyStarter()
  const data = dirs.data
  // 다른 층을 불러오는 동안에는 앞의 층이 보인다 — 그동안 [살펴보기]가 앞의 폴더로 나가지 않게 잠근다.
  const loadingOther = dirs.isFetching && (data?.path ?? null) !== path
  const shown = data?.path ?? null

  return (
    <section
      className="space-y-3 rounded-lg border bg-card p-4"
      role="region"
      aria-label="폴더 고르기"
      data-testid="browse-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[0.9375rem] font-bold">다른 곳 고르기</h2>
        <Button type="button" variant="ghost" size="sm" onClick={onClose} data-testid="browse-close">
          닫기
        </Button>
      </div>

      {data !== undefined && (
        <nav aria-label="지금 위치" className="flex flex-wrap items-center gap-1 text-sm">
          {data.crumbs.map((crumb, index) => (
            <span key={`${index}-${crumb.label}`} className="flex items-center gap-1">
              {index > 0 && <span aria-hidden="true">›</span>}
              <button
                type="button"
                className="rounded px-1 font-medium text-link underline underline-offset-3 hover:decoration-2"
                onClick={() => setPath(crumb.path)}
                data-testid="browse-crumb"
              >
                {crumb.label}
              </button>
            </span>
          ))}
        </nav>
      )}

      <div className="grid gap-4 md:grid-cols-[12rem_1fr]">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-muted-foreground">빠른 위치</p>
          <ul className="space-y-0.5 text-sm">
            <li>
              <button type="button" className="rounded px-1 hover:bg-muted" onClick={() => setPath(null)}>
                이 PC
              </button>
            </li>
            {(data?.quick ?? []).map((quick) => (
              <li key={quick.path}>
                <button
                  type="button"
                  className="rounded px-1 text-left hover:bg-muted"
                  title={quick.path}
                  onClick={() => setPath(quick.path)}
                  data-testid="browse-quick"
                >
                  {quick.label}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-2">
          {dirs.isError ? (
            <div data-testid="browse-error" className="space-y-2">
              <ErrorNote error={dirs.error} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => (path === null ? void dirs.refetch() : setPath(null))}
              >
                {path === null ? '다시 불러오기' : '처음(이 PC)으로'}
              </Button>
            </div>
          ) : data === undefined ? (
            <Loading />
          ) : data.dirs.length === 0 ? (
            <Note>이 안에는 폴더가 없습니다.</Note>
          ) : (
            <ul className={cn('max-h-80 overflow-y-auto rounded-lg border bg-card text-sm', loadingOther && 'opacity-60')}>
              {data.dirs.map((dir) => (
                <li key={dir.path} className="border-b last:border-b-0">
                  <button
                    type="button"
                    disabled={!dir.enterable}
                    onClick={() => setPath(dir.path)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-muted disabled:text-muted-foreground disabled:hover:bg-transparent"
                    data-testid="browse-dir"
                    data-name={dir.name}
                  >
                    <span className="break-all">{dir.name}</span>
                    <span className="flex shrink-0 gap-1">
                      {dir.marks.map((mark) => (
                        <span key={mark} className="rounded border px-1 text-[0.7rem] text-muted-foreground">
                          {DIR_MARK_LABEL[mark]}
                        </span>
                      ))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {data?.truncated === true && <Note>폴더가 많아 앞의 2,000개만 보입니다.</Note>}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <p className="text-sm break-all" data-testid="browse-current">
          {shown === null ? '이 PC — 드라이브나 폴더를 골라 주세요' : shown}
        </p>
        <Button
          type="button"
          disabled={data === undefined || !data.canSurvey || shown === null || loadingOther || survey.isPending || dirs.isError}
          onClick={() => {
            if (shown !== null) survey.go(shown)
          }}
          data-testid="browse-survey"
        >
          {survey.isPending ? '살펴보기를 시작하는 중…' : '이 폴더 살펴보기'}
        </Button>
      </div>
      {data !== undefined && shown !== null && !data.canSurvey && (
        <Note>드라이브 전체는 살펴보지 않습니다. 그 안의 폴더를 골라 주세요.</Note>
      )}
      {survey.error !== null && (
        <div data-testid="browse-error">
          <ErrorNote error={survey.error} />
        </div>
      )}
      <Note>폴더의 이름만 보입니다. 파일은 보이지 않고, 고르기 전에는 아무것도 읽지 않습니다.</Note>
    </section>
  )
}
