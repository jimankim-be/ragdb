/**
 * 뜻으로 찾지 못한 까닭의 한 줄. MCP 와 명령줄이 함께 씁니다.
 * 화면은 서버 코드를 가져오지 않으므로 web/src/real/api/embedding.ts 의 fallbackText 에 같은 글이 있습니다.
 */
import type { v1 } from '@ragdb/contract'

const WHY: Record<v1.FallbackReason, (place: string) => string> = {
  off: () => '뜻으로 찾기가 꺼져 있어',
  'no-model': () => '고른 모델이 없어',
  'no-key': () => 'API 키가 없어',
  'needs-approval': () => '글을 보내도 되는지 승인하지 않아',
  'needs-query-approval': () => '내 Claude 와 명령줄에서 찾는 말을 보내도 되는지 승인하지 않아',
  'no-vectors': () => '뜻으로 찾을 준비가 된 글이 없어',
  unreachable: (place) => `${place} 에 연결되지 않아`,
  slow: (place) => `${place} 의 답이 늦어`,
  busy: (place) => `${place} 에 요청이 몰려`,
  quota: (place) => `${place} 의 사용 한도를 다 써`,
  unauthorized: () => 'API 키가 맞지 않아',
  forbidden: (place) => `${place} 에서 요청을 거절해`,
  'model-missing': () => '고른 모델을 찾지 못해',
  'cloud-model': () => '고른 모델이 글을 밖으로 내보내는 모델이라',
  'model-unfit': () => '고른 모델로는 계산되지 않아',
  'model-changed': () => '모델이 새것으로 바뀌어 다시 준비하는 동안',
  finder: () => '글의 뜻을 견주지 못해',
}

/** 사용자가 설정 화면에서 풀 수 있는 까닭에만 붙입니다 */
const NEXT: Partial<Record<v1.FallbackReason, string>> = {
  'needs-approval': "설정의 '뜻으로 찾기'에서 승인할 수 있습니다.",
  'needs-query-approval': "설정의 '뜻으로 찾기'에서 승인할 수 있습니다.",
}

/** place 는 계산하는 곳의 이름(embedding.place). result 는 그래서 어떻게 됐는지입니다 */
export function fallbackText(reason: v1.FallbackReason, place: string, result = '낱말로만 찾았습니다.'): string {
  const line = `${WHY[reason](place)} ${result}`
  const next = NEXT[reason]
  return next === undefined ? line : `${line} ${next}`
}
