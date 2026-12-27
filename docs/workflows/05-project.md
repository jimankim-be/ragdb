# 5. 프로젝트로 묶기

저장소와 문서를 한 프로젝트로 묶고, 다른 폴더에 흩어진 관련 자료를 찾아 더합니다. 자료를 복사하지 않고 잇기만 하므로 한 문서가 여러 프로젝트에 들 수 있습니다.

## 흐름

```mermaid
flowchart TD
  name["이름 정하기<br/>예: 도서관 대출 관리"]:::user
  frame["뼈대 고르기<br/>저장소와 폴더"]:::user
  scatter["단서로 흩어진 자료 찾기"]:::app
  level{"얼마나 확실한가"}:::gate
  pre["확실<br/>미리 체크함"]:::app
  maybe["아마, 물어봐야 함<br/>체크하지 않음"]:::app
  pick["넣을 것 고르기"]:::user
  bind["묶기<br/>프로젝트를 만들고 이음"]:::app
  fail["도중에 멈춤<br/>멈춘 데서 이어 함"]:::stop
  kinds["문서의 갈래 나누기<br/>확실한 것만"]:::app
  ask["남은 문서의 갈래 정하기"]:::user
  view["한눈에 보기<br/>문서에 없는 것, 어긋난 것"]:::user
  undo["되돌리기<br/>이은 것만 뺌"]:::undo

  name --> frame --> scatter --> level
  level --> pre --> pick
  level --> maybe --> pick
  pick --> bind --> kinds --> ask --> view
  bind -->|"실패"| fail -.-> bind
  view -.->|"흩어진 것 다시 찾기"| scatter
  bind -.-> undo
  classDef user fill:#1d4ed8,color:#ffffff,stroke:#93c5fd
  classDef app fill:#0f766e,color:#ffffff,stroke:#5eead4
  classDef gate fill:#b45309,color:#ffffff,stroke:#fcd34d
  classDef stop fill:#b91c1c,color:#ffffff,stroke:#fca5a5
  classDef undo fill:#6d28d9,color:#ffffff,stroke:#c4b5fd
```

파랑은 사용자가 하는 일, 청록은 프로그램이 하는 일, 주황은 갈림길, 빨강은 막힘이나 실패, 보라는 되돌리기입니다.

## 묶기의 차례

```mermaid
sequenceDiagram
  actor U as 사용자
  participant V as 화면
  participant A as 서버
  participant B as 장부
  participant Q as 작업 대기열
  U->>V: 묶기
  V->>A: 프로젝트 만들기
  A->>B: 프로젝트 적기
  V->>A: 뼈대의 저장소와 폴더 잇기
  A->>B: 이음 적기
  V->>A: 고른 흩어진 자료 잇기
  A->>B: 이음 적기
  opt 아직 받지 않은 저장소를 골랐을 때
    V->>A: 이 프로젝트로 받기
    A->>Q: 받기 작업 넣기
  end
  A-->>V: 이은 수와 받는 중인 저장소
```

## 문서와 코드의 이음

문서를 절로 나누고, 절에 적힌 파일, 함수, API 주소를 코드에서 찾아 잇습니다. 가리키는 자리가 하나로 정해질 때만 '확실'로 적습니다. 내 Claude가 문서를 읽거나 프로젝트를 폴더로 받을 때 그때의 자료로 셈합니다.

## 걸음

| 걸음 | 하는 일 | 코드의 자리 |
|---|---|---|
| 시작하기 | 이름, 뼈대, 흩어진 것 찾기, 묶기의 네 걸음 | `web/src/real/pages/starter/ProjectStarter.tsx` |
| 흩어진 자료 찾기 | 저장소 이름, 이슈 번호, 폴더 이름 같은 단서로 견줌 | `service/apps/server/src/classify/scatter.ts`, `service/apps/server/src/classify/scatter-service.ts` |
| 묶기와 되돌리기 | 요청을 차례로 보내고 멈춘 자리를 기억함 | `web/src/real/starter/bind.ts`, `web/src/real/pages/starter/UndoBox.tsx` |
| 저장소 받기 | 고른 저장소를 프로젝트에 이으며 받음 | `service/apps/server/src/survey/project-receive.ts` |
| 문서의 갈래 | 확실한 문서를 나누고 나머지는 권하는 갈래를 보임 | `service/apps/server/src/projects/docs/step.ts`, `service/apps/server/src/projects/docs/clues.ts` |
| 문서에 없는 것 | 코드에는 있는데 문서에 없는 것을 셈 | `service/apps/server/src/projects/missing.ts` |
| 문서와 코드의 이음 | 절에서 코드의 자리를 찾음 | `service/apps/server/src/projects/sections/links.ts` |

되돌리면 이은 것만 빠집니다. 프로젝트와 받은 자료는 남습니다.

자세한 것: [프로젝트 공간의 흐름](../../guide/flow/project-space.md)
