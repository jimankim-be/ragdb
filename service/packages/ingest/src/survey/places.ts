/**
 * 살펴보기 — 이 PC의 알려진 곳(다운로드 · 바탕 화면 · 문서) 찾기. 폴더가 있는지와 맨 위 층의 개수만 봅니다.
 *
 * 찾는 자리: 환경 변수 USERPROFILE(없으면 준 홈 폴더) 아래의 Downloads · Desktop(바탕 화면) · Documents(문서),
 * 그리고 OneDrive · OneDriveConsumer · OneDriveCommercial 아래의 Desktop(바탕 화면) · Documents(문서)
 * — OneDrive 의 폴더 백업을 켜면 바탕 화면과 문서가 그리로 옮겨집니다. 레지스트리는 읽지도 쓰지도 않습니다.
 * 사용자가 폴더를 다른 데로 옮겼으면 찾지 못합니다(그때는 화면의 '다른 곳 고르기').
 *
 * sandbox 를 주면(시험용 울타리) 그 폴더 아래의 Downloads · Desktop · Documents · OneDrive/Desktop · OneDrive/Documents 만 봅니다.
 */
import { lstat, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { toRootKey } from '@ragdb/core'
import { direntKind } from '../safe-path.ts'

export type KnownPlaceKind = 'downloads' | 'desktop' | 'documents'

export interface KnownPlace {
  /** 'downloads' | 'desktop' | 'documents' | 'desktop-onedrive' | 'documents-onedrive' */
  key: string
  kind: KnownPlaceKind
  label: string
  /** 절대 경로(이 운영체제의 모양) */
  path: string
  rootKey: string
  cloud: 'onedrive' | null
}

export const PLACE_LABEL: Record<KnownPlaceKind, string> = { downloads: '다운로드', desktop: '바탕 화면', documents: '문서' }

const FOLDER_NAMES: Record<KnownPlaceKind, readonly string[]> = {
  downloads: ['Downloads'],
  desktop: ['Desktop', '바탕 화면'],
  documents: ['Documents', '문서'],
}

export interface FindPlacesInput {
  env: Record<string, string | undefined>
  /** USERPROFILE 이 없을 때 쓸 홈 폴더 */
  homeDir: string | null
  /** 시험용 울타리. 주면 이 폴더 아래에서만 찾습니다 */
  sandbox?: string | null
}

async function isRealDir(path: string): Promise<boolean> {
  try {
    // 링크·정션은 알려진 곳으로 치지 않습니다(따라가지 않습니다).
    return (await lstat(path)).isDirectory()
  } catch {
    return false
  }
}

export async function findKnownPlaces(input: FindPlacesInput): Promise<KnownPlace[]> {
  const sandbox = input.sandbox ?? null
  const text = (value: string | undefined): string | null => (value === undefined || value.trim() === '' ? null : value.trim())
  const profile = sandbox !== null ? resolve(sandbox) : (text(input.env.USERPROFILE) ?? input.homeDir)
  const oneDrives = sandbox !== null ? [join(resolve(sandbox), 'OneDrive')] : [text(input.env.OneDrive), text(input.env.OneDriveConsumer), text(input.env.OneDriveCommercial)].filter((value): value is string => value !== null)

  const found: KnownPlace[] = []
  const seen = new Set<string>()
  const add = async (base: string, kind: KnownPlaceKind, cloud: 'onedrive' | null): Promise<void> => {
    for (const name of FOLDER_NAMES[kind]) {
      const path = resolve(base, name)
      const rootKey = toRootKey(path)
      if (seen.has(rootKey) || !(await isRealDir(path))) continue
      seen.add(rootKey)
      found.push({ key: cloud === null ? kind : `${kind}-onedrive`, kind, label: PLACE_LABEL[kind], path, rootKey, cloud })
      return
    }
  }
  if (profile !== null) {
    await add(profile, 'downloads', null)
    await add(profile, 'desktop', null)
    await add(profile, 'documents', null)
  }
  for (const base of oneDrives) {
    await add(base, 'desktop', 'onedrive')
    await add(base, 'documents', 'onedrive')
  }
  // 같은 key 가 둘이면(OneDrive 가 여럿) 뒤의 것에 번호를 붙입니다.
  const keys = new Map<string, number>()
  for (const place of found) {
    const n = (keys.get(place.key) ?? 0) + 1
    keys.set(place.key, n)
    if (n > 1) place.key = `${place.key}-${n}`
  }
  return found
}

/** OneDrive 폴더들의 뿌리 열쇠(그 아래의 폴더에 'cloud' 표시를 붙이는 데 씁니다) */
export function cloudRootKeys(input: FindPlacesInput): string[] {
  const sandbox = input.sandbox ?? null
  if (sandbox !== null) return [toRootKey(join(resolve(sandbox), 'OneDrive'))]
  return [input.env.OneDrive, input.env.OneDriveConsumer, input.env.OneDriveCommercial].filter((value): value is string => value !== undefined && value.trim() !== '').map((value) => toRootKey(value.trim()))
}

/** 맨 위 층의 개수(readdir 한 번). 이름과 내용은 돌려주지 않습니다. 읽지 못하면 null */
export async function countTop(path: string): Promise<{ folders: number; files: number } | null> {
  try {
    const dirents = await readdir(path, { withFileTypes: true })
    let folders = 0
    let files = 0
    for (const dirent of dirents) {
      // readdir 가 링크라고 알린 것은 lstat 로 한 번 더 봅니다(동기화 폴더의 폴더가 파일로 세어지지 않게).
      const kind = dirent.isSymbolicLink() ? await direntKind(dirent, join(path, dirent.name)) : dirent.isDirectory() ? 'dir' : 'file'
      if (kind === 'dir') folders += 1
      else files += 1
    }
    return { folders, files }
  } catch {
    return null
  }
}
