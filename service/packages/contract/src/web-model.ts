/**
 * 화면(web) 형식으로 가는 문 — service 코드는 web 형식을 여기서만 가져옵니다.
 *
 * 가리키는 곳은 web 폴더가 아니라 service 안에 떠 둔 사본(../web-snapshot)입니다.
 * 사본은 `npm run contract:snapshot` 이 뜨고, `npm run contract:check` 가 살아 있는 web 과 비교합니다.
 * 형식만 내보냅니다(실행 값은 product-definitions.ts).
 */
export type * from '../web-snapshot/model/activity.ts'
export type * from '../web-snapshot/model/category.ts'
export type * from '../web-snapshot/model/common.ts'
export type * from '../web-snapshot/model/coordinator.ts'
export type * from '../web-snapshot/model/dataset.ts'
// ids.ts 는 이름을 하나씩 적습니다(값 ID_PREFIX 가 service 의 ids.ts 와 이름이 겹칩니다).
export type {
  ActivityId,
  AssumptionId,
  BatchId,
  BuildId,
  CategoryGroupId,
  CategoryId,
  ChunkId,
  DatasetId,
  DialogueId,
  DuplicateGroupId,
  ItemId,
  LlmConnectionId,
  MemberId,
  OrgId,
  OutboxRequestId,
  PartyId,
  PersonId,
  ProductProjectId,
  QuestionId,
  RepoId,
  RuleId,
  SourceId,
  SuggestionId,
  TestQuestionId,
  TransmissionId,
  VersionChainId,
  WorkProjectId,
} from '../web-snapshot/model/ids.ts'
export type * from '../web-snapshot/model/item.ts'
export type * from '../web-snapshot/model/llm.ts'
export type * from '../web-snapshot/model/scene.ts'
export type * from '../web-snapshot/model/source.ts'
export type * from '../web-snapshot/model/world.ts'
export type { SceneId } from '../web-snapshot/demo/state.ts'
