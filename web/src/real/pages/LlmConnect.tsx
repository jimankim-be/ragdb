import { useState } from 'react'
import { formatCount } from '@/lib/format'
import {
  useLlmSettings,
  useLlmStatus,
  useRemoveLlmKey,
  useRevokeLlmConsent,
  useSaveLlmKey,
  useTestLlmKey,
  type LlmProviderStatus,
  type LlmStatus,
} from '../api/llm'
import { formatWhen } from '../lib/text'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../parts'
import { REAL_PATHS } from '../screens'

const button = 'h-8 rounded-md border px-3 text-sm font-medium hover:bg-muted disabled:opacity-50'
const primary = 'h-8 rounded-md border border-primary bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50'

/**
 * LLM 연결 — GET /api/v1/llm.
 * 순서: (1) 내 Claude 가 가져가게 하기(MCP, 키 없이) (2) API 키 (3) ChatGPT 요금제 로그인은 준비 중.
 * 키는 서버가 이 PC의 파일에만 두고 다시 내주지 않는다 — 이 화면도 키를 기억하지 않는다(저장하면 칸을 비운다).
 */
export function LlmConnect() {
  const status = useLlmStatus()

  if (status.isPending) {
    return (
      <Page title="LLM 연결" testId="real-llm">
        <Loading />
      </Page>
    )
  }
  if (status.isError) {
    return (
      <Page title="LLM 연결" testId="real-llm">
        <ErrorNote error={status.error} />
      </Page>
    )
  }

  const data = status.data
  return (
    <Page title="LLM 연결" testId="real-llm">
      <p className="text-sm">
        LLM이 없어도 넣기 · 읽기 · 찾기 · 분류 · 어긋남 찾기는 모두 됩니다. LLM을 연결하면 아래 '더 좋아지는 기능'이 켜집니다. 내 계정의 토큰을 쓰고, 보내기 전에
        무엇을 얼마나 보내는지 먼저 보여 줍니다. 무엇이 LLM 없이 되는지는 <TextLink to={REAL_PATHS.features}>기능 등급</TextLink>에서 봅니다.
      </p>
      <p className="text-sm font-medium" role="status" data-testid="llm-state">
        {data.connected ? `지금 연결됨 — ${data.providers.find((row) => row.id === data.active)?.label ?? ''}` : '지금 API 키 연결 없음'}
      </p>

      <Section title="1. 내 Claude가 가져가게 하기 (키 없이)" testId="llm-way-mcp">
        <p className="text-sm">
          쓰고 있는 Claude(Claude Code · Claude Desktop)가 이 PC의 자료를 직접 찾아 읽습니다. 키를 넣을 필요가 없고, 토큰은 쓰던 Claude에서 나갑니다. 묻고 답하는 일은
          이 길이 가장 간단합니다.
        </p>
        <p className="text-sm">
          <TextLink to={REAL_PATHS.connectClaude}>내 Claude에 붙이기</TextLink>
        </p>
      </Section>

      <Section title="2. API 키 넣기" testId="llm-way-key">
        <p className="text-sm">이 화면 안의 기능(답 제안 · 요약 등)이 LLM을 부르게 하려면 API 키가 있어야 합니다. 둘 가운데 하나만 넣으면 됩니다.</p>
        <div className="space-y-3">
          {data.providers.map((provider) => (
            <ProviderCard key={provider.id} provider={provider} status={data} />
          ))}
        </div>
        <Note className="break-all">
          키는 이 PC의 파일 하나에만 둡니다({data.keyFile}). 넣은 뒤에는 화면에 다시 보이지 않고, 기록에도 남기지 않습니다.
        </Note>
      </Section>

      <Section title="3. ChatGPT 요금제로 로그인" testId="llm-way-chatgpt">
        <p className="text-sm">
          <span className="mr-1.5 rounded border px-1.5 text-xs text-muted-foreground">준비 중 — 자격 확인 필요</span>
          ChatGPT 요금제(Plus 등)의 로그인으로 쓰는 길은 아직 없습니다. 지금은 위의 OpenAI API 키로만 됩니다.
        </p>
      </Section>

      <KindsSection status={data} />

      <Section title="지금까지 쓴 양" testId="llm-usage">
        <p className="text-sm">
          LLM 호출 {formatCount(data.usage.calls)}번 · 보낸 토큰 {formatCount(data.usage.inputTokens)} · 받은 토큰 {formatCount(data.usage.outputTokens)}
        </p>
        <Note>
          언제 · 어디로 · 몇 건 · 토큰 수는 하나도 빠짐없이 <TextLink to={REAL_PATHS.egress}>전송 기록</TextLink>에 남습니다. 비밀 값이 의심되거나{' '}
          <TextLink to={REAL_PATHS.quarantine}>격리 구역</TextLink>에 있는 자료는 보내지 않습니다.
        </Note>
      </Section>
    </Page>
  )
}

function ProviderCard({ provider, status }: { provider: LlmProviderStatus; status: LlmStatus }) {
  const save = useSaveLlmKey()
  const remove = useRemoveLlmKey()
  const settings = useLlmSettings()
  const test = useTestLlmKey()
  const [key, setKey] = useState('')
  const [editing, setEditing] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const busy = save.isPending || remove.isPending || settings.isPending || test.isPending
  const others = status.providers.filter((row) => row.id !== provider.id && row.hasKey)
  const active = status.active === provider.id
  const showInput = !provider.hasKey || editing
  const modelKey = provider.id === 'anthropic' ? 'anthropicModel' : 'openaiModel'
  const models = provider.models.some((row) => row.id === provider.model) ? provider.models : [...provider.models, { id: provider.model, label: provider.model }]

  const submit = () => {
    const value = key.trim()
    if (value === '') return
    save.mutate(
      { provider: provider.id, key: value },
      {
        onSuccess: () => {
          // 넣은 키는 화면에 남기지 않는다.
          setKey('')
          setEditing(false)
        },
      },
    )
  }

  return (
    <div className="space-y-2 rounded-md border bg-card p-3" data-testid="llm-provider" data-provider={provider.id}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">{provider.label}</h3>
        <span className="text-xs text-muted-foreground" data-testid="llm-key-state">
          {provider.hasKey ? `키 있음${provider.savedAt === null ? '' : ` · ${formatWhen(provider.savedAt)}에 넣음`}${active ? ' · 지금 쓰는 곳' : ''}` : '키 없음'}
        </span>
      </div>

      {showInput && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-label={`${provider.label} API 키`}
            placeholder={provider.id === 'anthropic' ? 'sk-ant-… 로 시작하는 키' : 'sk-… 로 시작하는 키'}
            value={key}
            onChange={(event) => setKey(event.target.value)}
            className="h-8 w-80 max-w-full rounded-md border bg-background px-2 text-sm"
          />
          <button type="submit" className={primary} disabled={busy || key.trim() === ''}>
            {provider.hasKey ? '새 키로 바꾸기' : '키 저장'}
          </button>
          {editing && (
            <button type="button" className={button} onClick={() => { setEditing(false); setKey('') }}>
              그만두기
            </button>
          )}
        </form>
      )}

      {provider.hasKey && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-sm">
              모델
              <select
                aria-label={`${provider.label} 모델`}
                value={provider.model}
                disabled={busy}
                onChange={(event) => settings.mutate({ [modelKey]: event.target.value === provider.defaultModel ? null : event.target.value })}
                className="h-8 rounded-md border bg-background px-2 text-sm"
              >
                {models.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
            </label>
            {!active && others.length > 0 && (
              <button type="button" className={button} disabled={busy} onClick={() => settings.mutate({ activeProvider: provider.id })}>
                이것을 쓰기
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={button} disabled={busy} onClick={() => test.mutate(provider.id)} title="자료 없이 짧은 글 하나만 보냅니다. 토큰을 조금 씁니다">
              {test.isPending ? '확인하는 중…' : '연결 확인'}
            </button>
            {!editing && (
              <button type="button" className={button} disabled={busy} onClick={() => setEditing(true)}>
                키 바꾸기
              </button>
            )}
            {confirmRemove ? (
              <>
                <span className="text-xs">이 PC에서 키를 지웁니다.</span>
                <button type="button" className={button} disabled={busy} onClick={() => remove.mutate(provider.id, { onSuccess: () => setConfirmRemove(false) })}>
                  지우기
                </button>
                <button type="button" className={button} onClick={() => setConfirmRemove(false)}>
                  그만두기
                </button>
              </>
            ) : (
              <button type="button" className={button} disabled={busy} onClick={() => setConfirmRemove(true)}>
                키 지우기
              </button>
            )}
          </div>
          {test.data !== undefined && (
            <p className="text-xs" role="status" data-testid="llm-test-result">
              {test.data.message}
              {test.data.ok && ` (토큰 ${formatCount(test.data.inputTokens + test.data.outputTokens)})`}
            </p>
          )}
        </>
      )}

      <Note>
        보내는 곳: {provider.host}
        {provider.note !== null && ` · ${provider.note}`}
      </Note>
      {save.isError && <ErrorNote error={save.error} />}
      {remove.isError && <ErrorNote error={remove.error} />}
      {settings.isError && <ErrorNote error={settings.error} />}
      {test.isError && <ErrorNote error={test.error} />}
    </div>
  )
}

function KindsSection({ status }: { status: LlmStatus }) {
  const revoke = useRevokeLlmConsent()
  return (
    <Section title="LLM으로 더 좋아지는 기능" testId="llm-kinds">
      <ul className="space-y-2 text-sm">
        {status.kinds.map((row) => (
          <li key={row.kind} className="space-y-0.5" data-testid="llm-kind" data-kind={row.kind}>
            <p>
              <span className="font-medium">{row.label}</span>{' '}
              <span className="text-xs text-muted-foreground">
                {status.connected ? '켜짐' : '꺼짐(연결 없음)'}
                {row.results > 0 && ` · 받아 둔 제안 ${formatCount(row.results)}건`}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">보내는 것: {row.sends}</p>
            {row.consentAt !== null && (
              <p className="text-xs">
                이 종류는 묻지 않고 보냅니다({formatWhen(row.consentAt)}에 정함).{' '}
                <button type="button" className="text-link underline underline-offset-3 hover:decoration-2 disabled:opacity-50" disabled={revoke.isPending} onClick={() => revoke.mutate(row.kind)}>
                  다시 묻게 하기
                </button>
              </p>
            )}
          </li>
        ))}
      </ul>
      <Note>보낼 때마다 먼저 묻습니다. '이 종류는 다시 묻지 않기'를 켠 종류만 묻지 않고 보냅니다. LLM이 낸 것은 제안이고, 받아들이는 것은 직접 고릅니다.</Note>
      {revoke.isError && <ErrorNote error={revoke.error} />}
    </Section>
  )
}
