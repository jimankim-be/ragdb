import type { StartedState } from '../../api/hooks'
import type { BundleLine, DirMark, SurveyResult, SurveyState } from '../../api/survey'
import { handedOf } from '../../api/survey'

/** 살펴보기 화면들이 함께 쓰는 글과 셈 */

/** '2023년 3월' — 이 PC의 시각으로. 읽지 못하는 값은 빈 글 */
export function monthText(value: string | null): string {
  if (value === null) return ''
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return ''
  return `${time.getFullYear()}년 ${time.getMonth() + 1}월`
}

/** '2026-11-30' — 이 PC의 시각으로 */
export function dayText(value: string | null): string {
  if (value === null) return ''
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return ''
  const two = (n: number) => String(n).padStart(2, '0')
  return `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}`
}

export const DIR_MARK_LABEL: Record<DirMark, string> = {
  repo: '저장소',
  added: '이미 넣음',
  link: '바로가기(들어가지 않음)',
  cloud: 'OneDrive',
}

/** 살펴보는 동안의 단계 글. 한 곳 화면과 여러 곳 화면이 함께 쓴다 */
export const STEP_TEXT: Record<SurveyState['progress']['step'], string> = {
  walking: '폴더를 훑는 중',
  comparing: '같은 것이 있는지 견주는 중',
  saving: '결과를 적는 중',
}

/** 합계 줄 '받음 + 둠 = 전체' 의 세 수. 받음 = 이미 받기로 넘긴 것 + 지금 받으려는 것 */
export function sumOf(result: SurveyResult): { receive: number; leave: number; total: number; handed: number } {
  const total = result.total.count
  const handed = result.bundles.reduce((sum, bundle) => sum + handedOf(bundle), 0)
  const receive = Math.min(total, handed + result.picked.count)
  return { receive, leave: total - receive, total, handed }
}

/** 무더기에서 아직 받기로 넘기지 않은 줄 수 */
export function remainingOf(bundle: BundleLine): number {
  return Math.max(0, bundle.count - handedOf(bundle))
}

/** 받기를 시작한 묶음의 지금과, 다 끝난 뒤의 다음 걸음 */
export const FINISH = {
  open: '진행과 영수증 보기',
  moving: (percent: number | null) => (percent === null ? '받는 중' : `받는 중 ${percent}%`),
  stalled: '끝나지 않고 멈춤',
  reverted: '되돌림',
  done: (fresh: string) => `끝남 · 새로 받은 자료 ${fresh}개`,
  allDone: (fresh: string) => `받기가 끝났습니다. 새로 받은 자료는 ${fresh}개입니다.`,
  allDoneNone: '받기가 끝났습니다. 새로 받은 자료는 없습니다.',
  next: '저장소와 문서를 프로젝트로 묶으면 그 프로젝트의 자료만 Claude에 붙일 수 있습니다.',
  makeProject: '프로젝트 만들기',
  openProject: (name: string) => `프로젝트 「${name}」 열기`,
} as const

/** 시작한 묶음이 모두 끝났는가. 되돌린 것은 끝난 것으로 보되, 되돌린 것뿐이면 끝났다고 하지 않는다 */
export function allFinished(states: readonly StartedState[]): boolean {
  return states.some((one) => one.state === 'done') && states.every((one) => one.state === 'done' || one.state === 'reverted')
}

/** 받은 자료가 어느 프로젝트로 들어가는지 */
export const INTO = {
  base: '받은 자료는 기본 프로젝트에 들어갑니다.',
  picked: (name: string) => `처음 받는 자료는 기본 프로젝트와 위쪽 띠에서 고른 프로젝트 「${name}」에 이어집니다. 전에 받은 자료 가운데 이 프로젝트에 없는 것은 넣지 않습니다. 넣으려면 그 프로젝트 화면의 '저장소 더하기'나 '폴더 더하기'를 쓰세요.`,
} as const
