import { useDisk } from '../../api/disk'
import { DISK } from '../../disk/text'
import { sizeText } from '../../lib/text'
import { TextLink } from '../../parts'
import { REAL_PATHS } from '../../screens'

const T = DISK.notice

/**
 * 「둔 것」에서 「디스크 정리」로 길을 내는 알림 한 줄. 글 한 줄과 링크 하나다.
 * 곁들이는 정보다 — 테두리 없이, 그 화면의 본 일(목록 · 고르기) 아래에 둔다(지침 3.5). 늦게 와도 위의 줄을 밀지 않는다.
 * 드라이브를 확인하지 않는 길(drives=0)로 묻는다 — 넣기 화면을 열 때마다 드라이브를 건드리지 않게.
 * 도는 찾기가 있으면 그것을, 끝난 결과가 충분히 크면 그 크기를 알린다. 그 밖에는 아무것도 그리지 않는다.
 */
export function DiskNotice() {
  const disk = useDisk({ drives: false })
  // 덤이다 — 불러오는 중이거나 실패하면(서버가 이 길을 모르는 경우 포함) 아무것도 그리지 않는다.
  if (disk.data === undefined) return null
  const { scan, result, limits } = disk.data
  if (scan !== null && scan.status === 'running') {
    return (
      <p className="text-sm text-muted-foreground" data-testid="disk-notice" data-running="true">
        <TextLink to={REAL_PATHS.disk}>{T.running}</TextLink>
      </p>
    )
  }
  if (result === null || result.all.bytes < limits.noticeMinBytes) return null
  return (
    <p className="text-sm text-muted-foreground" data-testid="disk-notice" data-value={result.all.bytes}>
      {T.found(sizeText(result.all.bytes))} · <TextLink to={REAL_PATHS.disk}>{T.link}</TextLink>
    </p>
  )
}
