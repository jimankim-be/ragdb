import { getActiveProject, useProjects } from '../../api/classify'
import { INTO } from './text'

/** 받은 자료가 들어갈 프로젝트 한 줄. 프로젝트가 기본 하나뿐이면 고를 것이 없으므로 적지 않는다 */
export function ReceiveInto() {
  const list = useProjects().data?.projects
  const base = list?.find((row) => row.isDefault)
  if (list === undefined || base === undefined || list.length < 2) return null
  const picked = list.find((row) => row.id === getActiveProject() && !row.isDefault)
  return (
    <p className="text-sm" data-testid="receive-into" data-project-id={picked?.id ?? base.id}>
      {picked === undefined ? INTO.base : INTO.picked(picked.name)}
    </p>
  )
}
