# 1. 넣기

폴더를 먼저 살펴보고, 고른 것만 받습니다. 예를 들어 다운로드 폴더에서 도서관 대출 관리 문서와 저장소만 받고 설치 파일은 둡니다.

## 흐름

```mermaid
flowchart TD
  pick["볼 곳 고르기"]:::user
  survey["살펴보기<br/>읽기만 함"]:::app
  piles["종류별 무더기로 보여 줌<br/>받을 만한 것은 미리 체크"]:::app
  choose["받을 것 고르기"]:::user
  left["둔 것 목록에 남김"]:::app
  space{"복사할 자리가<br/>있나"}:::gate
  nospace["받기를 시작하지 않음"]:::stop
  scan["훑어서 묶음 만들기"]:::app
  recv["파일 받기<br/>압축과 메일은 안의 것도"]:::app
  next["읽기, 색인, 분류"]:::app
  receipt["영수증 보기"]:::user
  keep{"이대로 둘까"}:::gate
  revert["묶음 되돌리기<br/>원본은 그대로"]:::undo
  done["자료 목록에 남음"]:::app

  pick --> survey --> piles --> choose --> space
  choose -->|"고르지 않은 것"| left
  left -.->|"나중에 받기"| choose
  space -->|"모자람"| nospace
  nospace -.->|"덜 고르기"| choose
  space -->|"있음"| scan --> recv --> next --> receipt --> keep
  keep -->|"예"| done
  keep -->|"아니요"| revert
  classDef user fill:#1d4ed8,color:#ffffff,stroke:#93c5fd
  classDef app fill:#0f766e,color:#ffffff,stroke:#5eead4
  classDef gate fill:#b45309,color:#ffffff,stroke:#fcd34d
  classDef stop fill:#b91c1c,color:#ffffff,stroke:#fca5a5
  classDef undo fill:#6d28d9,color:#ffffff,stroke:#c4b5fd
```

파랑은 사용자가 하는 일, 청록은 프로그램이 하는 일, 주황은 갈림길, 빨강은 막힘이나 실패, 보라는 되돌리기입니다.

## 부품이 주고받는 차례

```mermaid
sequenceDiagram
  actor U as 사용자
  participant V as 화면
  participant A as 서버
  participant Q as 작업 대기열
  participant K as 일꾼
  participant B as 장부
  U->>V: 고른 것 받기
  V->>A: 받기 요청
  A->>B: 훑은 줄과 묶음 적기
  A->>Q: 받기 작업 넣기
  A-->>V: 묶음 번호
  loop 남은 작업이 있는 동안
    K->>Q: 작업 집기
    K->>B: 받은 자료와 읽은 결과 적기
    K->>Q: 다음 걸음 넣기
    V->>A: 진행 묻기
    A-->>V: 걸음마다의 수
  end
  K->>B: 묶음 닫고 분류하기
  K->>Q: 문서 갈래, 어긋남, 벡터 작업 넣기
  V->>A: 영수증 요청
  A-->>V: 받은 것과 받지 않은 까닭
```

벡터 작업은 뜻으로 찾기를 켰을 때만 넣습니다.

## 걸음

| 걸음 | 하는 일 | 코드의 자리 |
|---|---|---|
| 볼 곳 고르기 | 다운로드, 바탕 화면, 문서와 이미 넣은 곳을 보임. 다른 폴더도 고름 | `web/src/real/pages/survey/Places.tsx` |
| 살펴보기 | 파일을 무더기로 나누고 겹치는 것을 찾음 | `service/apps/server/src/survey/service.ts`, `service/packages/ingest/src/survey/` |
| 훑기 | 받을 것, 제외할 것, 받지 않는 까닭을 정함 | `service/packages/ingest/src/scan.ts` |
| 받기 | 해시를 계산하고 자료와 판을 적음. 내용이 같으면 '이미 있음' | `service/packages/ingest/src/receive.ts` |
| 걸음 잇기 | 받기, 읽기, 색인, 묶음 닫기를 이음 | `service/apps/server/src/pipeline.ts` |
| 안의 것 꺼내기 | ZIP과 메일(EML, MBOX) 안의 파일을 자료로 받음 | `service/apps/server/src/archive-step.ts`, `service/apps/server/src/mail-step.ts` |
| 되돌리기 | 묶음을 물리거나 수집 경로를 뗌 | `service/apps/server/src/retract.ts` |

- 받는 중인 묶음이 있으면 묶음을 되돌릴 수 없습니다.
- 이미 넣은 곳은 수집 경로 화면에서 다시 받습니다. 그대로인 파일은 '이미 있음'으로 셉니다.
- 도중에 꺼져도 다시 켜면 남은 작업을 이어서 합니다.
- 명령줄의 `ragdb ingest`는 살펴보기 없이 폴더를 바로 받습니다.

자세한 것: [넣기의 흐름](../../guide/flow/ingest.md)
