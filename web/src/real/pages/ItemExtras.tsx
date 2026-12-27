import { formatCount } from '@/lib/format'
import { useItemExtras } from '../api/repos'
import { formatWhen } from '../lib/text'
import { Section, TextLink } from '../parts'
import { itemPath } from '../screens'

/**
 * 자료 상세에 딸린 것 — GET /api/v1/items/:id/extras.
 * 바로가기가 가리키는 주소, 압축 파일의 안팎, 저장소 안 파일의 최근 커밋. 해당하는 것이 없으면 아무것도 그리지 않는다.
 * 이 요청이 실패해도 자료 상세의 나머지는 그대로 보인다.
 */
/** 꺼낸 곳을 부르는 말: 메일함(.mbox) · 메일(.eml) · 그 밖은 압축 파일 */
function containerWord(path: string): string {
  if (/\.mbox$/i.test(path)) return '메일함 파일'
  if (/\.eml$/i.test(path)) return '메일 파일'
  return '압축 파일'
}

export function ItemExtrasSection({ itemId, fileName = '' }: { itemId: string; fileName?: string }) {
  const isMailFile = /\.eml$/i.test(fileName)
  const extras = useItemExtras(itemId)
  if (!extras.isSuccess) return null
  const { shortcut, archiveParent, archiveMembers, history } = extras.data

  return (
    <>
      {shortcut !== null && (
        <Section title="바로가기" testId="item-shortcut">
          <p className="text-sm">
            이 파일은 내용이 들어 있지 않은 바로가기입니다. 가리키는 곳의 내용은 받지 않았습니다.
          </p>
          {shortcut.url === null ? (
            <p className="text-sm">가리키는 주소를 찾지 못했습니다.</p>
          ) : (
            <p className="text-sm break-all" data-testid="item-shortcut-url">
              가리키는 주소:{' '}
              {/^https?:\/\//i.test(shortcut.url) ? (
                <a href={shortcut.url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">
                  {shortcut.url}
                </a>
              ) : (
                shortcut.url
              )}
            </p>
          )}
        </Section>
      )}

      {archiveParent !== null && (
        <Section title={`${containerWord(archiveParent.path)}에서 꺼낸 자료`} testId="item-archive-parent">
          <p className="text-sm break-all">
            <TextLink to={itemPath(archiveParent.itemId)}>{archiveParent.path}</TextLink> 안의{' '}
            <span className="font-mono text-xs">{archiveParent.innerPath}</span> 입니다. 보관소에는 꺼낸 복사본이 들어
            있고, 원래 {containerWord(archiveParent.path)}은 그대로입니다.
          </p>
        </Section>
      )}

      {/* 메일(.eml)의 첨부는 메일 머리(MailHead)가 보인다 */}
      {archiveMembers !== null && !isMailFile && (
        <Section title={`이 ${containerWord(fileName)}에서 꺼낸 자료 ${formatCount(archiveMembers.total)}건`} testId="item-archive-members">
          <ul className="space-y-1 text-sm">
            {archiveMembers.rows.map((row) => (
              <li key={row.itemId} className="break-all">
                <TextLink to={itemPath(row.itemId)}>{row.innerPath}</TextLink>
                {row.vanished && <span className="ml-2 text-xs text-muted-foreground">지금 {containerWord(fileName)}에는 없음</span>}
              </li>
            ))}
          </ul>
          {archiveMembers.total > archiveMembers.rows.length && (
            <p className="text-xs text-muted-foreground">
              앞의 {formatCount(archiveMembers.rows.length)}건만 보입니다. 나머지는 자료 목록에서 찾을 수 있습니다.
            </p>
          )}
        </Section>
      )}

      {history !== null && (
        <Section title="최근 커밋" testId="item-history">
          <p className="text-sm break-all">
            저장소 {history.repoName}
            {history.branch !== null && ` · 가지 ${history.branch}`}
            {history.path !== null && ` · ${history.path}`}
          </p>
          {history.note !== null ? (
            <p className="text-sm" data-testid="item-history-note">
              {history.note}
            </p>
          ) : history.commits.length === 0 ? (
            <p className="text-sm">이 파일을 바꾼 커밋이 없습니다.</p>
          ) : (
            <ol className="space-y-1 text-sm" data-testid="item-history-list">
              {history.commits.map((commit) => (
                <li key={commit.hash} className="flex flex-wrap gap-x-3">
                  <span className="shrink-0 text-muted-foreground">{formatWhen(commit.at)}</span>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground" title={commit.hash}>
                    {commit.hash.slice(0, 8)}
                  </span>
                  <span className="break-all">{commit.subject}</span>
                  <span className="shrink-0 text-muted-foreground">{commit.author}</span>
                </li>
              ))}
            </ol>
          )}
        </Section>
      )}
    </>
  )
}
