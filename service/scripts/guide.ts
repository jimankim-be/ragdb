/**
 * guide/ 의 생성물을 코드에서 다시 만들거나, 디스크의 것과 견줍니다.
 *
 *     npm run guide          다시 만듭니다
 *     npm run guide:check    견주기만 합니다. 다르거나, 문서가 가리키는 경로 · 링크 · API 주소 · npm 명령이 없으면 끝 번호 1
 *
 *   guide/api/routes.md      lib/guide/routes.ts    서버를 조립해 얻은 요청 전체
 *   guide/design/tables.md   lib/guide/tables.ts    이주를 모두 돌린 임시 장부의 표와 칸
 *   guide/links/…            lib/guide/refs.ts      손으로 쓴 문서의 줄마다 코드의 자리
 *   guide/index.md           lib/guide/links.ts     문서 목록
 *
 * 가리키는 것을 점검하는 문서는 guide/ 의 손으로 쓴 문서와 lib/guide/refs.ts 의 isCheckedDoc 이 고르는 것입니다.
 * 같은 코드와 문서면 글자까지 같은 글이 나옵니다(시각, 이 PC의 경로, 코드의 줄 번호를 넣지 않습니다).
 * 장부와 앱은 임시 폴더에서만 엽니다. 쓰는 자리는 guide/ 뿐입니다(lib/guide/repo.ts).
 */
import { indexCode } from './lib/guide/code.ts'
import { linksPath, renderIndex, renderLinks, titleOf, whenOf, WORKFLOWS, type GuideDoc } from './lib/guide/links.ts'
import { isCheckedDoc, missingLinks, missingScripts, refsOf, type Mention } from './lib/guide/refs.ts'
import { byText, isGenerated, listFiles, readText, removeGuide, writeGuide } from './lib/guide/repo.ts'
import { collectRoutes, renderRoutes } from './lib/guide/routes.ts'
import { collectTables, renderTables } from './lib/guide/tables.ts'

const INDEX = 'guide/index.md'
const ROUTES = 'guide/api/routes.md'
const TABLES = 'guide/design/tables.md'
const isLinks = (path: string): boolean => path.startsWith('guide/links/')

const check = process.argv.includes('--check')
const onDisk = listFiles()
const problems: string[] = []
const problem = (path: string, one: Mention, what: string): void => void problems.push(`${path}:${one.line}  \`${one.text}\` ${what}`)

const generated = new Map<string, string>()
const routes = await collectRoutes()
generated.set(ROUTES, renderRoutes(routes, onDisk))
generated.set(TABLES, renderTables(await collectTables(), onDisk))

const written = onDisk.filter((path) => /^guide\/.+\.md$/.test(path) && !isLinks(path) && path !== INDEX && !generated.has(path))
// 아직 디스크에 없는 생성물도 가리킬 수 있고, 곧 지울 이음 파일은 가리킬 수 없습니다.
const files = [...new Set([...onDisk.filter((path) => !isLinks(path)), ...generated.keys(), INDEX, ...written.map(linksPath)])].sort(byText)
const code = indexCode(files, routes)

const scriptsOf = (folder: string): string[] => Object.keys((JSON.parse(readText(`${folder}/package.json`)) as { scripts?: Record<string, string> }).scripts ?? {})
// 어느 폴더에서 돌리는 명령인지는 글로 적으므로 둘 가운데 하나에 있으면 됩니다.
const scripts = new Set([...scriptsOf('service'), ...scriptsOf('web')])

function checkPlaces(path: string, text: string, missing: readonly Mention[]): void {
  for (const one of missing) problem(path, one, '을(를) 코드에서 찾지 못했습니다')
  for (const one of missingLinks(text, path, code)) problem(path, one, '링크가 가리키는 파일이나 폴더가 없습니다')
  for (const one of missingScripts(text, scripts)) problem(path, one, '은(는) package.json에 없는 명령입니다')
}

const docs: GuideDoc[] = [...generated].map(([path, text]) => ({ path, title: titleOf(text), when: whenOf(text), refs: null }))
for (const path of written) {
  const text = readText(path)
  const doc = { path, title: titleOf(text), when: whenOf(text), refs: refsOf(text, path, code) }
  docs.push(doc)
  generated.set(linksPath(path), renderLinks(doc))
  if (doc.title === '' || doc.when === null) problems.push(`${path}  첫 줄의 \`# 제목\`이나 그 아래의 \`> 읽을 때:\` 줄이 없습니다`)
  checkPlaces(path, text, doc.refs.missing)
}
generated.set(INDEX, renderIndex(docs, onDisk.includes(WORKFLOWS)))

for (const path of onDisk.filter(isCheckedDoc)) {
  const text = readText(path)
  checkPlaces(path, text, refsOf(text, path, code).missing)
}

const known = new Set(onDisk)
const changed = [...generated.keys()].filter((path) => !known.has(path) || readText(path) !== generated.get(path)).sort(byText)
const leftover = onDisk.filter((path) => isLinks(path) && !generated.has(path))
const stale = leftover.filter((path) => isGenerated(path, readText(path)))
for (const path of leftover.filter((one) => !stale.includes(one))) problems.push(`${path}  손으로 쓴 파일이라 지우지 않습니다. guide/links/ 밖으로 직접 옮기거나 지웁니다`)

if (check) {
  if (changed.length + stale.length > 0) {
    console.error('guide/의 생성물이 코드나 문서와 다릅니다. service에서 `npm run guide`를 돌립니다.')
    for (const path of changed) console.error(`  ${known.has(path) ? '다름' : '없음'}  ${path}`)
    for (const path of stale) console.error(`  문서가 없어짐  ${path}`)
  }
} else {
  for (const path of changed) writeGuide(path, generated.get(path) as string)
  for (const path of stale) removeGuide(path)
  console.log(`guide/: 요청 ${routes.length}개, 문서 ${docs.length}개. 다시 쓴 파일 ${changed.length}개, 지운 파일 ${stale.length}개`)
}

if (problems.length > 0) {
  console.error(`\n직접 고칠 것이 ${problems.length}개 있습니다. 가리키는 것이 없으면 문서를 고칩니다(옮겼으면 새 자리로, 없앴으면 그 말을 지웁니다).`)
  for (const one of problems) console.error(`  ${one}`)
  if (!check) console.error('이대로면 npm run guide:check 가 실패합니다.')
}
if (check && changed.length + stale.length + problems.length > 0) process.exitCode = 1
else if (check) console.log(`guide/의 생성물 ${generated.size}개가 코드, 문서와 같습니다.`)
