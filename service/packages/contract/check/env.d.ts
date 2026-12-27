/**
 * 형식 동등 검사 프로젝트의 주변 선언.
 * 화면의 훅 파일(web-snapshot/api/client.ts)이 `import.meta.env` 를 읽으므로 web/src/vite-env.d.ts 와 같은 선언을 둡니다.
 * `types` 설정 대신 파일 안의 참조로 적습니다(임시 폴더에 둔 tsconfig 에서도 같은 선언이 잡히게 하기 위해서입니다).
 */
/// <reference types="node" />
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_USE_MOCKS?: string
  readonly VITE_API_BASE_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
