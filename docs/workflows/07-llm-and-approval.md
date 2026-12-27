# 7. LLM 도움과 승인

내 API 키를 넣으면 LLM에게 제안을 받을 수 있습니다. 보내기 전에 내용과 분량을 보고 승인하며, 받은 제안을 쓸지도 사용자가 정합니다.

## 흐름

```mermaid
flowchart TD
  key["API 키 넣기"]:::user
  ask["제안 받기 누르기"]:::user
  plan["보낼 것 모으기<br/>가린 자료는 뺌"]:::app
  standing{"이 종류를 다시<br/>묻지 않기로 했나"}:::gate
  show["어디로, 몇 건,<br/>약 몇 토큰인지 보임"]:::app
  approve{"보낼까"}:::gate
  cancel["보내지 않음"]:::stop
  gatecheck{"전송 관문<br/>내보내도 되나"}:::gate
  refuse["막고 기록함"]:::stop
  send["기록하고 LLM에 보내기"]:::app
  fail["까닭을 보임<br/>제안은 남지 않음"]:::stop
  save["제안과 근거를 보임"]:::app
  accept["받아들일지 정하기"]:::user
  revoke["다시 묻지 않기 풀기"]:::undo

  key --> ask --> plan --> standing
  standing -->|"아니요"| show --> approve
  standing -->|"예"| gatecheck
  approve -->|"아니요"| cancel
  approve -->|"예"| gatecheck
  gatecheck -->|"아니요"| refuse
  gatecheck -->|"예"| send
  send -->|"실패"| fail
  send -->|"답이 옴"| save --> accept
  standing -.-> revoke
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
  participant G as 전송 관문
  participant B as 장부
  participant X as LLM API
  U->>V: 제안 받기
  V->>A: 보낼 것 묻기
  A-->>V: 대상, 건수, 토큰 어림
  U->>V: 보내기
  V->>A: 승인과 함께 실행
  loop 대상마다
    A->>G: 보낼 글
    G->>B: 가린 자료인지 보고 기록
    alt 내보내도 됨
      G-->>A: 확인됨
      A->>X: 글 보내기
      X-->>A: 답
      A->>B: 실제 토큰 수와 제안 적기
    else 가린 자료가 섞임
      G-->>A: 막은 까닭
    end
  end
  A-->>V: 제안과 실패한 까닭
  U->>V: 받아들일지 정하기
```

## 보내는 것

| 제안 | 보내는 글 |
|---|---|
| 질문함의 답 | 질문의 낱말, 있는 카테고리 이름, 보기 자료의 파일 이름과 글 앞부분 |
| 카테고리 이름과 설명 | 카테고리 이름과 낱말(폴더나 저장소 이름에서 온 것일 수 있음), 든 자료의 파일 이름 |
| 자료의 한 줄 요약 | 자료의 파일 이름과 읽어 낸 글. 길면 앞부분만 |
| 문서 어긋남의 고칠 문장 | 문서의 파일 이름, 어긋난 줄과 앞뒤 몇 줄, 이름, 도구가 본 근거와 추정, 코드에서 마지막으로 보인 곳의 경로 |
| 문서의 갈래 | 문서의 파일 이름과 첫 제목, 갈래 이름 |

자료의 경로가 나가는 것은 문서 어긋남의 코드뿐입니다. 근거와 추정은 코드에서 읽은 글이라, 가리키는 코드나 추정에 든 이름이 내보일 수 없는 자료의 것이면 뺍니다.

## 걸음

| 걸음 | 하는 일 | 코드의 자리 |
|---|---|---|
| 연결 | 키를 데이터 폴더의 파일에 두고 모델을 고름 | `service/apps/server/src/llm/keys.ts`, `web/src/real/pages/LlmConnect.tsx` |
| 보낼 것 보이기 | 대상, 건수, 토큰 어림을 냄 | `service/apps/server/src/llm/service.ts`, `web/src/real/pages/LlmAssist.tsx` |
| 전송 관문 | 가린 자료가 있으면 막고, 나간 것과 막은 것을 적음 | `service/apps/server/src/egress.ts` |
| 부르기 | Anthropic이나 OpenAI에 요청함 | `service/apps/server/src/llm/providers.ts` |
| 기록 보기 | 언제, 어디로, 얼마나 나갔는지 보임 | `web/src/real/pages/Egress.tsx` |

- 내 Claude가 읽는 글과 바깥 임베딩 API로 가는 글도 같은 전송 관문을 지납니다.
- 전송 기록에는 나간 자료의 글을 적지 않습니다. 한 줄 설명, 자료 번호, 요청 인자가 남고, 내 Claude가 찾은 말과 읽은 자료의 경로도 여기에 들어 있습니다.
- 기록하지 못하면 보내지 않습니다.

자세한 것: [LLM과 전송의 흐름](../../guide/flow/llm-and-egress.md)
