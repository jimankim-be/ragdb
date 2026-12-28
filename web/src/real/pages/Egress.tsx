import { useState } from 'react'
import { formatCount } from '@/lib/format'
import { useEgress, type EgressRow } from '../api/access'
import { formatWhen } from '../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink } from '../parts'
import { REAL_PATHS, itemPath } from '../screens'

const PAGE = 50
const CHANNEL_LABEL: Record<string, string> = { mcp: '내 Claude(MCP)', llm: 'LLM 호출', export: '내보내기', embedding: '임베딩 계산' }

/**
 * 전송 기록 — GET /api/v1/egress.
 * 이 PC 밖으로 나간 것(지금은 내 Claude 가 MCP 로 읽어 간 것)과 막은 것을 새것부터 보인다. 보기만 한다.
 * 나간 글 자체는 기록에 없다(무엇이·언제·어디로·얼마나만).
 */
export function Egress() {
  const [limit, setLimit] = useState(PAGE)
  const egress = useEgress(limit)

  if (egress.isPending) {
    return (
      <Page title="전송 기록" testId="real-egress">
        <Loading />
      </Page>
    )
  }
  if (egress.isError) {
    return (
      <Page title="전송 기록" testId="real-egress">
        <ErrorNote error={egress.error} />
      </Page>
    )
  }

  const data = egress.data
  return (
    <Page title="전송 기록" testId="real-egress">
      {data.total === 0 ? (
        <div className="space-y-2 text-sm" data-testid="egress-empty">
          <p>아직 이 PC 밖으로 나간 것이 없습니다.</p>
          <p>
            <TextLink to={REAL_PATHS.connectClaude}>내 Claude에 붙이기</TextLink>를 하면, Claude가 읽어 간 것이 여기에
            하나씩 남습니다.
          </p>
        </div>
      ) : (
        <>
          <p className="text-sm" data-testid="egress-summary">
            밖으로 나간 것 {formatCount(data.sent)}건(글자 {formatCount(data.chars)}자{data.tokens != null && data.tokens > 0 ? ` · LLM 토큰 ${formatCount(data.tokens)}` : ''}) · 막은 것 {formatCount(data.refused)}건
          </p>
          <Note>
            밖으로 나가는 것은 모두 한 곳(전송 관문)을 거치고, 거친 것은 여기에 남습니다. 나간 글 자체는 적어 두지
            않습니다. 비밀 값 의심·격리 자료가 든 요청은 막고 '막음'으로 남깁니다.
          </Note>
          <ul className="space-y-2" data-testid="egress-list">
            {data.rows.map((row) => (
              <EgressLine key={row.id} row={row} />
            ))}
          </ul>
          {data.rows.length < data.total && (
            <button type="button" onClick={() => setLimit((value) => value + PAGE)} className="h-8 rounded-md border px-3 text-sm font-medium hover:bg-muted">
              더 보기 ({formatCount(data.total - data.rows.length)}건 남음)
            </button>
          )}
        </>
      )}
    </Page>
  )
}

function EgressLine({ row }: { row: EgressRow }) {
  const refused = row.outcome === 'refused'
  return (
    <li className="space-y-1 rounded-lg border bg-card p-3 text-sm" data-testid="egress-row" data-outcome={row.outcome}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium break-all">{row.summary}</span>
        <span className={refused ? 'shrink-0 rounded border border-destructive/50 px-1.5 text-xs' : 'shrink-0 rounded border px-1.5 text-xs text-muted-foreground'}>
          {refused ? '막음' : '내보냄'}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {formatWhen(row.at)} · {CHANNEL_LABEL[row.channel] ?? row.channel} → {row.destination}
        {!refused && ` · 글자 ${formatCount(row.chars)}자`}
        {!refused && row.tokensIn != null && row.tokensOut != null
          ? ` · 토큰 ${formatCount(row.tokensIn + row.tokensOut)}(보냄 ${formatCount(row.tokensIn)} · 받음 ${formatCount(row.tokensOut)})`
          : !refused && row.tokensEst != null && ` · 토큰 약 ${formatCount(row.tokensEst)}(답을 받지 못함)`}
        {row.itemCount > 0 && ` · 자료 ${formatCount(row.itemCount)}건`}
        {row.decidedBy === 'member' && ' · 보내기 전에 승인함'}
        {row.decidedBy === 'member-standing' && " · '다시 묻지 않기'로 보냄"}
      </p>
      {refused && row.reason !== null && <p className="text-xs">{row.reason}</p>}
      {row.itemIds.length > 0 && row.itemIds.length <= 3 && (
        <p className="flex flex-wrap gap-3 text-xs">
          {row.itemIds.map((id, index) => (
            <TextLink key={id} to={itemPath(id)}>
              {row.itemIds.length === 1 ? '이 자료 보기' : `자료 ${index + 1} 보기`}
            </TextLink>
          ))}
        </p>
      )}
    </li>
  )
}
