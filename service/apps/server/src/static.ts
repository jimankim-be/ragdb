/**
 * 화면 내기 — web 의 실제 모드 빌드 결과물(web/dist-real)을 이 서버가 직접 냅니다.
 * `ragdb serve` 하나로 http://127.0.0.1:5273 에서 화면까지 열립니다(화면 개발 서버가 없어도 됨).
 *
 *   - GET·HEAD 만. `/api` 아래는 건드리지 않습니다(없는 API 주소는 지금처럼 404 와 { message }).
 *   - 폴더 밖을 가리키는 경로는 내지 않습니다(정해 둔 폴더 안의 파일만).
 *   - 화면은 해시 주소(#/…)를 쓰므로 `/` 만 index.html 로 답하면 됩니다. 그 밖의 없는 파일은 404.
 *   - 빌드 결과물이 없으면 `/` 에 만드는 법을 적은 쪽을 냅니다.
 *
 * 의존성을 더하지 않았습니다(node:fs 만 씁니다).
 */
import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

/** 기본 자리: <저장소>/web/dist-real (web 에서 `npm run build:real` 이 만드는 폴더) */
export const DEFAULT_WEB_DIR = fileURLToPath(new URL('../../../../web/dist-real', import.meta.url))
export const WEB_DIR_ENV = 'RAGDB_WEB_DIR'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

/** 빌드 결과물이 있는지(폴더와 index.html) */
export function hasWebBuild(dir: string): boolean {
  return existsSync(join(dir, 'index.html'))
}

function missingPage(dir: string): string {
  const safe = dir.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] as string)
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>자료 정리 도우미 — 화면이 아직 없습니다</title></head>
<body style="font-family:sans-serif;max-width:40rem;margin:3rem auto;line-height:1.6">
<h1 style="font-size:1.2rem">서버는 떠 있지만, 보여 줄 화면이 아직 없습니다</h1>
<p>화면을 한 번 만들어 두면 이 주소에서 바로 열립니다.</p>
<ol><li><code>web</code> 폴더에서 <code>npm run build:real</code> 을 돌립니다.</li><li>이 쪽을 새로 고칩니다(서버는 다시 띄우지 않아도 됩니다).</li></ol>
<p style="color:#666;font-size:.85rem">화면을 찾는 자리: ${safe}</p>
</body></html>`
}

/** 요청 경로를 폴더 안의 파일 경로로 바꿉니다. 폴더 밖이거나 모양이 이상하면 null */
export function resolveInside(root: string, urlPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.includes('\\') || decoded.includes(':')) return null
  const base = resolve(root)
  const target = resolve(base, `.${decoded.startsWith('/') ? decoded : `/${decoded}`}`)
  if (target !== base && !target.startsWith(base + sep)) return null
  return target
}

export async function registerStatic(app: FastifyInstance, options: { dir: string }): Promise<void> {
  const root = resolve(options.dir)

  const send = async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => {
    const path = request.url.split('?')[0] ?? '/'
    // /api 아래의 없는 주소는 화면이 아니라 API 의 404 로 답합니다.
    if (path === '/api' || path.startsWith('/api/')) {
      reply.callNotFound()
      return reply
    }
    void reply.header('X-Frame-Options', 'DENY').header('Referrer-Policy', 'no-referrer')
    if (!hasWebBuild(root)) {
      if (path === '/' || path === '/index.html') return reply.code(200).header('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(missingPage(root))
      reply.callNotFound()
      return reply
    }
    const file = resolveInside(root, path === '/' ? '/index.html' : path)
    if (file === null || !existsSync(file) || !statSync(file).isFile()) {
      reply.callNotFound()
      return reply
    }
    const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'
    // 이름에 해시가 든 묶음 파일(assets/)은 오래 두어도 되고, 그 밖(index.html 등)은 늘 새로 묻게 합니다.
    const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
    void reply.code(200).header('Cache-Control', cache).type(type)
    if (request.method === 'HEAD') return reply.send()
    return reply.send(await readFile(file))
  }

  app.route({ method: ['GET', 'HEAD'], url: '/', handler: send })
  app.route({ method: ['GET', 'HEAD'], url: '/*', handler: send })
}
