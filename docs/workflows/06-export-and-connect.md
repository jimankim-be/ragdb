# 6. 내보내기와 연결

정리한 자료를 쓰던 도구가 읽게 합니다. 내 Claude에 붙이거나, 파일로 써서 다른 LLM과 RAG에 넣습니다.

## 흐름

```mermaid
flowchart TD
  way{"어디에 쓰나"}:::gate
  mcp["내 Claude에 붙이기<br/>설정 복사해 붙여 넣기"]:::user
  proj["프로젝트를 폴더로 받기<br/>받을 폴더 고르기"]:::user
  data["데이터세트 만들기<br/>조건 고르기"]:::user
  index["색인 써 내기"]:::user
  serve["읽기 전용 도구로<br/>찾은 글 내주기"]:::app
  ready["점검표 보고<br/>조각 크기 정하기"]:::user
  hold["가린 자료 빼기"]:::app
  place{"쓸 수 있는<br/>폴더인가"}:::gate
  nowrite["쓰지 않고<br/>까닭을 보임"]:::stop
  write["파일 쓰기"]:::app
  use["내 Claude, 다른 LLM,<br/>RAG에서 쓰기"]:::user

  way -->|"Claude Code, Claude Desktop"| mcp --> serve --> use
  way -->|"폴더를 읽는 도구"| proj --> hold
  way -->|"RAG"| data --> ready --> hold
  way -->|"Markdown을 읽는 LLM"| index --> hold
  hold --> place
  place -->|"아니요"| nowrite
  place -->|"예"| write --> use
  classDef user fill:#1d4ed8,color:#ffffff,stroke:#93c5fd
  classDef app fill:#0f766e,color:#ffffff,stroke:#5eead4
  classDef gate fill:#b45309,color:#ffffff,stroke:#fcd34d
  classDef stop fill:#b91c1c,color:#ffffff,stroke:#fca5a5
  classDef undo fill:#6d28d9,color:#ffffff,stroke:#c4b5fd
```

파랑은 사용자가 하는 일, 청록은 프로그램이 하는 일, 주황은 갈림길, 빨강은 막힘이나 실패, 보라는 되돌리기입니다.

## 내 Claude가 읽는 차례

```mermaid
sequenceDiagram
  participant C as 내 Claude
  participant M as ragdb mcp
  participant I as 색인과 장부
  participant G as 전송 관문
  C->>M: 도구 부르기 (예, 연체료 찾기)
  M->>I: 볼 수 있는 자료에서 찾기
  I-->>M: 발췌와 자료 번호
  M->>G: 내보낼 글
  G->>I: 가린 자료가 섞였는지 확인
  alt 내보내도 됨
    G->>I: 전송 기록 적기
    G-->>M: 글
    M-->>C: 결과
  else 가린 자료가 섞임
    G->>I: 막은 기록 적기
    G-->>M: 막은 까닭
    M-->>C: 오류
  end
```

읽을 때마다 승인을 묻지는 않습니다. 무엇이 나갔는지는 전송 기록에서 봅니다.

## 내보내는 것

| 방법 | 남는 파일 | 쓰는 곳 |
|---|---|---|
| 내 Claude에 붙이기 | 없음. 물을 때마다 읽음 | Claude Code, Claude Desktop |
| 프로젝트 폴더 | `CLAUDE.md`, `AGENTS.md`, `repos.md`, `guide/` | 폴더를 읽는 코딩 도구 |
| 데이터세트 | `chunks.jsonl`, `dataset.json`, `README.md` | RAG |
| Markdown 색인 | `AGENTS.md`, `index.md`, `items/` | 폴더를 읽는 LLM |

## 걸음

| 걸음 | 하는 일 | 코드의 자리 |
|---|---|---|
| 설정 만들기 | 이 PC의 경로가 채워진 설정 글을 보임 | `service/apps/server/src/mcp/setup.ts`, `web/src/real/pages/ConnectClaude.tsx` |
| 도구 | 찾기, 목록, 읽기, 프로젝트 안내문 | `service/apps/server/src/mcp/server.ts`, `service/apps/server/src/mcp/tools.ts` |
| 프로젝트 폴더 | 지도, 문서, 이음, 저장소 목록을 씀 | `service/apps/server/src/projects/folder/service.ts`, `web/src/real/pages/project/FolderExport.tsx` |
| 데이터세트 | 조건, 점검, 조각, 내보내기 | `service/apps/server/src/export/datasets.ts`, `service/apps/server/src/export/chunking.ts` |
| Markdown 색인 | 자료마다 글 하나와 목록을 씀 | `service/apps/server/src/export/index-export.ts` |
| 폴더 확인 | 써도 되는 자리인지 봄 | `service/apps/server/src/export/out-dir.ts`, `service/apps/server/src/projects/folder/place.ts` |

- 같은 폴더에 다시 쓰면 프로젝트 폴더와 Markdown 색인은 바뀐 파일만 고치고, 데이터세트는 덮어씁니다.
- 프로젝트 폴더에서 사용자가 고친 파일은 덮어쓰지 않습니다.
- 프로젝트 폴더에 쓸 글에 비밀 값이 남아 있으면 아무것도 쓰지 않습니다.
- 데이터세트와 Markdown 색인은 수집 경로와 겹치는 폴더에 쓰지 않습니다.

자세한 것: [MCP 도구](../../guide/api/mcp.md), [프로젝트 공간의 흐름](../../guide/flow/project-space.md)
