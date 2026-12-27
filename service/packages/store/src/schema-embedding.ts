/**
 * 임베딩 설정의 표 형식(이주 0010-embedding). schema.ts 의 Database 가 이 표를 싣습니다.
 */
import type { MemberId, WorkspaceId } from '@ragdb/contract'

type Millis = number

/** 작업 공간의 임베딩 설정 한 줄. 줄이 없으면 '끔'입니다 */
export interface EmbeddingConfigTable {
  workspace_id: WorkspaceId
  /** 'off' 끔 · 'ollama' 이 PC의 Ollama · 'openai' API 키의 임베딩 API(OpenAI 호환) · 'fake' 시험용(글자 n-gram 해시) */
  provider: string
  /** openai 일 때의 주소(예: https://api.openai.com/v1). 그 밖에는 null */
  base_url: string | null
  model: string | null
  /** 벡터의 길이. 처음 계산한 뒤에 적습니다 */
  dims: number | null
  /** 밖으로 글이 나가는 연결일 때 사용자가 승인한 대상('<주소>|<모델>', 내 Claude · 명령줄에서 찾는 말까지면 뒤에 '|queries:everywhere'). 대상이 바뀌면 다시 승인받습니다 */
  approved_target: string | null
  approved_at: Millis | null
  approved_by: MemberId | null
  /** 마지막 계산 오류(화면에 그대로 보입니다). 계산이 다시 되면 지웁니다 */
  last_error: string | null
  last_error_at: Millis | null
  updated_at: Millis
}
