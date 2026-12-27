# 이음: MCP 도구

> 읽을 때: `guide/api/mcp.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 20 | 도구 | `service/apps/server/src/mcp/tools.ts` | `service/apps/server/src/mcp/tools.ts` | 확실 | 경로가 있음 |
| 20 | 도구 | `MCP_TOOLS` | `service/apps/server/src/mcp/tools.ts` | 확실 | 정의가 한 곳 |
| 24 | 도구 | `search_text` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 24 | 도구 | `categoryId` | `service/packages/contract/src/v1/classify.ts` | 확실 | 정의가 한 곳 |
| 25 | 도구 | `categoryId` | `service/packages/contract/src/v1/classify.ts` | 확실 | 정의가 한 곳 |
| 26 | 도구 | `list_items` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 26 | 도구 | `sourceId` | `service/packages/contract/src/v1/classify.ts`, `service/packages/contract/src/v1/quarantine.ts`, `service/packages/contract/src/v1/retract.ts` | 아마 | 정의가 여러 곳 |
| 26 | 도구 | `categoryId` | `service/packages/contract/src/v1/classify.ts` | 확실 | 정의가 한 곳 |
| 27 | 도구 | `read_item` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 27 | 도구 | `itemId` | `service/packages/contract/src/v1/classify.ts`, `service/packages/contract/src/v1/drift.ts`, `service/packages/contract/src/v1/project-docs.ts`, `service/packages/contract/src/v1/quarantine.ts` | 아마 | 정의가 여러 곳 |
| 28 | 도구 | `list_sources` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 29 | 도구 | `list_categories` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 35 | 프로젝트를 정했을 때 | `PROJECT_MCP_TOOLS` | `service/apps/server/src/mcp/tools.ts` | 확실 | 정의가 한 곳 |
| 37 | 프로젝트를 정했을 때 | `project_guide` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 37 | 프로젝트를 정했을 때 | `service/apps/server/src/projects/guide.ts` | `service/apps/server/src/projects/guide.ts` | 확실 | 경로가 있음 |
| 37 | 프로젝트를 정했을 때 | `projectGuide` | `service/apps/server/src/projects/guide.ts` | 확실 | 정의가 한 곳 |
| 38 | 프로젝트를 정했을 때 | `search_text` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 38 | 프로젝트를 정했을 때 | `list_items` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 39 | 프로젝트를 정했을 때 | `read_item` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 39 | 프로젝트를 정했을 때 | `guide/flow/project-space.md` | `guide/flow/project-space.md` | 확실 | 경로가 있음 |
| 44 | 답의 약속 | `MAX_REPLY_COST` | `service/apps/server/src/mcp/tools.ts` | 확실 | 정의가 한 곳 |
| 44 | 답의 약속 | `service/apps/server/src/text-cost.ts` | `service/apps/server/src/text-cost.ts` | 확실 | 경로가 있음 |
| 44 | 답의 약속 | `textCost` | `service/apps/server/src/text-cost.ts` | 확실 | 정의가 한 곳 |
| 50 | 걸음 | `service/apps/cli/src/access.ts` | `service/apps/cli/src/access.ts` | 확실 | 경로가 있음 |
| 50 | 걸음 | `cmdMcp` | `service/apps/cli/src/access.ts` | 확실 | 정의가 한 곳 |
| 51 | 걸음 | `service/apps/server/src/mcp/server.ts` | `service/apps/server/src/mcp/server.ts` | 확실 | 경로가 있음 |
| 51 | 걸음 | `runMcpStdio` | `service/apps/server/src/mcp/server.ts` | 확실 | 정의가 한 곳 |
| 52 | 걸음 | `createMcpTools` | `service/apps/server/src/mcp/tools.ts` | 확실 | 정의가 한 곳 |
| 53 | 걸음 | `service/apps/server/src/egress.ts` | `service/apps/server/src/egress.ts` | 확실 | 경로가 있음 |
| 53 | 걸음 | `ToolInputError` | `service/apps/server/src/mcp/tools.ts` | 확실 | 정의가 한 곳 |
| 53 | 걸음 | `read_item` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 53 | 걸음 | `GET /api/v1/egress` | `service/apps/server/src/routes/v1/access.ts` | 확실 | 이 주소를 등록한 파일 |
| 54 | 걸음 | `read_item` | `service/apps/server/src/mcp/tools.ts` | 확실 | MCP 도구의 정의 |
| 60 | 붙이는 글 | `service/apps/server/src/mcp/setup.ts` | `service/apps/server/src/mcp/setup.ts` | 확실 | 경로가 있음 |
| 60 | 붙이는 글 | `mcpSetup` | `service/apps/server/src/mcp/setup.ts` | 확실 | 정의가 한 곳 |
| 62 | 붙이는 글 | `GET /api/v1/mcp/setup` | `service/apps/server/src/routes/v1/access.ts` | 확실 | 이 주소를 등록한 파일 |
| 63 | 붙이는 글 | `GET /api/v1/projects/:id/connect` | `service/apps/server/src/routes/v1/projects.ts` | 확실 | 이 주소를 등록한 파일 |
| 67 | 도구를 더할 때 | `MCP_TOOLS` | `service/apps/server/src/mcp/tools.ts` | 확실 | 정의가 한 곳 |
| 68 | 도구를 더할 때 | `createMcpTools` | `service/apps/server/src/mcp/tools.ts` | 확실 | 정의가 한 곳 |
| 68 | 도구를 더할 때 | `bodyVisibleItems` | `service/packages/store/src/visible-items.ts` | 확실 | 정의가 한 곳 |
| 69 | 도구를 더할 때 | `itemIds` | `service/packages/contract/src/v1/classify.ts`, `service/packages/contract/src/v1/project-docs.ts` | 아마 | 정의가 여러 곳 |
| 71 | 도구를 더할 때 | `MAX_REPLY_COST` | `service/apps/server/src/mcp/tools.ts` | 확실 | 정의가 한 곳 |
| 73 | 도구를 더할 때 | `service/apps/server/src/mcp/attach.test.ts` | `service/apps/server/src/mcp/attach.test.ts` | 확실 | 경로가 있음 |
| 73 | 도구를 더할 때 | `service/apps/server/src/mcp/search-meaning.test.ts` | `service/apps/server/src/mcp/search-meaning.test.ts` | 확실 | 경로가 있음 |
| 73 | 도구를 더할 때 | `service/apps/server/src/projects/project-mcp.test.ts` | `service/apps/server/src/projects/project-mcp.test.ts` | 확실 | 경로가 있음 |
