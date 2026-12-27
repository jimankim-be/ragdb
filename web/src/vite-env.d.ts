/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 서버 주소. 비어 있으면 화면과 같은 주소를 쓴다. */
  readonly VITE_API_BASE_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
