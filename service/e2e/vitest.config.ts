import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * 끝에서 끝까지 시험(`npm run e2e`). 일반 `npm run check` 에는 들어 있지 않습니다.
 * 포트를 열지 않습니다(명령줄 도구를 프로세스 안에서 부르고, 서버는 inject 로 부릅니다).
 */
export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  test: {
    environment: 'node',
    include: ['e2e/**/*.e2e.test.ts'],
    setupFiles: ['./scripts/vitest-setup.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    pool: 'forks',
  },
})
