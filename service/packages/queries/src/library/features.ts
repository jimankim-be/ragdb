/**
 * 기능 등급 등록부 — 기능마다 'LLM 없이 됨 / 이 PC에서 계산 / LLM 필요'를 한 표로 냅니다(GET /api/v1/features).
 *
 * 등급은 세 가지입니다: none(모델 없이) · local(이 PC의 모델) · llm.
 * 상태(지금 되는가)는 서버가 가진 사실에서 정합니다: 부품 표지, 읽기 처리기 목록, 임베딩 모델, LLM 연결,
 * 그리고 장부에 남은 실적(derivation · job 의 등급 칸).
 *
 * 새 기능을 만들면 아래 REGISTRY 에 한 줄을 더합니다. state 를 'built' 로 두면 켜진 것으로, 함수로 두면 사실을 보고 정합니다.
 */
import { v1 } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { num, type Db } from '../base.ts'

export interface FeatureFacts {
  /** 구현된 부품 이름(@ragdb/ 뒤의 이름) */
  parts: readonly { name: string; implemented: boolean }[]
  extractors: readonly { name: string; version: string; formats: readonly string[]; grade: v1.FeatureGrade }[]
  embedding: { model: string } | null
  llmConnected: boolean
}

interface Entry {
  key: string
  area: string
  label: string
  grade: v1.FeatureGrade
  how: string
  /** built: 만들어져 켜져 있음 · not-built: 아직 없음 · 함수: 사실을 보고 정함 */
  state: 'built' | 'not-built' | ((facts: FeatureFacts) => v1.FeatureState)
}

const part =
  (name: string) =>
  (facts: FeatureFacts): v1.FeatureState =>
    facts.parts.some((info) => info.name === name && info.implemented) ? 'on' : 'not-built'

/** 임베딩이 있어야 되는 기능: 모델이 있으면 켜짐, 없으면 꺼짐 */
const needsEmbedding =
  (built: boolean) =>
  (facts: FeatureFacts): v1.FeatureState =>
    !built ? 'not-built' : facts.embedding === null ? 'off' : 'on'

const needsLlm =
  (built: boolean) =>
  (facts: FeatureFacts): v1.FeatureState =>
    !built ? 'not-built' : facts.llmConnected ? 'on' : 'off'

const REGISTRY: readonly Entry[] = [
  { key: 'ingest', area: '넣기', label: '폴더·git 저장소 받기', grade: 'none', how: '파일을 훑어 내용 해시로 보관합니다', state: part('ingest') },
  { key: 'survey', area: '넣기', label: '넣을 곳 찾기 · 살펴보기 · 가려 받기', grade: 'none', how: '폴더를 읽기만 해 이름·확장자·크기·날짜의 규칙으로 무더기를 나눕니다(겹침 확인만 내용 해시)', state: part('ingest') },
  { key: 'default-exclusion', area: '넣기', label: '기본 제외 규칙(.git, 의존성 폴더, 비밀 값 파일)', grade: 'none', how: '경로와 이름의 규칙', state: part('ingest') },
  { key: 'extract', area: '읽기', label: '글 읽어 내기', grade: 'none', how: '형식마다 정해진 처리기(아래 표)', state: part('extract') },
  { key: 'search-words', area: '찾기', label: '낱말로 본문 찾기', grade: 'none', how: '읽어 낸 글로 만든 낱말 색인', state: part('search') },
  { key: 'search-meaning', area: '찾기', label: '뜻으로 찾기 · 비슷한 자료', grade: 'local', how: '이 PC의 Ollama 임베딩 모델(또는 승인한 임베딩 API). 조각마다 벡터를 만들어 뜻이 가까운 글을 찾고, 낱말 검색과 순위를 합칩니다', state: needsEmbedding(true) },
  { key: 'facets', area: '정리', label: '자료 목록 면 거르기 · 종류 묶음', grade: 'none', how: '확장자·종류·크기·날짜를 셉니다', state: 'built' },
  { key: 'dup-identical', area: '정리', label: '같은 내용의 자료 묶기', grade: 'none', how: '내용 해시가 같은 것', state: 'built' },
  { key: 'version-chain', area: '정리', label: '버전 묶음 추정', grade: 'none', how: '이름의 표지(v2 · 최종 · 복사본) 규칙', state: 'built' },
  { key: 'lineage', area: '정리', label: '계보 보기', grade: 'none', how: '장부의 판·묶음·처리기 기록', state: 'built' },
  { key: 'drift', area: '정리', label: '오래된 문서와 어긋남 찾기', grade: 'none', how: '코드에서 뽑은 이름(파일·함수·API 주소·설정 키·환경 변수)과 문서에 적힌 이름을 견줍니다', state: 'built' },
  { key: 'project-space', area: '정리', label: '프로젝트 공간 — 한눈에 · 저장소 · 프로젝트만 붙이기', grade: 'none', how: '장부의 저장소 사실과 문서 어긋남을 프로젝트 범위로 모읍니다. 붙인 Claude 에는 그 프로젝트의 자료만 내줍니다', state: 'built' },
  { key: 'section-links', area: '정리', label: '문서의 절이 말하는 코드 잇기', grade: 'none', how: '절에 적힌 경로 · 이름 · API 주소로 코드의 자리를 찾고, 절은 그대로인데 코드가 뒤에 바뀐 것을 봅니다. 프로젝트에 붙인 Claude 가 문서를 읽을 때 함께 내줍니다', state: 'built' },
  { key: 'doc-sort', area: '정리', label: '프로젝트의 문서를 갈래로 나누기', grade: 'none', how: '명세 파일의 꼴 · 설계 폴더 · 메일 첨부인지로 확실한 것만 나누고, 이름과 첫 제목으로 짐작한 것은 묶어서 묻습니다', state: 'built' },
  { key: 'project-folder', area: '정리', label: '프로젝트를 폴더로 받기', grade: 'none', how: '장부의 갈래 · 이음 · 저장소로 지도(CLAUDE.md)와 문서의 사본을 고른 폴더에 씁니다. 폴더에서 고친 파일은 덮지 않고, 원본과 저장소에는 쓰지 않습니다', state: 'built' },
  { key: 'mail-export', area: '넣기', label: '메일 내보내기 파일(.eml · .mbox) 받기', grade: 'none', how: '메일 한 통을 자료 하나로, 첨부는 따로 자료로', state: part('ingest') },
  { key: 'dup-near', area: '정리', label: '글이 거의 같은 문서 묶기', grade: 'none', how: '읽어 낸 글을 다섯 글자씩 끊어 겹친 정도를 이 PC에서 셉니다. 중복 화면의 거의 같음에서 시작합니다', state: part('extract') },
  { key: 'dup-semantic', area: '정리', label: '거의 같은 문서 묶기(뜻이 가까운 글)', grade: 'local', how: '이 PC의 임베딩 모델', state: needsEmbedding(true) },
  { key: 'version-judge', area: '정리', label: '버전 묶음 판정 보강(어느 것이 정본인가)', grade: 'llm', how: '애매한 묶음만 LLM 에 묻습니다', state: needsLlm(false) },
  { key: 'item-summary', area: '정리', label: '자료의 한 줄 요약', grade: 'llm', how: '자료의 글(길면 앞부분)을 LLM 에 보내 한 줄로 줄입니다. 자료 화면에서 누를 때만', state: needsLlm(true) },
  { key: 'question-suggest', area: '정리', label: '질문함의 답 제안', grade: 'llm', how: '질문의 낱말과 보기 자료의 앞부분을 LLM 에 보내 어디에 둘지 제안받습니다. 답은 사람이 고릅니다', state: needsLlm(true) },
  { key: 'category-polish', area: '정리', label: '카테고리 이름 · 설명 다듬기', grade: 'llm', how: '카테고리 이름과 낱말, 든 자료의 파일 이름을 LLM 에 보냅니다(글은 보내지 않음)', state: needsLlm(true) },
  { key: 'drift-fix', area: '정리', label: '문서 어긋남의 고칠 문장 제안', grade: 'llm', how: '어긋난 줄과 그 앞뒤 몇 줄, 도구가 본 근거를 LLM 에 보내 고친 문장을 제안받습니다. 문서는 고치지 않습니다', state: needsLlm(true) },
  { key: 'doc-kind', area: '정리', label: '문서의 갈래 제안', grade: 'llm', how: '이름과 내용으로 갈래를 알 수 없는 문서의 파일 이름과 첫 제목을 LLM 에 보내 갈래를 제안받습니다(글은 보내지 않음). 갈래는 사람이 정합니다', state: needsLlm(true) },
]

const GRADE_NOTE: Record<v1.FeatureGrade, string> = {
  none: '모델 없이 규칙과 계산만으로 합니다. 자료가 이 PC 밖으로 나가지 않습니다.',
  local: '이 PC에서 도는 모델로 계산합니다. 자료가 밖으로 나가지 않지만 모델을 내려받아야 합니다.',
  llm: 'LLM 연결(내 API 키)이 있어야 합니다. 없으면 꺼진 채 나머지는 그대로 됩니다. 보내기 전에 무엇을 몇 건, 대략 몇 토큰 보내는지 보여 주고 승인을 받습니다.',
}

const DERIVATION_KIND_LABEL: Record<string, string> = { text: '읽어 낸 글', fts: '낱말 색인' }
const GRADES: readonly v1.FeatureGrade[] = ['none', 'local', 'llm']

function gradeOf(value: string): v1.FeatureGrade {
  return value === 'local' || value === 'llm' ? value : 'none'
}

export async function getFeatures(db: Db, scope: Scope, facts: FeatureFacts): Promise<v1.FeaturesResponse> {
  const ws = scope.workspaceId
  const derivationRows = await db
    .selectFrom('derivation')
    .select((eb) => ['kind', 'processor', 'grade', 'status', eb.fn.countAll().as('n')])
    .where('workspace_id', '=', ws)
    .groupBy(['kind', 'processor', 'grade', 'status'])
    .execute()
  const jobRows = await db
    .selectFrom('job')
    .select((eb) => ['kind', 'grade', 'status', eb.fn.countAll().as('n')])
    .where('workspace_id', '=', ws)
    .groupBy(['kind', 'grade', 'status'])
    .execute()

  const derivations = new Map<string, v1.FeaturesResponse['usage']['derivations'][number]>()
  for (const row of derivationRows) {
    const key = `${row.kind}\u0000${row.processor}\u0000${row.grade}`
    const line = derivations.get(key) ?? { kind: row.kind, kindLabel: DERIVATION_KIND_LABEL[row.kind] ?? row.kind, processor: row.processor, grade: gradeOf(row.grade), done: 0, failed: 0 }
    if (row.status === 'done') line.done += num(row.n)
    else if (row.status === 'failed') line.failed += num(row.n)
    derivations.set(key, line)
  }
  const jobs = new Map<string, v1.FeaturesResponse['usage']['jobs'][number]>()
  for (const row of jobRows) {
    const key = `${row.kind}\u0000${row.grade}`
    const line = jobs.get(key) ?? { kind: row.kind, grade: gradeOf(row.grade), done: 0, waiting: 0, failed: 0 }
    if (row.status === 'done') line.done += num(row.n)
    else if (row.status === 'failed') line.failed += num(row.n)
    else if (row.status !== 'cancelled') line.waiting += num(row.n)
    jobs.set(key, line)
  }

  const features: v1.FeatureLine[] = REGISTRY.map((entry) => {
    const state: v1.FeatureState = entry.state === 'built' ? 'on' : entry.state === 'not-built' ? 'not-built' : entry.state(facts)
    const lineFacts: string[] = []
    if (entry.key === 'extract') {
      const done = [...derivations.values()].filter((line) => line.kind === 'text').reduce((sum, line) => sum + line.done, 0)
      lineFacts.push(`처리기 ${facts.extractors.length}개`, `지금까지 읽어 낸 글 ${done}건`)
    }
    if (entry.key === 'search-words') {
      const done = [...derivations.values()].filter((line) => line.kind === 'fts').reduce((sum, line) => sum + line.done, 0)
      lineFacts.push(`색인에 넣은 글 ${done}건`)
    }
    if (entry.grade === 'local') lineFacts.push(facts.embedding === null ? '임베딩 모델 없음' : `임베딩 모델 ${facts.embedding.model}`)
    if (entry.grade === 'llm') lineFacts.push(facts.llmConnected ? 'LLM 연결됨' : 'LLM 연결 없음')
    return { key: entry.key, area: entry.area, label: entry.label, grade: entry.grade, state, how: entry.how, facts: lineFacts }
  })
  // 읽기 처리기는 서버가 가진 목록 그대로 한 줄씩
  for (const extractor of facts.extractors) {
    features.push({
      key: `extractor:${extractor.name}`,
      area: '읽기 처리기',
      label: `${extractor.name} ${extractor.version}`,
      grade: extractor.grade,
      state: 'on',
      how: `다루는 형식: ${extractor.formats.join(', ')}`,
      facts: [...derivations.values()]
        .filter((line) => line.kind === 'text' && line.processor === extractor.name)
        .map((line) => `읽음 ${line.done}건${line.failed > 0 ? ` · 실패 ${line.failed}건` : ''}`),
    })
  }

  const byName = (a: { kind: string }, b: { kind: string }): number => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0)
  return {
    grades: GRADES.map((grade) => ({
      key: grade,
      label: v1.FEATURE_GRADE_LABEL[grade],
      note: GRADE_NOTE[grade],
      count: features.filter((line) => line.grade === grade).length,
      on: features.filter((line) => line.grade === grade && line.state === 'on').length,
    })),
    features,
    embedding: { ready: facts.embedding !== null, model: facts.embedding?.model ?? null },
    llm: { connected: facts.llmConnected },
    usage: {
      derivations: [...derivations.values()].sort((a, b) => byName(a, b) || (a.processor < b.processor ? -1 : 1)),
      jobs: [...jobs.values()].sort(byName),
    },
  }
}
