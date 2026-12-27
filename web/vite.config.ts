/// <reference types="vitest/config" />
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { realServer } from './vite.real-server.ts'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, './src'),
    },
  },
  build: {
    // 화면 틀(React, 라우터, 화면 부품)이 한 파일로 묶여 500 kB 를 조금 넘는다.
    // 이 PC 에서만 여는 화면이므로 경고 기준만 올려 둔다. 화면은 화면마다 따로 나뉜다.
    chunkSizeWarningLimit: 800,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    restoreMocks: true,
    // 화면이 바뀌기를 기다리는 한도(src/test/setup.ts 의 5초)보다 길어야, 기다리다 실패했을 때
    // "시간 초과" 대신 무엇을 기다렸는지가 오류에 나온다.
    testTimeout: 20000,
  },
  // 개발 서버(--mode real)의 설정과 그 까닭은 vite.real-server.ts 에 있다.
  ...(mode === 'real' ? { server: realServer(process.env) } : {}),
}))
