import { REAL_PATHS } from '../../screens'

/** 「한눈에」의 [묶음으로 보기]가 자료 탭에 넘기는 이동 상태. 주소에 싣지 않는다 */
export const FIND_STATE = { find: true } as const

/** 더할 것을 펼친 상태. 저장소 탭의 ?add=repo 와 자료 탭의 ?add=folder */
export const ADD_PARAM = 'add'
export const OPEN_ADD = { repo: `?${ADD_PARAM}=repo`, folder: `?${ADD_PARAM}=folder` } as const

/** 화면 머리의 [저장소 더하기]. 저장소 탭의 펼침이 이 단추로 초점을 돌려준다 */
export const ADD_REPO_BUTTON = 'project-add-repo-open'

/** 「한눈에」의 '모두 보기'를 펼친 상태(?all=1) */
export const OPEN_ALL = 'all'

/** 「문서 어긋남」의 '확인하지 못한 것' 보기 */
export const DRIFT_UNSURE_PATH = `${REAL_PATHS.drift}?show=unsure`

export function isFindState(state: unknown): boolean {
  return typeof state === 'object' && state !== null && 'find' in state && state.find === true
}
