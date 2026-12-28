import { useNavigate } from 'react-router'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { useSwitchProject } from '../../api/classify'
import type { ProjectDetail } from '../../api/projects'
import { LINK_TONE } from '../../lib/tone'
import { PrimaryLink } from '../../guide/links'
import { TextLink } from '../../parts'

/**
 * 이 프로젝트의 자료로 가는 길. 자료 화면과 자료 목록은 지금 보는 프로젝트로 묻는다.
 * 그래서 이 프로젝트를 보고 있으면 그냥 링크이고, 아니면 프로젝트를 바꾼 뒤 옮겨 가는 단추다.
 * 바꾸면 무엇이 달라지는지(OVERVIEW.head.away)는 탭 줄 바로 아래에 한 번만 적는다.
 */
export function GoLink({
  detail,
  viewing,
  to,
  text,
  switchText,
  labelOf = (shown) => shown,
  plain = false,
  primary = false,
}: {
  detail: ProjectDetail
  viewing: boolean
  to: string
  text: string
  switchText: string
  /** 같은 글이 여러 줄에 있을 때 낭독기가 가릴 이름 */
  labelOf?: (shown: string) => string
  /** 표의 칸처럼 좁은 자리에서 단추를 글처럼 보인다 */
  plain?: boolean
  /** 화면의 '다음 할 일' 하나 */
  primary?: boolean
}) {
  const navigate = useNavigate()
  const switchTo = useSwitchProject()
  if (viewing && primary) {
    return (
      <PrimaryLink to={to} label={labelOf(text)}>
        {text}
      </PrimaryLink>
    )
  }
  if (viewing) {
    return (
      <TextLink to={to} label={labelOf(text)} className={LINK_TONE}>
        {text}
      </TextLink>
    )
  }
  return (
    <Button
      type="button"
      variant={primary ? 'default' : plain ? 'link' : 'outline'}
      size={primary ? 'default' : 'sm'}
      className={plain ? cn('h-auto min-h-6 p-0 text-left text-sm whitespace-normal', LINK_TONE) : undefined}
      aria-label={labelOf(switchText)}
      onClick={() => {
        switchTo(detail.project.isDefault ? null : detail.project.id)
        void navigate(to)
      }}
    >
      {switchText}
    </Button>
  )
}
