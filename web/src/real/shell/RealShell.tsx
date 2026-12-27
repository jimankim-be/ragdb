import { Outlet } from 'react-router'
import { isLocked } from '../api/access'
import { isServerDown } from '../api/errors'
import { useServerStatus } from '../api/hooks'
import { LockedNotice } from './LockedNotice'
import { RealMenu } from './RealMenu'
import { RealTopBar } from './RealTopBar'
import { ServerDownNotice } from './ServerDownNotice'

/** 모든 화면을 감싸는 공통 틀(왼쪽 메뉴, 위쪽 띠, 알림) */
export function RealShell() {
  const status = useServerStatus()
  const down = status.isError && isServerDown(status.error)

  return (
    <div className="flex h-screen flex-col" data-testid="real-shell">
      <RealTopBar />
      {down && <ServerDownNotice error={status.error} />}
      {status.isError && isLocked(status.error) && <LockedNotice />}
      <div className="flex min-h-0 flex-1">
        <RealMenu />
        <main className="min-w-0 flex-1 overflow-y-auto" data-testid="main">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
