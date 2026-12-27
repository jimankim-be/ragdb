import { defineConfig } from 'vitest/config'

/**
 * 전체 시험 설정. 꾸러미 하나만 돌릴 때는 `npm run check:pkg -- <꾸러미 이름>` 을 씁니다
 * (안에서 `vitest run <꾸러미 폴더>/` 를 부릅니다).
 * e2e 는 여기에 들어 있지 않습니다(e2e/vitest.config.ts).
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'fixtures/**', 'e2e/**'],
    // 시험이 이 PC의 실제 데이터 폴더를 건드리지 않게 RAGDB_HOME 을 임시 경로로 돌립니다.
    setupFiles: ['./scripts/vitest-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // 일꾼 스레드(worker_threads)를 띄우는 시험이 있어 시험 파일마다 프로세스를 따로 씁니다.
    pool: 'forks',
  },
})
