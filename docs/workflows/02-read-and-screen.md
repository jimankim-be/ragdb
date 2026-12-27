# 2. 읽기와 비밀 값 검사

받은 파일에서 글을 읽어 내고, 비밀 값이나 민감정보로 보이는 것이 있는 자료를 가립니다. 가린 자료를 풀지는 사용자가 정합니다.

## 흐름

```mermaid
flowchart TD
  blob["받은 파일"]:::app
  read["형식에 맞춰 글 읽기"]:::app
  ok{"글을 읽었나"}:::gate
  noread["이름과 까닭만 남김"]:::stop
  check["글 전체를 규칙으로 검사"]:::app
  hit{"걸린 규칙이 있나"}:::gate
  index["낱말 색인에 넣기"]:::app
  hold["격리<br/>찾기와 내보내기에서 뺌"]:::stop
  decide{"사용자의 결정"}:::gate
  keep["괜찮음"]:::user
  mask["계속 가리기"]:::user
  off["이 수집 경로에서<br/>규칙 끄기"]:::user
  back["결정 되돌리기"]:::undo

  blob --> read --> ok
  ok -->|"아니요"| noread
  ok -->|"예"| check --> hit
  hit -->|"없음"| index
  hit -->|"있음"| hold --> decide
  decide --> keep --> index
  decide --> mask
  decide --> off -->|"남은 규칙이 없으면"| index
  keep -.-> back
  mask -.-> back
  back -.-> hold
  classDef user fill:#1d4ed8,color:#ffffff,stroke:#93c5fd
  classDef app fill:#0f766e,color:#ffffff,stroke:#5eead4
  classDef gate fill:#b45309,color:#ffffff,stroke:#fcd34d
  classDef stop fill:#b91c1c,color:#ffffff,stroke:#fca5a5
  classDef undo fill:#6d28d9,color:#ffffff,stroke:#c4b5fd
```

파랑은 사용자가 하는 일, 청록은 프로그램이 하는 일, 주황은 갈림길, 빨강은 막힘이나 실패, 보라는 되돌리기입니다.

## 자료의 상태

```mermaid
stateDiagram-v2
  state "걸린 것 없음" as clean
  state "결정할 것" as pending
  state "괜찮다고 푼 것" as kept
  state "계속 가리는 것" as masked
  [*] --> clean: 걸린 규칙 없음
  [*] --> pending: 걸린 규칙 있음
  pending --> kept: 괜찮음
  pending --> masked: 계속 가리기
  masked --> kept: 괜찮음
  kept --> pending: 다시 가리기
  masked --> pending: 결정 되돌리기
  pending --> clean: 걸린 규칙을 모두 끔
  masked --> clean: 걸린 규칙을 모두 끔
  clean --> pending: 껐던 규칙을 다시 켬
  kept --> pending: 내용이 바뀌어 새 종류가 걸림
  masked --> pending: 내용이 바뀌어 새 종류가 걸림
```

본문이 찾기와 내보내기에 나오는 것은 '걸린 것 없음'과 '괜찮다고 푼 것'입니다. 같은 자료를 다시 받아도 결정은 남습니다.

## 걸음

| 걸음 | 하는 일 | 코드의 자리 |
|---|---|---|
| 읽기 | Word, PDF, 한글, Excel, PowerPoint, HTML, 메일, 글 파일에서 글을 뽑음 | `service/packages/extract/src/processors/` |
| 받을 때의 검사 | 원본의 앞부분에서 비밀 값의 꼴을 봄 | `service/packages/ingest/src/digest.ts` |
| 읽은 뒤의 검사 | 읽어 낸 글 전체를 규칙에 댐 | `service/apps/server/src/quarantine.ts`, `service/packages/core/src/sensitive-rules.ts`, `service/packages/core/src/secret-rules.ts` |
| 색인 | 가려지지 않은 자료를 낱말 색인에 넣음 | `service/packages/search/src/index.ts` |
| 결정 | 걸린 까닭을 가린 꼴로 보이고 결정을 받음 | `web/src/real/pages/Quarantine.tsx` |

- 글을 읽지 못한 자료도 받을 때의 검사에서 비밀 값이 걸리면 격리합니다.
- 읽지 못한 자료는 자료 목록에서 '읽기 실패'로 볼 수 있습니다.
- 규칙이 바뀌면 격리 구역에서 다시 검사할 수 있습니다.

자세한 것: [넣기의 흐름](../../guide/flow/ingest.md), [도메인 규칙](../../guide/domain/rules.md)
