import { Navigate, type RouteObject } from 'react-router'
import { SCREENS, type ScreenEntry } from '@/screens/registry'
import { NotYet } from './pages/NotYet'
import { REAL_EXTRA_SCREENS, REAL_REDIRECTS, REAL_SCREENS } from './screens'
import { RealLoading, RealNotFound, RealRouteError } from './shell/Fallbacks'
import { RealShell } from './shell/RealShell'

/**
 * 주소 표. 주소는 등록부에서 만든다.
 * 실제 화면이 있는 화면은 그 화면을, 없는 화면은 모두 '아직 없음' 화면 하나를 그린다.
 */
function screenRoute(screen: ScreenEntry): RouteObject {
  const load = REAL_SCREENS[screen.id]
  const redirect = REAL_REDIRECTS[screen.id]
  const body: RouteObject =
    redirect !== undefined
      ? { element: <Navigate to={redirect} replace /> }
      : load !== undefined
        ? { lazy: async () => ({ Component: await load() }) }
        : { element: <NotYet screenId={screen.id} /> }
  const shared = { ...body, errorElement: <RealRouteError /> }
  return screen.path === '/'
    ? ({ index: true, ...shared } as RouteObject)
    : { path: screen.path.replace(/^\//, ''), ...shared }
}

export const realRoutes: RouteObject[] = [
  {
    path: '/',
    element: <RealShell />,
    errorElement: <RealRouteError />,
    HydrateFallback: RealLoading,
    children: [
      ...SCREENS.map(screenRoute),
      ...REAL_EXTRA_SCREENS.map(
        (extra): RouteObject => ({
          path: extra.path.replace(/^\//, ''),
          errorElement: <RealRouteError />,
          lazy: async () => ({ Component: await extra.load() }),
        }),
      ),
      { path: '*', element: <RealNotFound /> },
    ],
  },
]
