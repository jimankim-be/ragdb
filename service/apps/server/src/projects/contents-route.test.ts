/**
 * 저장소를 다시 받은 뒤의 프로젝트 — 실제 장부와 실제 일꾼으로 HTTP 를 거쳐 봅니다(포트는 열지 않음).
 * 넣는 자료는 운영체제 임시 폴더에 만든 가상의 git 저장소입니다.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { v1 } from '@ragdb/contract'
import { createGitRepoFixture, createTempDir, createTempHome, hasGit, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { assembleServices, type Services } from '../main.ts'

let temp: TempHome
let docs: TempDir
let services: Services | null = null
let app: FastifyInstance | null = null

beforeEach(async () => {
  temp = await createTempHome('ragdb-contents-')
  docs = createTempDir('ragdb-contents-docs-')
  services = await assembleServices({ env: temp.env, init: true })
  app = await buildApp(services)
})

afterEach(async () => {
  await app?.close()
  await services?.close()
  docs.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown, project?: string): Promise<T> {
  const response = await (app as FastifyInstance).inject({
    method,
    url,
    headers: { ...(project === undefined ? {} : { 'x-project': project }), ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) },
    ...(method === 'POST' ? { payload: JSON.stringify(body ?? {}) } : {}),
  })
  expect([url, response.statusCode, response.body.slice(0, 300)]).toEqual([url, 200, response.body.slice(0, 300)])
  return response.json() as T
}

async function receive(sourceId: string): Promise<string> {
  const started = await call<v1.ReceiveSourceResponse>('POST', `/api/v1/sources/${sourceId}/receive`)
  for (const begun = Date.now(); ; ) {
    if ((await call<v1.StatusResponse>('GET', '/api/v1/status')).batches.length === 0) return started.batchId
    if (Date.now() - begun > 60_000) throw new Error('묶음이 끝나지 않았습니다')
    await sleep(40)
  }
}

describe.skipIf(!hasGit())('다시 받은 저장소', () => {
  it('새 파일을 알리고 마저 잇는다. 훑은 때가 새로 적히고, 파일 수는 어느 프로젝트에서든 같다', async () => {
    createGitRepoFixture({ dir: docs.path })
    const added = join(docs.path, 'library-loans', 'added')
    const source = await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: docs.path })
    await receive(source.sourceId)
    const [first] = (await call<v1.RepoListResponse>('GET', '/api/v1/repos')).repos as [v1.RepoRow]
    expect(first).toMatchObject({ label: 'library-loans', projectFileCount: first.fileCount })

    const project = await call<v1.ProjectRow>('POST', '/api/v1/projects', { name: '대출 관리' })
    const inProject = async (): Promise<v1.RepoRow | undefined> => (await call<v1.RepoListResponse>('GET', '/api/v1/repos', undefined, project.id)).repos[0]
    expect(await inProject()).toMatchObject({ fileCount: first.fileCount, projectFileCount: 0 })
    await call('POST', `/api/v1/projects/${project.id}/items`, { action: 'link', repoId: first.id })

    mkdirSync(added, { recursive: true })
    writeFileSync(join(added, 'renew.ts'), 'export function renewLoan(): number {\n  return 7\n}\n')
    writeFileSync(join(added, '연장.md'), '# 연장\n\n한 번만 늘립니다.\n')
    await sleep(20)
    await receive(source.sourceId)
    const again = (await inProject()) as v1.RepoRow
    expect(again).toMatchObject({ fileCount: first.fileCount + 2, projectFileCount: first.fileCount })
    expect(Date.parse(again.seenAt)).toBeGreaterThan(Date.parse(first.seenAt))

    const contents = await call<v1.ProjectContentsResponse>('GET', `/api/v1/projects/${project.id}/contents`)
    expect(contents.repos).toMatchObject([{ id: first.id, state: 'part', linked: first.fileCount, unlinked: 2, fresh: 2 }])
    expect((await call<v1.ProjectOverviewResponse>('GET', `/api/v1/projects/${project.id}/overview`)).fresh).toEqual({ files: 2, repos: 1, folders: 0 })
    expect(await call('POST', `/api/v1/projects/${project.id}/items`, { action: 'link', repoId: first.id, only: 'fresh' }, project.id)).toMatchObject({ matched: 2, changed: 2 })
    const repos = await call<v1.ProjectReposResponse>('GET', `/api/v1/projects/${project.id}/repos`)
    expect(repos.repos).toMatchObject([{ files: first.fileCount + 2, fresh: 0, seenAt: again.seenAt }])
  }, 120_000)

  it('묶음을 되돌려 자료가 모두 물린 저장소는 목록에 0개로 남지 않고, 다시 받으면 돌아온다', async () => {
    createGitRepoFixture({ dir: docs.path })
    const source = await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: docs.path })
    const batchId = await receive(source.sourceId)
    expect((await call<v1.RepoListResponse>('GET', '/api/v1/repos')).repos).toHaveLength(1)
    await call('POST', `/api/v1/batches/${batchId}/revert`)
    expect((await call<v1.RepoListResponse>('GET', '/api/v1/repos')).repos).toEqual([])
    await receive(source.sourceId)
    expect((await call<v1.RepoListResponse>('GET', '/api/v1/repos')).repos).toHaveLength(1)
  }, 120_000)
})
