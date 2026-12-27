import { formatCount } from '@/lib/format'
import { fixCodeOf, placeOf, type EmbedErrorCode, type EmbeddingState } from '../../api/embedding'
import { formatWhen } from '../../lib/text'

/** 상태 줄 곁에 두는 단추. 무엇을 하는지는 StatusSection 이 안다 */
export type StatusAction = 'pause' | 'resume' | 'retry' | 'sync' | 'recheck' | 'key' | 'model' | 'search' | 'sources'

export interface StatusLine {
  key: 'approval' | 'paused' | 'blocked' | 'uncounted' | 'running' | 'waiting' | 'fix' | 'left' | 'empty' | 'done'
  text: string
  /** fix: 사용자가 고쳐야 함 · done: 다 됨 */
  tone: 'plain' | 'fix' | 'done'
  actions: StatusAction[]
}

/** 남은 시간의 어림. 예: 40 → '1분 안에 끝납니다', 720 → '12분쯤 남았습니다' */
export function etaText(seconds: number): string {
  if (seconds < 60) return '1분 안에 끝납니다'
  const minutes = Math.round(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  const span = hours === 0 ? `${minutes}분` : rest === 0 ? `${hours}시간` : `${hours}시간 ${rest}분`
  return `${span}쯤 남았습니다`
}

/** 다시 해 볼 때. 오늘이면 '14:32에', 지났으면 '곧' */
export function retryText(at: string, now: Date = new Date()): string {
  const time = new Date(at)
  if (Number.isNaN(time.getTime()) || time.getTime() <= now.getTime()) return '곧'
  if (time.toDateString() !== now.toDateString()) return `${formatWhen(at, now)}에`
  return `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}에`
}

/** 저절로 다시 해 볼 때를 기다리는 까닭 */
function waitingWhy(code: EmbedErrorCode | null, place: string): string {
  if (code === 'unreachable') return `${place} 에 연결되지 않습니다.`
  if (code === 'slow') return `${place} 의 답이 늦습니다.`
  if (code === 'busy') return `${place} 에 요청이 몰려 있습니다.`
  if (code === 'model-missing') return `${place} 에서 모델을 찾지 못했습니다.`
  if (code === 'input' || code === 'bad-response') return `${place} 에서 이 모델로 계산하지 못했습니다.`
  return '계산이 잠깐 멈췄습니다.'
}

/** 지금 고른 곳을 쓸 수 없을 때. 승인을 기다리는 것은 따로 다룬다 */
function blockedLine(data: EmbeddingState): Pick<StatusLine, 'text' | 'actions'> {
  const place = placeOf(data)
  const retryAt = data.progress?.retryAt ?? null
  switch (data.blockedBy) {
    case 'ollama-down': {
      if (retryAt !== null && !data.paused) {
        return { text: `${place} 에 연결되지 않습니다. ${retryText(retryAt)} 다시 해 봅니다.`, actions: ['retry'] }
      }
      const left = data.progress !== null && data.progress.pendingDocs > 0 && !data.paused
      return { text: `${place} 에 연결되지 않습니다. ${data.provider === 'ollama' ? 'Ollama 를' : '서버를'} 켜면 ${left ? '이어서 계산합니다' : '다시 뜻으로 찾습니다'}.`, actions: ['recheck'] }
    }
    case 'no-key':
      return { text: 'API 키가 없습니다. 키를 넣으면 이어서 합니다.', actions: ['key'] }
    case 'no-model':
      return { text: '계산할 모델을 골라 주세요.', actions: ['model'] }
    case 'model-missing':
      return { text: `${place} 에 모델 ${data.model ?? ''} 이(가) 없습니다. 다시 받거나 다른 모델을 골라 주세요.`, actions: ['model', 'recheck'] }
    case 'cloud-model':
      return { text: `${data.model ?? '고른 모델'} 은(는) 글을 밖으로 내보내는 모델이라 쓰지 않습니다. 다른 모델을 골라 주세요.`, actions: ['model'] }
    default:
      return { text: '지금은 뜻으로 찾을 수 없습니다. 계산할 곳을 다시 골라 주세요.', actions: ['model'] }
  }
}

function fixLine(code: EmbedErrorCode, data: EmbeddingState): Pick<StatusLine, 'text' | 'actions'> {
  const place = placeOf(data)
  const byKey = data.provider === 'openai'
  switch (code) {
    case 'unauthorized':
      return byKey
        ? { text: 'API 키가 맞지 않습니다. 새 키를 넣으면 이어서 합니다.', actions: ['key'] }
        : { text: `${place} 에서 요청을 거절했습니다.`, actions: ['retry'] }
    case 'forbidden':
      return byKey
        ? { text: `${place} 에서 요청을 거절했습니다. 키의 권한과 쓸 수 있는 지역을 확인해 주세요.`, actions: ['retry', 'key'] }
        : { text: `${place} 에서 요청을 거절했습니다.`, actions: ['retry'] }
    case 'quota':
      return { text: `${place} 의 사용 한도를 다 썼습니다. 한도를 늘린 뒤 다시 해 보세요.`, actions: ['retry'] }
    case 'model-missing':
      return { text: `${place} 에 모델 ${data.model ?? ''} 이(가) 없습니다. 다른 모델을 골라 주세요.`, actions: ['model', 'retry'] }
    case 'cloud-model':
      return { text: `${data.model ?? '고른 모델'} 은(는) 글을 밖으로 내보내는 모델이라 쓰지 않습니다. 다른 모델을 골라 주세요.`, actions: ['model'] }
    default:
      // 만들어 둔 것이 있으면 같은 이름의 모델이 바뀐 것일 수 있다. 맨 아래의 '벡터 지우고 다시 만들기'가 함께 보인다
      return (data.progress?.embeddedDocs ?? 0) > 0
        ? { text: '이 모델로 이어서 계산할 수 없습니다. 모델이 바뀌었으면 벡터를 지우고 다시 만들어 주세요.', actions: ['model', 'retry'] }
        : { text: '이 모델로는 계산되지 않습니다. 다른 모델을 골라 주세요.', actions: ['model', 'retry'] }
  }
}

/** 켜져 있을 때의 상태 한 줄과 단추. 위에서부터 먼저 맞는 것을 쓴다 */
export function statusLine(data: EmbeddingState): StatusLine {
  const { progress } = data
  const place = placeOf(data)

  if (data.blockedBy === 'needs-approval') {
    return { key: 'approval', text: '무엇이 나가는지 보고 승인하면 계산을 시작합니다.', tone: 'fix', actions: [] }
  }
  if (data.paused) {
    if (!data.ready) {
      const blocked = blockedLine(data)
      return { key: 'paused', text: `잠시 멈췄습니다. ${blocked.text}`, tone: 'fix', actions: ['resume', ...blocked.actions] }
    }
    const usable = progress !== null && progress.embeddedDocs > 0 && data.switching === null
    return {
      key: 'paused',
      text: usable ? `잠시 멈췄습니다. 마친 ${formatCount(progress.embeddedDocs)}개는 뜻으로 찾을 수 있습니다.` : '잠시 멈췄습니다.',
      tone: 'plain',
      actions: ['resume'],
    }
  }
  if (!data.ready) return { key: 'blocked', tone: 'fix', ...blockedLine(data) }
  if (progress === null) {
    return { key: 'uncounted', text: '몇 개를 마쳤는지 세지 못했습니다. 찾기는 낱말로 됩니다.', tone: 'plain', actions: ['recheck'] }
  }

  const { targetDocs, embeddedDocs, pendingDocs, failedDocs } = progress
  const made = `글 ${formatCount(targetDocs)}개 가운데 ${formatCount(embeddedDocs)}개를 마쳤습니다.`
  if (progress.running) {
    const eta = progress.etaSeconds === null ? '' : ` ${etaText(progress.etaSeconds)}.`
    const text = pendingDocs === 0 ? `더 잘 찾도록 글을 다시 계산하는 중입니다.${eta} 그동안에도 찾을 수 있습니다.` : `${made}${eta} 이 창을 닫아도 됩니다.`
    return { key: 'running', text, tone: 'plain', actions: ['pause'] }
  }
  if (progress.retryAt !== null) {
    return {
      key: 'waiting',
      text: `${waitingWhy(data.lastError?.code ?? null, place)} ${retryText(progress.retryAt)} 다시 해 봅니다.`,
      tone: 'plain',
      actions: ['retry', 'pause'],
    }
  }
  const fix = fixCodeOf(data)
  if (fix !== null) return { key: 'fix', tone: 'fix', ...fixLine(fix, data) }
  if (targetDocs === 0) {
    return { key: 'empty', text: '뜻으로 찾을 글이 없습니다. 자료를 넣으면 저절로 계산합니다.', tone: 'plain', actions: ['sources'] }
  }
  if (pendingDocs > 0) return { key: 'left', text: made, tone: 'plain', actions: ['sync'] }
  if (embeddedDocs === 0) return { key: 'empty', text: '계산을 마쳤지만 뜻으로 찾을 수 있는 글이 없습니다.', tone: 'plain', actions: [] }
  return {
    key: 'done',
    text: failedDocs === 0 ? `글 ${formatCount(embeddedDocs)}개를 모두 뜻으로 찾을 수 있습니다.` : `글 ${formatCount(embeddedDocs)}개를 뜻으로 찾을 수 있습니다.`,
    tone: 'done',
    actions: ['search'],
  }
}

/** 모델을 바꾸는 중의 한 줄. 바꾸는 중이 아니면 null */
export function switchingText(data: EmbeddingState): string | null {
  const { switching, progress } = data
  if (switching === null) return null
  const count = progress === null ? '' : `(${formatCount(progress.embeddedDocs)}/${formatCount(progress.targetDocs)})`
  const eta = progress?.running === true && progress.etaSeconds !== null ? ` ${etaText(progress.etaSeconds)}.` : ''
  if (switching.fromModel === data.model) {
    const found = switching.searchingWith === 'old' ? '그동안에도 찾을 수 있습니다.' : '그동안 계산을 마친 글만 뜻으로 찾고, 나머지는 낱말로 찾습니다.'
    return `더 잘 찾도록 글을 다시 계산하는 중입니다${count}.${eta}${data.ready ? ` ${found}` : ''}`
  }
  const head = `${data.model ?? '새 모델'} 로 바꾸는 중입니다${count}.${eta}`
  if (switching.searchingWith === 'old') {
    return data.blockedBy === 'ollama-down' ? head : `${head} 다 될 때까지 앞의 모델(${switching.fromModel})로 찾습니다.`
  }
  return data.ready ? `${head} 그동안 계산을 마친 글만 뜻으로 찾고, 나머지는 낱말로 찾습니다.` : head
}

/** 되돌릴 앞의 모델. 이 PC의 Ollama 에 그대로 있을 때만 준다 */
export function backModel(data: EmbeddingState): string | null {
  if (data.switching === null || !data.switching.canGoBack) return null
  const from = data.switching.fromModel
  const found = data.ollama.models.find((model) => !model.cloud && (model.name === from || model.name === `${from}:latest`))
  return found === undefined ? null : from
}

/** 글이 어디로 가는지. 보내지 않고 막은 모델이면 null */
export function whereText(data: EmbeddingState): string | null {
  if (data.blockedBy === 'cloud-model') return null
  if (data.external) {
    const words = data.queryApproval === 'everywhere' ? '글과, 화면 · 내 Claude · 명령줄에서 찾는 말이' : data.queryApproval === 'screen' ? '글과 화면에서 찾는 말이' : '글과 찾는 말이'
    if (data.blockedBy === 'needs-approval') return `승인하면 ${words} ${data.destination ?? '밖'}(으)로 나갑니다. 지금은 보내지 않습니다`
    return `${words} ${data.destination ?? '밖'}(으)로 나갑니다`
  }
  if (data.relay) return '이 PC의 프로그램으로 보냅니다. 그 프로그램이 다시 밖으로 보내는지는 알 수 없습니다'
  return '글이 밖으로 나가지 않습니다'
}

/** 이미 만든 글을 다시 계산시킬 수 있는 때인가. 멈췄거나 고칠 것이 남았으면 눌러도 이어지지 않는다 */
export function canRedo(data: EmbeddingState): boolean {
  const { progress } = data
  return data.ready && !data.paused && progress !== null && !progress.running && progress.retryAt === null && fixCodeOf(data) === null
}

/** 벡터를 지우고 처음부터 다시 만들 수 있는 때인가. 모델이 바뀌어 멈춘 것은 이것으로 풀린다 */
export function canStartOver(data: EmbeddingState): boolean {
  return canRedo(data) || (data.ready && !data.paused && fixCodeOf(data) === 'model-unfit')
}

/** 다시 해 보면 밖으로 다시 나갈 수 있는 글의 수와 가는 곳 */
export function resendText(data: EmbeddingState): string {
  const count = (data.progress?.failedDocs ?? 0) + (data.progress?.skippedDocs ?? 0)
  return `누르면 빠진 글을 많게는 ${formatCount(count)}개까지 ${data.destination ?? '밖'}(으)로 다시 보냅니다.`
}
