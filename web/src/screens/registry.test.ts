import { matchPath } from 'react-router'
import { describe, expect, it } from 'vitest'
import { getScreen, SCREEN_GROUPS, SCREENS } from './registry'

describe('화면 등록부', () => {
  it('화면 ID 는 S01 부터 S32 까지 차례대로 있고 겹치지 않는다', () => {
    expect(SCREENS.map((screen) => screen.id)).toEqual(
      Array.from({ length: 32 }, (_, index) => `S${String(index + 1).padStart(2, '0')}`),
    )
  })

  it('주소와 영문 이름이 겹치지 않는다', () => {
    expect(new Set(SCREENS.map((screen) => screen.path)).size).toBe(SCREENS.length)
    expect(new Set(SCREENS.map((screen) => screen.folder)).size).toBe(SCREENS.length)
    for (const screen of SCREENS) expect(screen.folder.startsWith(`${screen.id}-`), screen.folder).toBe(true)
  })

  it('모든 화면이 아는 묶음에 속하고, 필요한 항목이 비어 있지 않다', () => {
    const groupIds = SCREEN_GROUPS.map((group) => group.id)
    for (const screen of SCREENS) {
      expect(groupIds, screen.id).toContain(screen.group)
      expect(screen.name.trim(), screen.id).not.toBe('')
      expect(screen.purpose.trim(), screen.id).not.toBe('')
    }
  })

  it('예시 주소는 모두 그 화면의 주소 틀에 맞는다', () => {
    for (const screen of SCREENS) {
      for (const example of screen.examplePaths) {
        expect(matchPath(screen.path, example), `${screen.id} ${example}`).not.toBeNull()
      }
    }
  })

  it('없는 화면 ID 를 찾으면 오류를 낸다', () => {
    expect(getScreen('S02').path).toBe('/')
    expect(() => getScreen('S99')).toThrow()
  })
})
