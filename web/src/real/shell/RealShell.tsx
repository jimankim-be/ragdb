import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router'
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
  // 좁은 창에서만 쓴다. 넓은 창에서는 메뉴가 늘 보인다.
  const [menuOpen, setMenuOpen] = useState(false)
  const { pathname } = useLocation()
  const [seenPath, setSeenPath] = useState(pathname)
  if (seenPath !== pathname) {
    setSeenPath(pathname)
    setMenuOpen(false)
  }
  useEffect(() => {
    if (!menuOpen) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [menuOpen])

  return (
    <div className="flex h-screen" data-testid="real-shell">
      <RealMenu open={menuOpen} />
      <div className="flex min-w-0 flex-1 flex-col">
        <RealTopBar menuOpen={menuOpen} onMenu={() => setMenuOpen((value) => !value)} />
        {down && <ServerDownNotice error={status.error} />}
        {status.isError && isLocked(status.error) && <LockedNotice />}
        <main className="min-h-0 flex-1 overflow-y-auto" data-testid="main">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
