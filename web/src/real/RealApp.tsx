import { createHashRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { RealProviders } from './providers'
import { createRealQueryClient } from './query-client'
import { realRoutes } from './routes'

const queryClient = createRealQueryClient()
/** 해시 주소(#/…) */
const router = createHashRouter(realRoutes)

export function RealApp() {
  return (
    <RealProviders client={queryClient}>
      <RouterProvider router={router} />
    </RealProviders>
  )
}
