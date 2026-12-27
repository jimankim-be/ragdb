/** guide/links/<갈래>/<이름>.md 와 guide/index.md 의 글(순수 함수) */
import { byText, GENERATED_NOTE, head, row } from './repo.ts'
import type { DocRefs } from './refs.ts'

/** 갈래의 차례와, 무엇을 적는 갈래인지 */
const KINDS: ReadonlyArray<[key: string, asks: string]> = [
  ['design', '왜 이렇게 만들었나, 구조'],
  ['flow', '일이 어떤 차례로 흐르나'],
  ['api', '주소와 주고받는 값'],
  ['terms', '낱말의 뜻'],
  ['domain', '업무의 규칙'],
  ['decided', '정한 것'],
]

export interface GuideDoc {
  /** 'guide/flow/ingest.md' */
  path: string
  title: string
  /** '> 읽을 때:' 뒤의 글. 없으면 null */
  when: string | null
  /** 생성물이면 null */
  refs: DocRefs | null
}

export const titleOf = (text: string): string => /^# (.+)$/m.exec(text)?.[1]?.trim() ?? ''
export const whenOf = (text: string): string | null => /^> 읽을 때:\s*(\S.*)$/m.exec(text)?.[1]?.trim() ?? null
export const linksPath = (doc: string): string => doc.replace(/^guide\//, 'guide/links/')

/** 역따옴표가 든 글도 깨지지 않게 감쌉니다 */
const quoted = (text: string): string => (text.includes('`') ? `\`\` ${text} \`\`` : `\`${text}\``)

export function renderLinks(doc: GuideDoc & { refs: DocRefs }): string {
  const { links, missing } = doc.refs
  const parts = [`# 이음: ${doc.title}`, `> 읽을 때: \`${doc.path}\`를 읽으며 그 줄이 말하는 코드를 열 때`, GENERATED_NOTE]
  if (links.length === 0) parts.push('코드와 이어진 것이 없습니다.')
  else {
    const rows = links.map((one) => row(String(one.line), one.section, quoted(one.text), one.places.map((place) => `\`${place}\``).join(', ') + (one.more > 0 ? ` 외 ${one.more}곳` : ''), one.sure ? '확실' : '아마', one.why))
    parts.push([head('줄', '절', '문서에 적힌 것', '코드의 자리', '확실함', '까닭'), ...rows].join('\n'))
  }
  if (missing.length > 0) parts.push('## 코드에서 찾지 못함', [head('줄', '절', '문서에 적힌 것'), ...missing.map((one) => row(String(one.line), one.section, quoted(one.text)))].join('\n'))
  return `${parts.join('\n\n')}\n`
}

/** 사람이 보는 업무 흐름 그림의 첫 문서. guide/ 밖에 있어 목록의 끝에서 가리킵니다 */
export const WORKFLOWS = 'docs/workflows/README.md'

const kindOf = (path: string): string => path.split('/')[1] as string

export function renderIndex(docs: readonly GuideDoc[], workflows: boolean): string {
  const known = KINDS.map(([key]) => key)
  const kinds = [...known, ...[...new Set(docs.map((doc) => kindOf(doc.path)))].filter((kind) => !known.includes(kind)).sort(byText)]
  const parts = [
    '# 문서 목록',
    '> 읽을 때: 어느 문서를 열지 고를 때',
    GENERATED_NOTE,
    '이음 수는 그 문서에서 코드의 자리를 찾은 것의 수입니다. 이음은 `guide/links/`의 같은 이름 파일에 있습니다. `-`는 프로그램이 쓴 문서라 이음이 따로 없는 것입니다.',
  ]
  for (const kind of kinds) {
    const own = docs.filter((doc) => kindOf(doc.path) === kind).sort((a, b) => byText(a.path, b.path))
    if (own.length === 0) continue
    const asks = KINDS.find(([key]) => key === kind)?.[1]
    const rows = own.map((doc) => row(`\`${doc.path}\``, doc.title, doc.when ?? '', doc.refs === null ? '-' : String(doc.refs.links.length)))
    parts.push(`## ${kind}${asks === undefined ? '' : ` (${asks})`}`, [head('파일', '제목', '읽을 때', '이음 수'), ...rows].join('\n'))
  }
  if (workflows) parts.push('## 업무 흐름', `일의 차례를 그림으로 보려면 \`${WORKFLOWS}\`를 엽니다.`)
  return `${parts.join('\n\n')}\n`
}
