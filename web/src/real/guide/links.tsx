import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { cn } from 'cn'
import { buttonVariants } from '@/components/ui/button'

/** 주된 단추 모양의 링크. 길잡이가 '지금 할 하나'에만 쓴다(단추가 아니라 가는 길이다) */
export function PrimaryLink({ to, testId, state, label, children }: { to: string; testId?: string; state?: unknown; label?: string; children: ReactNode }) {
  return (
    <Link to={to} state={state} aria-label={label} className={cn(buttonVariants(), 'no-underline')} data-testid={testId} data-kind="primary">
      {children}
    </Link>
  )
}

/** 글 링크. TextLink 와 같은 모양이고 testid 와 값을 달 수 있다 */
export function PlainLink({
  to,
  testId,
  value,
  muted = false,
  className,
  children,
}: {
  to: string
  testId?: string
  value?: number
  muted?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <Link
      to={to}
      className={cn('font-medium underline-offset-4 hover:underline', muted ? 'text-muted-foreground underline' : 'text-link', className)}
      data-testid={testId}
      data-kind="plain"
      data-value={value}
    >
      {children}
    </Link>
  )
}
