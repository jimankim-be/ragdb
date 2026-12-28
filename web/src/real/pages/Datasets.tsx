import { Link } from 'react-router'
import { buttonVariants } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { useDatasets, type DatasetSummary } from '../api/datasets'
import { formatWhen } from '../lib/text'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../parts'
import { REAL_PATHS, datasetPath } from '../screens'

const VERDICT_LABEL: Record<DatasetSummary['verdict'], string> = {
  ready: '내보낼 수 있음',
  'not-ready': '내보낼 글 없음',
  empty: '잡힌 자료 없음',
}

/**
 * 데이터세트 목록 — GET /api/v1/datasets.
 * 데이터세트는 자료를 고르는 조건에 이름을 붙인 묶음이다. 자료를 더 받으면 조건에 맞는 것이 따라 들어온다.
 */
export function Datasets() {
  const list = useDatasets()

  if (list.isPending) {
    return (
      <Page title="데이터세트" testId="real-datasets">
        <Loading />
      </Page>
    )
  }
  if (list.isError) {
    return (
      <Page title="데이터세트" testId="real-datasets">
        <ErrorNote error={list.error} />
      </Page>
    )
  }

  const { datasets, totalItems } = list.data
  return (
    <Page title="데이터세트" testId="real-datasets">
      <p className="text-sm">
        RAG 에 쓸 자료를 골라 <strong>이름 붙인 묶음</strong>으로 만듭니다. 묶음마다 RAG 로 만들 수 있는 상태인지 점검하고,
        조각으로 나눠 jsonl 파일로 내보냅니다.
      </p>

      {totalItems === 0 ? (
        <Section title="먼저 자료를 넣어 주세요" testId="datasets-no-items">
          <p className="text-sm">
            묶을 자료가 아직 없습니다. <TextLink to={REAL_PATHS.drop}>넣기</TextLink>에서 폴더를 넣으면 여기서 묶을
            수 있습니다.
          </p>
        </Section>
      ) : (
        <>
          <Link to={REAL_PATHS.datasetCompose} className={buttonVariants()} data-testid="dataset-new">
            새 데이터세트
          </Link>
          {datasets.length === 0 ? (
            <Note>아직 만든 데이터세트가 없습니다. 볼 수 있는 자료는 {formatCount(totalItems)}건입니다.</Note>
          ) : (
            <ul className="space-y-3">
              {datasets.map((dataset) => (
                <li key={dataset.id} className="space-y-1 rounded-lg border bg-card p-4" data-testid="dataset-card">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <TextLink to={datasetPath(dataset.id)} className="text-base">
                      {dataset.name}
                    </TextLink>
                    <span className="text-xs text-muted-foreground" data-verdict={dataset.verdict}>
                      {VERDICT_LABEL[dataset.verdict]}
                    </span>
                  </div>
                  {dataset.note !== '' && <p className="text-sm">{dataset.note}</p>}
                  <p className="text-sm">
                    자료 {formatCount(dataset.items)}건 · 내보낼 글 {formatCount(dataset.usable)}건
                  </p>
                  <Note>{dataset.recipeText.join(' · ')}</Note>
                  <Note>
                    {dataset.lastExport === null
                      ? '아직 내보내지 않았습니다.'
                      : `마지막으로 내보낸 때 ${formatWhen(dataset.lastExport.at)} — 조각 ${formatCount(dataset.lastExport.numbers.chunks ?? 0)}개`}
                  </Note>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Page>
  )
}
