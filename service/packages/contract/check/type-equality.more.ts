/**
 * 형식 동등 단언(나머지 요청) — 구성원, 설정, 카테고리, 코디네이터, LLM, 데이터세트, 이름 사전.
 *
 * views 에 다시 적어 둔 형식은 지금의 사본과 같아야 하므로 함께 견줍니다. web 이 바뀌어 여기서 오류가 나면 views 의 해당 파일을 고칩니다.
 */
import type * as viewsCategories from '@views/categories.ts'
import type * as viewsCoordinator from '@views/coordinator.ts'
import type * as viewsDatasets from '@views/datasets.ts'
import type * as viewsDirectory from '@views/directory.ts'
import type * as viewsLlm from '@views/llm.ts'
import type * as viewsMembers from '@views/members.ts'
import type * as viewsSettings from '@views/settings.ts'
import type * as webCategories from '@web-api/categories.ts'
import type * as webCoordinator from '@web-api/coordinator.ts'
import type * as webDatasets from '@web-api/datasets.ts'
import type * as webDirectory from '@web-api/directory.ts'
import type * as webLlm from '@web-api/llm.ts'
import type * as webMembers from '@web-api/members.ts'
import type * as webSettings from '@web-api/settings.ts'
import type { Expect, Same } from './type-assert.ts'

export type MembersAssertions = [Expect<Same<viewsMembers.MemberList, webMembers.MemberList>>]

export type SettingsAssertions = [
  Expect<Same<viewsSettings.QuestionIntensitySetting, webSettings.QuestionIntensitySetting>>,
  Expect<Same<viewsSettings.Settings, webSettings.Settings>>,
]

export type CategoriesAssertions = [
  Expect<Same<viewsCategories.CategoryView, webCategories.CategoryView>>,
  Expect<Same<viewsCategories.CategoryTree, webCategories.CategoryTree>>,
  Expect<Same<viewsCategories.CategoryDetail, webCategories.CategoryDetail>>,
]

export type CoordinatorAssertions = [
  Expect<Same<viewsCoordinator.QuestionInbox, webCoordinator.QuestionInbox>>,
  Expect<Same<viewsCoordinator.SuggestionList, webCoordinator.SuggestionList>>,
  Expect<Same<viewsCoordinator.Rulebook, webCoordinator.Rulebook>>,
  Expect<Same<viewsCoordinator.AssumptionList, webCoordinator.AssumptionList>>,
]

export type LlmAssertions = [
  Expect<Same<viewsLlm.OutboxRequestView, webLlm.OutboxRequestView>>,
  Expect<Same<viewsLlm.Outbox, webLlm.Outbox>>,
  Expect<Same<viewsLlm.LlmStatus, webLlm.LlmStatus>>,
]

export type DatasetsAssertions = [
  Expect<Same<viewsDatasets.DatasetView, webDatasets.DatasetView>>,
  Expect<Same<viewsDatasets.DatasetSuggestionCard, webDatasets.DatasetSuggestionCard>>,
  Expect<Same<viewsDatasets.DatasetList, webDatasets.DatasetList>>,
]

export type DirectoryAssertions = [Expect<Same<viewsDirectory.Directory, webDirectory.Directory>>]
