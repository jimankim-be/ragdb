import { useState } from 'react'
import { NavLink } from 'react-router'
import { cn } from 'cn'
import { NUMBER_MARKS } from '../guide/text'
import { REAL_MENU, notYetMenuItems, type RealMenuItem } from '../screens'

function MenuLink({ item, notYet = false }: { item: RealMenuItem; notYet?: boolean }) {
  return (
    <NavLink
      to={item.path}
      end={item.end ?? true}
      className={({ isActive }) =>
        cn(
          'flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted',
          isActive && 'bg-muted font-medium',
          notYet && 'text-muted-foreground',
        )
      }
    >
      <span>{item.label}</span>
      {notYet && <span className="shrink-0 rounded border px-1 text-[0.65rem]">아직 없음</span>}
    </NavLink>
  )
}

/** 왼쪽 메뉴. 되는 화면만 위에 두고, 서버에 없는 기능은 접힌 묶음 하나에 모은다 */
export function RealMenu() {
  const [open, setOpen] = useState(false)
  const notYet = notYetMenuItems()

  return (
    <nav className="w-56 shrink-0 space-y-3 overflow-y-auto border-r p-3" aria-label="메뉴" data-testid="real-menu">
      {REAL_MENU.map((group, index) => (
        <div key={group.label ?? index} className="space-y-0.5">
          {group.label !== null && (
            <p className="px-2 text-xs font-semibold text-muted-foreground">
              {group.step !== undefined && `${NUMBER_MARKS[group.step - 1]} `}
              {group.label}
            </p>
          )}
          {group.items.map((item) => (
            <MenuLink key={item.path} item={item} />
          ))}
        </div>
      ))}
      <div className="space-y-0.5 border-t pt-3">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="real-menu-not-yet"
          onClick={() => setOpen((value) => !value)}
          className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted"
        >
          <span>아직 없는 기능 ({notYet.length})</span>
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>
        </button>
        {open && (
          <div id="real-menu-not-yet" className="space-y-0.5" data-testid="real-menu-not-yet">
            {notYet.map((item) => (
              <MenuLink key={item.path} item={item} notYet />
            ))}
          </div>
        )}
      </div>
    </nav>
  )
}
