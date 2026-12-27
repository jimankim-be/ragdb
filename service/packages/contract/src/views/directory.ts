/** GET /api/directory — 원본: web/src/api/directory.ts */
import type { Org, Person, Repo, WorkProject } from '../web-model.ts'

export interface Directory {
  people: Person[]
  orgs: Org[]
  workProjects: WorkProject[]
  repos: Repo[]
}

export const EMPTY_DIRECTORY: Directory = { people: [], orgs: [], workProjects: [], repos: [] }
