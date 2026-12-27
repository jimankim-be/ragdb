import type { ReactNode } from 'react'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { TooltipProvider } from '@/components/ui/tooltip'
import { installProjectHeader } from './api/classify'
import { PollingContext } from './api/hooks'
import { DEFAULT_POLLING, type Polling } from './constants'

/** 앱의 공급자(조회, 말풍선, 다시 묻는 간격) */
export function RealProviders({
  client,
  polling = DEFAULT_POLLING,
  children,
}: {
  client: QueryClient
  polling?: Polling
  children: ReactNode
}) {
  // 고른 프로젝트를 요청에 싣는다(한 번만 깔린다 — api/classify.ts)
  installProjectHeader()
  return (
    <QueryClientProvider client={client}>
      <PollingContext.Provider value={polling}>
        <TooltipProvider delayDuration={150}>{children}</TooltipProvider>
      </PollingContext.Provider>
    </QueryClientProvider>
  )
}
