# 8. 디스크 정리

드라이브에서 비워도 되는 것을 찾고, 사용자가 고른 것을 비웁니다. 원본 파일을 지우는 기능은 여기뿐입니다.

## 흐름

```mermaid
flowchart TD
  drive["드라이브 고르고<br/>비울 것 찾기"]:::user
  scan["훑어서 규칙에 맞는 것 찾기<br/>읽기만 함"]:::app
  pick["비울 것 고르기<br/>확실한 것은 미리 체크"]:::user
  plan["계획 세우기<br/>지금 상태를 다시 확인"]:::app
  confirm{"확인 장을 보고<br/>비울까"}:::gate
  nothing["아무것도 바꾸지 않음"]:::stop
  recheck{"지우기 직전<br/>그대로인가"}:::gate
  skip["건너뛰고 까닭을 적음"]:::stop
  way{"다시 만들 수 있는<br/>부품 폴더인가"}:::gate
  trash["휴지통으로 보내기"]:::app
  purge["바로 지우기"]:::app
  halt["거기서 멈춤<br/>남은 것은 비우지 않음"]:::stop
  log["정리 기록 보기"]:::user
  restore["Windows 휴지통에서<br/>되살리기"]:::undo
  remake["명령으로 다시 만들기<br/>예: npm ci"]:::undo

  drive --> scan --> pick --> plan --> confirm
  confirm -->|"아니요"| nothing
  confirm -->|"예"| recheck
  recheck -->|"아니요"| skip --> log
  recheck -->|"예"| way
  way -->|"아니요"| trash --> log
  way -->|"예"| purge --> log
  trash -->|"들어갔는지 모름"| halt --> log
  trash -.-> restore
  purge -.-> remake
  classDef user fill:#1d4ed8,color:#ffffff,stroke:#93c5fd
  classDef app fill:#0f766e,color:#ffffff,stroke:#5eead4
  classDef gate fill:#b45309,color:#ffffff,stroke:#fcd34d
  classDef stop fill:#b91c1c,color:#ffffff,stroke:#fca5a5
  classDef undo fill:#6d28d9,color:#ffffff,stroke:#c4b5fd
```

파랑은 사용자가 하는 일, 청록은 프로그램이 하는 일, 주황은 갈림길, 빨강은 막힘이나 실패, 보라는 되돌리기입니다.

지우기는 처음에 꺼져 있습니다. 처음 비울 때 한 번 켤지 묻습니다.

## 찾은 것의 상태

```mermaid
stateDiagram-v2
  state "비울 수 있음" as listed
  state "비울 것이 아님" as dismissed
  state "비움" as removed
  state "그사이 바뀜" as changed
  state "일부만 지움" as partly
  state "확인하지 못함" as unverified
  [*] --> listed: 찾음
  listed --> dismissed: 사용자가 뺌
  dismissed --> listed: 되돌리기
  listed --> removed: 휴지통으로 보냈거나 지움
  listed --> changed: 직전 확인에서 달라짐
  listed --> partly: 지우다 남은 파일이 있음
  listed --> unverified: 휴지통에 들어갔는지 모름
```

휴지통에 들어갔는지 확인하지 못하면 거기서 멈추고 남은 것은 비우지 않습니다.

## 걸음

| 걸음 | 하는 일 | 코드의 자리 |
|---|---|---|
| 찾기 | 부품 폴더, 설치 파일, 똑같은 파일, 받다 만 파일 등을 찾음 | `service/apps/server/src/disk/service.ts`, `service/packages/ingest/src/disk/walk.ts`, `service/packages/ingest/src/disk/rules.ts` |
| 고르기 | 확실, 아마, 물어봐야 함으로 나눠 보임 | `web/src/real/pages/disk/DiskHome.tsx`, `web/src/real/pages/disk/DiskTray.tsx` |
| 계획과 실행 | 확인한 숫자와 지금의 숫자가 같을 때만 시작함 | `service/apps/server/src/disk/cleanup.ts`, `web/src/real/pages/disk/DiskClean.tsx` |
| 직전 확인 | 링크, 크기, 고친 날, 받은 자료인지 등을 다시 봄 | `service/packages/ingest/src/disk/cleanup-check.ts` |
| 휴지통 | Windows 휴지통으로 보냄 | `service/packages/ingest/src/disk/recycle.ts` |
| 바로 지우기 | 다시 만드는 명령을 아는 `node_modules`, `.venv`, `venv`만 지움 | `service/packages/ingest/src/disk/purge.ts` |
| 기록 | 비운 것과 건너뛴 까닭을 보임 | `web/src/real/pages/disk/DiskLog.tsx` |

- 받은 자료의 원본, 개인 서류로 보이는 것, 비밀 값 파일은 비울 것에 올리지 않습니다.
- 휴지통으로 보낼 것을 먼저 하고, 바로 지우는 것은 맨 뒤에 합니다.
- 비우는 중에 [그만]을 누르면 다음 것부터 멈춥니다.
- 계획은 10분이 지나면 다시 세웁니다.

자세한 것: [디스크 정리의 흐름](../../guide/flow/disk-cleanup.md)
