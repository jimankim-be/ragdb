import { useId, useState } from 'react'
import { matchPath, NavLink, useLocation } from 'react-router'
import { ChevronDown, Clock, Database, FolderKanban, HardDrive, House, Inbox, Plug, Rocket, Search, type LucideIcon } from 'lucide-react'
import { cn } from 'cn'
import { isServerDown } from '../api/errors'
import { useServerStatus } from '../api/hooks'
import { NUMBER_MARKS } from '../guide/text'
import { REAL_MENU, REAL_PATHS, notYetMenuItems, type RealMenuItem } from '../screens'

/** 묶음과 묶음 밖의 두 줄에만 아이콘을 둔다. 묶음 안의 줄에는 두지 않는다 */
const ITEM_ICON: Record<string, LucideIcon> = { '/': House, [REAL_PATHS.starters]: Rocket }
const GROUP_ICON: Record<string, LucideIcon> = {
  넣기: Inbox,
  '찾기·보기': Search,
  정리: FolderKanban,
  'RAG 준비': Database,
  '연결·설정': Plug,
  '내 PC': HardDrive,
  기록: Clock,
}
/** 처음에 펼쳐 두는 묶음의 번호. 날마다 여는 것이 여기 있다 */
const OPEN_STEPS: ReadonlySet<number> = new Set([1, 2, 3])

const ROW = 'flex w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm hover:bg-muted'
const ACTIVE = 'bg-primary/12 font-bold text-link hover:bg-primary/12'

function MenuLink({ item, notYet = false }: { item: RealMenuItem; notYet?: boolean }) {
  const Icon = ITEM_ICON[item.path]
  return (
    <NavLink
      to={item.path}
      end={item.end ?? true}
      className={({ isActive }) =>
        cn(ROW, Icon === undefined ? 'min-h-7 py-0.5 pl-10.5' : 'min-h-9', notYet && 'text-muted-foreground', isActive && ACTIVE)
      }
    >
      {Icon !== undefined && <Icon aria-hidden="true" className="size-4.5 shrink-0" strokeWidth={1.75} />}
      <span>{item.label}</span>
      {notYet && <span className="ml-auto shrink-0 rounded border px-1 text-[0.65rem]">아직 없음</span>}
    </NavLink>
  )
}

function MenuGroup({ label, step, items }: { label: string; step: number | undefined; items: RealMenuItem[] }) {
  const { pathname } = useLocation()
  const here = items.some((item) => matchPath({ path: item.path, end: item.end ?? true }, pathname) !== null)
  const [open, setOpen] = useState(here || (step !== undefined && OPEN_STEPS.has(step)))
  // 접힌 묶음의 화면으로 옮겨 가면 펼친다. 지금 어디인지가 메뉴에서 사라지지 않게.
  const [seen, setSeen] = useState(here)
  if (seen !== here) {
    setSeen(here)
    if (here) setOpen(true)
  }
  const Icon = GROUP_ICON[label]
  const id = useId()
  return (
    <div>
      <button type="button" aria-expanded={open} aria-controls={id} data-testid="real-menu-group" onClick={() => setOpen((value) => !value)} className={cn(ROW, 'min-h-9', here && 'font-bold')}>
        {Icon !== undefined && <Icon aria-hidden="true" className="size-4.5 shrink-0" strokeWidth={1.75} />}
        <span>
          {step !== undefined && `${NUMBER_MARKS[step - 1]} `}
          {label}
        </span>
        <ChevronDown aria-hidden="true" className={cn('ml-auto size-3.5 shrink-0', !open && '-rotate-90')} />
      </button>
      <div id={id} hidden={!open}>
        {items.map((item) => (
          <MenuLink key={item.path} item={item} />
        ))}
      </div>
    </div>
  )
}

/** 서버와 이어졌는지 한 줄. 끊겼을 때 무엇을 할지는 틀 위쪽의 띠(ServerDownNotice)가 말한다 */
function Connection() {
  const status = useServerStatus()
  const text = status.isSuccess
    ? '이 PC의 서버에 연결됨'
    : status.isError
      ? isServerDown(status.error)
        ? '서버에 닿지 못했습니다'
        : '서버가 요청을 받지 않았습니다'
      : '서버를 확인하는 중…'
  return (
    <p className="text-xs text-muted-foreground" data-testid="real-connection">
      {text}
    </p>
  )
}

/** 왼쪽 메뉴. 되는 화면만 위에 두고, 서버에 없는 기능은 접힌 묶음 하나에 모은다 */
export function RealMenu({ open: shown }: { open: boolean }) {
  const [open, setOpen] = useState(false)
  const notYet = notYetMenuItems()

  return (
    <nav
      id="real-menu"
      className={cn(
        'w-56 shrink-0 space-y-0.5 overflow-y-auto border-r bg-card p-2',
        'max-md:fixed max-md:top-13 max-md:bottom-0 max-md:left-0 max-md:z-40 max-md:w-64 max-md:shadow-lg',
        !shown && 'max-md:hidden',
      )}
      aria-label="메뉴"
      data-testid="real-menu"
    >
      <div className="px-3 pt-1.5 pb-2">
        <p className="text-base font-bold">자료 정리 도우미</p>
        <Connection />
      </div>
      {REAL_MENU.map((group) =>
        group.label === null ? (
          group.items.map((item) => <MenuLink key={item.path} item={item} />)
        ) : (
          <MenuGroup key={group.label} label={group.label} step={group.step} items={group.items} />
        ),
      )}
      <div className="mt-2 border-t pt-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="real-menu-not-yet"
          onClick={() => setOpen((value) => !value)}
          className={cn(ROW, 'min-h-9 text-muted-foreground')}
        >
          <span>아직 없는 기능 ({notYet.length})</span>
          <ChevronDown aria-hidden="true" className={cn('ml-auto size-3.5 shrink-0', !open && '-rotate-90')} />
        </button>
        {open && (
          <div id="real-menu-not-yet" data-testid="real-menu-not-yet">
            {notYet.map((item) => (
              <MenuLink key={item.path} item={item} notYet />
            ))}
          </div>
        )}
      </div>
    </nav>
  )
}
