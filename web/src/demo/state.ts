/**
 * 장면(scene)과 스위치(LLM, 임베딩, 혼자/팀)의 정의.
 *
 * 장면은 자료가 얼마나 들어와 어디까지 정리됐는지를 나타낸다. 홈과 요약 응답의 형식(src/api, src/model)이 이 형식을 쓴다.
 */

export const SCENES = [
  {
    id: 'empty',
    label: '빈 상태',
    hint: '자료가 하나도 없는 처음 상태입니다.',
  },
  {
    id: 'first-ingest',
    label: '첫 투입 직후',
    hint: '폴더 하나를 막 던져 넣어 받는 중인 상태입니다.',
  },
  {
    id: 'classifying',
    label: '분류 중',
    hint: '자료를 다 받았고 코디네이터가 분류하고 있는 상태입니다.',
  },
  {
    id: 'dataset-ready',
    label: '데이터세트 완성',
    hint: '정리와 카테고리 확정이 끝나, 데이터세트 3개 가운데 하나가 내보낼 수 있는 상태입니다.',
  },
  {
    id: 'multi-user',
    label: '다중 사용자',
    hint: '여러 사람이 로그인해 함께 쓰는 포털 상태입니다.',
  },
] as const

export type SceneId = (typeof SCENES)[number]['id']
export type LlmMode = 'off' | 'on'
export type EmbeddingMode = 'off' | 'on'
export type UsersMode = 'solo' | 'team'

export interface DemoState {
  /** 장면: 자료가 얼마나 들어와 어디까지 정리됐는지 */
  scene: SceneId
  /** LLM 없음 / 연결됨 */
  llm: LlmMode
  /** 임베딩 꺼짐 / 켜짐 */
  embedding: EmbeddingMode
  /** 혼자 / 팀(다중 사용자) */
  users: UsersMode
}

export const DEFAULT_DEMO_STATE: DemoState = {
  scene: 'dataset-ready',
  llm: 'off',
  embedding: 'on',
  users: 'solo',
}

export const LLM_LABEL: Record<LlmMode, string> = {
  off: 'LLM 없음',
  on: 'LLM 연결됨',
}

export const EMBEDDING_LABEL: Record<EmbeddingMode, string> = {
  off: '임베딩 꺼짐',
  on: '임베딩 켜짐',
}

export const USERS_LABEL: Record<UsersMode, string> = {
  solo: '혼자',
  team: '팀',
}

export function sceneLabel(id: SceneId): string {
  return SCENES.find((scene) => scene.id === id)?.label ?? id
}

export function isSceneId(value: unknown): value is SceneId {
  return SCENES.some((scene) => scene.id === value)
}

/**
 * 장면을 바꿀 때 함께 맞춰야 하는 값.
 * '다중 사용자' 장면은 팀 상태를 전제하므로 사용자 스위치를 팀으로 올린다.
 * 그 밖의 장면으로 갈 때는 사용자 스위치를 건드리지 않는다(팀으로 둔 채 다른 장면을 볼 수 있다).
 */
export function applyScene(state: DemoState, scene: SceneId): DemoState {
  return scene === 'multi-user' ? { ...state, scene, users: 'team' } : { ...state, scene }
}

/**
 * 사용자 스위치를 바꿀 때 함께 맞춰야 하는 값.
 * '다중 사용자' 장면에서 혼자로 내리면 장면이 성립하지 않으므로 '데이터세트 완성'으로 돌아간다.
 */
export function applyUsers(state: DemoState, users: UsersMode): DemoState {
  if (users === 'solo' && state.scene === 'multi-user') {
    return { ...state, users, scene: 'dataset-ready' }
  }
  return { ...state, users }
}
