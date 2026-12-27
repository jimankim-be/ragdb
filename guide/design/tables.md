# 표와 칸

> 읽을 때: 어느 표의 어느 칸에 무엇이 있는지, 그 표를 어느 이주가 만들었는지 찾을 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

이주를 모두 돌린 임시 장부에서 읽었습니다. 뜻은 표 형식 파일의 주석이고, 빈 칸은 주석이 없는 것입니다. 표 형식의 약속(ID, 시각, 참과 거짓)은 `service/packages/store/src/schema.ts`의 머리말에 있습니다.

- 형의 `→`는 참조 조건입니다. `workspace_id`가 `workspace.id`를 가리키는 것은 적지 않습니다.
- 뜻으로 찾기의 벡터 파일(`vectors.db`)은 여기에 없습니다. 꼴은 `service/apps/server/src/embedding/vector-schema.ts`에 있습니다.

## workspace.db (표 56개)

### activity

활동 기록(덧붙이기 전용). 다른 표를 FK 없이 ID 로만 가리킵니다

- 형식: `ActivityTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `project_id` | text, 비울 수 있음 |  |
| `at` | bigint |  |
| `actor_type` | text | 화면의 ActivityActor.type: 'member' \| 'coordinator' \| 'rule' \| 'auto' \| 'my-llm' |
| `actor_member_id` | text, 비울 수 있음 |  |
| `actor_ref` | text, 비울 수 있음 | 주체가 가리키는 것(규칙이면 규칙 ID) |
| `kind` | text |  |
| `text` | text |  |
| `item_count` | integer |  |
| `undoable` | integer |  |
| `undone` | integer |  |
| `detail_json` | text, 비울 수 있음 | { before, after } JSON. 없으면 null |
| `refs_json` | text | 화면의 Activity.refs JSON |
| `outbound` | integer | 자료가 밖으로 나간 일이면 1 |
| `batch_id` | text, 비울 수 있음 |  |
| `item_id` | text, 비울 수 있음 |  |

### archive_member

압축 파일에서 꺼낸 자료 하나의 출처

- 형식: `ArchiveMemberTable` (`service/packages/store/src/schema-archive.ts`)
- 이주: `service/packages/store/src/migrations/0004-archive-scope.ts`
- 유일: (workspace_id, item_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `item_id` | text | 꺼낸 자료 |
| `parent_item_id` | text | 그 자료가 들어 있던 압축 파일 자료(겹쳐 든 압축 파일이면 바로 위의 것) |
| `inner_path` | text | 압축 파일 안의 경로(보여 줄 모양, 구분자 /) |
| `depth` | integer | 겹친 깊이. 디스크의 압축 파일에서 바로 꺼냈으면 1 |
| `created_at` | bigint |  |

### batch

투입 묶음

- 형식: `BatchTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (workspace_id, no)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `source_id` | text, → `source.id` |  |
| `no` | integer | 화면의 '묶음 #31'. 작업 공간 안에서 1부터 늘어납니다 |
| `method` | text |  |
| `label` | text | 무엇을 넣었나. 예: 'library-docs/ 폴더' |
| `scope_path` | text, 비울 수 있음 | 범위의 상대 경로(보여 줄 모양). 비면(null) 수집 경로 전체 |
| `scope_key` | text, 비울 수 있음 | 범위의 경로 열쇠. '사라짐' 판정은 이 범위 안에서만 합니다 |
| `storage` | text | 이 묶음의 보관 방식 |
| `scan_mode` | text, 비울 수 있음 |  |
| `status` | text |  |
| `actor_type` | text | 누가 넣었나(화면의 Batch.by): 'member' \| 'auto' \| 'my-claude' |
| `actor_member_id` | text, 비울 수 있음 |  |
| `git_branch` | text, 비울 수 있음 | 수집 경로의 뿌리가 저장소일 때 그때의 가지와 HEAD. 저장소가 여럿이면 git_repo 에 저장소별로 적습니다 |
| `git_head` | text, 비울 수 있음 |  |
| `options_json` | text, 비울 수 있음 | 받을 때의 선택(rehash, copyLimitBytes, mode 등). JSON |
| `started_at` | bigint |  |
| `finished_at` | bigint, 비울 수 있음 |  |
| `paused_at` | bigint, 비울 수 있음 | 잠시 멈춘 시각. 멈춘 묶음의 작업은 집지 않습니다 |
| `reverted_at` | bigint, 비울 수 있음 | 되돌린 시각(되돌리기 기능은 아직 없습니다. 자리만 둡니다) |

### batch_entry

훑은 한 줄. 영수증과 깔때기 숫자는 저장하지 않고 이 표를 셉니다

- 형식: `BatchEntryTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (batch_id, path_key)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `batch_id` | text, → `batch.id` |  |
| `source_id` | text, → `source.id` |  |
| `seq` | integer | 묶음 안에서의 순서(0부터) |
| `rel_path` | text | 상대 경로(보여 줄 모양) |
| `path_key` | text | 경로 열쇠. 묶음 안에서 유일합니다 |
| `is_dir` | integer | 폴더 줄이면 1 (폴더 걷기에서 폴더 이름 규칙이나 .gitignore 에 걸린 폴더, 링크인 폴더) |
| `size_bytes` | bigint, 비울 수 있음 |  |
| `mtime_ms` | bigint, 비울 수 있음 |  |
| `outcome` | text |  |
| `reason` | text, 비울 수 있음 | 제외·받지 않음의 사유(ExcludeReason \| NotReceivedReason) |
| `rule_id` | text, 비울 수 있음 | 제외한 규칙 |
| `detail` | text, 비울 수 있음 | 사유에 덧붙이는 말(오류 글 등). 자료의 본문은 넣지 않습니다 |
| `sha256` | text, 비울 수 있음 |  |
| `blob_reused` | integer, 비울 수 있음 | 받았는데 blob 은 이미 있었으면 1 |
| `storage` | text, 비울 수 있음 | 이 줄을 어떻게 두었나 |
| `repo_id` | text, 비울 수 있음 |  |
| `git_tracked` | integer, 비울 수 있음 | git 이 추적 중인 파일이면 1, 추적하지 않으면 0, git 목록이 아니면 null |
| `git_blob_id` | text, 비울 수 있음 | git 색인의 blob ID(ls-files -s) |
| `item_id` | text, 비울 수 있음 | 결과 자료 · 판 · 그 전의 판(되돌리기의 재료) |
| `revision_id` | text, 비울 수 있음 |  |
| `prev_revision_id` | text, 비울 수 있음 |  |
| `decided_at` | bigint, 비울 수 있음 |  |

### blob

원본 덩어리. 열쇠는 (workspace_id, sha256). 완전 동일 중복의 범위는 작업 공간입니다

- 형식: `BlobTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (workspace_id, sha256)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `sha256` | text | 소문자 16진수 64자 |
| `size_bytes` | bigint |  |
| `storage` | text | copied: 보관소에 파일이 있음 · referenced: 위치만 기억. referenced → copied 로만 올립니다 |
| `created_at` | bigint |  |

### category

카테고리. 작업 공간에 하나씩 있고 프로젝트는 보는 범위만 정합니다. kind: topic(주제) · repo(저장소 하나가 통째로). stage: candidate(알아서 만든 후보) · confirmed(사람이 만들었거나 확인함). 합치면 merged_into_id 를 적고 지움 표시를 합니다.

- 형식: `CategoryTable` (`service/packages/store/src/schema-classify.ts`)
- 이주: `service/packages/store/src/migrations/0006-classify.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `kind` | text | topic: 주제 · repo: 저장소 하나가 통째로 한 카테고리 |
| `stage` | text | candidate: 알아서 만든 후보 · confirmed: 사람이 만들었거나 확인함 |
| `name` | text |  |
| `name_key` | text | 이름을 견줄 때 쓰는 꼴(NFC, 소문자, 빈칸·기호 없음) |
| `keywords_json` | text | 이 카테고리를 가리키는 다른 낱말들(합친 카테고리의 옛 이름 등). string[] |
| `repo_id` | text, 비울 수 있음 |  |
| `origin` | text | auto: 분류기가 만듦 · user: 사람이 만듦 · answer: 질문의 답으로 만듦 |
| `basis_json` | text, 비울 수 있음 | 왜 만들었는지: { type: 'folder' \| 'repo' \| 'question', value } |
| `merged_into_id` | text, 비울 수 있음 | 다른 카테고리에 합쳤으면 그 카테고리 |
| `created_by` | text, 비울 수 있음 |  |
| `created_at` | bigint |  |
| `updated_at` | bigint |  |
| `deleted_at` | bigint, 비울 수 있음 | 없앴거나 합쳤으면 그때. 없앤 후보는 같은 이름으로 다시 알아서 만들지 않습니다 |

### classify_question

질문함의 물음 하나(같은 꼴의 자료 묶음). signature 가 꼴의 열쇠입니다.

- 형식: `ClassifyQuestionTable` (`service/packages/store/src/schema-classify.ts`)
- 이주: `service/packages/store/src/migrations/0006-classify.ts`
- 유일: (workspace_id, kind, signature)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `kind` | text | place: 이 묶음은 어디에 둘까요 |
| `signature` | text |  |
| `status` | text | open: 답을 기다림 · answered: 답함 · later: 나중에 |
| `suggestion_json` | text | { name, basis: 'name' \| 'word', word } — 제안한 이름과 무엇으로 묶었는지 |
| `item_count` | integer | 마지막으로 셌을 때 이 꼴의 자료 수 |
| `answer_json` | text, 비울 수 있음 | { action, categoryId, ruleId, createdCategory, remember } |
| `created_at` | bigint |  |
| `updated_at` | bigint |  |
| `answered_at` | bigint, 비울 수 있음 |  |
| `answered_by_member_id` | text, 비울 수 있음 |  |

### classify_state

자료마다 분류기가 마지막으로 본 결과: placed · unplaced(아직 자리 없음) · asked(질문함에 있음) · aside(정리 대상이 아닐 수 있음). candidates_json 은 후보와 신호(찾은 주체 detector 포함), features_json 은 제목·자주 나오는 낱말(판이 같으면 다시 읽지 않음).

- 형식: `ClassifyStateTable` (`service/packages/store/src/schema-classify.ts`)
- 이주: `service/packages/store/src/migrations/0006-classify.ts`
- 유일: (item_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `item_id` | text, → `item.id` |  |
| `revision_id` | text, 비울 수 있음 | 분류기가 본 판 |
| `engine_version` | text |  |
| `status` | text | placed: 카테고리가 붙음 · unplaced: 아직 자리 없음 · asked: 질문함에 있음 · aside: 정리 대상이 아닐 수 있음(결정 전이거나 뺌) |
| `aside_kind` | text, 비울 수 있음 | 정리 대상이 아닐 수 있는 것의 갈래(installer · partial · temp · archive · capture · media). 아니면 null |
| `aside_decision` | text, 비울 수 있음 | 그 갈래에 내린 결정. excluded: 뺌(프로젝트에서 보이지 않음) · kept: 자료로 둠 · null: 결정 전 |
| `signature` | text, 비울 수 있음 | 같은 꼴의 자료를 묶는 열쇠(예: 'name:견적서'). 없으면 null |
| `candidates_json` | text | 후보: [{ categoryId, name, signals: [{ type, text }], detector }] — LLM 보강은 detector 를 달리해 얹습니다 |
| `features_json` | text, 비울 수 있음 | 읽어 낸 글에서 뽑은 제목과 자주 나오는 낱말: { title, words } — 판이 같으면 다시 읽지 않습니다 |
| `classified_at` | bigint |  |

### code_name

코드 파일 하나에서 뽑은 이름 하나

- 형식: `CodeNameTable` (`service/packages/store/src/schema-drift.ts`)
- 이주: `service/packages/store/src/migrations/0009-drift-mail.ts`
- 유일: (workspace_id, item_id, kind, name_key)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `item_id` | text |  |
| `revision_id` | text | 이 이름을 마지막으로 본 판 |
| `kind` | text |  |
| `name` | text | 코드에 적힌 모양 |
| `name_key` | text | 견줄 때 쓰는 모양(소문자, API 주소는 변수 자리를 하나로) |
| `line` | integer | 마지막으로 본 판에서의 줄 번호(1부터) |
| `seen_at` | bigint | 마지막으로 본 때 |
| `gone_at` | bigint, 비울 수 있음 | 파일의 새 판에서 보이지 않게 된 때. 지금도 있으면 null |

### content_finding

내용 하나에서 규칙 하나가 걸린 결과. 찾은 값 자체는 적지 않습니다(가린 꼴만)

- 형식: `ContentFindingTable` (`service/packages/store/src/schema-quarantine.ts`)
- 이주: `service/packages/store/src/migrations/0002-quarantine.ts`
- 유일: (workspace_id, sha256, detector, rule_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `sha256` | text |  |
| `detector` | text | 찾은 주체. 규칙 검사는 'rule'. LLM 보강이 생기면 다른 값으로 같은 표에 얹습니다 |
| `rule_id` | text |  |
| `type` | text |  |
| `kind` | text |  |
| `hit_count` | integer | 걸린 자리 수 |
| `distinct_count` | integer | 서로 다른 값의 수 |
| `active` | integer | 격리 기준을 넘었으면 1. 0 은 후보로만 남긴 것 |
| `confidence` | text | 확신 정도: 'high' \| 'medium' \| 'low' |
| `samples_json` | text | [{ line, masked }] — 읽어 낸 글의 줄 번호와 가린 값 |
| `note` | text, 비울 수 있음 | 근거를 적는 자리(규칙 검사는 비워 둡니다) |
| `created_at` | bigint |  |

### content_screening

내용 하나를 격리 규칙으로 검사한 기록. 걸린 것이 없어도 남습니다(다시 검사할 것을 고르는 데 씁니다)

- 형식: `ContentScreeningTable` (`service/packages/store/src/schema-quarantine.ts`)
- 이주: `service/packages/store/src/migrations/0002-quarantine.ts`
- 유일: (workspace_id, sha256)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `sha256` | text |  |
| `rules_version` | text | 검사에 쓴 규칙의 판(core 의 SCREENING_RULES_VERSION) |
| `screened_at` | bigint |  |

### dataset

이름 붙인 자료 묶음. 자료 목록이 아니라 고르는 조건을 저장합니다

- 형식: `DatasetTable` (`service/packages/store/src/schema-datasets.ts`)
- 이주: `service/packages/store/src/migrations/0007-datasets.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 | 'dst_' 로 시작 |
| `workspace_id` | text |  |
| `name` | text |  |
| `note` | text | 한 줄 소개. 없으면 빈 글자 |
| `recipe_json` | text | 고르는 조건(contract v1 의 DatasetRecipe). JSON |
| `chunk_json` | text | 조각 나누기 설정(contract v1 의 ChunkOptions). JSON |
| `created_at` | bigint |  |
| `updated_at` | bigint |  |
| `deleted_at` | bigint, 비울 수 있음 | 지운 시각. 써 낸 파일은 건드리지 않습니다 |

### derivation

파생물 — 입력 + 처리기 + 판 + 설정 해시로 열쇠를 매긴 것. kind 'text'  읽어 낸 글. input_key = 원본의 sha256 kind 'fts'   낱말 색인 단위. input_key = 단위 ID (종류가 revision 이면 자료 판 ID)

- 형식: `DerivationTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (workspace_id, kind, input_key, processor, processor_version, config_hash)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `kind` | text |  |
| `input_key` | text | 입력의 열쇠(위 설명) |
| `unit_kind` | text, 비울 수 있음 | fts 일 때 단위의 종류('revision'). text 면 null |
| `revision_id` | text, 비울 수 있음 | fts 일 때 부모 자료 판. text 면 null |
| `processor` | text |  |
| `processor_version` | text |  |
| `config_hash` | text | 설정 해시(16진수) |
| `grade` | text | 기능 등급 |
| `status` | text |  |
| `failure_reason` | text, 비울 수 있음 |  |
| `failure_detail` | text, 비울 수 있음 |  |
| `quality` | text, 비울 수 있음 |  |
| `method` | text, 비울 수 있음 |  |
| `chars` | integer, 비울 수 있음 |  |
| `pages` | integer, 비울 수 있음 |  |
| `output_path` | text, 비울 수 있음 | 결과 파일의 상대 경로(데이터 폴더 기준, 구분자 /). 없으면 null |
| `created_at` | bigint |  |
| `updated_at` | bigint |  |

### disk_cleanup_item

비우기의 줄 하나(0015). 찾은 줄에서 필요한 것을 베껴 둡니다

- 형식: `DiskCleanupItemTable` (`service/packages/store/src/schema-disk.ts`)
- 이주: `service/packages/store/src/migrations/0015-disk-cleanup.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `run_id` | text, 기본 키 |  |
| `no` | integer, 기본 키 | 이 비우기 안의 차례(0 부터). 실행하려는 줄이 앞, 미리 뺀 줄이 뒤 |
| `workspace_id` | text |  |
| `seq` | integer | 그 찾기의 줄 번호 |
| `root_key` | text |  |
| `root_path` | text |  |
| `rel_path` | text |  |
| `path_key` | text |  |
| `name` | text |  |
| `entry_kind` | text | 'file' \| 'dir' |
| `rule` | text |  |
| `way` | text | 'purge' \| 'trash' |
| `size_bytes` | bigint, 비울 수 있음 |  |
| `shared_bytes` | bigint, 비울 수 있음 | 폴더: 하드 링크 파일의 크기(찾을 때의 값) |
| `file_count` | integer, 비울 수 있음 |  |
| `mtime_ms` | bigint, 비울 수 있음 | 파일: 찾을 때의 고친 날 |
| `remake` | text, 비울 수 있음 |  |
| `repo_name` | text, 비울 수 있음 |  |
| `outcome` | text | contract v1 의 DISK_CLEANUP_OUTCOMES |
| `reason` | text, 비울 수 있음 | contract v1 의 DISK_CLEANUP_REASONS |
| `detail` | text, 비울 수 있음 | 까닭 글에 끼울 짧은 값(오류 코드 · 남은 파일 수 · 지운 파일 수) |
| `started_at` | bigint, 비울 수 있음 |  |
| `finished_at` | bigint, 비울 수 있음 |  |

### disk_cleanup_run

비우기 한 번(0015). 지우지 않습니다

- 형식: `DiskCleanupRunTable` (`service/packages/store/src/schema-disk.ts`)
- 이주: `service/packages/store/src/migrations/0015-disk-cleanup.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `scan_id` | text |  |
| `status` | text | 'running' \| 'done' \| 'stopped' \| 'halted' \| 'failed' |
| `error` | text, 비울 수 있음 |  |
| `planned_json` | text | { purge: Sum, trash: Sum, total } — 확인 장에서 누른 숫자와 실행하려던 줄 수 |
| `totals_json` | text, 비울 수 있음 | 끝날 때 한 번: contract v1 의 DiskCleanupTotals (JSON). 없으면 줄에서 셉니다 |
| `drives_json` | text, 비울 수 있음 | 끝날 때 한 번: DiskCleanupState.drives (JSON) |
| `started_at` | bigint |  |
| `finished_at` | bigint, 비울 수 있음 |  |
| `member_id` | text, 비울 수 있음 |  |

### disk_cleanup_setting

지우기를 켠 값(0015). 작업 공간마다 한 줄, 줄이 없으면 꺼짐

- 형식: `DiskCleanupSettingTable` (`service/packages/store/src/schema-disk.ts`)
- 이주: `service/packages/store/src/migrations/0015-disk-cleanup.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text, 기본 키 |  |
| `enabled` | integer | 1 이면 켜짐 |
| `changed_at` | bigint |  |
| `member_id` | text, 비울 수 있음 |  |

### disk_dismiss

"비울 것이 아님"으로 뺀 자리

- 형식: `DiskDismissTable` (`service/packages/store/src/schema-disk.ts`)
- 이주: `service/packages/store/src/migrations/0013-disk.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text, 기본 키 |  |
| `root_key` | text, 기본 키 |  |
| `path_key` | text, 기본 키 |  |
| `dismissed_at` | bigint |  |
| `member_id` | text, 비울 수 있음 |  |

### disk_finding

찾은 줄

- 형식: `DiskFindingTable` (`service/packages/store/src/schema-disk.ts`)
- 이주: `service/packages/store/src/migrations/0013-disk.ts`
- 칸을 더한 이주: `service/packages/store/src/migrations/0014-disk-drives.ts` (`place_kind`)

| 칸 | 형 | 뜻 |
|---|---|---|
| `scan_id` | text, 기본 키 |  |
| `seq` | integer, 기본 키 |  |
| `workspace_id` | text |  |
| `survey_id` | text | 쓰지 않습니다(늘 빈 글자). 0013 의 NOT NULL 열이라 남아 있습니다 |
| `root_key` | text | 드라이브 뿌리의 열쇠('c:')와 원래 모양('C:\\'). 경로는 늘 root_path 에서 만듭니다 |
| `root_path` | text |  |
| `place_label` | text | 드라이브 이름표('C:') |
| `rel_path` | text | 드라이브 안의 상대 경로(구분자 /) |
| `path_key` | text |  |
| `name` | text |  |
| `entry_kind` | text | 'file' \| 'dir' |
| `rule` | text | contract v1 의 DISK_RULES |
| `state` | text | 'listed' \| 'held-recent' \| 'held-cloud' \| 'dismissed' \| 'kept' \| 'removed' \| 'changed' \| 'partial' \| 'unverified'(뒤의 넷은 비우기가 만듭니다) |
| `size_bytes` | bigint, 비울 수 있음 | 폴더는 안의 합(다른 곳과 함께 쓰는 크기는 빼고) |
| `shared_bytes` | bigint, 비울 수 있음 | 폴더만: 하드 링크라 지워도 돌아오지 않는 크기 |
| `size_floor` | integer | 1 이면 다 재지 못함(이보다 큽니다) |
| `file_count` | integer, 비울 수 있음 | 폴더만 |
| `mtime_ms` | bigint, 비울 수 있음 |  |
| `detail` | text, 비울 수 있음 | 규칙이 쓰는 짧은 글(본디 이름, 잠금 파일 이름, 갈래 낱말). 남길 벌을 못 정한 묶음의 줄에는 그 까닭 |
| `repo_no` | integer, 비울 수 있음 | 이 찾기 안에서만 뜻이 있는 저장소 번호(저장소 밖의 폴더는 그 폴더마다 하나) |
| `repo_name` | text, 비울 수 있음 |  |
| `repo_rel` | text, 비울 수 있음 | 저장소(저장소 밖의 폴더면 그 폴더가 든 자리)의 곳 안 상대 경로. 곳 자신이면 빈 글자 |
| `repo_touched_ms` | bigint, 비울 수 있음 |  |
| `remake` | text, 비울 수 있음 | "npm ci" 같은, 적어 주기만 하는 명령 |
| `dup_group` | integer, 비울 수 있음 | 이 찾기 안에서만 뜻이 있는 묶음 번호 |
| `keep_why` | text, 비울 수 있음 | kept 줄: 'received' \| 'tidy' \| 'earliest' |
| `place_kind` | text, 비울 수 있음 | 그 줄이 있는 알려진 곳: 'downloads' \| 'desktop' \| 'documents' \| null (0014) |

### disk_scan

「비울 것 찾기」 한 번

- 형식: `DiskScanTable` (`service/packages/store/src/schema-disk.ts`)
- 이주: `service/packages/store/src/migrations/0013-disk.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `status` | text | 'running' \| 'done' \| 'failed' \| 'canceled' |
| `error` | text, 비울 수 있음 |  |
| `stats_json` | text, 비울 수 있음 | 끝났을 때만: contract v1 의 DiskScanStats (JSON) |
| `summary_json` | text, 비울 수 있음 | 끝낼 때 한 번 셈한 값: 훑은 드라이브 · 훑지 않은 곳 · 판정하지 않은 것의 합 · 합계 (JSON). 뺌 · 되돌리기 때 합계만 고칩니다 |
| `started_at` | bigint |  |
| `finished_at` | bigint, 비울 수 있음 |  |
| `member_id` | text, 비울 수 있음 |  |

### disk_size_row

「크기와 나이로 보기」의 줄(0014). 찾기와 함께 태어나고 함께 지워집니다

- 형식: `DiskSizeRowTable` (`service/packages/store/src/schema-disk.ts`)
- 이주: `service/packages/store/src/migrations/0014-disk-drives.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `scan_id` | text, 기본 키 |  |
| `tab` | text, 기본 키 | 'big' \| 'old' \| 'shots' \| 'folders' |
| `no` | integer, 기본 키 | 갈래 안의 번호: 모든 드라이브의 담은 줄을 합쳐 크기 큰 것부터(같으면 path_key 차례), 0 부터 |
| `workspace_id` | text |  |
| `drive_id` | text |  |
| `drive_label` | text |  |
| `root_key` | text |  |
| `root_path` | text |  |
| `rel_path` | text |  |
| `path_key` | text |  |
| `name` | text |  |
| `entry_kind` | text | 'file' \| 'dir' |
| `size_bytes` | bigint, 비울 수 있음 |  |
| `size_floor` | integer |  |
| `file_count` | integer, 비울 수 있음 | 폴더만 |
| `mtime_ms` | bigint, 비울 수 있음 | 파일만 |
| `area` | text, 비울 수 있음 | 크기만 잰 곳의 갈래: 'app-data' \| 'tool-home' \| 'cache' \| 'program' \| 'other-user'. 동기화 폴더 아래의 줄은 'cloud'. 그 밖은 null |

### doc_look

문서에서 읽은 사실. 자료마다 한 줄이고 프로젝트와 상관없습니다. 단서와 갈래는 적지 않습니다(읽을 때 셈합니다). title · shape 는 본문에서 나온 것이라, 본문을 내보여도 되는 자료(bodyVisibleItems)일 때만 내보입니다.

- 형식: `DocLookTable` (`service/packages/store/src/schema-docs.ts`)
- 이주: `service/packages/store/src/migrations/0016-doc-kind.ts`
- 유일: (workspace_id, item_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `item_id` | text |  |
| `revision_id` | text | 읽은 판. 지금 판과 다르면 다시 읽습니다 |
| `version` | integer | 읽는 규칙의 판 |
| `has_text` | integer | 읽어 낸 글이 있었나. 0 인데 글이 생기면 다시 읽습니다 |
| `title` | text, 비울 수 있음 | 첫 제목 한 줄(그림 · 링크 주소 · HTML 을 뗀 글자, 120자). 제목이 없으면 null |
| `sections` | integer, 비울 수 있음 | 절 수. 셀 수 없는 꼴이면 null |
| `spec` | text, 비울 수 있음 | 명세 파일이면 그 꼴. 부품으로 딸려 온 자리(vendor · tests …)의 것은 null 로 적습니다 |
| `shape` | text, 비울 수 있음 |  |
| `mail_domain` | text, 비울 수 있음 | 메일 첨부면 보낸이의 도메인(소문자), 읽지 못했으면 빈 글. 첨부가 아니면 null. 안팎은 적지 않고 그때그때 셈합니다 |
| `committed_at` | bigint, 비울 수 있음 | 이 파일의 마지막 커밋. 저장소 밖이거나 커밋에 없으면 null |
| `dated_head` | text, 비울 수 있음 | committed_at 을 물었을 때의 HEAD. 저장소의 지금 HEAD 와 다르면 다시 묻습니다. 묻지 않았으면 null |
| `looked_at` | bigint |  |

### doc_mention

문서의 글에 적힌 이름 하나와 판정

- 형식: `DocMentionTable` (`service/packages/store/src/schema-drift.ts`)
- 이주: `service/packages/store/src/migrations/0009-drift-mail.ts`
- 유일: (workspace_id, item_id, seq)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `item_id` | text |  |
| `revision_id` | text |  |
| `seq` | integer | 문서 안에서의 차례(0부터) |
| `kind` | text |  |
| `name` | text |  |
| `name_key` | text |  |
| `line` | integer | 읽어 낸 글의 줄 번호(1부터) |
| `in_code` | integer | 코드 표시(백틱 · 코드 블록) 안에 적혀 있었나 |
| `status` | text |  |
| `confidence` | text, 비울 수 있음 | 어긋남 후보의 확신 정도: high \| medium \| low. 후보가 아니면 null |
| `evidence` | text, 비울 수 있음 | 판정의 근거(사람이 읽는 한 줄) |
| `ref_item_id` | text, 비울 수 있음 | 코드에서 (마지막으로) 보인 파일 |
| `ref_line` | integer, 비울 수 있음 |  |
| `ref_gone_at` | bigint, 비울 수 있음 | 그 파일에서 보이지 않게 된 때 |
| `suggestion` | text, 비울 수 있음 | 바뀐 이름일 수 있는 후보(예: 같은 파일 이름의 다른 경로) |
| `decided_by` | text | 누가 판정했나: rule(규칙). 나중에 LLM 이 다시 보면 값이 달라집니다 |
| `resolved_at` | bigint |  |

### doc_stale

문서의 날짜와, 그 문서가 가리키는 코드의 마지막 변경 날짜.

- 형식: `DocStaleTable` (`service/packages/store/src/schema-drift.ts`)
- 이주: `service/packages/store/src/migrations/0009-drift-mail.ts`
- 유일: (workspace_id, item_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `item_id` | text |  |
| `doc_at` | bigint, 비울 수 있음 | 문서의 날짜 |
| `doc_basis` | text, 비울 수 있음 | commit: 그 파일의 마지막 커밋 · mtime: 파일을 고친 시각 |
| `code_at` | bigint, 비울 수 있음 | 문서가 가리키는 코드 가운데 가장 늦게 바뀐 것의 날짜 |
| `code_basis` | text, 비울 수 있음 |  |
| `code_item_id` | text, 비울 수 있음 |  |
| `gap_days` | integer, 비울 수 있음 | 코드가 문서보다 며칠 뒤인가(문서가 더 새것이면 0) |
| `input_key` | text, 비울 수 있음 | 이 값을 낸 재료(문서 판과 견준 코드 판들)의 표지. 달라지면 다시 계산합니다 |
| `computed_at` | bigint |  |

### drift_ignore

사용자가 '무시'한 이름(문서 하나에서, 또는 doc_item_id '*' 로 모든 문서에서).

- 형식: `DriftIgnoreTable` (`service/packages/store/src/schema-drift.ts`)
- 이주: `service/packages/store/src/migrations/0009-drift-mail.ts`
- 유일: (workspace_id, doc_item_id, kind, name_key)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `doc_item_id` | text | 문서 자료 ID. 모든 문서에서 무시하면 '*' |
| `kind` | text | 이름의 종류(MentionKind). '오래됐을 수 있음'을 무시한 줄은 'stale' |
| `name_key` | text |  |
| `name` | text |  |
| `created_at` | bigint |  |

### drift_scan

어느 자료의 어느 판까지 이름을 뽑았는지(같은 판을 두 번 읽지 않게).

- 형식: `DriftScanTable` (`service/packages/store/src/schema-drift.ts`)
- 이주: `service/packages/store/src/migrations/0009-drift-mail.ts`
- 유일: (workspace_id, item_id, role)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `item_id` | text | 자료 ID. role 이 epoch 이면 '*' |
| `revision_id` | text |  |
| `role` | text | code: 이름을 뽑음 · doc: 적힌 이름을 뽑음 · resolve: 문서의 이름을 코드와 견줌 · epoch: 코드의 이름이 마지막으로 바뀐 때(item_id '*') |
| `version` | integer | 뽑는 규칙의 판. 규칙을 바꾸면 올려서 다시 뽑습니다 |
| `scanned_at` | bigint |  |

### egress_log

전송 관문을 지난 것 한 건. 나간 글 자체는 적지 않습니다

- 형식: `EgressLogTable` (`service/packages/store/src/schema-egress.ts`)
- 이주: `service/packages/store/src/migrations/0008-egress.ts`
- 칸을 더한 이주: `service/packages/store/src/migrations/0011-llm.ts` (`tokens_est`, `tokens_in`, `tokens_out`)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 | egr_<ULID 꼴이 아닌 무작위 16진수> |
| `workspace_id` | text |  |
| `at` | bigint |  |
| `channel` | text | 나간 길: 'mcp'(내 Claude 가 읽어 감). 나중에 'llm'(LLM 호출) · 'export'(내보내기)가 같은 표에 얹힙니다 |
| `destination` | text | 어디로: 받는 쪽이 밝힌 이름(예: 'claude-code 2.1.0'). 모르면 '알 수 없는 MCP 클라이언트' |
| `action` | text | 무엇을 했나: 도구 이름(예: 'read_item') |
| `outcome` | text | 'sent' 내보냄 · 'refused' 막음 |
| `reason` | text, 비울 수 있음 | 막은 까닭(내보냈으면 null) |
| `summary` | text | 한 줄 설명(화면에 그대로 보입니다) |
| `item_count` | integer | 이 건에 든 자료 수 |
| `item_ids_json` | text | 자료 ID 목록(앞의 50개까지). JSON 배열 |
| `chars` | integer | 나간 글자 수(막았으면 0) |
| `request_json` | text, 비울 수 있음 | 받은 요청의 인자(찾은 낱말 등). JSON. 없으면 null |
| `decided_by` | text | 내보내도 된다고 정한 주체: 'rule'(규칙). 승인 절차가 생기면 'member' 등이 얹힙니다 |
| `member_id` | text, 비울 수 있음 |  |
| `tokens_est` | integer, 비울 수 있음 | LLM 호출일 때: 보내기 전에 어림한 토큰 수 · 실제 입력 · 실제 출력(이주 0011). 아니면 null |
| `tokens_in` | integer, 비울 수 있음 |  |
| `tokens_out` | integer, 비울 수 있음 |  |

### embedding_config

작업 공간의 임베딩 설정 한 줄. 줄이 없으면 '끔'입니다

- 형식: `EmbeddingConfigTable` (`service/packages/store/src/schema-embedding.ts`)
- 이주: `service/packages/store/src/migrations/0010-embedding.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text, 기본 키 |  |
| `provider` | text | 'off' 끔 · 'ollama' 이 PC의 Ollama · 'openai' API 키의 임베딩 API(OpenAI 호환) · 'fake' 시험용(글자 n-gram 해시) |
| `base_url` | text, 비울 수 있음 | openai 일 때의 주소(예: https://api.openai.com/v1). 그 밖에는 null |
| `model` | text, 비울 수 있음 |  |
| `dims` | integer, 비울 수 있음 | 벡터의 길이. 처음 계산한 뒤에 적습니다 |
| `approved_target` | text, 비울 수 있음 | 밖으로 글이 나가는 연결일 때 사용자가 승인한 대상('<주소>\|<모델>', 내 Claude · 명령줄에서 찾는 말까지면 뒤에 '\|queries:everywhere'). 대상이 바뀌면 다시 승인받습니다 |
| `approved_at` | bigint, 비울 수 있음 |  |
| `approved_by` | text, 비울 수 있음 |  |
| `last_error` | text, 비울 수 있음 | 마지막 계산 오류(화면에 그대로 보입니다). 계산이 다시 되면 지웁니다 |
| `last_error_at` | bigint, 비울 수 있음 |  |
| `updated_at` | bigint |  |

### export_run

써 낸 기록 한 줄

- 형식: `ExportRunTable` (`service/packages/store/src/schema-datasets.ts`)
- 이주: `service/packages/store/src/migrations/0007-datasets.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 | 'exp_' 로 시작 |
| `workspace_id` | text |  |
| `kind` | text | 'index': .md 색인 · 'dataset': 조각 jsonl |
| `dataset_id` | text, 비울 수 있음 |  |
| `out_dir` | text | 써 낸 폴더의 절대 경로 |
| `at` | bigint |  |
| `summary_json` | text | 무엇을 몇 건 썼는지(JSON) |

### git_repo

수집 경로 안에서 찾은 git 저장소. 열쇠는 (source_id, rel_root_key)

- 형식: `GitRepoTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (source_id, rel_root_key)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `source_id` | text, → `source.id` |  |
| `rel_root` | text | 저장소 뿌리의 상대 경로(보여 줄 모양). 수집 경로의 뿌리가 저장소면 빈 글자 |
| `rel_root_key` | text | rel_root 의 경로 열쇠 |
| `name` | text | 폴더 이름 |
| `provider` | text, 비울 수 있음 | 'github' \| 'gitlab' \| 'local' 등. 모르면 null |
| `remote_url` | text, 비울 수 있음 | 원격 주소. `user:token@` 부분은 지우고 저장합니다 |
| `base_branch` | text, 비울 수 있음 | 기준 가지(설정 값). 정하지 않았으면 null |
| `branch` | text, 비울 수 있음 | 마지막으로 훑었을 때의 가지 |
| `head_commit` | text, 비울 수 있음 | 마지막으로 훑었을 때의 HEAD 커밋 |
| `last_commit_at` | bigint, 비울 수 있음 |  |
| `depth` | text, 비울 수 있음 | 받는 깊이('card' \| 'deep'). 정하지 않았으면 null |
| `detected_at` | bigint |  |
| `updated_at` | bigint |  |

### item

자료. 정체성은 (workspace_id, source_id, key_kind, item_key) 이고 id 는 받을 때 정해 바꾸지 않습니다

- 형식: `ItemTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (workspace_id, source_id, key_kind, item_key)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `source_id` | text, → `source.id` |  |
| `key_kind` | text | 열쇠 종류. 첫 구현은 'path' |
| `item_key` | text | 수집 경로 안의 식별 열쇠(path 면 경로 열쇠) |
| `display_path` | text | 보여 줄 경로(원래 모양) |
| `file_name` | text |  |
| `extension` | text | 확장자(점 없이, 소문자). 없으면 빈 글자 |
| `kind` | text | 자료 종류(화면의 ItemKind). 예: 'document/pdf', 'code/code' |
| `repo_id` | text, 비울 수 있음 |  |
| `current_revision_id` | text, 비울 수 있음 | 지금 판. 받기가 끝나기 전에는 null 일 수 있습니다 |
| `owner_member_id` | text |  |
| `visibility` | text |  |
| `secret_suspect` | integer | '비밀 의심' 표시(판정). 1 이면 낱말 색인에 넣지 않고 본문 발췌를 내지 않습니다 |
| `sensitivity_decision` | text, 비울 수 있음 | 민감 자료에 내린 결정(화면의 ItemRow.sensitive). 판정이 없으면 null |
| `quarantine_reason` | text, 비울 수 있음 | 격리 상태(화면의 ItemRow.quarantine). 격리 구역에 없으면 null |
| `quarantined_at` | bigint, 비울 수 있음 |  |
| `first_batch_id` | text |  |
| `received_at` | bigint |  |
| `vanished_at` | bigint, 비울 수 있음 | '원본에서 사라짐'을 적은 시각과 그 묶음. 다시 나타나면 null 로 되돌립니다 |
| `vanished_batch_id` | text, 비울 수 있음 |  |
| `deleted_at` | bigint, 비울 수 있음 | 지운 시각(두 단계 삭제의 자리) |
| `updated_at` | bigint |  |

### item_category

자료에 붙은 카테고리 한 줄과 그 근거(evidence_json). origin 은 붙인 주체(rule · auto · answer · manual), confidence 는 confirmed(확정) · assumed(가정). 사람이 뗀 줄은 status 'removed' 로 남겨 규칙이 다시 붙이지 않게 합니다. LLM 보강은 origin 'llm' 로 같은 표에 얹습니다.

- 형식: `ItemCategoryTable` (`service/packages/store/src/schema-classify.ts`)
- 이주: `service/packages/store/src/migrations/0006-classify.ts`
- 유일: (item_id, category_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `item_id` | text, → `item.id` |  |
| `category_id` | text, → `category.id` |  |
| `status` | text | active: 붙어 있음 · removed: 사람이 뗌(규칙이 다시 붙이지 않음) |
| `origin` | text | 붙인 주체. rule: 내가 답해 둔 규칙 · auto: 분류기의 단서 · answer: 질문의 답 · manual: 사람이 직접 · llm: (나중) LLM 보강 |
| `confidence` | text | confirmed: 확정 · assumed: 가정(사람이 맞음/아님을 고를 수 있음) |
| `evidence_json` | text | 근거의 목록: [{ type, text, value? }] |
| `ref_id` | text, 비울 수 있음 | 근거가 된 규칙이나 질문의 ID |
| `decided_by_member_id` | text, 비울 수 있음 |  |
| `created_at` | bigint |  |
| `updated_at` | bigint |  |

### item_fact

자료 카드의 필드 값 — 화면의 CardField 와 같은 모양

- 형식: `ItemFactTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `item_id` | text, → `item.id` |  |
| `revision_id` | text, 비울 수 있음 |  |
| `field` | text |  |
| `value_json` | text |  |
| `origin` | text |  |
| `confidence` | real, 비울 수 있음 |  |
| `note` | text, 비울 수 있음 |  |
| `processor` | text, 비울 수 있음 |  |
| `processor_version` | text, 비울 수 있음 |  |
| `created_by` | text, 비울 수 있음 |  |
| `created_at` | bigint |  |

### item_revision

자료의 판. 내용이 바뀌면 같은 자료에 새 줄이 생깁니다

- 형식: `ItemRevisionTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (item_id, seq)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `item_id` | text, → `item.id` |  |
| `seq` | integer | 자료 안에서의 순번(1부터) |
| `sha256` | text |  |
| `size_bytes` | bigint |  |
| `mtime_ms` | bigint, 비울 수 있음 | 파일의 고친 시각 |
| `storage` | text | 이 판을 어떻게 두었나 |
| `batch_id` | text |  |
| `seen_at` | bigint | 이 판을 본 시각 |
| `git_tracked` | integer, 비울 수 있음 | git 추적 여부와 색인의 blob ID(git 목록이 아니면 null) |
| `git_blob_id` | text, 비울 수 있음 |  |
| `git_commit` | text, 비울 수 있음 | 추적 중이고 작업 트리의 내용이 색인과 같으면(깨끗하면) 그때의 커밋 |
| `git_path` | text, 비울 수 있음 | 저장소 안 경로(커밋 + 이 경로로 되살립니다) |
| `origin_abs_path` | text, 비울 수 있음 | 위치만 기억한 판을 다시 얻는 길: 절대 경로 |
| `recoverable` | integer | 0 이면 '되살릴 수 없음'(위치만 기억했고 커밋으로도 되살릴 수 없는 판). 복사한 판은 1 |
| `secret_findings_json` | text, 비울 수 있음 | '비밀 의심' 판정 결과(core 의 SecretFinding[]). 없으면 null |

### job

작업 대기열

- 형식: `JobTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (workspace_id, dedupe_key)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `kind` | text |  |
| `payload_json` | text |  |
| `status` | text |  |
| `priority` | integer | 큰 값이 먼저 |
| `attempts` | integer | 지금까지 시도한 횟수 |
| `max_attempts` | integer |  |
| `run_after` | bigint | 이 시각 전에는 집지 않습니다 |
| `lease_owner` | text, 비울 수 있음 |  |
| `lease_expires_at` | bigint, 비울 수 있음 |  |
| `heartbeat_at` | bigint, 비울 수 있음 |  |
| `batch_id` | text, 비울 수 있음 |  |
| `dedupe_key` | text, 비울 수 있음 | 겹침 방지 키. 있으면 작업 공간 안에서 유일합니다 |
| `executor` | text |  |
| `capability` | text, 비울 수 있음 | 필요한 능력 |
| `grade` | text |  |
| `timeout_ms` | integer |  |
| `error_kind` | text, 비울 수 있음 |  |
| `error_message` | text, 비울 수 있음 |  |
| `blocked_reason` | text, 비울 수 있음 |  |
| `blocked_needs` | text, 비울 수 있음 |  |
| `result_json` | text, 비울 수 있음 |  |
| `created_at` | bigint |  |
| `updated_at` | bigint |  |
| `finished_at` | bigint, 비울 수 있음 |  |

### link

자료 사이의 연결 — 첨부·압축의 부모 자식, 버전, 문서가 가리키는 코드

- 형식: `LinkTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `from_item_id` | text, → `item.id` |  |
| `to_item_id` | text, → `item.id` |  |
| `kind` | text |  |
| `basis` | text, 비울 수 있음 |  |
| `found_by` | text |  |
| `to_revision_id` | text, 비울 수 있음 |  |
| `created_at` | bigint |  |

### llm_consent

'이 종류는 다시 묻지 않기'

- 형식: `LlmConsentTable` (`service/packages/store/src/schema-llm.ts`)
- 이주: `service/packages/store/src/migrations/0011-llm.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text, 기본 키 |  |
| `kind` | text, 기본 키 | question-suggest · category-polish · item-summary · drift-fix |
| `granted_at` | bigint |  |
| `member_id` | text, 비울 수 있음 |  |

### llm_result

LLM 이 낸 제안 한 건(종류 · 대상마다 마지막 것 하나)

- 형식: `LlmResultTable` (`service/packages/store/src/schema-llm.ts`)
- 이주: `service/packages/store/src/migrations/0011-llm.ts`
- 유일: (workspace_id, kind, subject)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 | llm_<무작위 16진수> |
| `workspace_id` | text |  |
| `kind` | text |  |
| `subject` | text | 대상: 질문 ID · 카테고리 ID · 자료 ID · '<문서 자료 ID>\|<이름 종류>\|<이름>' |
| `item_id` | text, 비울 수 있음 | 대상이 자료일 때(요약 · 고칠 문장) |
| `revision_id` | text, 비울 수 있음 | 그때의 판. 지금 판과 다르면 '앞선 판의 것' |
| `provider` | text |  |
| `model` | text |  |
| `result_json` | text | 종류마다 다른 제안의 내용(JSON). 근거(reason)를 함께 싣습니다 |
| `confidence` | text, 비울 수 있음 | high · medium · low |
| `input_tokens` | integer |  |
| `output_tokens` | integer |  |
| `egress_id` | text, 비울 수 있음 | 이 호출의 전송 기록 |
| `created_at` | bigint |  |

### llm_setting

작업 공간의 LLM 설정. 줄이 없으면 기본값

- 형식: `LlmSettingTable` (`service/packages/store/src/schema-llm.ts`)
- 이주: `service/packages/store/src/migrations/0011-llm.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text, 기본 키 |  |
| `active_provider` | text, 비울 수 있음 | 'anthropic' \| 'openai'. null 이면 키가 있는 곳 가운데 첫째 |
| `anthropic_model` | text, 비울 수 있음 | null 이면 기본 모델 |
| `openai_model` | text, 비울 수 있음 |  |
| `updated_at` | bigint |  |

### mail_message

메일 한 통의 머리. 주소는 적힌 그대로 둡니다

- 형식: `MailMessageTable` (`service/packages/store/src/schema-drift.ts`)
- 이주: `service/packages/store/src/migrations/0009-drift-mail.ts`
- 유일: (workspace_id, item_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `item_id` | text |  |
| `revision_id` | text |  |
| `message_id` | text, 비울 수 있음 |  |
| `in_reply_to` | text, 비울 수 있음 |  |
| `subject` | text |  |
| `from_text` | text |  |
| `to_text` | text |  |
| `cc_text` | text |  |
| `sent_at` | bigint, 비울 수 있음 | 보낸 때. 날짜를 읽지 못했으면 null |
| `attachment_count` | integer |  |
| `created_at` | bigint |  |
| `updated_at` | bigint |  |

### member

- 형식: `MemberTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `name` | text |  |
| `email` | text | 로컬의 고정 소유자는 빈 글자 |
| `created_at` | bigint |  |

### membership

- 형식: `MembershipTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (workspace_id, member_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `member_id` | text, → `member.id` |  |
| `role` | text |  |
| `joined_at` | bigint |  |

### project

- 형식: `ProjectTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (workspace_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `name` | text |  |
| `is_default` | integer | 첫 실행 때 만든 기본 프로젝트면 1. 작업 공간에 하나뿐입니다(유일 색인) |
| `created_by` | text, 비울 수 있음 |  |
| `created_at` | bigint |  |

### project_doc_kind

(프로젝트, 자료, 갈래)마다 정한 것

- 형식: `ProjectDocKindTable` (`service/packages/store/src/schema-docs.ts`)
- 이주: `service/packages/store/src/migrations/0016-doc-kind.ts`
- 유일: (project_id, item_id), (project_id, item_id, kind)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `project_id` | text, → `project.id` |  |
| `item_id` | text |  |
| `kind` | text | 갈래의 열쇠, 또는 other(갈래 두지 않음) |
| `state` | text | yes: 이 갈래 · no: 이 갈래가 아님. yes 는 문서마다 하나뿐입니다(유일 색인) |
| `decided_by` | text | rule: 확실해서 알아서 나눔 · member: 사람이 정함 |
| `clue` | text |  |
| `auto_at` | bigint, 비울 수 있음 | 알아서 나눈 때. 사람이 뒤집어도 지우지 않습니다('한 일 보기'의 줄) |
| `change_id` | text, 비울 수 있음 | 마지막으로 바꾼 일. 알아서 나눴거나 되돌린 뒤면 null |
| `decided_at` | bigint |  |
| `member_id` | text, 비울 수 있음 |  |
| `prev_state` | text, 비울 수 있음 | 그 일 바로 앞의 값. 없던 줄이면 셋 다 null 이고, 되돌리면 줄을 지웁니다 |
| `prev_by` | text, 비울 수 있음 |  |
| `prev_clue` | text, 비울 수 있음 |  |

### project_item

프로젝트와 자료의 연결. 자료 조회는 항상 이 표를 거칩니다(visibleItems)

- 형식: `ProjectItemTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (project_id, item_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `project_id` | text, → `project.id` |  |
| `item_id` | text, → `item.id` |  |
| `status` | text | included: 포함 · excluded: 뺌 |
| `link_kind` | text | 연결 근거: batch(묶음이 넣음) · rule(규칙) · manual(사람) |
| `link_ref_id` | text, 비울 수 있음 | 근거의 ID(묶음 ID, 규칙 ID). manual 이면 null |
| `linked_by_member_id` | text, 비울 수 있음 |  |
| `linked_at` | bigint |  |
| `excluded_rule_id` | text, 비울 수 있음 | 뺀 규칙과 시각 |
| `excluded_at` | bigint, 비울 수 있음 |  |

### project_space

프로젝트의 형식. 줄이 없으면 처음 값이고, 줄이 생긴 뒤에는 형식이 저절로 바뀌지 않습니다

- 형식: `ProjectSpaceTable` (`service/packages/store/src/schema-docs.ts`)
- 이주: `service/packages/store/src/migrations/0016-doc-kind.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `project_id` | text, 기본 키, → `project.id` |  |
| `workspace_id` | text |  |
| `type` | text |  |
| `type_by` | text | rule: 저장소가 있는지로 정함 · member: 사용자가 고름 |
| `ask_all` | integer | 확실한 것도 묻기 |
| `kinds_json` | text | { "flow": { "name": "업무 흐름" }, "terms": { "notNeeded": true } } |
| `updated_at` | bigint |  |
| `member_id` | text, 비울 수 있음 |  |

### quarantine_decision

자료에 내린 결정의 기록. keep = 괜찮음(검색에 넣음), mask = 계속 가림, pending = 결정을 되돌림

- 형식: `QuarantineDecisionTable` (`service/packages/store/src/schema-quarantine.ts`)
- 이주: `service/packages/store/src/migrations/0002-quarantine.ts`
- 유일: (workspace_id, item_id, seq)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `item_id` | text, → `item.id` |  |
| `seq` | integer | 자료 안에서의 순번(1부터). 가장 큰 줄이 지금 결정입니다 |
| `decision` | text |  |
| `rule_ids_json` | text | 결정할 때 걸려 있던 규칙 이름들. 내용이 바뀌어 여기에 없는 규칙이 새로 걸리면 다시 묻습니다 |
| `revision_id` | text, 비울 수 있음 |  |
| `decided_by_member_id` | text |  |
| `decided_at` | bigint |  |

### rule

- 형식: `RuleTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (workspace_id, key)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `scope_kind` | text | 'workspace' \| 'project' |
| `scope_id` | text, 비울 수 있음 |  |
| `key` | text, 비울 수 있음 | 씨앗 규칙의 열쇠(예: 'default:vcs-dir'). 사용자가 만든 규칙은 null. 있으면 작업 공간 안에서 유일합니다 |
| `name` | text |  |
| `kind` | text | 'exclusion' 등 |
| `spec_json` | text | 규칙의 내용. kind 가 exclusion 이면 core 의 ExclusionRuleSpec |
| `origin` | text |  |
| `enabled` | integer |  |
| `default_exclusion` | integer | 기본 제외 규칙 묶음에 속하면 1 |
| `created_by` | text, 비울 수 있음 |  |
| `created_at` | bigint |  |
| `updated_at` | bigint |  |

### schema_migration

- 형식: `SchemaMigrationTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrate.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `name` | text, 기본 키 |  |
| `applied_at` | bigint |  |

### setting

- 형식: `SettingTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (workspace_id, scope_kind, scope_id, key)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `scope_kind` | text | 'workspace' \| 'project' \| 'member' |
| `scope_id` | text | 범위의 ID. 작업 공간 범위면 작업 공간 ID |
| `key` | text |  |
| `value_json` | text | JSON. API 키 같은 비밀 값은 여기에 두지 않습니다 |
| `updated_by` | text, 비울 수 있음 |  |
| `updated_at` | bigint |  |

### source

수집 경로. 정체성은 id 이고 뿌리 경로는 고칠 수 있는 속성입니다

- 형식: `SourceTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`
- 유일: (workspace_id, root_key)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `name` | text |  |
| `kind` | text |  |
| `method` | text |  |
| `provider` | text, 비울 수 있음 | 서비스 이름. 로컬 폴더면 null |
| `root_path` | text, 비울 수 있음 | 보여 줄 뿌리 경로(원래 모양, 구분자 /). 경로가 없는 수집 경로면 null |
| `root_key` | text, 비울 수 있음 | 뿌리 열쇠(core 의 toRootKey). 비울 수 있고, 있으면 작업 공간 안에서 유일합니다 |
| `storage_default` | text | 보관 방식의 기본값(화면의 Source.storage) |
| `status` | text |  |
| `owner_member_id` | text |  |
| `added_at` | bigint |  |
| `last_received_at` | bigint, 비울 수 있음 |  |
| `removed_at` | bigint, 비울 수 있음 | 수집 경로를 뗀 시각. 자료와 기록은 남습니다 |

### source_rule_off

수집 경로에서 꺼 둔 규칙. 줄이 있으면 꺼진 것입니다

- 형식: `SourceRuleOffTable` (`service/packages/store/src/schema-quarantine.ts`)
- 이주: `service/packages/store/src/migrations/0002-quarantine.ts`
- 유일: (workspace_id, source_id, rule_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `source_id` | text, → `source.id` |  |
| `rule_id` | text |  |
| `off_by_member_id` | text |  |
| `off_at` | bigint |  |

### source_scope

파일 하나만 가리키는 수집 경로의 범위. 줄이 없으면 수집 경로는 뿌리 폴더 전체입니다

- 형식: `SourceScopeTable` (`service/packages/store/src/schema-archive.ts`)
- 이주: `service/packages/store/src/migrations/0004-archive-scope.ts`
- 유일: (workspace_id, source_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text |  |
| `source_id` | text |  |
| `scope_path` | text | 뿌리 폴더 안의 상대 경로(보여 줄 모양). 지금은 파일 이름 하나 |
| `created_at` | bigint |  |

### survey

살펴보기 한 번

- 형식: `SurveyTable` (`service/packages/store/src/schema-survey.ts`)
- 이주: `service/packages/store/src/migrations/0012-survey.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `workspace_id` | text |  |
| `root_path` | text | 살펴본 폴더(보여 줄 모양) |
| `root_key` | text | 뿌리 열쇠(core 의 toRootKey). 같은 곳의 새 살펴보기가 끝나면 앞의 것을 지웁니다 |
| `place_kind` | text | 'downloads' \| 'desktop' \| 'documents' \| 'source' \| 'picked' |
| `cloud` | text, 비울 수 있음 | 'onedrive' 또는 null |
| `source_id` | text, 비울 수 있음 | 이미 넣은 곳이면 그 수집 경로 |
| `status` | text | 'running' \| 'done' \| 'failed' \| 'canceled' |
| `verdict` | text, 비울 수 있음 | 'mixed' \| 'tidy' \| 'repo'. 끝나기 전에는 null |
| `verdict_reason` | text, 비울 수 있음 |  |
| `total_files` | integer | 줄 수(= survey_entry 의 줄 수) |
| `total_bytes` | bigint |  |
| `oldest_mtime_ms` | bigint, 비울 수 있음 |  |
| `truncated` | integer | 1 이면 한도에서 멈춘 것 |
| `error` | text, 비울 수 있음 |  |
| `started_at` | bigint |  |
| `finished_at` | bigint, 비울 수 있음 |  |
| `member_id` | text, 비울 수 있음 |  |

### survey_choice

이 곳의 지난 선택

- 형식: `SurveyChoiceTable` (`service/packages/store/src/schema-survey.ts`)
- 이주: `service/packages/store/src/migrations/0012-survey.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `workspace_id` | text, 기본 키 |  |
| `root_key` | text, 기본 키 |  |
| `bundle` | text, 기본 키 |  |
| `picked` | integer |  |
| `updated_at` | bigint |  |

### survey_entry

살펴본 줄

- 형식: `SurveyEntryTable` (`service/packages/store/src/schema-survey.ts`)
- 이주: `service/packages/store/src/migrations/0012-survey.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `survey_id` | text, 기본 키, → `survey.id` |  |
| `seq` | integer, 기본 키 |  |
| `workspace_id` | text |  |
| `rel_path` | text | 살펴본 폴더 안의 상대 경로(구분자 /). 뿌리가 저장소인 줄은 빈 글자 |
| `path_key` | text |  |
| `name` | text |  |
| `extension` | text | 확장자(점 없이, 소문자) |
| `entry_kind` | text | 'file' \| 'repo' \| 'chunk' |
| `size_bytes` | bigint, 비울 수 있음 |  |
| `mtime_ms` | bigint, 비울 수 있음 |  |
| `type_group` | text | 종류 묶음(contract v1 의 TypeGroup) |
| `bundle` | text | 무더기(contract v1 의 BundleKey) |
| `why` | text | 이 무더기에 든 까닭의 key: ext · name-word · copy-name · same-content · already-have · already-received · old · recent · repo-root · pruned-dir · rule:<사유> · link · partial-download · no-ext · unreadable |
| `why_detail` | text, 비울 수 있음 |  |
| `picked` | integer, 비울 수 있음 | 낱개 선택. null 이면 무더기의 값 |
| `batch_id` | text, 비울 수 있음 | 받기로 넘긴 묶음. 아직 두었으면 null |

### workspace

- 형식: `WorkspaceTable` (`service/packages/store/src/schema.ts`)
- 이주: `service/packages/store/src/migrations/0001-initial.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | text, 기본 키 |  |
| `name` | text |  |
| `created_at` | bigint |  |

## search.db (표 2개)

이주가 없습니다. 판이 다르면 지우고 다시 만듭니다(`service/packages/search/src/search-db.ts`).

### search_fts

FTS5 표(제목 · 경로 · 본문의 토큰 열). 글을 보관하지 않는 표(contentless)라서 토큰 색인만 남습니다.

- 파일: `service/packages/search/src/search-db.ts`

| 칸 | 형 | 뜻 |
|---|---|---|
| `title` |  |  |
| `path` |  |  |
| `body` |  |  |
| `workspace_id` |  |  |

### search_unit

색인 단위 한 줄: (단위 ID, 종류, 부모 자료 판)과 결과에 보여 줄 제목·경로. id 가 search_fts 의 rowid 입니다.

- 파일: `service/packages/search/src/search-db.ts`
- 유일: (workspace_id, unit_id)

| 칸 | 형 | 뜻 |
|---|---|---|
| `id` | integer, 기본 키 | search_fts 의 rowid |
| `workspace_id` | text |  |
| `unit_id` | text | 단위 ID. 종류가 revision 이면 자료 판 ID |
| `unit_kind` | text |  |
| `revision_id` | text | 부모 자료 판 |
| `item_id` | text |  |
| `source_id` | text |  |
| `title` | text | 결과에 보여 줄 제목과 경로(원래 모양). 색인에는 NFC 로 정규화한 토큰이 들어갑니다 |
| `path` | text |  |
| `chars` | integer | 색인한 본문의 글자 수(NFC 기준)와 토큰 수 |
| `tokens` | integer |  |
| `truncated` | integer | 본문이 상한(MAX_INDEX_CHARS)을 넘어 앞부분만 색인했으면 1 |
| `config_hash` | text | 색인할 때의 설정 해시. 지금 설정과 다르면 다시 색인해야 합니다 |
| `indexed_at` | integer |  |
