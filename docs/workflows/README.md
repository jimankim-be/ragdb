# 업무 흐름

자료를 넣어서 내 Claude나 다른 LLM이 읽게 하기까지의 일을 여덟 단위로 나눴습니다. 단위마다 문서가 하나씩 있고, 그 안에 흐름 그림과 코드의 자리가 있습니다.

## 전체 그림

```mermaid
flowchart TD
  src["내 PC의 폴더와 저장소"]:::user
  u1["넣기<br/>살펴보고 골라 받기"]:::app
  u2["읽기와 비밀 값 검사"]:::app
  q{"비밀 값이나<br/>민감정보가 보이나"}:::gate
  hold["격리 구역<br/>사용자가 정할 때까지 가림"]:::stop
  u3["정리<br/>분류, 질문함, 어긋남"]:::app
  u4["찾기<br/>낱말과 뜻"]:::app
  u5["프로젝트로 묶기"]:::app
  u6["내보내기와 연결"]:::app
  u7["LLM 도움과 승인<br/>(선택)"]:::app
  out["내 Claude, 다른 LLM, RAG"]:::user
  u8["디스크 정리"]:::app

  src --> u1 --> u2 --> q
  u2 --> u3
  q -->|"아니요"| u4
  q -->|"예"| hold
  hold -->|"괜찮음으로 풂"| u4
  u3 --> u5 --> u6 --> out
  u3 --> u6
  u4 --> u6
  u7 -.->|"제안"| u3
  u7 -.->|"제안"| u5
  src -.->|"따로 시작"| u8
  classDef user fill:#1d4ed8,color:#ffffff,stroke:#93c5fd
  classDef app fill:#0f766e,color:#ffffff,stroke:#5eead4
  classDef gate fill:#b45309,color:#ffffff,stroke:#fcd34d
  classDef stop fill:#b91c1c,color:#ffffff,stroke:#fca5a5
  classDef undo fill:#6d28d9,color:#ffffff,stroke:#c4b5fd
```

파랑은 사용자가 하는 일, 청록은 프로그램이 하는 일, 주황은 갈림길, 빨강은 막힘이나 실패, 보라는 되돌리기입니다. 색의 뜻은 모든 문서에서 같습니다.

- 넣기부터 정리까지는 받기를 누르면 이어서 돕니다. 나머지는 필요할 때 시작합니다.
- 가린 자료도 이름과 폴더로 분류합니다. 글은 찾기와 내보내기에 나오지 않습니다.
- LLM 도움은 꺼져 있어도 다른 단위가 돕니다.
- 디스크 정리는 자료를 넣지 않아도 쓸 수 있습니다. 넣은 자료의 원본은 비울 것에 올리지 않습니다.

## 단위

| 단위 | 하는 일 | 시작하는 화면 | 끝나면 남는 것 |
|---|---|---|---|
| [1. 넣기](01-ingest.md) | 폴더를 살펴보고 고른 것만 받음 | 넣기 | 자료 목록, 묶음의 영수증, 둔 것 목록 |
| [2. 읽기와 비밀 값 검사](02-read-and-screen.md) | 글을 읽어 내고, 걸린 자료를 가림 | 받으면 저절로. 결정은 격리 구역 | 읽어 낸 글, 낱말 색인, 격리 결정 |
| [3. 정리](03-organize.md) | 분류하고, 애매한 것을 묻고, 중복과 문서 어긋남을 보임 | 받으면 저절로. 확인은 질문함, 카테고리, 중복·버전, 문서 어긋남 | 카테고리, 분류 규칙, 어긋남 목록 |
| [4. 찾기](04-search.md) | 낱말과 뜻으로 본문을 찾음 | 찾기. 켜는 곳은 뜻으로 찾기 | 찾은 줄. 뜻으로 찾기를 켜면 벡터 |
| [5. 프로젝트로 묶기](05-project.md) | 저장소, 문서, 흩어진 자료를 한 프로젝트로 이음 | 시작하기, 프로젝트 | 프로젝트, 문서의 갈래 |
| [6. 내보내기와 연결](06-export-and-connect.md) | 내 Claude에 붙이거나 파일로 씀 | 내 Claude에 붙이기, 프로젝트, 데이터세트, 색인 써 내기 | 연결 설정, 내보낸 폴더, 전송 기록 |
| [7. LLM 도움과 승인](07-llm-and-approval.md) | 내 API 키로 제안을 받음 | LLM 연결, 그리고 제안 단추가 있는 화면 | 제안, 전송 기록 |
| [8. 디스크 정리](08-disk-cleanup.md) | 비워도 되는 것을 찾고, 고른 것을 비움 | 디스크 정리 | 빈 자리, 정리 기록 |

## 함께 쓰는 부품

| 부품 | 맡은 일 | 코드의 자리 |
|---|---|---|
| 서버 | 화면의 요청을 받음 | `service/apps/server/src/routes/` |
| 작업 대기열과 일꾼 | 받기, 읽기, 색인처럼 오래 걸리는 일을 뒤에서 함 | `service/packages/jobs/src/`, `service/apps/server/src/worker-assembly.ts` |
| 장부 | 자료, 결정, 기록을 SQLite에 적음 | `service/packages/store/src/` |
| 전송 관문 | 내 Claude, LLM API, 바깥 임베딩 API로 나가는 글을 확인하고 기록함 | `service/apps/server/src/egress.ts` |
