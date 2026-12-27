/**
 * XML 읽기 — hwpx · pptx · xlsx 의 작은 조각을 순서가 살아 있는 나무로 풉니다(fast-xml-parser).
 *
 *   - 꼬리표 이름은 이름공간 접두어를 뗀 이름으로 봅니다(`hp:p` → `p`, `a:t` → `t`). 속성 이름은 그대로 둡니다
 *     (`id` 와 `r:id` 가 같은 요소에 함께 있기 때문입니다).
 *   - 글의 공백을 다듬지 않고, 숫자처럼 보이는 글을 숫자로 바꾸지 않습니다.
 *   - 문서가 정의한 엔티티(DOCTYPE)는 받지 않습니다. 그런 문서는 '손상'으로 적습니다(자료의 내용이 무엇을 부풀리게 두지 않습니다).
 *   - 해석기는 너그럽습니다(잘린 XML 도 오류 없이 읽습니다). 조각이 온전한지는 zip 의 CRC 가 확인합니다.
 *
 * 큰 조각(시트, 공유 문자열)은 나무로 풀지 않고 정규식으로 훑습니다(xlsx.ts). 그때 쓰는 엔티티 풀기도 여기에 있습니다.
 */
import { XMLParser } from 'fast-xml-parser'
import { describeError, ReadFailure } from './failure.ts'
import { formatBytes } from './limits.ts'

export interface XmlNode {
  /** 접두어를 뗀 꼬리표 이름 */
  name: string
  attrs: Record<string, string>
  children: Array<XmlNode | string>
}

const TEXT_KEY = '#text'
const ATTR_KEY = ':@'

let parser: XMLParser | null = null

function getParser(): XMLParser {
  parser ??= new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: '',
    textNodeName: TEXT_KEY,
    trimValues: false,
    parseTagValue: false,
    parseAttributeValue: false,
    ignoreDeclaration: true,
    ignorePiTags: true,
    // 숫자 엔티티(&#44544; &#xD55C;)를 풉니다.
    htmlEntities: true,
    // 문서가 정의한 엔티티는 받지 않습니다(하나라도 있으면 오류). 미리 정해진 엔티티의 개수에는 상한을 두지 않습니다.
    processEntities: { enabled: true, maxEntityCount: 1, maxEntitySize: 1, maxTotalExpansions: Infinity, maxExpandedLength: Infinity },
    maxNestedTags: 512,
  })
  return parser
}

function localName(name: string): string {
  const colon = name.indexOf(':')
  return colon < 0 ? name : name.slice(colon + 1)
}

function convert(raw: unknown[]): Array<XmlNode | string> {
  const out: Array<XmlNode | string> = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const record = item as Record<string, unknown>
    let attrs: Record<string, string> = {}
    let tag: string | null = null
    for (const key of Object.keys(record)) {
      if (key === ATTR_KEY) attrs = record[key] as Record<string, string>
      else tag = key
    }
    if (tag === null) continue
    if (tag === TEXT_KEY) {
      out.push(String(record[tag]))
      continue
    }
    const inner = record[tag]
    out.push({ name: localName(tag), attrs, children: Array.isArray(inner) ? convert(inner) : [] })
  }
  return out
}

/** XML 글을 나무로 풉니다. 뿌리 요소가 없으면 '손상' */
export function parseXml(text: string, what: string, maxBytes: number): XmlNode {
  if (text.length > maxBytes) {
    throw new ReadFailure('too-large', `${what} 의 XML 이 ${formatBytes(text.length)}로 조각 상한(${formatBytes(maxBytes)})을 넘습니다`)
  }
  let raw: unknown
  try {
    raw = getParser().parse(text)
  } catch (error) {
    throw new ReadFailure('corrupt', `${what} 의 XML 을 읽지 못했습니다 (${describeError(error)})`)
  }
  const top = Array.isArray(raw) ? convert(raw) : []
  const root = top.find((node): node is XmlNode => typeof node !== 'string')
  if (root === undefined) throw new ReadFailure('corrupt', `${what} 에 XML 뿌리 요소가 없습니다`)
  return root
}

export function isElement(node: XmlNode | string): node is XmlNode {
  return typeof node !== 'string'
}

export function childElements(node: XmlNode, name?: string): XmlNode[] {
  const out: XmlNode[] = []
  for (const child of node.children) if (isElement(child) && (name === undefined || child.name === name)) out.push(child)
  return out
}

export function firstChild(node: XmlNode, name: string): XmlNode | undefined {
  for (const child of node.children) if (isElement(child) && child.name === name) return child
  return undefined
}

/** 길을 따라 내려갑니다: descend(node, 'cSld', 'spTree') */
export function descend(node: XmlNode | undefined, ...path: string[]): XmlNode | undefined {
  let current = node
  for (const name of path) {
    if (current === undefined) return undefined
    current = firstChild(current, name)
  }
  return current
}

/** 아래 어디에 있든 그 이름의 요소를 모두 찾습니다(문서 순서) */
export function findAll(node: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const child of node.children) {
    if (!isElement(child)) continue
    if (child.name === name) out.push(child)
    findAll(child, name, out)
  }
  return out
}

/** 요소 바로 아래의 글만 잇습니다 */
export function ownText(node: XmlNode): string {
  let text = ''
  for (const child of node.children) if (!isElement(child)) text += child
  return text
}

/** 이름공간 접두어가 무엇이든 그 이름의 속성을 찾습니다: attr(node, 'id', true) 는 r:id 를 찾고 id 는 찾지 않습니다 */
export function attr(node: XmlNode, name: string, prefixedOnly = false): string | undefined {
  if (!prefixedOnly && node.attrs[name] !== undefined) return node.attrs[name]
  for (const key of Object.keys(node.attrs)) {
    if (key.endsWith(`:${name}`) && !key.startsWith('xmlns')) return node.attrs[key]
  }
  return undefined
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** 미리 정해진 다섯 엔티티와 숫자 엔티티를 풉니다(정규식으로 훑은 글에 씁니다) */
export function decodeXmlEntities(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole
      return String.fromCodePoint(code)
    }
    return NAMED_ENTITIES[body] ?? whole
  })
}

/** 꾸러미의 관계 파일(.rels)을 읽습니다: Id → { type, target } */
export interface Relationship {
  id: string
  type: string
  target: string
  external: boolean
}

export function readRelationships(root: XmlNode): Relationship[] {
  return childElements(root, 'Relationship').map((node) => ({
    id: node.attrs.Id ?? '',
    type: node.attrs.Type ?? '',
    target: node.attrs.Target ?? '',
    external: node.attrs.TargetMode === 'External',
  }))
}
