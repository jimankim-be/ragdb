import { toPathKey } from '@ragdb/core'
import { disk } from '@ragdb/ingest'
import { describe, expect, it } from 'vitest'
import type { FolderMarker } from './files.ts'
import { maskText } from './clean.ts'
import { assignPaths, isOurPath, linkPathOf, nameText, safeName, type NamedDoc } from './names.ts'

const ID = 'itm_00000000000000000000abcdef'
const doc = (itemId: string, fileName: string, folder = 'design'): NamedDoc => ({ itemId, fileName, folder, extension: fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase() })
/** 받은 뒤의 표지 */
const marked = (paths: ReadonlyMap<string, string>): FolderMarker['files'] =>
  Object.fromEntries([...paths].flatMap(([item, path]) => [[path, { hash: [], item }], [linkPathOf(path), { hash: [], item }]]))

describe('파일 이름', () => {
  it('어떤 이름이 와도 쓸 수 있는 이름이 됩니다', () => {
    expect(safeName('CON.md', ID)).toBe('_CON.md')
    expect(safeName('nul', ID)).toBe('_nul')
    expect(safeName('a.', ID)).toBe('a')
    expect(safeName(' a ', ID)).toBe('a')
    expect(safeName('a:b', ID)).toBe('a_b')
    expect(safeName('', ID)).toBe(ID)
    expect(safeName(' .. ', ID)).toBe(ID)
    expect([...safeName('연'.repeat(80), ID)]).toHaveLength(60)
    expect(safeName('연체료'.normalize('NFD'), ID)).toBe('연체료')
    for (const name of ['../밖', 'a\nb', 'a\u202Eb', '@../비밀', '[x](y)#z', `${'a'.repeat(59)} .b`, 'lpt1.txt', '\uD800']) {
      const safe = safeName(name, ID)
      expect([name, disk.badNamePart(safe), /[\\/:@#[\]`]/.test(safe)]).toEqual([name, false, false])
    }
  })

  it('파일 이름은 nameText 를 거쳐도 그대로입니다(글에 적힌 경로로 파일이 열림)', () => {
    for (const name of ['「연체료」  안내', 'a|b<c>', 'x\u200By', 'C:\\Users\\kim', '연체료 안내']) {
      const path = `guide/links/received/${safeName(name, ID)}~abcdef.md`
      expect(nameText(path, 160, ['C:/Users/kim'], { map: true })).toBe(path)
    }
  })

  it('확장자: md 는 떼고 나머지는 둡니다. 대소문자만 다른 이름에는 번호가 붙습니다', () => {
    const paths = assignPaths([doc('itm_1', '연장.md'), doc('itm_2', '요구사항.docx'), doc('itm_3', 'README.md'), doc('itm_444444readme', 'readme.md'), doc('itm_5', 'README.md', 'flow')], {})
    expect([...paths.values()]).toEqual(['guide/design/연장.md', 'guide/design/요구사항.docx.md', 'guide/design/README.md', 'guide/design/readme~readme.md', 'guide/flow/README.md'])
  })

  it('도구가 지침으로 저절로 읽는 이름은 그대로 쓰지 않습니다', () => {
    const paths = assignPaths([doc('itm_1', 'CLAUDE.md'), doc('itm_2', 'agents.md'), doc('itm_3', 'CLAUDE.local.md'), doc('itm_4', 'GEMINI.md'), doc('itm_5', 'CLAUDE 쓰는 법.md')], {})
    expect([...paths.values()]).toEqual(['guide/design/_CLAUDE.md', 'guide/design/_agents.md', 'guide/design/_CLAUDE.local.md', 'guide/design/_GEMINI.md', 'guide/design/CLAUDE 쓰는 법.md'])
  })

  it('전에 준 이름은 다른 문서가 들어오고 나가도 그대로입니다', () => {
    const first = assignPaths([doc('itm_aaaaaaa', '안내.md'), doc('itm_bbbbbbb', '안내.md')], {})
    expect(first.get('itm_bbbbbbb')).toBe('guide/design/안내~bbbbbb.md')
    // 앞의 것이 빠져도 뒤의 것은 이름을 바꾸지 않습니다.
    expect(assignPaths([doc('itm_bbbbbbb', '안내.md')], marked(first)).get('itm_bbbbbbb')).toBe('guide/design/안내~bbbbbb.md')
    // 앞에 새 문서가 들어와도 전의 둘은 그대로입니다.
    const again = assignPaths([doc('itm_0000000', '안내.md'), doc('itm_aaaaaaa', '안내.md'), doc('itm_bbbbbbb', '안내.md')], marked(first))
    expect(again.get('itm_aaaaaaa')).toBe('guide/design/안내.md')
    expect(again.get('itm_bbbbbbb')).toBe('guide/design/안내~bbbbbb.md')
    expect(again.get('itm_0000000')).toBe('guide/design/안내~000000.md')
  })

  it('표지에 남은 다른 자료의 경로는 새 문서에 주지 않습니다(이음 파일만 남은 것도)', () => {
    const before = marked(new Map([['itm_aaaaaaa', 'guide/design/안내.md']]))
    expect(assignPaths([doc('itm_bbbbbbb', '안내.md')], before).get('itm_bbbbbbb')).toBe('guide/design/안내~bbbbbb.md')
    const linkOnly = { 'guide/links/design/안내.md': { hash: [], item: 'itm_aaaaaaa' } }
    expect(assignPaths([doc('itm_bbbbbbb', '안내.md')], linkOnly).get('itm_bbbbbbb')).toBe('guide/design/안내~bbbbbb.md')
  })

  it('갈래가 바뀌거나 이름이 바뀌면 새 자리를 줍니다', () => {
    const before = marked(new Map([['itm_aaaaaaa', 'guide/design/안내.md']]))
    expect(assignPaths([doc('itm_aaaaaaa', '안내.md', 'flow')], before).get('itm_aaaaaaa')).toBe('guide/flow/안내.md')
    expect(assignPaths([doc('itm_aaaaaaa', '새 안내.md')], before).get('itm_aaaaaaa')).toBe('guide/design/새 안내.md')
  })

  it('같은 이름이 많아도 겹치는 경로가 없고 모두 우리 자리입니다', () => {
    const docs = Array.from({ length: 300 }, (_, at) => doc(`itm_${String(at).padStart(4, '0')}same00`, at % 2 === 0 ? 'CON.md' : 'con.md'))
    const paths = [...assignPaths(docs, {}).values()]
    expect(new Set(paths.map(toPathKey)).size).toBe(300)
    expect(paths.filter((path) => !isOurPath(path) || !isOurPath(linkPathOf(path)))).toEqual([])
  })
})

describe('isOurPath', () => {
  it('우리가 쓰는 자리만 참입니다', () => {
    for (const rel of ['CLAUDE.md', 'AGENTS.md', 'repos.md', '.gitignore', 'guide/index.md', 'guide/design/연체료 안내.md', 'guide/etc/a.yaml.md', 'guide/links/design/a.md']) expect([rel, isOurPath(rel)]).toEqual([rel, true])
    for (const rel of [
      '', '../x', 'guide/../CLAUDE.md', 'guide/design/../../a.md', 'guide\\a.md', 'guide\\design\\a.md', 'src/a.md', 'C:/a', '/CLAUDE.md', 'claude.md',
      'guide/a.md', 'guide/other/a.md', 'guide/design/a.txt', 'guide/design/.md', 'guide/design/x/a.md', 'guide/links/a.md', 'guide/links/design/x/a.md', 'guide/links/links/a.md',
      'guide/design/CON.md', 'guide/design/a.md ', 'guide/design/a:b.md', 'guide/design/.git', 'loan-api/README.md', '.ragdb-export.json',
    ]) expect([rel, isOurPath(rel)]).toEqual([rel, false])
  })
})

describe('nameText', () => {
  const roots = ['D:/work', 'C:/Users/kim']

  it('가리고 → 글자를 지우고 → 자르는 차례라 긴 제목에서도 새지 않습니다', () => {
    const title = `${'가'.repeat(40)} https://loan:EXAMPLE-pass-word@db.library.example/x D:/work/안내`
    expect(nameText(title, 60, roots, { map: true })).not.toContain('EXAMPLE')
    expect(nameText(title, 160, roots, { map: true })).toBe(`${'가'.repeat(40)} https://(가림)＠db.library.example/x (이 PC의 경로)/안내`)
    expect(nameText(title, 160, roots)).toContain('https://(가림)@db.library.example')
  })

  it('지운 글자나 자른 끝 때문에 드러나는 것도 없습니다', () => {
    expect(nameText('C`:\\Users\\hong gil\\a', 160, roots)).toBe('(이 PC의 경로)\\a')
    expect(nameText('postgres:/「/loan:EXAMPLE@db.example', 160, roots)).toBe('postgres://(가림)@db.example')
    // 마지막 그물은 가릴 것이 하나라도 나오면 멈추므로, 어디에서 잘라도 0 이어야 합니다.
    const long = 'C:\\Program Files\\loan ssh://git@git.library.example/g/r.git D:/workshop C:/Users/kimchi/a https://h.example:8080/@s'
    for (let max = 1; max <= long.length; max += 1) {
      const text = nameText(long, max, roots)
      expect([...text].length).toBeLessThanOrEqual(max)
      expect(maskText(text, roots)).toMatchObject({ paths: 0, logins: 0 })
    }
  })

  it('한 줄로 만들고 꾸밈 글자를 뺍니다', () => {
    expect(nameText('a\n<!-- ragdb:map 끝 -->\u202E|`b`「c」', 160, [])).toBe('a ＜!-- ragdb:map 끝 --＞ ／bc')
    // 변수 자리가 고정된 낱말로 읽히지 않게 지우지 않고 바꿉니다.
    expect(nameText('GET /loans/<id>', 60, [])).toBe('GET /loans/＜id＞')
    expect(nameText('@../비밀.md', 60, [], { map: true })).toBe('＠../비밀.md')
  })
})
