import { fireEvent, screen as page, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { searchResult, sourceList, status } from '../test/fixtures'
import { forget, overview } from '../test/guide-fixtures'
import { apiAt, fail, getJson, renderRealApp } from '../test/render'
import { FIRST_GUIDE, readGuide } from './memory'

const PROJECTS = {
  currentId: 'prj_example',
  projects: [{ id: 'prj_example', name: '기본 프로젝트', isDefault: true, items: 18, repos: 0, createdAt: '2026-12-01T00:00:00.000Z' }],
}

const QUESTION = {
  id: 'q_1',
  status: 'open',
  basis: 'name',
  word: '견적서',
  suggestedName: '견적서',
  count: 4,
  samples: [{ itemId: 'itm_1', fileName: '견적서_가람서점.md', path: '견적서_가람서점.md' }],
}

const classifyBase = (items: number) => [
  getJson('/v1/status', status()),
  getJson('/v1/projects', PROJECTS),
  getJson('/v1/categories', overview({ items, filled: items > 0 ? 2 : 0, empty: 0, openQuestions: 1 })),
  getJson('/v1/classify/aside', { groups: [] }),
]

describe('길 지도의 표시가 적히는 자리(이 브라우저의 기억)', () => {
  beforeEach(() => forget())

  it('찾기: 낱말을 넣은 검색이 성공하면 적는다(결과가 없어도 찾아본 것이다)', async () => {
    renderRealApp(`/search?q=${encodeURIComponent('연체료')}`, [
      getJson('/v1/status', status()),
      getJson('/sources', sourceList()),
      getJson('/v1/search', searchResult({ total: 0, rows: [] })),
    ])
    expect(await page.findByTestId('search-empty')).toBeInTheDocument()
    expect(readGuide()).toEqual({ ...FIRST_GUIDE, searched: true })
  })

  it('찾기: 낱말 없이 화면만 열었거나 검색이 실패하면 적지 않는다', async () => {
    const idle = renderRealApp('/search', [getJson('/v1/status', status()), getJson('/sources', sourceList())])
    expect(await page.findByTestId('search-idle')).toBeInTheDocument()
    expect(readGuide().searched).toBe(false)
    idle.unmount()

    renderRealApp(`/search?q=${encodeURIComponent('연체료')}`, [
      getJson('/v1/status', status()),
      getJson('/sources', sourceList()),
      http.get(apiAt('/v1/search'), () => fail(500, '찾지 못했습니다')),
    ])
    expect(await within(await page.findByTestId('real-search')).findByRole('alert')).toHaveTextContent('찾지 못했습니다')
    expect(readGuide().searched).toBe(false)
  })

  it('카테고리: 자료가 든 화면을 본 때만 적는다', async () => {
    const empty = renderRealApp('/categories', classifyBase(0))
    expect(await page.findByTestId('categories-summary')).toHaveTextContent('자료 0개')
    expect(readGuide().categoriesSeen).toBe(false)
    empty.unmount()

    renderRealApp('/categories', classifyBase(18))
    expect(await page.findByTestId('categories-summary')).toHaveTextContent('자료 18개')
    expect(readGuide()).toEqual({ ...FIRST_GUIDE, categoriesSeen: true })
  })

  it('질문함: 답하면 적고, 나중에로 미룬 것은 적지 않는다', async () => {
    const answer = (action: string) =>
      http.post(apiAt('/v1/classify/questions/q_1/answer'), () =>
        HttpResponse.json({
          questionId: 'q_1',
          action,
          categoryId: action === 'later' ? null : 'cat_new',
          categoryName: action === 'later' ? null : '견적서',
          applied: action === 'later' ? 0 : 4,
          remembered: action !== 'later',
          remaining: 0,
        }),
      )
    const inbox = getJson('/v1/classify/questions', { todayLimit: 3, answeredToday: 0, questions: [QUESTION] })

    const later = renderRealApp('/organize/coordinator', [...classifyBase(18), inbox, answer('later')])
    fireEvent.click(within(await page.findByTestId('inbox-card')).getByRole('button', { name: /나중에/ }))
    expect(await page.findByTestId('inbox-done')).toHaveTextContent('나중에 다시 묻습니다.')
    expect(readGuide().answered).toBe(false)
    later.unmount()

    renderRealApp('/organize/coordinator', [...classifyBase(18), inbox, answer('create')])
    fireEvent.click(within(await page.findByTestId('inbox-card')).getByRole('button', { name: /이 이름의 카테고리에 두기/ }))
    expect(await page.findByTestId('inbox-done')).toHaveTextContent("4개를 '견적서'에 두었습니다.")
    expect(readGuide()).toEqual({ ...FIRST_GUIDE, answered: true })
  })
})
