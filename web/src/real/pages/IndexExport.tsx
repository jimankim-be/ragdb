import { useId, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatCount } from '@/lib/format'
import { useIndexPlan, useWriteIndex } from '../api/datasets'
import { cleanPath } from '../lib/path'
import { formatWhen } from '../lib/text'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../parts'
import { REAL_PATHS } from '../screens'
import { DirLine, SkipList } from './ExportParts'

/**
 * .md 색인 써 내기 — GET·POST /api/v1/index-export.
 * 받은 자료에서 읽어 낸 글을 LLM 이 폴더만 읽고도 찾을 수 있게 .md 로 쓴다(AGENTS.md · index.md · 자료마다 글 하나).
 * 폴더를 적지 않으면 데이터 폴더 아래의 기본 자리에 쓴다 — 단추 하나로 끝난다.
 */
export function IndexExport() {
  const plan = useIndexPlan()
  const write = useWriteIndex()
  // 손대기 전에는 지난번에 쓴 폴더(기본 자리가 아닐 때)를 그대로 채워 둔다 — 다시 쓸 때 같은 폴더가 갱신되게.
  const [typed, setTyped] = useState<string | null>(null)
  const dirId = useId()

  if (plan.isPending) {
    return (
      <Page title="색인 써 내기" testId="real-index-export">
        <Loading />
      </Page>
    )
  }
  if (plan.isError) {
    return (
      <Page title="색인 써 내기" testId="real-index-export">
        <ErrorNote error={plan.error} />
      </Page>
    )
  }

  const data = plan.data
  const samePath = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()
  const lastCustom = data.lastRun !== null && !samePath(data.lastRun.dir, data.defaultDir) ? data.lastRun.dir : ''
  const dirText = typed ?? lastCustom
  const dir = cleanPath(dirText)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!write.isPending) write.mutate(dir)
  }

  return (
    <Page title="색인 써 내기" testId="real-index-export">
      <p className="text-sm">
        받은 자료에서 읽어 낸 글을 <strong>LLM 이 읽기 쉬운 .md 파일</strong>로 폴더 하나에 써 냅니다. 그 폴더를 Claude
        같은 도구에 열어 주면, 도구가 <code>AGENTS.md</code> 와 <code>index.md</code> 를 읽고 필요한 자료를 스스로
        찾습니다. 원본은 건드리지 않습니다.
      </p>

      {data.total === 0 ? (
        <Section title="써 낼 자료가 없습니다" testId="index-empty">
          <p className="text-sm">
            아직 받은 자료가 없습니다. <TextLink to={REAL_PATHS.drop}>넣기</TextLink>에서 폴더를 먼저 넣어 주세요.
          </p>
        </Section>
      ) : (
        <>
          <Section title="무엇을 쓰는가" testId="index-plan">
            <p className="text-sm" data-testid="index-plan-summary">
              볼 수 있는 자료 {formatCount(data.total)}건 가운데 <strong>{formatCount(data.withText)}건</strong>을 글과
              함께 쓰고, {formatCount(data.listedOnly)}건은 목록에 이름만 싣고, {formatCount(data.leftOut)}건은 싣지
              않습니다.
            </p>
            <ul className="list-disc space-y-0.5 pl-5 text-sm">
              <li>
                <code>AGENTS.md</code> — 이 폴더가 무엇이고 어떻게 찾는지
              </li>
              <li>
                <code>index.md</code> — 수집 경로{data.categories ? ' · 카테고리' : ''} · 자료 목록과 한 줄 설명 · 빠진 자료
              </li>
              <li>
                <code>items/자료 ID.md</code> — 자료마다 읽어 낸 글과 원본 위치 · 해시 · 판 · 읽은 처리기
              </li>
            </ul>
            <SkipList lines={data.skipped} emptyText="빠지는 자료가 없습니다. 모두 글과 함께 씁니다." />
            <Note>
              비밀 값(키 · 비밀번호)으로 의심되는 자료와 격리 구역의 자료는 써 내지 않습니다. 한 줄 설명은 요약이 아니라
              글의 첫 제목과 첫 줄입니다.
            </Note>
          </Section>

          <form onSubmit={submit} className="space-y-3 rounded-lg border bg-card p-4" noValidate>
            <div className="space-y-1">
              <label htmlFor={dirId} className="text-sm font-medium">
                써 낼 폴더(선택)
              </label>
              <Input
                id={dirId}
                value={dirText}
                onChange={(event) => setTyped(event.target.value)}
                placeholder={data.defaultDir}
                autoComplete="off"
                spellCheck={false}
              />
              <Note>
                비우면 기본 자리에 씁니다: <span className="break-all">{data.defaultDir}</span>
              </Note>
              <Note>
                다른 곳에 쓰려면 <strong>빈 폴더나 새 폴더</strong>의 위치를 적어 주세요. 다른 파일이 있는 폴더와, 넣어 둔
                수집 경로 안쪽에는 쓰지 않습니다.
              </Note>
            </div>
            {write.isError && <ErrorNote error={write.error} />}
            <Button type="submit" disabled={write.isPending}>
              {write.isPending ? '쓰는 중…' : data.lastRun === null ? '색인 쓰기' : '색인 다시 쓰기(바뀐 것만)'}
            </Button>
          </form>

          {write.isSuccess && (
            <Section title="썼습니다" testId="index-result">
              <DirLine dir={write.data.dir} testId="index-result-dir" />
              <p className="text-sm">
                자료 글 {formatCount(write.data.withText)}건 — 새로 썼거나 바뀐 것 {formatCount(write.data.written)} ·
                그대로 둔 것 {formatCount(write.data.unchanged)} · 지운 것 {formatCount(write.data.removed)}. 목록에만 실은
                자료 {formatCount(write.data.listedOnly)}건, 싣지 않은 자료 {formatCount(write.data.leftOut)}건.
              </p>
              <p className="text-sm">
                이 폴더를 LLM 도구의 작업 폴더로 열거나 붙여 주세요. 먼저 읽을 파일은{' '}
                {write.data.entryFiles.map((file, index) => (
                  <span key={file}>
                    {index > 0 && ', '}
                    <code>{file}</code>
                  </span>
                ))}{' '}
                입니다.
              </p>
            </Section>
          )}

          {!write.isSuccess && data.lastRun !== null && (
            <Section title="지난번에 쓴 것" testId="index-last">
              <DirLine dir={data.lastRun.dir} />
              <Note>
                {formatWhen(data.lastRun.at)} · 자료 글 {formatCount(data.lastRun.numbers.withText ?? 0)}건. 그 뒤에 자료를
                더 받았거나 바뀌었으면 다시 써 주세요 — 바뀐 것만 다시 씁니다.
              </Note>
            </Section>
          )}
        </>
      )}
    </Page>
  )
}
