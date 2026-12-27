/** 'Claude Code에 붙이기'의 글. 프로젝트 하나를 붙이는 탭과 전체를 붙이는 화면이 함께 쓴다 */
export const ATTACH = {
  title: 'Claude Code에 붙이기',
  run: '터미널(명령 창)을 열고 아래 한 줄을 붙여 넣어 실행합니다.',
  commandLabel: 'Claude Code 명령',

  missing: 'claude를 찾을 수 없다고 나오면',
  missingWhy: 'Claude 데스크톱 앱으로만 Claude Code를 쓰는 PC에는 claude 명령이 없습니다. 명령 대신 파일로 붙입니다.',
  notOnPath: '이 PC에서 claude 명령이 보이지 않아 펼쳐 두었습니다.',
  fileMake: '작업하는 폴더(Claude Code에서 여는 폴더)의 맨 위에 .mcp.json 파일을 만들고 아래 글을 넣습니다.',
  fileMerge: '파일이 이미 있으면 그 안의 mcpServers에 이 항목만 더합니다:',
  fileLabel: '.mcp.json에 넣을 글',
  fileOpen: '그 폴더를 Claude Code에서 새로 엽니다. 이 연결을 쓸지 물으면 허락합니다.',
  fileNote: '이 파일을 둔 폴더에서만 쓸 수 있습니다. 이 PC의 경로가 들어 있으니 저장소에는 커밋하지 마세요.',

  check: '붙었는지 확인하기',
  checkMcp: 'Claude Code를 새로 열고 /mcp 를 쳐서 이 이름이 연결된 것으로 나오는지 봅니다:',
  checkAsk: '/mcp 를 쓸 수 없으면 Claude에게 이렇게 물어봅니다:',
  askProject: (name: string) => `${name}의 안내문을 읽고 어떤 자료가 있는지 알려 줘`,
  askAll: (name: string) => `${name}에서 자료 목록을 찾아 보여 줘`,
} as const
