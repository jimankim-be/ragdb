import { formatCount } from '@/lib/format'
import { GRADE_LABEL, useLineage, type ItemLineage, type LineageDerivation } from '../api/library'
import { formatWhen, sizeText, sourceKindLabel, storageLabel } from '../lib/text'
import { Loading, Note, Section, TextLink } from '../parts'
import { batchPath, itemPath } from '../screens'
import { ChainCard } from './Duplicates'

const QUALITY_LABEL: Record<string, string> = { good: '좋음', fair: '보통', poor: '나쁨' }

function signed(bytes: number): string {
  if (bytes === 0) return '크기 같음'
  return bytes > 0 ? `${sizeText(bytes)} 늘어남` : `${sizeText(-bytes)} 줄어듦`
}

/** 결과물 한 줄: "읽어 낸 글 — docx 1 처리기 · LLM 없이 됨 · 12월 25일 10:02 · 만들어짐" */
function DerivationLine({ derivation }: { derivation: LineageDerivation }) {
  const details: string[] = []
  if (derivation.chars !== null && derivation.kind === 'text') details.push(`${formatCount(derivation.chars)}자`)
  if (derivation.pages !== null) details.push(`${formatCount(derivation.pages)}쪽`)
  if (derivation.quality !== null) details.push(`읽기 품질 ${QUALITY_LABEL[derivation.quality] ?? derivation.quality}`)
  if (derivation.method === 'metadata-only') details.push('파일 정보만')
  return (
    <li className="space-y-0.5">
      <p>
        <span className="font-medium">{derivation.kindLabel}</span> — 처리기 {derivation.processor}{' '}
        {derivation.processorVersion} · {GRADE_LABEL[derivation.grade]} · {formatWhen(derivation.updatedAt)} ·{' '}
        {derivation.statusLabel}
        {details.length > 0 && ` · ${details.join(' · ')}`}
      </p>
      {derivation.failureDetail !== null && derivation.failureDetail !== '' && (
        <p className="break-all text-xs text-muted-foreground">까닭: {derivation.failureDetail}</p>
      )}
      {derivation.outputPath !== null && (
        <p className="break-all text-xs text-muted-foreground">결과 파일(데이터 폴더 안): {derivation.outputPath}</p>
      )}
    </li>
  )
}

function Body({ lineage }: { lineage: ItemLineage }) {
  const { origin, revisions, batches, sameContent, chain } = lineage
  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-1" data-testid="lineage-origin">
        <h3 className="text-xs font-semibold text-muted-foreground">어디에서 왔나</h3>
        <p className="break-all">
          {sourceKindLabel(origin.sourceKind)} <span className="font-medium">{origin.sourceName}</span>
          {origin.rootPath !== null && ` (${origin.rootPath})`} 의 {origin.path}
        </p>
        {origin.repo !== null && (
          <p>
            git 저장소 {origin.repo.name}
            {origin.repo.branch !== null && ` · 가지 ${origin.repo.branch}`}
          </p>
        )}
        <p>
          처음 받은 때 {formatWhen(origin.receivedAt)} ·{' '}
          <TextLink to={batchPath(origin.firstBatchId)}>
            {origin.firstBatchNo === null ? '처음 들여온 묶음' : `묶음 #${origin.firstBatchNo}`}
          </TextLink>
        </p>
        {origin.vanishedAt !== null && (
          <p data-testid="lineage-vanished">
            {formatWhen(origin.vanishedAt)}에 훑었을 때 원본 자리에 없었습니다. 보관해 둔 것은 그대로 있습니다.
          </p>
        )}
      </div>

      <div className="space-y-2" data-testid="lineage-revisions">
        <h3 className="text-xs font-semibold text-muted-foreground">
          판의 이력 {formatCount(revisions.length)}개 — 내용이 바뀔 때마다 판이 하나씩 생깁니다
        </h3>
        <ol className="space-y-3">
          {revisions.map((revision) => (
            <li key={revision.revisionId} className="space-y-1 rounded-lg border bg-card p-3" data-testid="lineage-revision">
              <p>
                <span className="font-medium">{revision.seq}번째 판</span>
                {revision.current && <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-xs">지금 판</span>}
                <span className="text-muted-foreground">
                  {' '}
                  — {sizeText(revision.sizeBytes)}
                  {revision.sizeDelta !== null && `(${signed(revision.sizeDelta)})`}
                  {revision.modifiedAt !== null && ` · 고친 날 ${revision.modifiedAt}`} · 본 때{' '}
                  {formatWhen(revision.seenAt)} · {storageLabel(revision.storage)}
                </span>{' '}
                <TextLink to={batchPath(revision.batchId)}>
                  {revision.batchNo === null ? '들여온 묶음' : `묶음 #${revision.batchNo}`}
                </TextLink>
              </p>
              <p className="text-xs text-muted-foreground">
                내용 해시 {revision.hash}
                {revision.gitCommit !== null && ` · 커밋 ${revision.gitCommit.slice(0, 10)}`}
                {!revision.recoverable && ' · 원본을 다시 꺼낼 수 없음'}
              </p>
              {revision.derivations.length === 0 ? (
                <p className="text-xs text-muted-foreground">이 판에서 만든 것이 아직 없습니다.</p>
              ) : (
                <ul className="space-y-1 border-l-2 pl-3">
                  {revision.derivations.map((derivation) => (
                    <DerivationLine
                      key={`${derivation.kind}:${derivation.processor}:${derivation.processorVersion}:${derivation.createdAt}`}
                      derivation={derivation}
                    />
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </div>

      <div className="space-y-1" data-testid="lineage-batches">
        <h3 className="text-xs font-semibold text-muted-foreground">어느 묶음에서 들어왔나</h3>
        <ul className="space-y-0.5">
          {batches.map((line) => (
            <li key={line.batchId}>
              <TextLink to={batchPath(line.batchId)}>묶음 #{line.batchNo}</TextLink> {line.label} ·{' '}
              {formatWhen(line.startedAt)} · {line.outcomeLabel}
              {line.reasonLabel !== null && `(${line.reasonLabel})`}
            </li>
          ))}
        </ul>
      </div>

      {sameContent.length > 0 && (
        <div className="space-y-1" data-testid="lineage-same">
          <h3 className="text-xs font-semibold text-muted-foreground">
            같은 내용이 있는 다른 자리 {formatCount(sameContent.length)}곳
          </h3>
          <ul className="space-y-0.5">
            {sameContent.map((place) => (
              <li key={place.itemId}>
                <TextLink to={itemPath(place.itemId)} className="break-all">
                  {place.sourceName} › {place.path}
                </TextLink>
              </li>
            ))}
          </ul>
        </div>
      )}

      {chain !== null && (
        <div className="space-y-1" data-testid="lineage-chain">
          <h3 className="text-xs font-semibold text-muted-foreground">이름이 비슷한 다른 판(추정)</h3>
          <ul>
            <ChainCard chain={chain} currentItemId={lineage.itemId} />
          </ul>
        </div>
      )}
    </div>
  )
}

/**
 * 자료 상세의 계보 칸 — GET /api/v1/library/items/:id/lineage.
 * "이 글은 어느 원본에서 어느 처리기로 언제 만들어졌나", 판의 이력, 어느 묶음에서 들어왔나.
 * 불러오지 못해도 상세의 다른 칸은 그대로 보이게, 이 칸 안에서만 알린다.
 */
export function LineageSection({ itemId }: { itemId: string }) {
  const lineage = useLineage(itemId)
  return (
    <Section title="계보 — 어디에서 와서 무엇으로 만들어졌나" testId="item-lineage">
      {lineage.isPending ? (
        <Loading />
      ) : lineage.isError ? (
        <Note>계보를 불러오지 못했습니다. 잠시 뒤 이 화면을 다시 열어 주세요.</Note>
      ) : (
        <Body lineage={lineage.data} />
      )}
    </Section>
  )
}
