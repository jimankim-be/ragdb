import { useQuery } from '@tanstack/react-query'
import { api } from '@/api/client'
import { driftKeys, type DriftDoc, type DriftFinding, type DriftResponse } from './drift'

/**
 * 자료 하나의 어느 줄이 왜 어긋났는지(GET /api/v1/drift). 자료 상세가 줄 번호로 열렸을 때만 묻는다.
 * 서버의 목록은 문서 100개, 문서마다 60개까지라 거기서 잘렸을 수 있으면 확실한 것만 한 번 더 묻는다.
 */

/** sure 는 새로 더한 칸이라 없는 서버의 응답도 읽을 수 있게 둔다 */
export type LineFinding = DriftFinding & { sure?: boolean }

const listOf = (show: 'open' | 'sure') => api.get<DriftResponse>(`/v1/drift?show=${show}`)
const docOf = (answer: DriftResponse, itemId: string): DriftDoc | undefined => answer.docs.find((doc) => doc.itemId === itemId)

async function fetchLineFindings(itemId: string, line: number): Promise<LineFinding[]> {
  const open = await listOf('open')
  const doc = docOf(open, itemId)
  const here = (from: DriftDoc | undefined): LineFinding[] => from?.findings.filter((one) => one.line === line) ?? []
  const cut = doc === undefined ? open.total > open.docs.length : doc.findingsTotal > doc.findings.length
  if (here(doc).length > 0 || !cut) return here(doc)
  return here(docOf(await listOf('sure'), itemId))
}

export function useLineFindings(itemId: string, line: number | null) {
  return useQuery({
    queryKey: [...driftKeys.all, 'line', itemId, line] as const,
    queryFn: () => fetchLineFindings(itemId, line ?? 0),
    enabled: itemId !== '' && line !== null,
  })
}
