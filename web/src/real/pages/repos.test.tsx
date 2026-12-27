import { screen as page, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ItemExtras, RepoListResponse } from '../api/repos'
import { ITEM_ID, SOURCE_ID, itemDetail, sourceList } from '../test/fixtures'
import { getJson, quietServer, renderRealApp } from '../test/render'

/** 저장소 화면과 자료 상세에 딸린 것(최근 커밋 · 바로가기 · 압축 파일). 값은 모두 가상이다 */

const REPOS: RepoListResponse = {
  repos: [
    {
      id: 'rep_example1',
      name: 'library-loans',
      sourceId: SOURCE_ID,
      sourceName: '작업 폴더',
      location: 'D:/work/library-loans',
      remoteUrl: 'https://git.library.example/library/loans.git',
      provider: null,
      branch: 'main',
      headCommit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
      lastCommitAt: '2026-01-05T00:00:00.000Z',
      fileCount: 12,
      seenAt: '2026-12-25T01:02:00.000Z',
    },
  ],
}

function extras(over: Partial<ItemExtras> = {}): ItemExtras {
  return { itemId: ITEM_ID, history: null, shortcut: null, archiveParent: null, archiveMembers: null, ...over }
}

describe('저장소 화면', () => {
  it('메뉴에서 들어가면 저장소마다 이름·원격 주소·가지·마지막 커밋·파일 수가 보이고, 파일 보기와 다시 받기로 이어집니다', async () => {
    renderRealApp('/ingest/repos', [...quietServer(), getJson('/v1/repos', REPOS)])
    const menu = await page.findByTestId('real-menu')
    expect(within(menu).getByRole('link', { name: '저장소' }).getAttribute('href')).toBe('/ingest/repos')

    const row = await page.findByTestId('repo-row')
    expect(row.textContent).toContain('library-loans')
    expect(row.textContent).toContain('https://git.library.example/library/loans.git')
    expect(row.textContent).toContain('main')
    expect(row.textContent).toContain('a1b2c3d4')
    expect(row.textContent).toContain('12개')
    expect(within(row).getByRole('link', { name: '이 저장소의 파일 보기' }).getAttribute('href')).toBe('/organize/items?repoId=rep_example1')
    expect(within(row).getByRole('link', { name: '수집 경로 다시 받기' }).getAttribute('href')).toBe(`/ingest/sources/${SOURCE_ID}/preview?again=1`)
  })

  it('저장소가 없으면 넣는 곳을 알려 줍니다', async () => {
    renderRealApp('/ingest/repos', [...quietServer(), getJson('/v1/repos', { repos: [] })])
    const empty = await page.findByTestId('repos-empty')
    expect(within(empty).getByRole('link', { name: '넣기' }).getAttribute('href')).toBe('/ingest/drop')
  })
})

describe('자료 상세에 딸린 것', () => {
  const base = () => [...quietServer(), getJson('/sources', sourceList()), getJson(`/items/${ITEM_ID}`, itemDetail())]

  it('저장소 안의 파일이면 최근 커밋을, 바로가기면 가리키는 주소를, 압축 파일이면 꺼낸 자료를 보입니다', async () => {
    renderRealApp(`/organize/items/${ITEM_ID}`, [
      ...base(),
      getJson(
        `/v1/items/${ITEM_ID}/extras`,
        extras({
          history: {
            repoId: 'rep_example1',
            repoName: 'library-loans',
            branch: 'main',
            path: 'docs/반납 절차.md',
            commits: [{ hash: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', at: '2026-01-05T00:00:00.000Z', author: '도서관 시험', subject: '반납 절차를 고침' }],
            note: null,
          },
          shortcut: { url: 'https://docs.library.example/rules/loan' },
          archiveMembers: { total: 1, rows: [{ itemId: 'itm_inner1', innerPath: '2025/대출 통계.txt', vanished: false }] },
        }),
      ),
    ])
    const history = await page.findByTestId('item-history')
    expect(history.textContent).toContain('반납 절차를 고침')
    expect(history.textContent).toContain('a1b2c3d4')
    const link = within(page.getByTestId('item-shortcut-url')).getByRole('link')
    expect(link.getAttribute('href')).toBe('https://docs.library.example/rules/loan')
    expect(link.getAttribute('rel')).toContain('noopener')
    const members = page.getByTestId('item-archive-members')
    expect(within(members).getByRole('link', { name: '2025/대출 통계.txt' }).getAttribute('href')).toBe('/organize/items/itm_inner1')
  })

  it('http 가 아닌 주소는 링크로 만들지 않고, 딸린 것 요청이 실패해도 자료 상세는 그대로 보입니다', async () => {
    const first = renderRealApp(`/organize/items/${ITEM_ID}`, [...base(), getJson(`/v1/items/${ITEM_ID}/extras`, extras({ shortcut: { url: 'javascript:alert(1)' } }))])
    const url = await page.findByTestId('item-shortcut-url')
    expect(url.textContent).toContain('javascript:alert(1)')
    expect(within(url).queryByRole('link')).toBeNull()
    first.unmount()

    renderRealApp(`/organize/items/${ITEM_ID}`, base())
    expect(await page.findByTestId('item-facts')).toBeTruthy()
    expect(page.queryByTestId('item-shortcut')).toBeNull()
  })
})
