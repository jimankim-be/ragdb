import { isRouteErrorResponse, useRouteError } from 'react-router'
import { TextLink } from '../parts'

/** 화면을 그리다 오류가 났을 때 */
export function RealRouteError() {
  const error = useRouteError()
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : String(error)
  return (
    <div className="mx-auto max-w-2xl space-y-3 p-8" role="alert" data-testid="route-error">
      <h1 className="text-2xl font-bold tracking-tight">화면을 그리다 문제가 생겼습니다</h1>
      <pre className="overflow-x-auto rounded-lg border bg-muted/40 p-3 text-xs whitespace-pre-wrap">{message}</pre>
      <TextLink to="/">홈으로</TextLink>
    </div>
  )
}

/** 없는 주소 */
export function RealNotFound() {
  return (
    <div className="mx-auto max-w-2xl space-y-3 p-8" data-testid="not-found">
      <h1 className="text-2xl font-bold tracking-tight">없는 주소입니다</h1>
      <p className="text-sm text-muted-foreground">왼쪽 메뉴에서 화면을 골라 주세요.</p>
      <TextLink to="/">홈으로</TextLink>
    </div>
  )
}

/** 첫 화면 파일을 내려받는 동안 */
export function RealLoading() {
  return (
    <div className="flex h-screen items-center justify-center text-sm text-muted-foreground">불러오는 중…</div>
  )
}
