/** 누를 수 있는 글의 색. 표와 목록 안에서 단추를 글처럼 보일 때도 쓴다 */
export const LINK_TONE = 'text-link underline underline-offset-3'

/** 걸음의 알약. 지금 걸음 하나만 짙게 채운다 */
export const PILL = 'inline-flex min-h-8 items-center gap-1 rounded-full border bg-card px-3 text-[0.8125rem] font-bold text-muted-foreground'
export const PILL_NOW = 'border-pill bg-pill text-pill-foreground'

/** 화면 안의 탭: 회색 띠 위에서 고른 칸만 흰 바탕으로 뜬다 */
export const SEG = 'flex w-fit max-w-full flex-wrap gap-1 rounded-xl bg-track p-1'
export const SEG_ITEM = 'flex min-h-8.5 items-center gap-1 rounded-lg px-3.5 text-sm font-medium text-muted-foreground hover:text-foreground'
export const SEG_ON = 'bg-card text-foreground shadow-sm'

/** 회색 바탕 위에 바로 놓이는 표와 목록의 흰 종이. 표가 넓으면 이 안에서 옆으로 민다 */
export const SHEET = 'overflow-x-auto rounded-xl border bg-card'

/** 「다음 할 일」 머리말과, 손볼 것이 있는 수 */
export const GOAL_TAG = 'text-xs font-bold text-goal-foreground'
export const COUNT_TAG = 'inline-block rounded-full bg-goal px-2 text-xs font-bold leading-5 whitespace-nowrap text-goal-foreground'
