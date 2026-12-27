# 디스크 정리

> 읽을 때: 디스크 정리의 규칙을 고치거나, 어떤 파일이 왜 목록에 오르거나 빠졌는지, 비우기가 왜 멈췄는지 찾을 때

이 제품에서 **사용자의 원본 파일을 지울 수 있는 기능은 이것 하나**입니다. 받기와 이어져 있지 않고, 드라이브를 직접 훑습니다. 지우는 범위를 넓히는 일은 사람에게 먼저 묻습니다.

## 시작되는 곳

| 요청 | 하는 일 |
|---|---|
| `GET /api/v1/disk` | 드라이브 목록과 지난 결과 |
| `POST /api/v1/disk/scans` | 비울 것 찾기. 읽기만 함 |
| `GET /api/v1/disk/findings`, `GET /api/v1/disk/code`, `GET /api/v1/disk/dups`, `GET /api/v1/disk/sizes` | 찾은 것 보기 |
| `POST /api/v1/disk/dismissals` | '비울 것이 아님' 표시 |
| `POST /api/v1/disk/cleanup/setting` | 지우기 켜기. 처음에는 꺼져 있음 |
| `POST /api/v1/disk/cleanup/plans` | 비우기 계획. 아무것도 바꾸지 않음 |
| `POST /api/v1/disk/cleanup/runs` | 비우기. 원본을 바꾸는 요청은 이것뿐 |

요청은 `service/apps/server/src/routes/v1/disk.ts`에 있습니다. **경로를 받는 요청은 없습니다.** 찾기 번호와 줄 번호만 받고, 경로는 서버가 장부의 줄에서 짓습니다. 화면이나 다른 프로그램이 지울 자리를 정하지 못하게 하려는 것입니다.

## 찾기

`service/apps/server/src/disk/service.ts`의 `createDiskService`가 서버 프로세스 안에서 돌립니다. 대기열과 일꾼은 쓰지 않습니다. 디스크를 읽는 부품은 `service/packages/ingest/src/disk`에 있습니다.

1. `drives.ts`: 이 PC의 드라이브 목록. 네트워크 드라이브는 보이기만 하고 훑지 않습니다.
2. `walk.ts`의 `walkDrive`: 드라이브를 뿌리부터 훑습니다. 링크에는 들어가지 않습니다.
3. `rules.ts`: 파일과 폴더마다 규칙을 댑니다. 순수 함수입니다.
4. `measure.ts`: 저장소의 부품 폴더와 빌드 폴더의 크기를 잽니다.
5. `same.ts`의 `findSameFiles`: 크기, 앞부분, 전체의 차례로 똑같은 파일을 찾습니다.
6. 받은 자료의 원본을 빼고 `disk_scan`, `disk_finding`, `disk_size_row`에 적습니다.

어떤 규칙보다 먼저 빼는 것(`neverReason`): 개인 서류, 비밀 값 파일, 링크, 받은 자료의 원본.

따로 다루는 곳은 가리는 것이 저마다 다릅니다.

| 곳 | 가리는 것 | 하는 일 |
|---|---|---|
| 운영체제 폴더, 다른 사용자의 폴더 | `areaOf` | 들어가지 않음 |
| 프로그램과 도구의 폴더, 캐시 | `areaOf` | 크기만 잼 |
| 이 프로그램의 것(데이터 폴더, 설치한 자리) | `ownKeys` | 들어가지 않음 |
| 동기화 폴더 | `isCloudKey` | 내용을 읽지 않음. 읽으면 내려받기가 일어나고, 지우면 다른 기기에서도 지워지기 때문 |

까닭을 대지 못하는 파일은 목록에 올리지 않습니다. 까닭의 글은 `whySentence`가 짓습니다. 파일의 내용과 해시는 장부에 적지 않습니다.

## 비우기

`service/apps/server/src/disk/cleanup.ts`의 `createDiskCleanup`입니다.

### 지우는 길은 둘

`wayOf` 하나가 정합니다.

| 길 | 대상 | 자리 |
|---|---|---|
| `purge` 바로 지움 | `DISK_PURGE_DIR_NAMES`에 든 부품 폴더 가운데 다시 만드는 명령을 아는 것 | `service/packages/ingest/src/disk/purge.ts` |
| `trash` 휴지통 | 그 밖의 모든 것 | `service/packages/ingest/src/disk/recycle.ts` |

완전 삭제를 고르는 길, 저절로 지우는 규칙, 휴지통 비우기는 없습니다.

### 걸음

1. `plan`: 고른 줄을 지금 상태로 다시 보고 길마다 나눕니다. 계획은 서버의 메모리에만 있고 10분이 지나면 못 씁니다.
2. 사용자가 개수와 크기를 보고 누릅니다.
3. `run`: 다시 셈한 개수와 크기가 화면의 것과 모두 같아야 시작합니다. 다르면 새 계획을 돌려줍니다.
4. 줄마다 `recheckLine`이 깊게 다시 확인하고, '시작'을 `disk_cleanup_item`에 적고, 지우고, 원래 자리를 다시 보고, 끝을 적습니다.
5. 차례는 휴지통 파일, 휴지통 폴더, 바로 지움입니다. 되돌릴 수 없는 것을 맨 뒤에 둡니다.

`recheckLine`이 거절하는 것: 드라이브의 맨 위와 그 바로 아래, 홈과 알려진 폴더, 이 프로그램의 것, 동기화 폴더, 받았거나 받는 중인 자료의 원본, 경로에 낀 링크, 찾은 뒤 바뀐 파일, 남길 벌이 없어진 똑같은 파일. 요즘 손댄 저장소의 폴더도 거절합니다.

한 번에 하나만 돕니다. 찾는 중에는 비우지 못하고, 비우는 중에는 찾지 못합니다. 찾은 지 7일(`staleResultDays`)이 지난 결과로는 비우지 못합니다.

### 적히는 표

- `disk_cleanup_setting`: 켰는지
- `disk_cleanup_run`: 비우기 한 번. 지우지 않는 기록
- `disk_cleanup_item`: 줄마다의 끝과 까닭
- `disk_dismiss`: 사용자가 뺀 자리

## 실패하면

- 확인에서 걸린 줄은 건너뛰고 까닭(`reasonText`)을 남깁니다. 나머지는 계속합니다.
- 휴지통에 들어갔는지 확인하지 못하면 '확인하지 못함'으로 적고 **비우기 전체를 멈춥니다.** '지우지 않았다'고 적지 않습니다.
- 비우는 중에 서버가 꺼지면 다음에 볼 때 `sweepRuns`가 디스크를 보고 끝을 적습니다. 이어서 지우지는 않습니다.
- 윈도우가 아니거나 시험 중이면 휴지통을 부르지 않습니다(`trash-unavailable`).

## 울타리

환경 변수 `RAGDB_SURVEY_SANDBOX`에 폴더를 주면 훑기도 지우기도 그 안에서만 합니다.

- 지우는 함수가 `fenceOf`와 `insideFence`로 스스로 한 번 더 봅니다. 부르는 쪽을 믿지 않습니다.
- 시험 중(`VITEST`)인데 울타리가 없으면 모두 거절합니다. 변수 하나를 빠뜨려 실제 파일이 지워지는 일을 막습니다.
- 서버를 손으로 띄워 볼 때도 반드시 줍니다. 주지 않으면 실제 드라이브가 목록에 나옵니다. 띄우는 법은 `guide/flow/development.md`에 있습니다.

## 고칠 때 함께 볼 곳

`service/scripts/rules.test.ts`가 다음을 코드의 글로 검사합니다. 저장소 전체가 아니라 **디스크 정리의 파일**(`service/packages/ingest/src/disk`, `service/apps/server/src/disk`, `service/apps/server/src/routes/v1/disk.ts`)에 거는 제한입니다. 저장소 전체에서 다른 프로그램을 띄울 수 있는 파일은 같은 시험의 `CHILD_PROCESS_USERS`에 따로 있습니다. 시험을 고쳐 지나가게 하지 말고, 왜 필요한지 먼저 사람에게 묻습니다.

- `unlink`와 `rmdir`을 부르는 파일은 `purge.ts` 하나이고, 폴더를 통째로 지우는 옵션은 쓰지 않습니다.
- 다른 프로그램을 띄우는 파일은 `recycle.ts` 하나이고, 한 번만 부릅니다.
- 서버 쪽 디스크 코드는 `node:fs`를 가져오지 않고, 받기와 대기열도 부르지 않습니다.
- 비우기의 요청 형식에 `path`라는 이름의 칸이 없습니다.

그 밖에:

- 규칙을 더하면 `service/packages/contract/src/v1/disk.ts`의 `DISK_RULES`, `DISK_RULE_INFO`와 `service/packages/ingest/src/disk/rules.test.ts`를 함께 고칩니다.
- 찾을 때의 판정과 지우기 직전의 판정은 같은 함수(`judgeWalkFile`, `judgeRepoDirs`)를 씁니다. 한쪽만 고치면 모두 건너뛰거나, 확인이 헐거워집니다.
- 시험 자료는 `service/packages/testkit/src/disk-fixture.ts`의 `createDiskSandbox`, 가짜 휴지통은 `service/packages/testkit/src/fake-recycle.ts`입니다.
- 시험: `service/apps/server/src/disk/cleanup.test.ts`, `service/packages/ingest/src/disk/purge.test.ts`, `service/e2e/disk-cleanup.e2e.test.ts`
