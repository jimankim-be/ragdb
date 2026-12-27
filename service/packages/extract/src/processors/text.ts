/**
 * 글 처리기 — 글·마크다운·소스코드를 글자 집합만 풀어 그대로 옮깁니다.
 *
 * 글자 집합: BOM → UTF-8 엄격 → CP949(EUC-KR 과 확장) 엄격 순서로 해석합니다(encoding.ts).
 * 코드에 울타리(```)를 두르거나 내용을 고치지 않습니다. 같은 바이트면 파일 이름이 무엇이든 같은 글이 나와야
 * '원본 해시 하나에 읽어 낸 글 하나'가 지켜지기 때문입니다.
 *
 * 확장자를 모르는 파일도 여기로 옵니다. 글로 읽히지 않으면 '파일 정보만'으로 돌립니다.
 * 글이어야 하는 확장자인데 어느 글자 집합으로도 읽히지 않으면 깨진 자리를 U+FFFD 로 바꿔 읽고 품질을 낮춥니다.
 */
import { textFormatByName } from '../detect.ts'
import { decodeText } from '../encoding.ts'
import { countBrokenChars } from '../quality.ts'
import type { ExtractProcessor } from './types.ts'

/** 확장자를 모르는 파일은 깨진 글자가 이만큼 넘으면 글이 아닌 것으로 봅니다 */
const UNKNOWN_BROKEN_RATIO = 0.1

export const textProcessor: ExtractProcessor = {
  info: { name: 'text', version: '1', formats: ['text', 'markdown', 'code'], grade: 'none' },
  maxBytes: (limits) => limits.textMaxBytes,
  config: (limits) => ({ textMaxBytes: limits.textMaxBytes }),
  async read(input) {
    const known = textFormatByName(input.fileName) !== null
    const decoded = decodeText(input.bytes, { allowLossy: known })
    if (decoded === null) return { text: '', method: 'metadata-only', pages: null, metadataOnly: true }
    if (!known && decoded.text.length > 0 && countBrokenChars(decoded.text) / decoded.text.length > UNKNOWN_BROKEN_RATIO) {
      return { text: '', method: 'metadata-only', pages: null, metadataOnly: true }
    }
    return { text: decoded.text, method: 'text', pages: null, lossy: decoded.lossy, encoding: decoded.encoding }
  },
}
