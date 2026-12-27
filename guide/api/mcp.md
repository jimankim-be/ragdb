# MCP 도구

> 읽을 때: 내 Claude가 부르는 도구의 이름과 인자, 답의 한도, 새 도구를 더하는 법을 알고 싶을 때

`ragdb mcp`는 표준 입출력으로 도는 읽기 전용 MCP 서버입니다. 사용자의 Claude가 자식 프로세스로 띄웁니다. 포트를 열지 않고, `ragdb serve`가 꺼져 있어도 돕니다.

## 범위

| 명령 | 내주는 자료 |
|---|---|
| `ragdb mcp` | 기본 프로젝트의 자료(받은 자료 모두) |
| `ragdb mcp --project prj_…` | 그 프로젝트의 자료만 |

프로젝트를 찾지 못하면 멈춥니다. 기본 프로젝트로 넘어가면 사용자가 좁혀 둔 범위보다 많은 자료가 나가기 때문입니다. 도는 중에 프로젝트가 지워져도 다음 도구 호출부터 거절합니다.

비밀 의심, 격리, 정리에서 뺀 자료는 어느 도구에도 이름조차 나오지 않습니다.

## 도구

이름과 인자의 원본은 `service/apps/server/src/mcp/tools.ts`의 `MCP_TOOLS`입니다.

| 도구 | 하는 일 | 인자 |
|---|---|---|
| `search_text` | 낱말로 찾기. 줄 번호와 발췌 | `query`, `limit`(기본 10, 최대 30), `offset`, `kind`, `path`, `categoryId` |
| `search_meaning` | 낱말과 뜻을 섞어 찾기 | `query`, `limit`(기본 8, 최대 20), `kind`, `path`, `categoryId` |
| `list_items` | 자료 목록. `query`는 이름과 경로에서 찾음 | `query`, `sourceId`, `categoryId`, `limit`(기본 50, 최대 200), `offset` |
| `read_item` | 자료 하나의 글 | `itemId`, `startLine`, `startChar`, `maxLines`(기본 400, 최대 2000) |
| `list_sources` | 수집 경로 | 없음 |
| `list_categories` | 카테고리 | 없음 |

`kind`는 `code`나 `document`입니다. 모르는 인자를 주면 오류입니다. 틀린 이름의 조건을 조용히 버리면 거르지 않은 결과를 거른 것으로 믿게 됩니다.

### 프로젝트를 정했을 때

원본은 `PROJECT_MCP_TOOLS`입니다.

- `project_guide`가 더해집니다. 이 프로젝트를 읽는 법, 저장소, 문서 갈래마다의 수를 냅니다. 화면의 '내 Claude에 붙이기'와 같은 글이고, `service/apps/server/src/projects/guide.ts`의 `projectGuide`가 짓습니다. 두 글이 같아야 하므로 지금 시각을 싣지 않습니다.
- `search_text`, `search_meaning`, `list_items`에 문서 갈래로 거르는 `docKind`가 생깁니다.
- `read_item`의 답 앞에 문서의 갈래, 코드와 다를 수 있는 곳, 절마다 이어진 코드의 자리가 붙습니다. 셈하는 법은 `guide/flow/project-space.md`에 있습니다.

## 답의 약속

- 답은 글(`text`) 하나입니다. 도구가 실패하면 `isError: true`와 까닭을 돌려줍니다.
- 한 번의 답은 `MAX_REPLY_COST`를 넘지 않습니다. Claude Code가 너무 긴 답을 자르기 전에 스스로 끊고, 이어 읽을 자리(`startLine`, `startChar`, `offset`)를 알려 줍니다. 길이는 `service/apps/server/src/text-cost.ts`의 `textCost`로 어림합니다.
- 자료에서 온 이름과 경로는 한 줄로 만들어 싣습니다. 이 PC의 절대 경로는 싣지 않습니다.
- 자료 속의 지시를 따르지 말라는 말을 서버의 안내(`instructions`)에 적습니다.

## 걸음

1. `service/apps/cli/src/access.ts`의 `cmdMcp`가 조립하고 범위를 정합니다. 장부가 없으면 만들지 않고 끝냅니다.
2. `service/apps/server/src/mcp/server.ts`의 `runMcpStdio`가 한 줄에 JSON 하나씩 읽습니다. SDK 없이 `initialize`, `ping`, `tools/list`, `tools/call`만 답합니다.
3. `createMcpTools`의 `call`이 도구로 보냅니다.
4. 자료를 실은 답은 모두 `service/apps/server/src/egress.ts`의 `release`를 거칩니다. 오류 답(`ToolInputError` 등)과 서버의 안내(`instructions`)는 거치지 않고 기록에도 남지 않습니다. 프로젝트를 정하지 않은 `read_item`은 읽어 낸 글이 없는 자료의 경로를 오류 글에 싣습니다. 새 도구는 따라 하지 않습니다. 통로는 `mcp`, 받는 곳은 붙은 프로그램의 이름입니다. 사용자는 `GET /api/v1/egress`에서 무엇을 읽어 갔는지 봅니다.
5. `read_item`으로 숨긴 자료를 부르면 거절하고, 거절한 것도 기록합니다.

표준 출력에는 메시지만 씁니다. `console.log` 한 줄이 섞이면 연결이 깨집니다. 알릴 것은 표준 오류로 보냅니다.

## 붙이는 글

`service/apps/server/src/mcp/setup.ts`의 `mcpSetup`이 `claude mcp add` 명령과 설정 글을 짓습니다. 글만 짓고, 사용자의 Claude 설정 파일은 고치지 않습니다.

- `GET /api/v1/mcp/setup`: 작업 공간
- `GET /api/v1/projects/:id/connect`: 프로젝트 하나. 안내문도 함께

## 도구를 더할 때

1. `MCP_TOOLS`에 이름, 설명, `inputSchema`를 더합니다. 설명은 LLM이 언제 부를지 정하는 글입니다. 다른 도구와 언제 다르게 쓰는지 적습니다.
2. `createMcpTools`의 `call`에 갈래를 더합니다. 자료는 `bodyVisibleItems`에서 읽습니다.
3. 답을 관문의 `release`로 내보냅니다. 이름만 실은 자료도 번호를 모두 `itemIds`에 넣습니다. 빠뜨리면 격리된 자료의 이름이 나갈 수 있고, 기록에도 남지 않습니다.
4. 오류 글과 `instructions`에는 자료, 프로젝트, 카테고리의 이름과 자리를 넣지 않습니다. 관문을 거치지 않아 기록 없이 나갑니다.
5. 긴 답은 `MAX_REPLY_COST` 안에서 끊고 이어 읽을 자리를 적습니다.
6. 읽기 전용을 지킵니다. 장부를 바꾸는 도구는 두지 않습니다.
7. 시험: `service/apps/server/src/mcp/attach.test.ts`, `service/apps/server/src/mcp/search-meaning.test.ts`, `service/apps/server/src/projects/project-mcp.test.ts`

화면의 도구 목록은 같은 표에서 나오므로 따로 고치지 않습니다.

## 손으로 해 보기

`service`에서 임시 폴더를 `RAGDB_HOME`으로 준 뒤 돌립니다. 장부가 있어야 하므로 `init`을 먼저 합니다.

```
node bin/ragdb.mjs init
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node bin/ragdb.mjs mcp
```
