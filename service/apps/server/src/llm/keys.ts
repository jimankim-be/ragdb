/**
 * LLM 키 — 데이터 폴더의 파일 하나(llm-keys.json)에만 둡니다.
 *
 *   - 장부(workspace.db)에 넣지 않습니다. 응답 · 기록 · 오류 문장에 싣지 않습니다.
 *   - 화면에 다시 보이지 않습니다(있는지와 넣은 때만 알려 줍니다).
 *   - 지우기 · 바꾸기가 됩니다. 파일을 지워도 됩니다.
 *   - 환경 변수나 다른 프로그램의 설정에서 키를 읽어 오지 않습니다. 사용자가 이 화면에 넣은 것만 씁니다.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { v1 } from '@ragdb/contract'
import type { DataHome } from '@ragdb/core'

export const LLM_KEY_FILE = 'llm-keys.json'

interface KeyEntry {
  key: string
  savedAt: number
}
type KeyFile = Partial<Record<v1.LlmProvider, KeyEntry>>

export interface LlmKeys {
  path: string
  /** 키가 있는지와 넣은 때(키 자체는 내주지 않습니다) */
  info(provider: v1.LlmProvider): { savedAt: number } | null
  /** 호출부만 씁니다 */
  read(provider: v1.LlmProvider): string | null
  save(provider: v1.LlmProvider, key: string, now: number): void
  remove(provider: v1.LlmProvider): boolean
}

export function createLlmKeys(home: DataHome): LlmKeys {
  const path = join(home.root, LLM_KEY_FILE)

  function load(): KeyFile {
    if (!existsSync(path)) return {}
    try {
      const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
      if (typeof value !== 'object' || value === null) return {}
      const out: KeyFile = {}
      for (const provider of ['anthropic', 'openai'] as const) {
        const entry = (value as Record<string, unknown>)[provider]
        if (typeof entry !== 'object' || entry === null) continue
        const { key, savedAt } = entry as Record<string, unknown>
        if (typeof key === 'string' && key !== '') out[provider] = { key, savedAt: typeof savedAt === 'number' ? savedAt : 0 }
      }
      return out
    } catch {
      return {}
    }
  }

  function store(file: KeyFile): void {
    if (Object.keys(file).length === 0) {
      rmSync(path, { force: true })
      return
    }
    mkdirSync(home.root, { recursive: true })
    // 옆에 쓴 뒤 바꿔 넣습니다(쓰다가 꺼져도 앞의 파일이 남게).
    const temp = `${path}.tmp`
    writeFileSync(temp, `${JSON.stringify(file, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameSync(temp, path)
    try {
      chmodSync(path, 0o600)
    } catch {
      // Windows 에서는 뜻이 없습니다(파일은 사용자 폴더의 권한을 따릅니다).
    }
  }

  return {
    path,
    info(provider) {
      const entry = load()[provider]
      return entry === undefined ? null : { savedAt: entry.savedAt }
    },
    read(provider) {
      return load()[provider]?.key ?? null
    },
    save(provider, key, now) {
      store({ ...load(), [provider]: { key, savedAt: now } })
    },
    remove(provider) {
      const file = load()
      if (file[provider] === undefined) return false
      delete file[provider]
      store(file)
      return true
    },
  }
}
