import { formatCount } from '@/lib/format'
import type { ExportSkipLine } from '../api/datasets'
import { Note } from '../parts'

/** 써 내기 화면들이 함께 쓰는 조각 */

/** 빠지거나 이름만 실리는 자료를 까닭마다 보인다. 줄을 펼치면 어떤 자료인지 보인다 */
export function SkipList({ lines, emptyText }: { lines: ExportSkipLine[]; emptyText: string }) {
  if (lines.length === 0) return <Note>{emptyText}</Note>
  return (
    <ul className="space-y-1 text-sm" data-testid="skip-list">
      {lines.map((line) => (
        <li key={line.state}>
          <details>
            <summary className="cursor-pointer">
              {line.label} <strong>{formatCount(line.count)}건</strong>{' '}
              <span className="text-xs text-muted-foreground">
                — {line.effect === 'left-out' ? '싣지 않습니다' : '목록에 이름만 싣습니다'}
              </span>
            </summary>
            <ul className="mt-1 space-y-0.5 pl-4 text-xs text-muted-foreground">
              {line.examples.map((example) => (
                <li key={example} className="break-all">
                  {example}
                </li>
              ))}
              {line.count > line.examples.length && <li>… 그 밖에 {formatCount(line.count - line.examples.length)}건</li>}
            </ul>
          </details>
        </li>
      ))}
    </ul>
  )
}

/** 써 낸 폴더의 위치. 눌러서 고를 수 있게 한 줄로 보인다 */
export function DirLine({ dir, testId }: { dir: string; testId?: string }) {
  return (
    <code className="block select-all break-all rounded bg-muted px-2 py-1 text-xs" data-testid={testId}>
      {dir}
    </code>
  )
}
