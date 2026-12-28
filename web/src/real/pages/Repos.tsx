import { formatCount } from '@/lib/format'
import { getActiveProject } from '../api/classify'
import { useRepos, type RepoRow } from '../api/repos'
import { copiesOf, hasNewerCopy } from '../lib/repo-copies'
import { formatWhen } from '../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink } from '../parts'
import { REAL_PATHS, itemsPath, previewPath } from '../screens'

/**
 * 저장소 — GET /api/v1/repos.
 * 넣은 폴더 안에서 찾은 git 저장소를 한 줄씩 보인다(이름, 원격 주소, 가지, 마지막 커밋, 받은 파일 수).
 * 받은 파일 수는 지금 원본에 있는 것만 센다. 값은 마지막으로 훑었을 때의 것이다. 보기만 한다 — 저장소를 고치거나 내려받는 단추는 없다.
 */
export function Repos() {
  const repos = useRepos()

  if (repos.isPending) {
    return (
      <Page title="저장소" testId="real-repos">
        <Loading />
      </Page>
    )
  }
  if (repos.isError) {
    return (
      <Page title="저장소" testId="real-repos">
        <ErrorNote error={repos.error} />
      </Page>
    )
  }

  const rows = repos.data.repos
  return (
    <Page title="저장소" testId="real-repos">
      {rows.length === 0 ? (
        <div className="space-y-2 text-sm" data-testid="repos-empty">
          <p>넣은 자료 안에서 찾은 git 저장소가 없습니다.</p>
          <p>
            저장소가 있는 폴더(안에 .git 이 있는 폴더, 또는 그런 폴더가 여러 개 든 폴더)를{' '}
            <TextLink to={REAL_PATHS.drop}>넣기</TextLink>에서 넣으면 여기에 나옵니다.
          </p>
        </div>
      ) : (
        <>
          <p className="text-sm" data-testid="repos-summary">
            넣은 자료 안에서 찾은 git 저장소가 {formatCount(rows.length)}개 있습니다.
          </p>
          <Note>
            가지와 마지막 커밋은 마지막으로 훑었을 때의 값입니다. 새로 고치려면 그 줄의 '수집 경로 다시 받기'를 누르세요. 받은
            파일은 지금 원본에 있는 것만 셉니다. 원본에서 사라진 파일은 파일 목록에만 남습니다. 원격 주소에 들어 있던 암호·토큰은 지우고 보여 줍니다. 여기서는 읽기만 하고, 저장소를 고치거나 원격에서 내려받지
            않습니다.
          </Note>
          <ul className="space-y-3" data-testid="repos-list">
            {rows.map((repo) => (
              <RepoCard key={repo.id} repo={repo} copies={copiesOf(repo, rows)} />
            ))}
          </ul>
        </>
      )}
    </Page>
  )
}

function RepoCard({ repo, copies }: { repo: RepoRow; copies: RepoRow[] }) {
  // 만든 프로젝트를 보는 동안에만 그 프로젝트의 수를 곁들인다(받은 파일 수는 어느 프로젝트를 보든 같다).
  const linked = getActiveProject() === null ? undefined : repo.projectFileCount
  return (
    <li className="space-y-2 rounded-lg border bg-card p-3" data-testid="repo-row">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-medium break-all">{repo.label ?? repo.name}</h2>
        <span className="text-xs text-muted-foreground">수집 경로: {repo.sourceName}</span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">위치</dt>
        <dd className="break-all">{repo.location}</dd>
        <dt className="text-muted-foreground">원격 주소</dt>
        <dd className="break-all">{repo.remoteUrl ?? '없음(이 PC에만 있는 저장소)'}</dd>
        {copies.length > 0 && (
          <>
            <dt className="text-muted-foreground">다른 사본</dt>
            <dd className="break-all" data-testid="repo-copies">
              원격 주소가 같은 저장소가 더 있습니다: {copies.map((one) => one.label ?? one.name).join(', ')}
              {hasNewerCopy(repo, copies) && ' · 이쪽의 마지막 커밋이 더 오래됐습니다'}
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">지금 가지</dt>
        <dd>{repo.branch ?? '커밋이 아직 없습니다'}</dd>
        <dt className="text-muted-foreground">마지막 커밋</dt>
        <dd>
          {repo.lastCommitAt === null ? (
            '없음'
          ) : (
            <>
              {formatWhen(repo.lastCommitAt)}
              {repo.headCommit !== null && (
                <span className="ml-2 font-mono text-xs text-muted-foreground" title={repo.headCommit}>
                  {repo.headCommit.slice(0, 8)}
                </span>
              )}
            </>
          )}
        </dd>
        <dt className="text-muted-foreground">받은 파일</dt>
        <dd data-testid="repo-files">
          {formatCount(repo.fileCount)}개{linked !== undefined && ` · 이 프로젝트에 ${formatCount(linked)}개`}
        </dd>
        <dt className="text-muted-foreground">훑은 때</dt>
        <dd>{formatWhen(repo.seenAt)}</dd>
      </dl>
      <div className="flex flex-wrap gap-4 text-sm">
        <TextLink to={itemsPath({ repoId: repo.id })}>이 저장소의 파일 보기</TextLink>
        <TextLink to={previewPath(repo.sourceId, { again: true })}>수집 경로 다시 받기</TextLink>
      </div>
    </li>
  )
}
