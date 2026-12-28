import { cn } from 'cn'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCount } from '@/lib/format'
import { GRADE_LABEL, useFeatures, type FeatureGrade, type FeatureLine, type FeatureState } from '../api/library'
import { ErrorNote, Loading, Note, Page, Section } from '../parts'

const STATE_LABEL: Record<FeatureState, string> = { on: '됨', off: '꺼져 있음', 'not-built': '아직 없음' }

const GRADE_CLASS: Record<FeatureGrade, string> = {
  none: 'border-emerald-500/50 bg-emerald-500/10',
  local: 'border-sky-500/50 bg-sky-500/10',
  llm: 'border-violet-500/50 bg-violet-500/10',
}

/** 작업 종류의 쉬운 말. 모르는 종류는 서버의 이름 그대로 보인다 */
const JOB_LABEL: Record<string, string> = {
  receive_files: '파일 받기',
  extract_blob: '글 읽어 내기',
  finish_batch: '묶음 마무리',
}

function GradeBadge({ grade }: { grade: FeatureGrade }) {
  return (
    <span className={cn('inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-xs', GRADE_CLASS[grade])}>
      {GRADE_LABEL[grade]}
    </span>
  )
}

function areasOf(features: FeatureLine[]): { area: string; lines: FeatureLine[] }[] {
  const areas: { area: string; lines: FeatureLine[] }[] = []
  for (const line of features) {
    const last = areas.find((one) => one.area === line.area)
    if (last === undefined) areas.push({ area: line.area, lines: [line] })
    else last.lines.push(line)
  }
  return areas
}

/**
 * 기능 등급 등록부 — GET /api/v1/features.
 * 기능마다 'LLM 없이 됨 / 이 PC에서 계산 / LLM 필요'와 지금 되는지를 한 표로 본다. 값은 모두 서버가 가진 사실이다.
 */
export function Features() {
  const features = useFeatures()
  if (features.isPending) {
    return (
      <Page title="기능 등급" testId="real-features">
        <Loading />
      </Page>
    )
  }
  if (features.isError) {
    return (
      <Page title="기능 등급" testId="real-features">
        <ErrorNote error={features.error} />
      </Page>
    )
  }
  const data = features.data
  return (
    <Page title="기능 등급" testId="real-features">
      <p className="text-sm">
        기능마다 무엇으로 하는지를 세 등급으로 나눕니다. 지금은{' '}
        {data.embedding.ready ? `임베딩 모델 ${data.embedding.model ?? ''} 사용 중` : '임베딩 모델 없음'},{' '}
        {data.llm.connected ? 'LLM 연결됨' : 'LLM 연결 없음'} 상태입니다.
      </p>
      <ul className="grid gap-3 sm:grid-cols-3" data-testid="feature-grades">
        {data.grades.map((grade) => (
          <li key={grade.key} className="space-y-1 rounded-lg border bg-card p-3">
            <GradeBadge grade={grade.key} />
            <p className="text-sm font-medium">
              {formatCount(grade.count)}개 가운데 {formatCount(grade.on)}개 됨
            </p>
            <p className="text-xs text-muted-foreground">{grade.note}</p>
          </li>
        ))}
      </ul>

      {areasOf(data.features).map(({ area, lines }) => (
        <Section key={area} title={area} testId="feature-area">
          <Table className="min-w-xl table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[36%]">기능</TableHead>
                <TableHead className="w-[16%]">등급</TableHead>
                <TableHead className="w-[12%]">지금</TableHead>
                <TableHead>무엇으로 하나</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line) => (
                <TableRow key={line.key} data-feature={line.key}>
                  <TableCell className="whitespace-normal font-medium">{line.label}</TableCell>
                  <TableCell>
                    <GradeBadge grade={line.grade} />
                  </TableCell>
                  <TableCell className={cn(line.state !== 'on' && 'text-muted-foreground')}>
                    {STATE_LABEL[line.state]}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {line.how}
                    {line.facts.length > 0 && (
                      <span className="block text-xs text-muted-foreground">{line.facts.join(' · ')}</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      ))}

      <Section title="지금까지 한 일(장부에 남은 것)" testId="feature-usage">
        {data.usage.jobs.length === 0 && data.usage.derivations.length === 0 ? (
          <p className="text-sm">아직 한 일이 없습니다.</p>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>작업</TableHead>
                  <TableHead>등급</TableHead>
                  <TableHead>끝남</TableHead>
                  <TableHead>기다림</TableHead>
                  <TableHead>실패</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.usage.jobs.map((job) => (
                  <TableRow key={`${job.kind}:${job.grade}`}>
                    <TableCell>{JOB_LABEL[job.kind] ?? job.kind}</TableCell>
                    <TableCell>
                      <GradeBadge grade={job.grade} />
                    </TableCell>
                    <TableCell className="tabular-nums">{formatCount(job.done)}</TableCell>
                    <TableCell className="tabular-nums">{formatCount(job.waiting)}</TableCell>
                    <TableCell className="tabular-nums">{formatCount(job.failed)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Note>
              끝난 작업 줄은 오래되면 정리되므로 수는 줄어들 수 있습니다.
            </Note>
          </>
        )}
      </Section>
    </Page>
  )
}
