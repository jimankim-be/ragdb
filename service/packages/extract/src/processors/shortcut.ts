/**
 * 바로가기 처리기 — 내용이 이 PC 에 없고 다른 곳을 가리키기만 하는 파일을 '바로가기'로 적습니다.
 *
 *   .url                      Windows 인터넷 바로가기([InternetShortcut] 의 URL=)
 *   .webloc                   macOS 바로가기(plist 의 <string> 주소)
 *   .desktop                  Linux 바로가기(Type=Link 의 URL=)
 *   .gdoc .gsheet .gslides …  Google 문서 바로가기(JSON 의 url, 또는 doc_id 로 만든 주소)
 *
 * 읽어 낸 글은 세 줄입니다: '바로가기' · '가리키는 주소: …' · 안내 한 줄. 첫 두 줄의 모양은 SHORTCUT_URL_PREFIX 로 정해 두어
 * 다른 부품(자료 상세)이 주소를 다시 읽을 수 있습니다. 주소는 글자로만 적습니다 — 따라가서 받아 오지 않습니다.
 * 주소 말고 다른 값(Google 바로가기의 계정 메일 등)은 옮기지 않습니다.
 */
import { decodeText } from '../encoding.ts'
import { ReadFailure } from '../failure.ts'
import { extensionOfName } from '../detect.ts'
import type { ExtractProcessor } from './types.ts'

export const SHORTCUT_TITLE = '바로가기'
export const SHORTCUT_URL_PREFIX = '가리키는 주소: '
const NO_TARGET = '가리키는 주소를 찾지 못했습니다.'
const URL_MAX = 2000

const GOOGLE_PATH: Record<string, string> = {
  gdoc: 'document',
  gsheet: 'spreadsheets',
  gslides: 'presentation',
  gdraw: 'drawings',
  gform: 'forms',
}

/** 주소로 적을 수 있게 다듬습니다: 제어 글자와 공백을 걷고 길이를 줄입니다. 주소 모양이 아니면 null */
function cleanUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (text === '' || !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)) return null
  return text.length > URL_MAX ? text.slice(0, URL_MAX) : text
}

function iniValue(text: string, section: string, key: string): string | null {
  let inSection = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('[')) {
      inSection = line.toLowerCase() === `[${section.toLowerCase()}]`
      continue
    }
    if (!inSection) continue
    const eq = line.indexOf('=')
    if (eq > 0 && line.slice(0, eq).trim().toLowerCase() === key.toLowerCase()) return line.slice(eq + 1).trim()
  }
  return null
}

/** 바로가기 파일이 가리키는 주소. 찾지 못하면 null */
export function shortcutTargetOf(fileName: string, text: string): string | null {
  const ext = extensionOfName(fileName)
  if (ext === 'url') return cleanUrl(iniValue(text, 'InternetShortcut', 'URL'))
  if (ext === 'desktop') return cleanUrl(iniValue(text, 'Desktop Entry', 'URL'))
  if (ext === 'webloc') {
    const match = /<key>\s*URL\s*<\/key>\s*<string>([^<]*)<\/string>/i.exec(text)
    return match === null ? null : cleanUrl((match[1] as string).replace(/&amp;/g, '&'))
  }
  // Google 문서 바로가기: JSON
  let parsed: unknown
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  const direct = cleanUrl(record.url) ?? cleanUrl(record.open_url)
  if (direct !== null) return direct
  const id = typeof record.doc_id === 'string' ? record.doc_id : typeof record.resource_id === 'string' ? record.resource_id.replace(/^[a-z]+:/, '') : null
  if (id === null || !/^[A-Za-z0-9_-]{10,200}$/.test(id)) return null
  const path = GOOGLE_PATH[ext]
  return path === undefined ? `https://drive.google.com/open?id=${id}` : `https://docs.google.com/${path}/d/${id}`
}

/** 읽어 낸 글(바로가기 처리기가 적은 것)에서 주소를 다시 읽습니다. 바로가기 글이 아니면 null */
export function shortcutUrlFromText(text: string): string | null {
  const lines = text.split('\n')
  if (lines[0]?.trim() !== SHORTCUT_TITLE) return null
  const line = lines.find((candidate) => candidate.startsWith(SHORTCUT_URL_PREFIX))
  return line === undefined ? null : line.slice(SHORTCUT_URL_PREFIX.length).trim() || null
}

export const shortcutProcessor: ExtractProcessor = {
  info: { name: 'shortcut', version: '1', formats: ['shortcut'], grade: 'none' },
  // 바로가기는 작은 파일입니다. 큰 파일이면 바로가기가 아닙니다.
  maxBytes: () => 1024 * 1024,
  config: () => ({ urlMax: URL_MAX }),
  async read(input) {
    const decoded = decodeText(input.bytes, { allowLossy: false })
    if (decoded === null) throw new ReadFailure('corrupt', '바로가기 파일을 글로 읽지 못했습니다')
    const target = shortcutTargetOf(input.fileName, decoded.text)
    const lines = [SHORTCUT_TITLE, target === null ? NO_TARGET : `${SHORTCUT_URL_PREFIX}${target}`, '이 파일은 바로가기입니다. 가리키는 곳의 내용은 받지 않았습니다.']
    return { text: lines.join('\n'), method: 'text', pages: null, encoding: decoded.encoding }
  },
}
