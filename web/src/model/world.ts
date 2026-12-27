import type { IsoDate, Period, YearMonth } from './common'
import type { CategoryId, OrgId, PersonId, RepoId, WorkProjectId } from './ids'

/**
 * 자료에 등장하는 것들의 형식: 사람, 거래처, 일감, 저장소.
 * 화면에서는 "사람" 면, "프로젝트" 면, 용어집(사람·프로젝트 사전)이 읽는다.
 */

/** 사람 사전의 한 사람(자료에 등장하는 사람. 로그인하는 구성원은 Member) */
export interface Person {
  id: PersonId
  name: string
  /** 소속. 프리랜서처럼 소속이 없으면 null */
  orgId: OrgId | null
  /** 직함이나 하는 일. 예: '구매 담당 과장' */
  role: string
  /** 메일 주소(모두 .example 도메인). 여러 개일 수 있다 */
  emails: string[]
  /** 이 사람이 누구인지 한 줄 */
  note: string
}

export type OrgKind =
  | 'self' // 내 회사
  | 'client' // 고객사
  | 'landlord' // 건물·임대
  | 'accounting' // 세무·회계
  | 'vendor' // 호스팅, 인쇄, 결제 등 거래처
  | 'bank'
  | 'newsletter' // 뉴스레터·광고 메일을 보내는 곳

export interface Org {
  id: OrgId
  name: string
  kind: OrgKind
  /** 메일 도메인(모두 .example) */
  domain: string
  /** 거래한 기간. 계속이면 to 가 null */
  period: Period | null
  note: string
}

/** 일감 — 면의 "프로젝트" 축. 자료 하나는 일감 하나에 속하거나 속하지 않는다 */
export interface WorkProject {
  id: WorkProjectId
  /** 화면에 보이는 이름. 예: 'PJT-가람' */
  name: string
  /** 자료에 섞여 나오는 다른 이름(한글·영문 혼용). 용어집과 "어느 프로젝트인지 애매한 자료"의 재료 */
  aliases: string[]
  clientOrgId: OrgId | null
  period: Period
  repoIds: RepoId[]
  note: string
}

/** 저장소 안 파일의 구실. 자료 종류 'code/<구실>' 에 쓴다 */
export type CodeRole = 'code' | 'doc' | 'config' | 'test' | 'asset'

export interface Repo {
  id: RepoId
  /** 폴더 이름. 예: 'shop-backend' */
  name: string
  workProjectId: WorkProjectId
  /** 이 저장소를 담는 카테고리(저장소 변형) */
  categoryId: CategoryId
  /** 예: 'Python 3.11' */
  language: string
  /** 의존성 파일에서 읽은 틀. 없으면 null */
  framework: string | null
  /** 원본 보관소에 받은 파일 수 */
  fileCount: number
  /** 구실별 파일 수. 합이 fileCount 와 같다 */
  breakdown: Record<CodeRole, number>
  /** 정리에서 뺀 파일 수(의존성·빌드 잔여, 비밀 값이 든 파일) */
  excluded: number
  /** 읽지 못한 파일 수 */
  readFailed: number
  lastCommitDate: IsoDate
  /** 화면에 쓰는 말. 예: '3주 전', '2019년 이후 변화 없음' */
  lastCommitText: string
  /** 오래 멈춘 저장소인지 */
  stale: boolean
  /** 진입점. 예: 'app/main.py' */
  entryPoint: string | null
  /** 읽어 볼 만한 파일 */
  worthReading: string[]
  /** 처음 커밋한 달 */
  startedAt: YearMonth
}
