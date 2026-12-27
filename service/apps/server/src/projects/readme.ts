/**
 * README 의 첫 글 문단 뽑기(순수 함수). 고쳐 쓰지 않고 적힌 그대로 냅니다.
 */
const EXCERPT_MAX = 300
/** 첫 문단은 앞쪽에 있으므로 앞부분만 봅니다 */
const HEAD_CHARS = 64 * 1024

/** 글 문단이 아닌 줄: 제목 · 배지와 그림 · HTML · 가로줄 · 표 · 링크 정의 · rst 지시문 */
function isSkipped(line: string): boolean {
  return (
    /^#{1,6}(\s|$)/.test(line) ||
    /^\[?!\[/.test(line) ||
    line.startsWith('<') ||
    /^([-*_=~^"'`+#])(\s*\1){2,}\s*$/.test(line) ||
    line.startsWith('|') ||
    /^\[[^\]]+\]:\s/.test(line) ||
    /^\.\.\s/.test(line)
  )
}

/** 제목의 밑줄(===, ---, ~~~). 바로 윗줄이 제목입니다 */
const isUnderline = (line: string | undefined): boolean => line !== undefined && /^([=\-~^"'+*])\1{2,}$/.test(line)

/** 맨 앞의 머리말(front matter). 첫 줄이 '열쇠:' 꼴일 때만입니다. 가로줄로 시작하는 README 의 글을 버리지 않게 합니다 */
const FRONT_MATTER = /^---[ \t]*\r?\n(?=["']?[\p{L}\p{N}_.-]+["']?[ \t]*:(?:[ \t]|\r?\n))[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/u

/** 이 줄에서 연 HTML 태그가 닫히지 않고 다음 줄로 이어지나 */
const leavesTagOpen = (line: string): boolean => /<\/?[a-zA-Z][^>]*$/.test(line)

/** 제목, 배지, 그림, HTML 줄, 코드 블록을 건너뛴 첫 글 문단. 300자까지. 없으면 null */
export function firstParagraph(text: string): string | null {
  const lines = text
    .slice(0, HEAD_CHARS)
    .replace(/^\uFEFF/, '')
    .replace(FRONT_MATTER, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
  const found: string[] = []
  let fence: string | null = null
  let inTag = false
  for (const [index, line] of lines.entries()) {
    const mark = /^(```|~~~)/.exec(line)?.[1] ?? null
    if (fence !== null) {
      if (mark === fence) fence = null
      continue
    }
    // 여러 줄에 걸친 태그는 '>' 가 나올 때까지(빈 줄이면 거기까지) 건너뜁니다.
    if (inTag && line !== '') {
      if (line.includes('>')) inTag = leavesTagOpen(line)
      continue
    }
    inTag = line.startsWith('<') && leavesTagOpen(line)
    // 밑줄로 쓴 제목(~~~ 밑줄 포함)은 코드 블록으로 보지 않습니다.
    if (mark !== null && !(mark === '~~~' && index > 0 && lines[index - 1] !== '')) {
      if (found.length > 0) break
      fence = mark
      continue
    }
    if (line === '' || isSkipped(line) || isUnderline(lines[index + 1])) {
      if (found.length > 0) break
      continue
    }
    found.push(line)
  }
  const paragraph = [...found.join('\n')].slice(0, EXCERPT_MAX).join('').trim()
  return paragraph === '' ? null : paragraph
}
