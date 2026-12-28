import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatCount } from '@/lib/format'
import { useMailList, type MailRow } from '../api/mail'
import { formatWhen } from '../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink } from '../parts'
import { REAL_PATHS, itemPath, searchPath } from '../screens'

/**
 * 메일 — GET /api/v1/mail.
 * 넣은 메일 내보내기 파일(.eml 한 통, .mbox 여러 통)에서 꺼낸 메일을 새것부터 보인다. 메일 한 통이 자료 하나다.
 * 줄을 누르면 자료 상세로 가서 본문과 첨부를 본다. 보기만 한다 — 메일을 보내거나 계정에 접속하지 않는다.
 */
const PAGE = 50

export function Mail() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1)
  const [typed, setTyped] = useState(q)
  const list = useMailList({ ...(q === '' ? {} : { q }), limit: PAGE, offset: (page - 1) * PAGE })

  const go = (next: { q?: string; page?: number }) => {
    const search = new URLSearchParams()
    const nextQ = next.q ?? q
    if (nextQ !== '') search.set('q', nextQ)
    if ((next.page ?? 1) > 1) search.set('page', String(next.page))
    setParams(search)
  }

  return (
    <Page title="메일" testId="real-mail">
      <form
        className="flex gap-2"
        role="search"
        onSubmit={(event) => {
          event.preventDefault()
          go({ q: typed.trim(), page: 1 })
        }}
      >
        <Input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="제목 · 보낸이 · 받는이로 거르기" aria-label="제목·보낸이·받는이로 거르기" />
        <Button type="submit">거르기</Button>
      </form>

      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorNote error={list.error} />
      ) : list.data.total === 0 ? (
        q !== '' ? (
          <p className="text-sm" data-testid="mail-none">
            '{q}' 에 맞는 메일이 없습니다. 본문에 든 말은 <TextLink to={searchPath(q)}>찾기</TextLink>에서 찾을 수 있습니다.
          </p>
        ) : (
          <div className="space-y-2 text-sm" data-testid="mail-empty">
            <p>받은 메일이 없습니다.</p>
            <p>
              메일 프로그램에서 내보낸 파일(.eml 한 통, 또는 여러 통이 든 .mbox — 예: Google 테이크아웃의 메일 파일)이 든
              폴더나 그 파일을 <TextLink to={REAL_PATHS.drop}>넣기</TextLink>에서 넣으면, 메일 한 통이 자료 하나로
              여기에 나옵니다. 첨부 파일은 따로 자료가 되어 메일에 이어집니다. 메일 계정에 접속하지는 않습니다.
            </p>
          </div>
        )
      ) : (
        <>
          <p className="text-sm" data-testid="mail-summary">
            메일 {formatCount(list.data.total)}통{q !== '' && ` — '${q}' 로 거른 것`}
          </p>
          <Note>
            보낸이·받는이는 메일에 적힌 그대로 보입니다. 본문은 다른 자료와 같은 규칙으로 찾기에 들어갑니다(민감정보 검사에
            걸린 메일은 격리 구역에서 결정할 때까지 본문이 가려집니다).
          </Note>
          <ul className="divide-y rounded-lg border bg-card" data-testid="mail-list">
            {list.data.rows.map((row) => (
              <MailLine key={row.itemId} row={row} />
            ))}
          </ul>
          <div className="flex items-center gap-3 text-sm">
            <Button type="button" size="sm" variant="outline" disabled={page <= 1} onClick={() => go({ page: page - 1 })}>
              앞
            </Button>
            <span>
              {formatCount(page)} / {formatCount(Math.max(1, Math.ceil(list.data.total / PAGE)))}쪽
            </span>
            <Button type="button" size="sm" variant="outline" disabled={page * PAGE >= list.data.total} onClick={() => go({ page: page + 1 })}>
              뒤
            </Button>
          </div>
        </>
      )}
    </Page>
  )
}

function MailLine({ row }: { row: MailRow }) {
  return (
    <li className="space-y-1 px-3 py-2 text-sm" data-testid="mail-row">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <TextLink to={itemPath(row.itemId)} className="break-all">
          {row.subject === '' ? '(제목 없음)' : row.subject}
        </TextLink>
        <span className="shrink-0 text-xs text-muted-foreground">{row.sentAt === null ? '날짜 없음' : formatWhen(row.sentAt)}</span>
      </div>
      <p className="text-xs break-all text-muted-foreground">
        {row.from === '' ? '보낸이 없음' : row.from}
        {row.to !== '' && ` → ${row.to}`}
        {row.attachments > 0 && ` · 첨부 ${formatCount(row.attachments)}개`}
        {row.held && ' · 본문 가려짐(격리)'}
      </p>
    </li>
  )
}
