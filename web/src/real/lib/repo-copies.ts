import type { RepoRow } from '../api/repos'

/** 원격 주소를 견줄 모양으로 바꾼다. https · ssh · git@주소:길 로 적은 같은 주소가 같은 글이 된다 */
export function remoteKey(url: string): string {
  const text = url.trim()
  const web = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(text)
  // 드라이브 글자(C:)를 주소로 읽지 않게 두 글자 이상만 본다.
  const scp = web === null ? /^(?:[^@/\\]+@)?([^/:\\]{2,}):(.+)$/.exec(text) : null
  const found = web ?? scp
  const plain = found === null ? text.replace(/\\/g, '/') : `${found[1]}/${found[2]!.replace(/^\/+/, '')}`
  return plain.replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase()
}

/** 원격 주소가 같은 다른 저장소. 원격 주소가 없는 저장소는 견주지 않는다 */
export function copiesOf<T extends Pick<RepoRow, 'id' | 'remoteUrl'>>(repo: T, all: readonly T[]): T[] {
  if (repo.remoteUrl === null || repo.remoteUrl === '') return []
  const key = remoteKey(repo.remoteUrl)
  return all.filter((one) => one.id !== repo.id && one.remoteUrl !== null && one.remoteUrl !== '' && remoteKey(one.remoteUrl) === key)
}

/** 다른 사본 가운데 마지막 커밋이 더 새것이 있는가 */
export function hasNewerCopy(repo: Pick<RepoRow, 'lastCommitAt'>, copies: readonly Pick<RepoRow, 'lastCommitAt'>[]): boolean {
  const at = (value: string | null) => (value === null ? Number.NaN : new Date(value).getTime())
  return copies.some((one) => at(one.lastCommitAt) > at(repo.lastCommitAt))
}
