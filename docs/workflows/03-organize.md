# 3. 정리

묶음이 닫히면 규칙과 단서로 자료를 카테고리에 나눕니다. 애매한 것은 질문함에서 묻고, 중복과 문서 어긋남은 따로 보여 줍니다.

## 흐름

```mermaid
flowchart TD
  start["묶음이 닫힘"]:::app
  classify["분류하기<br/>LLM 없이 규칙과 단서로"]:::app
  sure{"자리가 정해지나"}:::gate
  cat["카테고리에 넣고<br/>근거 남기기"]:::app
  ask["비슷한 자료를 모아<br/>질문함에 한 건으로"]:::app
  none["아직 자리 없음"]:::stop
  answer["질문에 답하기"]:::user
  rule["답을 규칙으로 남기고<br/>다시 분류"]:::app
  undo["답 되돌리기"]:::undo
  fix["카테고리 고치기<br/>붙이기, 떼기, 합치기"]:::user
  drift["문서에 적힌 이름을<br/>코드와 견주기"]:::app
  driftlist["어긋난 문서 보고<br/>고치거나 무시하기"]:::user
  dup["중복과 비슷한 판 보기"]:::user

  start --> classify --> sure
  sure -->|"단서가 충분"| cat --> fix
  sure -->|"같은 꼴이 여럿"| ask --> answer --> rule --> classify
  sure -->|"단서 없음"| none --> fix
  answer -.-> undo -.-> ask
  start --> drift --> driftlist
  start --> dup
  classDef user fill:#1d4ed8,color:#ffffff,stroke:#93c5fd
  classDef app fill:#0f766e,color:#ffffff,stroke:#5eead4
  classDef gate fill:#b45309,color:#ffffff,stroke:#fcd34d
  classDef stop fill:#b91c1c,color:#ffffff,stroke:#fca5a5
  classDef undo fill:#6d28d9,color:#ffffff,stroke:#c4b5fd
```

파랑은 사용자가 하는 일, 청록은 프로그램이 하는 일, 주황은 갈림길, 빨강은 막힘이나 실패, 보라는 되돌리기입니다.

## 질문의 상태

```mermaid
stateDiagram-v2
  state "기다리는 질문" as waiting
  state "나중에" as later
  state "답한 질문" as answered
  [*] --> waiting: 같은 꼴의 자료가 모임
  waiting --> later: 나중에
  waiting --> answered: 새 카테고리, 있는 카테고리, 자리 없이 둠
  later --> answered: 답하기
  answered --> waiting: 답 되돌리기
```

답은 처음부터 '앞으로도 이렇게'로 정해져 있어 분류 규칙으로 남습니다. 끄면 이번 자료에만 적용합니다.

## 걸음

| 걸음 | 하는 일 | 코드의 자리 |
|---|---|---|
| 분류 시작 | 묶음이 닫히면 분류기를 한 번 돌림 | `service/apps/server/src/classify/step.ts` |
| 자리 정하기 | 사람의 결정, 규칙, 저장소, 폴더와 이름과 본문 낱말의 단서를 차례로 봄 | `service/apps/server/src/classify/engine.ts` |
| 답과 고치기 | 질문의 답, 카테고리, 분류 규칙을 적고 다시 분류함 | `service/apps/server/src/classify/service.ts` |
| 질문함 | 질문을 하나씩 보이고 답을 받음 | `web/src/real/pages/classify/Inbox.tsx` |
| 중복과 판 | 내용이 같은 것, 이름이 비슷한 판, 거의 같은 문서를 묶어 보임 | `service/packages/queries/src/library/versions.ts`, `web/src/real/pages/Duplicates.tsx` |
| 문서 어긋남 | 문서에 적힌 함수, 파일, API 주소, 환경 변수 같은 이름이 지금 코드에 있는지 봄 | `service/apps/server/src/drift/drift.ts`, `service/apps/server/src/drift/judge.ts`, `web/src/real/pages/Drift.tsx` |

- 사람이 붙이거나 확인한 카테고리는 분류기가 바꾸지 않습니다.
- 격리한 자료는 본문을 보지 않고 이름과 폴더로만 나눕니다.
- 소스 코드와 설정 파일은 질문함에서 묻지 않습니다.
- 설치 파일이나 화면 캡처처럼 정리 대상이 아닐 수 있는 것은 따로 묶어 둡니다.
- 중복과 어긋남 화면은 원본 파일을 고치지 않습니다. 어긋난 문서는 사용자가 직접 고칩니다.

자세한 것: [도메인 규칙](../../guide/domain/rules.md)
