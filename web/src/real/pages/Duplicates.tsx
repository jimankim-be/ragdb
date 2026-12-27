import { useSearchParams } from 'react-router'
import { cn } from 'cn'
import { formatCount } from '@/lib/format'
import { useLibraryDuplicates, type Confidence, type IdenticalGroup, type VersionChainGuess } from '../api/library'
import { sizeText } from '../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink } from '../parts'
import { NearDuplicatesTab } from './embedding/NearDuplicates'
import { REAL_PATHS, itemPath, itemsPath } from '../screens'

const CONFIDENCE_LABEL: Record<Confidence, string> = { high: '확신 높음', medium: '확신 보통', low: '확신 낮음' }
const DECIDED_LABEL: Record<VersionChainGuess['decidedBy'], string> = {
  rule: '이름 규칙으로 추정',
  llm: 'LLM 이 판정',
  person: '사람이 정함',
}

/**
 * 중복·버전 묶음 — GET /api/v1/library/duplicates.
 * 탭 셋: 내용이 완전히 같은 자료(어디 어디에 있는지), 이름이 비슷한 판(버전 묶음 추정), 거의 같은 문서(글의 겹침과 뜻).
 * 보기만 한다 — 원본을 지우거나 고치는 단추는 없다.
 */
export function Duplicates() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'versions' ? 'versions' : params.get('tab') === 'near' ? 'near' : 'identical'
  const duplicates = useLibraryDuplicates()

  if (duplicates.isPending) {
    return (
      <Page title="중복·버전" testId="real-duplicates">
        <Loading />
      </Page>
    )
  }
  if (duplicates.isError) {
    return (
      <Page title="중복·버전" testId="real-duplicates">
        <ErrorNote error={duplicates.error} />
      </Page>
    )
  }

  const { identical, chains, limit } = duplicates.data
  const tabs = [
    { key: 'identical', label: `같은 내용 ${formatCount(identical.totalGroups)}묶음` },
    { key: 'versions', label: `버전 묶음 ${formatCount(chains.totalGroups)}개` },
    { key: 'near', label: '거의 같은 문서' },
  ] as const

  return (
    <Page title="중복·버전" testId="real-duplicates">
      <div className="flex gap-1 border-b" role="tablist" aria-label="묶음의 종류">
        {tabs.map((one) => (
          <button
            key={one.key}
            type="button"
            role="tab"
            aria-selected={tab === one.key}
            onClick={() => setParams(one.key === 'identical' ? {} : { tab: one.key })}
            className={cn(
              '-mb-px border-b-2 px-3 py-2 text-sm',
              tab === one.key ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {one.label}
          </button>
        ))}
      </div>

      {tab === 'near' ? (
        <NearDuplicatesTab />
      ) : tab === 'identical' ? (
        <div className="space-y-3" data-testid="dup-identical">
          {identical.totalGroups === 0 ? (
            <p className="text-sm">내용이 완전히 같은 자료가 없습니다.</p>
          ) : (
            <>
              <p className="text-sm" data-testid="dup-identical-summary">
                내용이 완전히 같은 자료가 {formatCount(identical.totalGroups)}묶음, {formatCount(identical.totalItems)}건
                있습니다. 한 벌씩만 남기면 원본 쪽에서 {sizeText(identical.extraBytes)}가 줄어듭니다.
              </p>
              <Note>
                내용(해시)이 글자 하나까지 같은 것만 묶습니다. 보관소는 같은 내용을 한 번만 두므로 보관소 용량은 이미 한
                벌입니다. 여기서는 보기만 하고, 원본 파일은 건드리지 않습니다. 줄일 수 있는 용량이 큰 묶음부터 보입니다.
              </Note>
              <ul className="space-y-3">
                {identical.groups.map((group) => (
                  <IdenticalCard key={group.id} group={group} />
                ))}
              </ul>
              {identical.totalGroups > identical.groups.length && (
                <Note>
                  묶음이 많아 앞의 {formatCount(limit)}개만 보입니다. 나머지는{' '}
                  <TextLink to={itemsPath({ dup: '1' })}>자료 목록에서 '같은 내용이 또 있는 것'</TextLink>으로 볼 수
                  있습니다.
                </Note>
              )}
            </>
          )}
        </div>
      ) : (
        <div className="space-y-3" data-testid="dup-versions">
          {chains.totalGroups === 0 ? (
            <p className="text-sm">
              이름이 비슷한 판(…_v2, …최종, (1), 복사본)으로 보이는 자료가 없습니다.
            </p>
          ) : (
            <>
              <p className="text-sm" data-testid="dup-versions-summary">
                같은 문서의 여러 판으로 보이는 묶음이 {formatCount(chains.totalGroups)}개, {formatCount(chains.totalItems)}건
                있습니다.
              </p>
              <Note>
                이름에 붙은 표지(v2 · 최종 · 수정 · 초안 · 복사본 · (1))를 떼고 남은 이름과 확장자가 같은 것을 묶은
                추정입니다. 내용은 보지 않았으므로 틀릴 수 있습니다. 날짜만 다른 이름(회의록_0105)과 git 저장소 안의 파일은
                묶지 않습니다. 순서는 파일을 고친 날짜입니다.
              </Note>
              <ul className="space-y-3">
                {chains.groups.map((chain) => (
                  <ChainCard key={chain.id} chain={chain} />
                ))}
              </ul>
              {chains.totalGroups > chains.groups.length && (
                <Note>
                  묶음이 많아 앞의 {formatCount(limit)}개만 보입니다. 나머지는{' '}
                  <TextLink to={itemsPath({ chain: '1' })}>자료 목록에서 '버전 묶음에 든 것'</TextLink>으로 볼 수 있습니다.
                </Note>
              )}
            </>
          )}
        </div>
      )}
      <Note>
        <TextLink to={REAL_PATHS.items}>자료 목록으로</TextLink>
      </Note>
    </Page>
  )
}

function IdenticalCard({ group }: { group: IdenticalGroup }) {
  return (
    <li className="space-y-2 rounded-lg border p-3" data-testid="dup-group">
      <p className="text-sm font-medium">
        {group.places[0]?.name ?? ''}{' '}
        <span className="font-normal text-muted-foreground">
          — {formatCount(group.count)}곳에 있음 · 하나에 {sizeText(group.sizeBytes)} · 겹치는 용량{' '}
          {sizeText(group.extraBytes)}
        </span>
      </p>
      <ol className="space-y-1 text-sm">
        {group.places.map((place, index) => (
          <li key={place.itemId} className="flex flex-wrap items-baseline gap-x-2">
            <TextLink to={itemPath(place.itemId)} className="break-all">
              {place.sourceName} › {place.path}
            </TextLink>
            <span className="text-xs text-muted-foreground">
              {index === 0 ? '먼저 받음' : '나중에 받음'}
              {place.modifiedAt !== null && ` · 고친 날 ${place.modifiedAt}`}
            </span>
          </li>
        ))}
      </ol>
    </li>
  )
}

/** 버전 묶음 하나. 자료 상세의 계보에서도 쓴다 */
export function ChainCard({ chain, currentItemId }: { chain: VersionChainGuess; currentItemId?: string }) {
  return (
    <li className="list-none space-y-2 rounded-lg border p-3" data-testid="version-chain">
      <p className="text-sm font-medium">
        {chain.title}
        {chain.extension !== '' && `.${chain.extension}`}{' '}
        <span className="font-normal text-muted-foreground">
          — {formatCount(chain.members.length)}개 판 · {DECIDED_LABEL[chain.decidedBy]} ·{' '}
        </span>
        <span
          className={cn(
            'rounded border px-1.5 py-0.5 text-xs font-normal',
            chain.confidence === 'low' && 'border-amber-500/60',
          )}
          data-testid="chain-confidence"
        >
          {CONFIDENCE_LABEL[chain.confidence]}
        </span>
      </p>
      <ol className="space-y-1 text-sm">
        {chain.members.map((member, index) => (
          <li key={member.itemId} className="flex flex-wrap items-baseline gap-x-2">
            <span className="w-5 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{index + 1}</span>
            {member.itemId === currentItemId ? (
              <span className="break-all font-medium">{member.name} (이 자료)</span>
            ) : (
              <TextLink to={itemPath(member.itemId)} className="break-all">
                {member.name}
              </TextLink>
            )}
            <span className="text-xs text-muted-foreground">
              {member.modifiedAt !== null ? `고친 날 ${member.modifiedAt}` : '고친 날 모름'} · {sizeText(member.sizeBytes)}
              {member.marks.length > 0 && ` · 표지: ${member.marks.join(', ')}`}
              {member.sameAsPrevious && ' · 앞의 것과 내용이 같음'}
            </span>
            {member.latestCandidate && (
              <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs">가장 나중 판으로 보임</span>
            )}
          </li>
        ))}
      </ol>
      <div className="space-y-0.5 text-xs text-muted-foreground">
        <p>근거: {chain.basis.join(' ')}</p>
        {chain.cautions.map((caution) => (
          <p key={caution} className="text-foreground" data-testid="chain-caution">
            살펴볼 점: {caution}
          </p>
        ))}
      </div>
    </li>
  )
}
