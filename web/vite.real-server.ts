/**
 * 실제 모드(--mode real)의 개발 서버 설정. 화면은 127.0.0.1:5174 에만 뜨고, /api 는 이 PC의 서버로 넘긴다(같은 출처).
 *
 * 서버의 안전 장치를 약하게 만들지 않으려고 하지 않는 것: host 를 바깥에 열기, cors 켜기, allowedHosts 풀기,
 * 프록시에서 Origin·Sec-Fetch-* 머리글 지우기. changeOrigin 은 Host 만 서버 주소로 바꾼다(Origin 은 그대로 간다).
 *
 * cors: false 인 까닭 — Vite 는 기본값으로 localhost 출처(예: http://localhost:3000)의 사전 확인(OPTIONS)에 스스로
 * '허용'으로 답하고, 프록시가 넘긴 응답에도 Access-Control-Allow-Origin 을 붙인다. 그러면 다른 출처의 쓰기를 막는 문이
 * 서버의 Origin 검사 하나만 남는다. 끄면 Vite 가 CORS 머리글을 붙이지 않는다(같은 출처인 이 화면에는 영향이 없다).
 * 그래도 마지막 문은 서버의 Origin·Host 검사다.
 *
 * 이 파일은 vite.config.ts 가 쓰고, src/test/real-dev-server.test.ts 가 값을 본다(npm run check 에 들어 있다).
 */
export interface RealServerOptions {
  host: '127.0.0.1'
  port: 5174
  strictPort: true
  cors: false
  proxy: Record<'/api', { target: string; changeOrigin: true }>
}

export function realServer(env: Record<string, string | undefined>): RealServerOptions {
  const raw = env.RAGDB_API_PORT ?? '5273'
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`RAGDB_API_PORT 의 값이 올바르지 않습니다: ${raw}`)
  }
  return {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    cors: false,
    proxy: { '/api': { target: `http://127.0.0.1:${port}`, changeOrigin: true } },
  }
}
