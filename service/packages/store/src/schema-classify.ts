/**
 * 분류의 표 형식(이주 0006-classify). schema.ts 의 Database 가 이 표들을 싣습니다.
 */
import type { CategoryId, ItemId, MemberId, QuestionId, RepoId, RevisionId, WorkspaceId } from '@ragdb/contract'

type Millis = number

export interface CategoryTable {
  id: CategoryId
  workspace_id: WorkspaceId
  /** topic: 주제 · repo: 저장소 하나가 통째로 한 카테고리 */
  kind: 'topic' | 'repo'
  /** candidate: 알아서 만든 후보 · confirmed: 사람이 만들었거나 확인함 */
  stage: 'candidate' | 'confirmed'
  name: string
  /** 이름을 견줄 때 쓰는 꼴(NFC, 소문자, 빈칸·기호 없음) */
  name_key: string
  /** 이 카테고리를 가리키는 다른 낱말들(합친 카테고리의 옛 이름 등). string[] */
  keywords_json: string
  repo_id: RepoId | null
  /** auto: 분류기가 만듦 · user: 사람이 만듦 · answer: 질문의 답으로 만듦 */
  origin: 'auto' | 'user' | 'answer'
  /** 왜 만들었는지: { type: 'folder' | 'repo' | 'question', value } */
  basis_json: string | null
  /** 다른 카테고리에 합쳤으면 그 카테고리 */
  merged_into_id: CategoryId | null
  created_by: MemberId | null
  created_at: Millis
  updated_at: Millis
  /** 없앴거나 합쳤으면 그때. 없앤 후보는 같은 이름으로 다시 알아서 만들지 않습니다 */
  deleted_at: Millis | null
}

export interface ItemCategoryTable {
  workspace_id: WorkspaceId
  item_id: ItemId
  category_id: CategoryId
  /** active: 붙어 있음 · removed: 사람이 뗌(규칙이 다시 붙이지 않음) */
  status: 'active' | 'removed'
  /** 붙인 주체. rule: 내가 답해 둔 규칙 · auto: 분류기의 단서 · answer: 질문의 답 · manual: 사람이 직접 · llm: (나중) LLM 보강 */
  origin: string
  /** confirmed: 확정 · assumed: 가정(사람이 맞음/아님을 고를 수 있음) */
  confidence: 'confirmed' | 'assumed'
  /** 근거의 목록: [{ type, text, value? }] */
  evidence_json: string
  /** 근거가 된 규칙이나 질문의 ID */
  ref_id: string | null
  decided_by_member_id: MemberId | null
  created_at: Millis
  updated_at: Millis
}

export interface ClassifyStateTable {
  workspace_id: WorkspaceId
  item_id: ItemId
  /** 분류기가 본 판 */
  revision_id: RevisionId | null
  engine_version: string
  /** placed: 카테고리가 붙음 · unplaced: 아직 자리 없음 · asked: 질문함에 있음 · aside: 정리 대상이 아닐 수 있음(결정 전이거나 뺌) */
  status: 'placed' | 'unplaced' | 'asked' | 'aside'
  /** 정리 대상이 아닐 수 있는 것의 갈래(installer · partial · temp · archive · capture · media). 아니면 null */
  aside_kind: string | null
  /** 그 갈래에 내린 결정. excluded: 뺌(프로젝트에서 보이지 않음) · kept: 자료로 둠 · null: 결정 전 */
  aside_decision: 'excluded' | 'kept' | null
  /** 같은 꼴의 자료를 묶는 열쇠(예: 'name:견적서'). 없으면 null */
  signature: string | null
  /** 후보: [{ categoryId, name, signals: [{ type, text }], detector }] — LLM 보강은 detector 를 달리해 얹습니다 */
  candidates_json: string
  /** 읽어 낸 글에서 뽑은 제목과 자주 나오는 낱말: { title, words } — 판이 같으면 다시 읽지 않습니다 */
  features_json: string | null
  classified_at: Millis
}

export interface ClassifyQuestionTable {
  id: QuestionId
  workspace_id: WorkspaceId
  /** place: 이 묶음은 어디에 둘까요 */
  kind: 'place'
  signature: string
  /** open: 답을 기다림 · answered: 답함 · later: 나중에 */
  status: 'open' | 'answered' | 'later'
  /** { name, basis: 'name' | 'word', word } — 제안한 이름과 무엇으로 묶었는지 */
  suggestion_json: string
  /** 마지막으로 셌을 때 이 꼴의 자료 수 */
  item_count: number
  /** { action, categoryId, ruleId, createdCategory, remember } */
  answer_json: string | null
  created_at: Millis
  updated_at: Millis
  answered_at: Millis | null
  answered_by_member_id: MemberId | null
}
