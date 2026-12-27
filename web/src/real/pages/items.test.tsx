import { fireEvent, screen as page, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import {
  BATCH_ID,
  ITEM_ID,
  itemDetail,
  sourceList,
  status,
} from '../test/fixtures'
import { apiAt, getJson, renderRealApp } from '../test/render'

function detailHandlers(detail = itemDetail()) {
  return [getJson('/v1/status', status()), getJson('/sources', sourceList()), getJson(`/items/${ITEM_ID}`, detail)]
}

// 자료 목록(면 거르기)의 시험은 library.test.tsx 에 있다. 여기는 자료 상세만 본다.

describe('자료 상세', () => {
  it('읽어 낸 글을 줄 번호와 함께 글자 그대로 보인다', async () => {
    renderRealApp(`/organize/items/${ITEM_ID}`, detailHandlers())
    const view = await page.findByTestId('real-item')
    // 받기 전에는 제목이 '자료'다. 이름이 올 때까지 기다린다.
    await within(view).findByRole('heading', { level: 1, name: '연체료 규정.docx' })
    const lines = within(view).getByTestId('item-lines').querySelectorAll('li')
    expect(lines).toHaveLength(4)
    expect(lines[0]).toHaveTextContent('1# 연체료 규정')
    expect(lines[2]).toHaveTextContent('3반납 예정일을 넘기면 하루에 100원의 연체료를 냅니다.')
    // 마크다운으로 꾸미지 않는다.
    expect(within(view).getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(within(view).getByTestId('item-line-count')).toHaveTextContent('이 자료의 글은 4줄입니다.')
    expect(view.querySelector('[data-marked="true"]')).toBeNull()

    const facts = within(view).getByTestId('item-facts')
    expect(facts).toHaveTextContent('워드 문서')
    expect(facts).toHaveTextContent('복사해서 보관')
    expect(within(facts).getByTestId('item-read-status')).toHaveTextContent('읽음')
    await waitFor(() => expect(facts).toHaveTextContent('library-docs › 규정/연체료 규정.docx'))
    expect(within(facts).getByRole('link', { name: '이 자료를 들여온 묶음 보기' })).toHaveAttribute(
      'href',
      `/ingest/batches/${BATCH_ID}`,
    )
  })

  it('?line= 이 있으면 그 줄을 눈에 띄게 한다', async () => {
    renderRealApp(`/organize/items/${ITEM_ID}?line=3`, detailHandlers())
    const lines = await page.findByTestId('item-lines')
    const hits = lines.querySelectorAll('[data-marked="true"]')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toHaveAttribute('data-line', '3')
  })

  it('줄 끝의 \\r 은 보일 때만 떼고 줄 번호는 바꾸지 않는다', async () => {
    const detail = itemDetail()
    detail.curated!.markdown = '첫 줄\r\n둘째 줄\r\n셋째 줄'
    renderRealApp(`/organize/items/${ITEM_ID}?line=2`, detailHandlers(detail))
    const lines = await page.findByTestId('item-lines')
    const hit = lines.querySelector('[data-marked="true"]')
    expect(hit).toHaveTextContent('2둘째 줄')
    expect(hit?.textContent).not.toContain('\r')
  })

  it('긴 글은 한꺼번에 그리지 않고, 가리킨 줄의 앞뒤만 그린 뒤 더 보기로 넓힌다', async () => {
    const detail = itemDetail()
    detail.curated!.markdown = Array.from({ length: 5000 }, (_, index) => `줄 ${index + 1}`).join('\n')
    renderRealApp(`/organize/items/${ITEM_ID}?line=3000`, detailHandlers(detail))
    const view = await page.findByTestId('real-item')
    const list = await within(view).findByTestId('item-lines')
    expect(within(view).getByTestId('item-line-count')).toHaveTextContent('이 자료의 글은 5,000줄입니다.')
    let items = list.querySelectorAll('li')
    expect(items).toHaveLength(2001)
    expect(items[0]).toHaveAttribute('data-line', '2000')
    expect(items[items.length - 1]).toHaveAttribute('data-line', '4000')
    expect(list.querySelector('[data-marked="true"]')).toHaveTextContent('3000줄 3000')

    fireEvent.click(within(view).getByRole('button', { name: '뒤 1,000줄 더 보기' }))
    items = list.querySelectorAll('li')
    expect(items[items.length - 1]).toHaveAttribute('data-line', '5000')
    expect(within(view).queryByRole('button', { name: /뒤 .*줄 더 보기/ })).not.toBeInTheDocument()
    expect(within(view).getByRole('button', { name: '앞 1,000줄 더 보기' })).toBeInTheDocument()
  })

  it('글이 없는 경우마다 까닭을 따로 말한다: 읽기 실패, 아직 읽지 않음, 비밀 값 의심, 파일 정보만, 까닭 모름', async () => {
    const failed = renderRealApp(
      `/organize/items/${ITEM_ID}`,
      detailHandlers(itemDetail({ curated: null }, { readStatus: 'failed', readFailure: 'password' })),
    )
    expect(await page.findByTestId('item-no-body')).toHaveTextContent('읽다가 실패했습니다: 암호 걸림')
    expect(page.getByTestId('item-read-status')).toHaveTextContent('읽기 실패 · 암호 걸림')
    failed.unmount()

    const pending = renderRealApp(
      `/organize/items/${ITEM_ID}`,
      detailHandlers(itemDetail({ curated: null }, { readStatus: 'pending' })),
    )
    expect(await page.findByTestId('item-no-body')).toHaveTextContent('아직 읽지 않았습니다.')
    pending.unmount()

    // 비밀 값 의심: 서버는 quarantine 'secret' 과 curated null 을 보낸다.
    const secret = renderRealApp(
      `/organize/items/${ITEM_ID}`,
      detailHandlers(itemDetail({ curated: null }, { readStatus: 'read', quarantine: 'secret' })),
    )
    expect(await page.findByTestId('item-no-body')).toHaveTextContent(
      '비밀 값(키·암호 등)으로 의심되어 본문을 감추고 낱말 찾기에서 뺐습니다. 그래서 이 자료는 찾기 결과에 나오지 않습니다.',
    )
    expect(page.getByTestId('item-no-body')).not.toHaveTextContent('파일 정보만')
    expect(page.getByTestId('item-read-status')).toHaveTextContent('읽음 · 비밀 값 의심')
    secret.unmount()

    // 파일 정보만: 그림 등. 서버는 읽기 품질을 비워 보낸다.
    const image = renderRealApp(
      `/organize/items/${ITEM_ID}`,
      detailHandlers(itemDetail({ curated: null }, { readStatus: 'read', readQuality: null, kind: 'document/image' })),
    )
    expect(await page.findByTestId('item-no-body')).toHaveTextContent(
      '글을 읽어 낼 수 없는 형식(그림 등)이라 파일 정보만 남겼습니다. 본문이 없어 낱말 찾기에 나오지 않습니다.',
    )
    expect(page.getByTestId('item-no-body')).not.toHaveTextContent('비밀 값')
    expect(page.getByTestId('item-read-status')).toHaveTextContent(/^파일 정보만$/)
    image.unmount()

    // 글을 읽었다는데 본문이 오지 않은 경우(읽기 부품이 막힘 등): 까닭을 지어내지 않는다.
    renderRealApp(`/organize/items/${ITEM_ID}`, detailHandlers(itemDetail({ curated: null }, { readStatus: 'read' })))
    expect(await page.findByTestId('item-no-body')).toHaveTextContent(
      '본문을 보여 줄 수 없는 자료입니다. 서버가 까닭을 알려 주지 않았습니다.',
    )
    expect(page.queryByTestId('item-lines')).not.toBeInTheDocument()
  })

  it('같은 내용의 다른 자료가 있으면 상세로 가는 링크를 보인다', async () => {
    const detail = itemDetail({
      duplicateGroup: {
        id: 'dup_1' as never,
        tier: 'identical' as never,
        capability: 'none',
        itemIds: [ITEM_ID, 'itm_other_a', 'itm_other_b'] as never,
        representativeId: null,
        similarity: null,
        decision: 'same',
        text: '내용이 같은 자료 3건 — 회원 안내 사본.txt',
      },
    })
    renderRealApp(`/organize/items/${ITEM_ID}`, detailHandlers(detail))
    const group = await page.findByTestId('item-duplicates')
    expect(group).toHaveTextContent('같은 내용의 다른 자료 2건')
    // 눌러 보기 전에 무엇인지 알 수 있게 서버가 준 한 줄(파일 이름)을 함께 보인다.
    expect(within(group).getByTestId('item-duplicates-text')).toHaveTextContent('내용이 같은 자료 3건 — 회원 안내 사본.txt')
    const links = within(group).getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/organize/items/itm_other_a',
      '/organize/items/itm_other_b',
    ])
  })

  it('없는 자료(404)는 없다고 알린다', async () => {
    renderRealApp(`/organize/items/${ITEM_ID}`, [
      getJson('/v1/status', status()),
      getJson('/sources', sourceList()),
      http.get(apiAt(`/items/${ITEM_ID}`), () => HttpResponse.json({ message: '자료를 찾지 못했습니다' }, { status: 404 })),
    ])
    expect(await page.findByText('없는 자료이거나 볼 수 없는 자료입니다.')).toBeInTheDocument()
  })
})
