import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatCount } from '@/lib/format'
import {
  useApproveEmbedding,
  useConfigureEmbedding,
  useEmbeddingApproval,
  useEmbeddingState,
  useStartEmbedding,
  type EmbeddingState,
} from '../../api/embedding'
import { sizeText } from '../../lib/text'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../../parts'
import { REAL_PATHS } from '../../screens'
import { backModel, canStartOver } from './status'
import { OllamaModels } from './OllamaModels'
import { StatusSection, type Picking } from './StatusSection'

const TITLE = '뜻으로 찾기'
const DEFAULT_API_URL = 'https://api.openai.com/v1'
const DEFAULT_API_MODEL = 'text-embedding-3-small'

/**
 * 뜻으로 찾기 설정 — GET /api/v1/embedding.
 * 기본은 꺼져 있다. 이 PC의 Ollama(글이 밖으로 나가지 않음)나 API 키의 임베딩 API(글이 밖으로 나감 — 승인 화면을 거침)를 고르면
 * 서버가 글을 조각으로 나눠 벡터를 만들고, 찾기 화면에서 '뜻'·'섞어서'를 고를 수 있게 된다.
 * 승인에는 화면 · 내 Claude · 명령줄에서 찾는 말이 함께 든다.
 * 켜져 있을 때 고르는 칸은 [다른 모델로 바꾸기]나 [키 바꾸기]를 눌러야 펼쳐진다.
 */
export function EmbeddingSettings() {
  const state = useEmbeddingState()
  const [picking, setPicking] = useState<Picking>('none')

  if (state.isPending) {
    return (
      <Page title={TITLE} testId="real-embedding">
        <Loading />
      </Page>
    )
  }
  if (state.data === undefined) {
    return (
      <Page title={TITLE} testId="real-embedding">
        <ErrorNote error={state.error}>
          <Button type="button" size="sm" variant="outline" disabled={state.isFetching} onClick={() => void state.refetch()}>
            다시 불러오기
          </Button>
        </ErrorNote>
      </Page>
    )
  }

  const data = state.data
  const on = data.provider !== 'off'
  const recheck = () => void state.refetch()
  const close = () => setPicking('none')
  return (
    <Page title={TITLE} testId="real-embedding">
      <Note>
        낱말이 달라도 뜻이 가까운 글을 찾습니다. '늦게 돌려주면'으로 찾아도 '연체 안내'가 나옵니다. 비밀 값이 의심되거나 격리된
        자료는 넣지 않습니다.
      </Note>
      {state.isError && <ErrorNote error={state.error} />}

      {on ? (
        <StatusSection data={data} picking={picking} onPick={setPicking} onRecheck={recheck} rechecking={state.isFetching} />
      ) : (
        <WhatChanges data={data} />
      )}
      {data.blockedBy === 'needs-approval' && <ApprovalCard back={backModel(data)} />}
      {(!on || picking !== 'none') && (
        <>
          <PlaceChooser key={picking} data={data} first={picking === 'key' ? 'key' : 'model'} onRecheck={recheck} rechecking={state.isFetching} onDone={close} />
          {data.fakeAvailable && <FakeCard data={data} onDone={close} />}
        </>
      )}
      {on && <BottomActions data={data} />}
    </Page>
  )
}

/** 켜져 있을 때 맨 아래에 두는 일: 끄기와 처음부터 다시 만들기 */
function BottomActions({ data }: { data: EmbeddingState }) {
  const configure = useConfigureEmbedding()
  const start = useStartEmbedding()
  const [asking, setAsking] = useState(false)
  const { progress } = data
  const made = progress?.embeddedDocs ?? 0
  // 멈춘 동안에는 지우기만 하고 다시 만들지 못한다. 모델을 바꾸는 중에는 찾는 데 쓰는 앞의 것까지 지워진다
  const canRebuild = canStartOver(data) && data.switching === null && made > 0

  return (
    <div className="space-y-3 border-t pt-4 text-sm" data-testid="embedding-bottom">
      {canRebuild && asking ? (
        <div className="space-y-2" data-testid="embedding-rebuild-ask">
          <p>
            글 {formatCount(made)}개의 벡터를 지우고 처음부터 다시 계산합니다. 다 될 때까지 계산을 마친 글만 뜻으로 찾습니다.
            {data.external ? ` 글이 ${data.destination ?? '밖'}(으)로 다시 나갑니다.` : ''}
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={start.isPending} onClick={() => start.mutate({ rebuild: true }, { onSettled: () => setAsking(false) })}>
              지우고 다시 만들기
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setAsking(false)}>
              그만두기
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={configure.isPending} onClick={() => configure.mutate({ provider: 'off' })}>
            끄기
          </Button>
          {canRebuild && (
            <Button type="button" size="sm" variant="outline" onClick={() => setAsking(true)}>
              벡터 지우고 다시 만들기
            </Button>
          )}
          {data.hasKey && <Note>끄면 저장한 API 키도 지웁니다.</Note>}
        </div>
      )}
      {start.isError && <ErrorNote error={start.error} />}
      {configure.isError && <ErrorNote error={configure.error} />}
    </div>
  )
}

/** 꺼져 있을 때: 켜면 무엇이 생기고 얼마나 드는지 */
function WhatChanges({ data }: { data: EmbeddingState }) {
  const { estimate } = data
  const made = data.progress?.embeddedDocs ?? 0
  return (
    <div className="space-y-2 text-sm" data-testid="embedding-off">
      <p>지금은 꺼져 있습니다. 찾기는 낱말로만 됩니다.</p>
      <h2 className="font-semibold">켜면 생기는 것</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li>찾기에서 낱말과 뜻을 섞어 찾습니다. 내 Claude 와 명령줄에서도 됩니다.</li>
        <li>자료마다 뜻이 비슷한 자료가 보입니다.</li>
        {estimate !== null && estimate.docs > 0 && (
          <li data-testid="embedding-estimate">
            {made > 0
              ? `앞서 계산한 글 ${formatCount(made)}개가 남아 있습니다. 같은 모델을 고르면 나머지만 계산합니다.`
              : `글 ${formatCount(estimate.docs)}개를 한 번 계산합니다. 파일이 ${sizeText(estimate.bytes)}쯤 늘어납니다.`}
          </li>
        )}
      </ul>
    </div>
  )
}

type Place = 'ollama' | 'api'
const PLACES: { key: Place; name: string; note: string }[] = [
  { key: 'ollama', name: '이 PC의 Ollama', note: '글이 밖으로 나가지 않습니다' },
  { key: 'api', name: 'API 키로 쓰는 서비스', note: '글이 그 서비스로 나갑니다. 보내기 전에 양을 보고 승인합니다' },
]

/** 계산할 곳을 하나 고르고, 그 아래에서 모델이나 키를 정한다. first 가 key 면 키 칸부터 연다 */
function PlaceChooser({
  data,
  first,
  onRecheck,
  rechecking,
  onDone,
}: {
  data: EmbeddingState
  first: 'model' | 'key'
  onRecheck: () => void
  rechecking: boolean
  onDone: () => void
}) {
  const [place, setPlace] = useState<Place>(first === 'key' || data.provider === 'openai' ? 'api' : 'ollama')
  return (
    <Section title="어디에서 계산할까요" testId="embedding-place">
      <div className="space-y-1 text-sm" role="radiogroup" aria-label="계산할 곳">
        {PLACES.map((one) => (
          <label key={one.key} className="flex flex-wrap items-baseline gap-x-2">
            <input type="radio" name="embedding-place" checked={place === one.key} onChange={() => setPlace(one.key)} />
            <span>{one.name}</span>
            <span className="text-xs text-muted-foreground">{one.note}</span>
          </label>
        ))}
      </div>
      <div className="border-t pt-3">
        {place === 'ollama' ? (
          <OllamaModels data={data} onRecheck={onRecheck} rechecking={rechecking} onDone={onDone} />
        ) : (
          <ApiForm data={data} focusKey={first === 'key'} onDone={onDone} />
        )}
      </div>
    </Section>
  )
}

/** 주소의 호스트(포트 포함). 아직 주소가 아니면 null */
function hostOf(url: string): string | null {
  try {
    return new URL(url.trim()).host.toLowerCase()
  } catch {
    return null
  }
}

const isThisPc = (host: string | null): boolean => host !== null && /^(localhost|127(\.\d{1,3}){3}|\[::1\])(:\d+)?$/.test(host)

function ApiForm({ data, focusKey, onDone }: { data: EmbeddingState; focusKey: boolean; onDone: () => void }) {
  const configure = useConfigureEmbedding()
  const isApi = data.provider === 'openai'
  const [baseUrl, setBaseUrl] = useState(data.baseUrl ?? DEFAULT_API_URL)
  const [model, setModel] = useState(isApi && data.model !== null ? data.model : DEFAULT_API_MODEL)
  const [apiKey, setApiKey] = useState('')
  // 저장한 키는 그 키를 받은 주소에만 쓴다. 이 PC의 서버에는 키가 없어도 된다
  const host = hostOf(baseUrl)
  const keyKept = isApi && data.hasKey && host !== null && host === hostOf(data.baseUrl ?? DEFAULT_API_URL)
  const needKey = !keyKept && !isThisPc(host)
  // 이미 승인한 곳과 모델 그대로면 승인 화면 없이 저장하자마자 이어서 나간다
  const plain = (url: string) => url.trim().replace(/\/+$/, '')
  const approved = isApi && data.external && data.approved && plain(baseUrl) === plain(data.baseUrl ?? DEFAULT_API_URL) && model.trim() === data.model
  const goesOn = approved && !data.paused

  const submit = (event: FormEvent) => {
    event.preventDefault()
    configure.mutate(
      { provider: 'openai', baseUrl: baseUrl.trim(), model: model.trim(), ...(apiKey.trim() === '' ? {} : { apiKey: apiKey.trim() }) },
      {
        onSuccess: () => {
          setApiKey('')
          onDone()
        },
      },
    )
  }

  return (
    <div className="space-y-2" data-testid="embedding-api">
      <p className="text-sm">
        OpenAI 와 같은 방식의 임베딩 API 주소와 키를 넣습니다.{' '}
        {approved ? `이미 승인한 곳입니다.${goesOn ? ' 저장하면 바로 이어서 보냅니다.' : ''}` : '승인하기 전에는 보내지 않습니다.'} 나간 것은{' '}
        <TextLink to={REAL_PATHS.egress}>전송 기록</TextLink>에 남습니다.
      </p>
      <form onSubmit={submit} className="space-y-2 text-sm" data-testid="embedding-api-form">
        <label className="block space-y-1">
          <span>주소</span>
          <Input aria-label="임베딩 API 주소" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} className="max-w-md" />
        </label>
        <label className="block space-y-1">
          <span>모델</span>
          <Input aria-label="임베딩 모델 이름" value={model} onChange={(event) => setModel(event.target.value)} className="max-w-md" />
        </label>
        <label className="block space-y-1">
          <span>API 키{keyKept ? ' (저장돼 있습니다 — 바꿀 때만 다시 넣으세요)' : ''}</span>
          <Input
            aria-label="API 키"
            type="password"
            autoComplete="off"
            autoFocus={focusKey}
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            className="max-w-md"
          />
        </label>
        <Note>키는 이 PC의 데이터 폴더에 파일로 저장하고, 화면에 다시 보이지 않습니다. 끄면 지웁니다.</Note>
        {configure.isError && <ErrorNote error={configure.error} />}
        <Button
          type="submit"
          size="sm"
          disabled={configure.isPending || baseUrl.trim() === '' || model.trim() === '' || (needKey && apiKey.trim() === '')}
        >
          {goesOn ? '저장하고 이어서 계산하기' : approved ? '저장하기' : '저장하고 무엇이 나가는지 보기'}
        </Button>
      </form>
    </div>
  )
}

/** 승인 화면 — 밖으로 나가는 연결을 골랐을 때, 보내기 전에 무엇이 어디로 얼마나 나가는지. back 은 되돌릴 앞의 모델 */
function ApprovalCard({ back }: { back: string | null }) {
  const approval = useEmbeddingApproval(true)
  const approve = useApproveEmbedding()
  const configure = useConfigureEmbedding()

  return (
    <Section title="보내기 전에 확인해 주세요" testId="embedding-approval">
      {approval.isPending ? (
        <Loading />
      ) : approval.isError ? (
        <ErrorNote error={approval.error} />
      ) : (
        <div className="space-y-2 text-sm">
          <p>
            승인하면 받은 글이 <strong>{approval.data.destination}</strong>(모델 {approval.data.model})(으)로 나갑니다.
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">나가는 것</dt>
            <dd data-testid="approval-amount">
              글 {formatCount(approval.data.docs)}개 · 글자 {formatCount(approval.data.chars)}자 · 조각{' '}
              {formatCount(approval.data.chunksEstimate)}개쯤
            </dd>
            <dt className="text-muted-foreground">나가지 않는 것</dt>
            <dd data-testid="approval-left-out">
              {approval.data.leftOut.length === 0
                ? '없음'
                : approval.data.leftOut.map((line) => `${line.label} ${formatCount(line.count)}건`).join(' · ')}
            </dd>
            <dt className="text-muted-foreground">그 뒤에도</dt>
            <dd>새로 받는 글과, 화면 · 내 Claude · 명령줄에서 찾는 말이 같은 곳으로 나갑니다. 모두 전송 기록에 남습니다.</dd>
          </dl>
          {approval.data.sample !== null && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">나가는 글의 본보기({approval.data.sample.title}의 첫 조각)</p>
              <pre className="max-h-40 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap">{approval.data.sample.text}</pre>
            </div>
          )}
          {approve.isError && <ErrorNote error={approve.error} />}
          {configure.isError && <ErrorNote error={configure.error} />}
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={approve.isPending} onClick={() => approve.mutate('everywhere')}>
              승인하고 계산 시작
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={configure.isPending}
              onClick={() => configure.mutate(back === null ? { provider: 'off' } : { provider: 'ollama', model: back })}
            >
              {back === null ? '보내지 않기(끄기)' : '보내지 않고 앞의 모델로 돌아가기'}
            </Button>
          </div>
        </div>
      )}
    </Section>
  )
}

function FakeCard({ data, onDone }: { data: EmbeddingState; onDone: () => void }) {
  const configure = useConfigureEmbedding()
  return (
    <Section title="시험용 가짜 임베딩" testId="embedding-fake">
      <p className="text-sm">
        모델 없이 글자 조각의 겹침만으로 벡터를 만듭니다. 서버를 시험용으로 띄웠을 때만 보이고, 실제 뜻은 알지 못합니다.
      </p>
      {configure.isError && <ErrorNote error={configure.error} />}
      {data.provider !== 'fake' && (
        <Button type="button" size="sm" variant="outline" disabled={configure.isPending} onClick={() => configure.mutate({ provider: 'fake' }, { onSuccess: onDone })}>
          시험용으로 켜기
        </Button>
      )}
    </Section>
  )
}
