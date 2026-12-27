# 4. 찾기

읽어 낸 글을 낱말로 찾습니다. 뜻으로 찾기를 켜면 낱말이 달라도 뜻이 가까운 글을 함께 찾습니다.

## 흐름

```mermaid
flowchart TD
  setup["뜻으로 찾기 켜기<br/>(선택)"]:::user
  where{"어디서 계산하나"}:::gate
  approve["바깥 API로 보낼<br/>내용 승인"]:::user
  vec["글을 조각으로 나눠<br/>벡터 만들기"]:::app
  query["찾는 말 넣기"]:::user
  on{"뜻으로 찾기를<br/>쓸 수 있나"}:::gate
  words["낱말로 찾기"]:::app
  both["낱말과 뜻으로 찾아<br/>순위 합치기"]:::app
  bad{"뜻으로 찾았나"}:::gate
  fall["낱말 결과와<br/>까닭을 보임"]:::stop
  filter["가린 자료 빼기"]:::app
  result["결과에서 자료 열기"]:::user

  setup --> where
  where -->|"이 PC의 모델"| vec
  where -->|"바깥 임베딩 API"| approve --> vec
  vec -.-> on
  query --> on
  on -->|"아니요"| words --> filter
  on -->|"예"| both --> bad
  bad -->|"예"| filter
  bad -->|"아니요"| fall --> filter
  filter --> result
  classDef user fill:#1d4ed8,color:#ffffff,stroke:#93c5fd
  classDef app fill:#0f766e,color:#ffffff,stroke:#5eead4
  classDef gate fill:#b45309,color:#ffffff,stroke:#fcd34d
  classDef stop fill:#b91c1c,color:#ffffff,stroke:#fca5a5
  classDef undo fill:#6d28d9,color:#ffffff,stroke:#c4b5fd
```

파랑은 사용자가 하는 일, 청록은 프로그램이 하는 일, 주황은 갈림길, 빨강은 막힘이나 실패, 보라는 되돌리기입니다.

켜져 있으면 '섞어서'가 기본입니다. '낱말'이나 '뜻'만 고를 수도 있습니다.

## 섞어 찾기의 차례

```mermaid
sequenceDiagram
  participant V as 화면
  participant A as 서버
  participant I as 낱말 색인
  participant G as 전송 관문
  participant E as 임베딩 모델
  participant F as 찾기 일꾼
  participant B as 장부
  V->>A: 찾는 말
  par 낱말로
    A->>I: 낱말로 찾기
    I-->>A: 낱말 결과
  and 뜻으로
    opt 바깥 API를 쓸 때
      A->>G: 찾는 말 보내기 전 확인
      G->>B: 전송 기록 적기
      G-->>A: 확인됨
    end
    A->>E: 찾는 말
    E-->>A: 벡터
    A->>F: 가까운 글 찾기
    F-->>A: 뜻 결과
  end
  A->>B: 지금 보여도 되는 자료인지 확인
  A-->>V: 합친 결과
```

임베딩 모델이 답하지 않으면 낱말 결과와 그 까닭을 보입니다.

## 걸음

| 걸음 | 하는 일 | 코드의 자리 |
|---|---|---|
| 낱말로 찾기 | 낱말 색인에서 찾고 발췌를 만듦 | `service/packages/search/src/index.ts` |
| 켜기와 승인 | 계산할 곳을 정하고, 밖으로 나가면 승인을 받음 | `service/apps/server/src/embedding/service.ts`, `web/src/real/pages/embedding/EmbeddingSettings.tsx` |
| 벡터 만들기 | 남은 글을 조각으로 나눠 계산함. 끊기면 이어서 함 | `service/apps/server/src/embedding/compute.ts`, `service/apps/server/src/embedding/resume.ts` |
| 가까운 글 찾기 | 벡터를 견줌 | `service/apps/server/src/embedding/finder.ts` |
| 합치기 | 두 순위를 합치고, 안 되면 낱말로 물러남 | `service/apps/server/src/embedding/blend.ts` |
| 화면 | 방식을 고르고 결과를 엶 | `web/src/real/pages/Search.tsx` |

이 PC에서 도는 Ollama나 OpenAI 호환 서버를 쓰면 승인을 묻지 않습니다. 바깥 API의 승인은 화면에서 찾는 것만, 또는 내 Claude와 명령줄까지로 나뉩니다. 글을 다시 밖으로 보내는 클라우드 모델은 막습니다.

자세한 것: [찾기의 흐름](../../guide/flow/search.md)
