import { formatCount } from '@/lib/format'
import { useMailDetail, type MailLink } from '../api/mail'
import { formatWhen, sizeText } from '../lib/text'
import { Section, TextLink } from '../parts'
import { REAL_PATHS, itemPath } from '../screens'

/**
 * 자료 상세의 메일 머리 — GET /api/v1/mail/:id.
 * 메일 파일(.eml)인 자료에만 묻는다. 보낸이·받는이·날짜와 첨부로 받은 자료, 답장으로 이어진 메일을 보인다.
 * 메일이 아니거나 요청이 실패하면 아무것도 그리지 않는다(자료 상세의 나머지는 그대로 보인다).
 */
export function MailHeadSection({ itemId, fileName }: { itemId: string; fileName: string }) {
  const detail = useMailDetail(itemId, /\.eml$/i.test(fileName))
  if (!detail.isSuccess || detail.data === null) return null
  const { mail, mailbox, attachments, replyTo, replies } = detail.data

  return (
    <Section title="메일" testId="item-mail">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">제목</dt>
        <dd className="break-all">{mail.subject === '' ? '(제목 없음)' : mail.subject}</dd>
        <dt className="text-muted-foreground">보낸이</dt>
        <dd className="break-all">{mail.from === '' ? '없음' : mail.from}</dd>
        <dt className="text-muted-foreground">받는이</dt>
        <dd className="break-all">{mail.to === '' ? '없음' : mail.to}</dd>
        {mail.cc !== '' && (
          <>
            <dt className="text-muted-foreground">참조</dt>
            <dd className="break-all">{mail.cc}</dd>
          </>
        )}
        <dt className="text-muted-foreground">보낸 때</dt>
        <dd>{mail.sentAt === null ? '날짜를 읽지 못했습니다' : formatWhen(mail.sentAt)}</dd>
        {mailbox !== null && (
          <>
            <dt className="text-muted-foreground">메일함</dt>
            <dd className="break-all">
              <TextLink to={itemPath(mailbox.itemId)}>{mailbox.path}</TextLink>
            </dd>
          </>
        )}
      </dl>
      {attachments.length > 0 && (
        <div className="space-y-1" data-testid="item-mail-attachments">
          <p className="text-sm font-medium">첨부 {formatCount(attachments.length)}개 — 따로 자료로 받았습니다</p>
          <ul className="space-y-1 text-sm">
            {attachments.map((one) => (
              <li key={one.itemId} className="break-all">
                <TextLink to={itemPath(one.itemId)}>{one.fileName}</TextLink>
                <span className="ml-2 text-xs text-muted-foreground">{sizeText(one.sizeBytes)}</span>
                {one.vanished && <span className="ml-2 text-xs text-muted-foreground">지금 메일에는 없음</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {replyTo !== null && (
        <p className="text-sm break-all" data-testid="item-mail-reply-to">
          이 메일이 답한 메일: <LinkLine link={replyTo} />
        </p>
      )}
      {replies.length > 0 && (
        <div className="space-y-1" data-testid="item-mail-replies">
          <p className="text-sm font-medium">이 메일에 답한 메일 {formatCount(replies.length)}통</p>
          <ul className="space-y-1 text-sm">
            {replies.map((one) => (
              <li key={one.itemId} className="break-all">
                <LinkLine link={one} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        <TextLink to={REAL_PATHS.mail}>받은 메일 모두 보기</TextLink>
      </p>
    </Section>
  )
}

function LinkLine({ link }: { link: MailLink }) {
  return (
    <>
      <TextLink to={itemPath(link.itemId)}>{link.subject === '' ? '(제목 없음)' : link.subject}</TextLink>
      <span className="ml-2 text-xs text-muted-foreground">
        {link.from}
        {link.sentAt !== null && ` · ${formatWhen(link.sentAt)}`}
      </span>
    </>
  )
}
