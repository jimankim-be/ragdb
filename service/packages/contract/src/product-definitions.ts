/**
 * 제품 정의 값 — 화면과 서버가 같은 값을 가져야 하는 실행 값.
 *
 * web/src/model 의 것은 사본 파일을 하나씩 불러옵니다(index.ts 는 확장자 없는 다시 내보내기라
 * Node 에서 불러와지지 않습니다). 사본 파일은 형식 가져오기만 하므로 Node 의 형식 지우기로 그대로 실행됩니다.
 *
 * ROLE_PERMISSIONS 는 형식 파일에 없어 여기에 적습니다. definitions/world-values.json 과 같은지는 시험이 봅니다.
 */
import type { RolePermission } from './web-model.ts'

export { SCOPE_GRADES, SEND_POLICY_LABEL, SEND_POLICY_HELP, approvalOptionsFor } from '../web-snapshot/model/llm.ts'
export {
  QUESTION_INTENSITY_LEVELS,
  DEFAULT_QUESTION_INTENSITY,
  ALWAYS_ASKED_QUESTIONS,
  questionIntensityLevel,
  isMandatoryQuestion,
} from '../web-snapshot/model/coordinator.ts'
export { READ_FAILURE_LABEL, QUARANTINE_REASON_LABEL, STORAGE_MODE_LABEL } from '../web-snapshot/model/item.ts'
export { SOURCE_METHOD_LABEL, SOURCE_STATUS_LABEL, BATCH_STATUS_LABEL } from '../web-snapshot/model/source.ts'

/** 역할 설명 표 */
export const ROLE_PERMISSIONS: readonly RolePermission[] = [
  {
    key: 'upload',
    label: '올리기',
    allowed: { owner: true, admin: true, uploader: true, viewer: false },
  },
  {
    key: 'manage-own',
    label: '자기 자료 관리',
    allowed: { owner: true, admin: true, uploader: true, viewer: false },
  },
  {
    key: 'reclassify-shared',
    label: '공유 구역 분류 바꾸기',
    allowed: { owner: true, admin: true, uploader: false, viewer: false },
  },
  {
    key: 'answer-questions',
    label: '질문함 답하기',
    allowed: { owner: true, admin: true, uploader: true, viewer: false },
  },
  {
    key: 'datasets',
    label: '데이터세트 만들기·내보내기',
    allowed: { owner: true, admin: true, uploader: false, viewer: false },
  },
  {
    key: 'members',
    label: '구성원 관리',
    allowed: { owner: true, admin: false, uploader: false, viewer: false },
  },
]
