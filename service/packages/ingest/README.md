# @ragdb/ingest — 훑기와 받기

폴더, 파일, git 저장소를 훑어 자료로 받습니다. `@ragdb/core`의 `Ingest` 포트를 구현합니다. 넣을 곳 살펴보기(`src/survey`)와 디스크 정리의 파일 쪽(`src/disk`)도 여기에 있습니다.

```ts
import { createIngest } from '@ragdb/ingest'
const ingest = createIngest({ store, blobStore, clock, ids })

const source  = await ingest.registerSource(scope, { path })       // 수집 경로를 찾거나 만듦
const preview = await ingest.preview(scope, sourceId)              // 장부에 쓰지 않는 미리 보기
const scanned = await ingest.scan(scope, sourceId, { scopePath })  // 훑기
const step    = await ingest.receive(scope, batchId, { limit })    // remaining 이 0 이 될 때까지 부름
const receipt = await ingest.receipt(scope, batchId)               // 영수증
```

| 파일 | 하는 일 |
| --- | --- |
| `src/scan.ts` | 폴더 걷기, git 목록, 제외 판정 |
| `src/git.ts` | git을 부르는 규칙과 부를 수 있는 명령 |
| `src/receive.ts` | 해시, 보관, 자료와 판 적기 |
| `src/digest.ts` | 파일을 한 번 읽어 해시와 비밀 값 모양을 봄 |
| `src/safe-path.ts` | 수집 경로 밖을 가리키는 경로 막기 |
| `src/ledger.ts` | 영수증 세기 |
| `src/survey/` | 넣기 전에 폴더를 살펴보고 묶음으로 나누기 |
| `src/disk/` | 드라이브 훑기, 비울 것의 규칙, 지우기와 휴지통 |

## 받기의 규칙

- 자료 하나는 수집 경로와 그 안의 경로로 정합니다. 다시 넣었을 때 내용이 같으면 `이미 있음`, 다르면 같은 자료의 새 판입니다.
- 영수증은 `훑음 = 받음 + 이미 있음 + 제외 + 받지 않음`이 맞아야 합니다.
- 폴더와 파일은 원본을 복사하고, git 저장소와 동기화 폴더는 위치만 기억합니다. 폴더 안에 든 저장소도 위치만 기억합니다. `storage`를 주면 그 값을 따릅니다.
- 크기와 고친 시각이 같으면 파일을 다시 읽지 않습니다. `rehash: true`면 읽습니다.
- 디스크에서 사라진 파일은 자료를 지우지 않고 사라졌다고 적습니다. 뿌리 폴더가 통째로 안 보이면 훑기를 실패로 끝냅니다.
- 비밀 값 파일로 보이는 이름은 제외하고 내용을 읽지 않습니다. 받은 파일에서 비밀 값 모양을 찾으면 자료를 격리하고 규칙 이름과 건수만 적습니다.
- 심볼릭 링크와 정션은 따라가지 않습니다.
- 파일을 읽고 복사한 뒤 한 트랜잭션으로 적습니다. 끊겨도 다시 돌리면 이어집니다.

## git의 규칙

- 셸 없이 인자 배열로 부르고, `READ_COMMANDS`에 있는 읽기 명령만 부릅니다.
- 저장소의 설정이 다른 프로그램을 띄우거나 빠진 객체를 받아 오지 못하게 `-c` 인자와 환경 변수로 막습니다(`fsmonitor`, `hooksPath`, `sshCommand`, `GIT_NO_LAZY_FETCH` 등).
- 원격 주소에 든 계정과 토큰은 지우고 적습니다.
- git이 실패하면 폴더 걷기로 물러서고 까닭을 묶음에 남깁니다.

## 디스크 정리의 규칙

- 찾기는 읽기만 합니다. 지우는 코드는 `src/disk/purge.ts`와 `src/disk/recycle.ts`뿐입니다.
- 바로 지우는 것은 다시 만들 수 있는 부품 폴더이고, 나머지는 휴지통으로 보냅니다.
- 줄마다 지우기 직전에 크기, 시각, 규칙을 다시 확인하고 어긋나면 건드리지 않습니다.

점검: `npm run check:pkg -- ingest`
