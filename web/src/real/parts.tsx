import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { cn } from 'cn'
import { errorHint, realErrorText, type ErrorPlace } from './api/errors'

/** 여러 화면이 함께 쓰는 작은 부품 */

export function TextLink({
  to,
  children,
  className,
  state,
  label,
}: {
  to: string
  children: ReactNode
  className?: string
  /** 주소에 싣지 않고 넘기는 이동 상태 */
  state?: unknown
  /** 같은 글의 링크가 여럿일 때 낭독기가 가릴 이름 */
  label?: string
}) {
  return (
    <Link to={to} state={state} aria-label={label} className={cn('font-medium text-primary underline-offset-4 hover:underline', className)}>
      {children}
    </Link>
  )
}

export function Page({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6" data-testid={testId}>
      {/* 제목은 탭으로 닿는 자리가 아니다. 코드가 초점을 줄 때(끝 화면)만 테두리가 생기므로 그리지 않는다 — 걸음의 머리글과 같다. */}
      <h1 className="text-xl font-semibold break-words outline-none">{title}</h1>
      {children}
    </div>
  )
}

export function Section({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-2 rounded-lg border p-4" data-testid={testId}>
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  )
}

export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-xs text-muted-foreground', className)}>{children}</p>
}

/** 눈에 띄게 알리는 줄(경고) */
export function Warning({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p
      className="rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm"
      role="status"
      data-testid={testId}
    >
      {children}
    </p>
  )
}

/**
 * 실패한 요청. 서버가 보낸 문장을 그대로 보이고, 상태 번호에 따른 도움말 한 줄을 붙인다.
 * 실패했을 때는 0 이나 빈 목록을 값처럼 보이지 않고 이것만 보인다.
 */
export function ErrorNote({
  error,
  place = 'other',
  typedPath,
  children,
}: {
  error: unknown
  place?: ErrorPlace
  typedPath?: string
  children?: ReactNode
}) {
  const hint = errorHint(error, place, typedPath)
  return (
    <div
      role="alert"
      className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm"
    >
      <p className="break-all">{realErrorText(error)}</p>
      {hint !== null && <p className="text-xs text-muted-foreground">{hint}</p>}
      {children}
    </div>
  )
}

export function Loading({ text = '불러오는 중…' }: { text?: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>
}
