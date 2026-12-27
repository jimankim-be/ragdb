import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { ENTRIES_PAGE_SIZE, useEntries, type BundleLine, type SelectionBody } from '../../api/survey'
import { isSelectable } from '../../api/survey'
import { sizeText } from '../../lib/text'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { batchPath } from '../../screens'
import { dayText } from './text'

/** 펼친 무더기의 파일 목록(쪽 넘기기). 낱개로 골라 받거나 뺄 수 있다 */
export function BundleEntries({
  surveyId,
  bundle,
  leftOnly,
  busy,
  onSelect,
}: {
  surveyId: string
  bundle: BundleLine
  leftOnly: boolean
  busy: boolean
  onSelect: (body: SelectionBody) => void
}) {
  const [page, setPage] = useState(1)
  const entries = useEntries(surveyId, bundle.key, page, leftOnly ? 'left' : 'all')
  const selectable = isSelectable(bundle)
  // 받은 뒤에는 둔 것이 줄어 쪽 수도 줄어든다. 보고 있던 쪽이 끝을 넘으면 마지막 쪽으로 당긴다(빈 쪽이 보이지 않게).
  const known = entries.data
  const lastPage =
    known === undefined ? null : Math.max(1, Math.ceil(known.total / (known.pageSize > 0 ? known.pageSize : ENTRIES_PAGE_SIZE)))
  if (lastPage !== null && page > lastPage && !entries.isFetching) setPage(lastPage)

  if (entries.isPending) {
    return (
      <div className="py-2 pl-7" data-testid="bundle-entries">
        <Loading />
      </div>
    )
  }
  if (entries.isError) {
    return (
      <div className="py-2 pl-7" data-testid="bundle-entries">
        <ErrorNote error={entries.error} />
      </div>
    )
  }

  const data = entries.data
  const pages = Math.max(1, Math.ceil(data.total / (data.pageSize > 0 ? data.pageSize : ENTRIES_PAGE_SIZE)))

  return (
    <div className="space-y-2 py-2 pl-7" data-testid="bundle-entries">
      {data.rows.length === 0 ? (
        <Note>{leftOnly ? '이 무더기에는 둔 것이 없습니다.' : '줄이 없습니다.'}</Note>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="w-8 py-1 font-normal">
                  <span className="sr-only">받기</span>
                </th>
                <th className="py-1 font-normal">이름</th>
                <th className="py-1 font-normal">이 무더기에 든 까닭</th>
                <th className="py-1 font-normal">고친 날</th>
                <th className="py-1 text-right font-normal">크기</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.seq} className="border-b last:border-b-0" data-testid="entry-row" data-seq={row.seq}>
                  <td className="py-1 align-top">
                    {selectable && row.kind !== 'chunk' ? (
                      <input
                        type="checkbox"
                        aria-label={`${row.name} 받기`}
                        checked={row.handed || row.picked}
                        disabled={row.handed || busy}
                        onChange={() => onSelect({ entries: [{ seq: row.seq, picked: !row.picked }] })}
                        data-testid="entry-check"
                      />
                    ) : null}
                  </td>
                  <td className="py-1 align-top">
                    <span className="break-all">{row.name}</span>
                    {row.relPath !== row.name && row.relPath !== '' && (
                      <span className="block text-xs break-all text-muted-foreground">{row.relPath}</span>
                    )}
                    {row.handed && (
                      <span className="block text-xs text-muted-foreground">
                        받기로 넘겼습니다
                        {row.batchId !== null && (
                          <>
                            {' · '}
                            <TextLink to={batchPath(row.batchId)}>묶음 보기</TextLink>
                          </>
                        )}
                      </span>
                    )}
                    {!row.handed && row.overridden && (
                      <span className="block text-xs text-muted-foreground">
                        따로 골랐습니다 ·{' '}
                        <button
                          type="button"
                          className="underline underline-offset-4"
                          disabled={busy}
                          onClick={() => onSelect({ entries: [{ seq: row.seq, picked: null }] })}
                        >
                          무더기대로
                        </button>
                      </span>
                    )}
                  </td>
                  <td className="py-1 align-top text-muted-foreground">{row.why}</td>
                  <td className="py-1 align-top whitespace-nowrap text-muted-foreground">{dayText(row.modifiedAt)}</td>
                  <td className="py-1 text-right align-top whitespace-nowrap">
                    {row.sizeBytes === null ? '—' : sizeText(row.sizeBytes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={page <= 1 || entries.isFetching}
          onClick={() => setPage((value) => Math.max(1, value - 1))}
          data-testid="entries-prev"
        >
          앞 쪽
        </Button>
        <span data-testid="entries-page" data-value={data.page} data-pages={pages}>
          {formatCount(data.page)} / {formatCount(pages)}쪽 · 모두 {formatCount(data.total)}줄
        </span>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={page >= pages || entries.isFetching}
          onClick={() => setPage((value) => value + 1)}
          data-testid="entries-next"
        >
          다음 쪽
        </Button>
      </div>
    </div>
  )
}
