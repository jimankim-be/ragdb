import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { isMoving, useReceiveSource, usePreview, useRealSource, useServerStatus } from '../api/hooks'
import type { PreviewSourceResponse, ReceiveSourceBody, StorageChoice } from '../api/v1'
import { BIG_RECEIVE_BYTES, BIG_RECEIVE_COUNT } from '../constants'
import { sizeText } from '../lib/text'
import { ErrorNote, Loading, Note, Page, Section, TextLink, Warning } from '../parts'
import { batchPath } from '../screens'
import { ReceiveInto } from './survey/ReceiveInto'

type StoragePick = 'default' | StorageChoice

function scanModeText(mode: string): string {
  if (mode === 'walk') return '폴더를 하나씩 걸어서 훑었습니다.'
  if (mode === 'git') return 'git 이 아는 파일 목록으로 훑었습니다(.gitignore 에 걸린 파일은 빠집니다).'
  return '폴더 걷기와 git 목록을 함께 썼습니다.'
}

/** 미리 보기와 받기 — 서버가 훑어 본 숫자를 보이고, 받기를 시작한다 */
export function Preview() {
  const { sourceId = '' } = useParams()
  const [params] = useSearchParams()
  const scope = params.get('scope') ?? undefined
  const again = params.get('again') === '1'
  const navigate = useNavigate()

  const [pick, setPick] = useState<StoragePick>('default')
  const [rehash, setRehash] = useState(false)
  const storage = pick === 'default' ? undefined : pick

  const source = useRealSource(sourceId)
  const preview = usePreview(sourceId, { scope, storage })
  const status = useServerStatus()
  const receive = useReceiveSource(sourceId)

  const mine = (status.data?.batches ?? []).filter((batch) => batch.sourceId === sourceId)
  const moving = mine.find(isMoving)
  const stopped = mine.filter((batch) => !isMoving(batch))

  const scanning = preview.isFetching
  const locked = scanning || receive.isPending || moving !== undefined

  // 보내는 중인지를 그 자리에서(동기로) 막는 깃발. receive.isPending 은 화면이 다시 그려진 뒤에야 단추를 잠그므로,
  // 같은 순간에 두 번 눌리면 요청이 두 번 나간다(둘째는 서버가 409 로 막고, 화면은 그 오류만 보이게 된다).
  const sending = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const start = () => {
    if (sending.current) return
    sending.current = true
    const body: ReceiveSourceBody = {}
    if (storage !== undefined) body.storage = storage
    if (scope !== undefined) body.scope = scope
    if (rehash) body.rehash = true
    // 묶음 화면으로 가는 일은 이 요청의 답에 묶는다(mutate 의 호출별 onSuccess 는 마지막 호출의 것만 불린다).
    void receive
      .mutateAsync(body)
      .then(
        (made) => {
          // 훑는 동안 다른 화면으로 나갔으면 끌고 가지 않는다.
          if (alive.current) void navigate(batchPath(made.batchId))
        },
        () => undefined, // 실패는 receive.error 로 화면에 보인다
      )
      .finally(() => {
        sending.current = false
      })
  }

  const defaultStorage = source.data?.source.storage
  // 한 번이라도 받은 적이 있는 수집 경로인가(받을 대상에 이미 받은 것이 섞여 있다)
  const receivedBefore = (source.data?.source.lastReceivedAt ?? null) !== null

  return (
    <Page title="미리 보기와 받기" testId="real-preview">
      {again && (
        <p className="rounded-lg border bg-card px-3 py-2 text-sm" data-testid="preview-again">
          이미 등록된 수집 경로입니다. 다시 받으면 이 수집 경로 전체(안의 저장소 모두)를 훑어 바뀐 것만 새로 받습니다.
        </p>
      )}

      <Section title="넣을 위치" testId="preview-source">
        {source.isPending ? (
          <Loading />
        ) : source.isError ? (
          <ErrorNote error={source.error} place="scan" />
        ) : (
          <>
            <p className="text-sm font-medium">{source.data.source.name}</p>
            <p className="text-xs break-all text-muted-foreground">{source.data.source.location}</p>
          </>
        )}
        {scope !== undefined && <p className="text-sm break-all">이 파일만: {scope}</p>}
        <Note>
          이 위치는 수집 경로 목록에 등록됐습니다. 받지 않고 나가도 목록에 '아직 받지 않음'으로 남습니다. 목록에서
          빼려면 '수집 경로' 화면에서 떼면 됩니다.
        </Note>
      </Section>

      <Section title="보관 방식" testId="preview-storage">
        <fieldset className="space-y-2" disabled={scanning || receive.isPending}>
          <legend className="sr-only">보관 방식</legend>
          <StorageOption
            value="default"
            pick={pick}
            onPick={setPick}
            label="기본값대로(추천)"
            text={
              defaultStorage === 'referenced'
                ? '위치만 기억합니다(git 저장소와 동기화 폴더의 기본값).'
                : defaultStorage === 'copied'
                  ? '보통 파일은 복사해서 보관합니다. 이 안에서 찾은 git 저장소의 파일은 위치만 기억합니다.'
                  : '수집 경로의 기본 방식을 따릅니다.'
            }
          />
          <StorageOption
            value="copy"
            pick={pick}
            onPick={setPick}
            label="모두 복사해서 보관"
            text="원본을 보관소에 한 벌 복사합니다. 원래 파일을 옮기거나 지워도 남습니다. 저장소가 많으면 용량이 크게 늘 수 있습니다."
          />
          <StorageOption
            value="reference"
            pick={pick}
            onPick={setPick}
            label="모두 위치만 기억"
            text="복사하지 않고 어디에 있는지만 적어 둡니다. 용량이 거의 늘지 않습니다. 원래 파일을 옮기거나 지우면 원본을 다시 읽을 수 없습니다(이미 읽어 낸 글은 남습니다)."
          />
        </fieldset>
        <Note>어느 방식이든 200MB 가 넘는 파일은 위치만 기억합니다. 읽어 낸 글은 항상 보관합니다.</Note>
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">자세히</summary>
          <label className="mt-2 flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={rehash}
              disabled={receive.isPending}
              onChange={(event) => setRehash(event.target.checked)}
            />
            내용을 처음부터 다시 비교하기(느림)
          </label>
          <Note>보통은 크기와 고친 시각이 같으면 바뀌지 않은 것으로 봅니다.</Note>
        </details>
      </Section>

      <Section title="훑어 본 결과" testId="preview-result">
        {scanning ? (
          <p className="text-sm" role="status" data-testid="preview-scanning">
            훑는 중입니다. 파일이 많으면 몇 초에서 몇십 초까지 걸릴 수 있습니다. 도중에 멈출 수 없습니다.
          </p>
        ) : preview.isError ? (
          <ErrorNote error={preview.error} place="scan" />
        ) : preview.data !== undefined ? (
          <PreviewNumbers data={preview.data} receivedBefore={receivedBefore} />
        ) : null}
        <Button type="button" variant="outline" size="sm" disabled={scanning} onClick={() => void preview.refetch()}>
          다시 훑기
        </Button>
        <Note>이 화면을 열거나 새로 고칠 때마다 서버가 처음부터 다시 훑습니다.</Note>
      </Section>

      {preview.data !== undefined &&
        !scanning &&
        (preview.data.receive.count >= BIG_RECEIVE_COUNT || preview.data.extraBytes >= BIG_RECEIVE_BYTES) && (
          <Warning testId="preview-big">
            많은 양입니다: 받을 대상 {formatCount(preview.data.receive.count)}개, 보관소가{' '}
            {sizeText(preview.data.extraBytes)} 늘어납니다. 받는 도중에는 멈출 수 없습니다. 끝난 뒤에 묶음을 되돌릴 수 있습니다.
          </Warning>
        )}

      {receive.isError && <ErrorNote error={receive.error} place="scan" />}

      {moving !== undefined && (
        <p className="text-sm" data-testid="preview-moving">
          지금 받는 중입니다(묶음 #{moving.batchNo}) — <TextLink to={batchPath(moving.batchId)}>진행 보기</TextLink>
        </p>
      )}
      {stopped.map((batch) => (
        <p key={batch.batchId} className="text-sm" data-testid="preview-stopped">
          앞의 묶음 #{batch.batchNo} 이 끝나지 않고 멈춰 있습니다 — <TextLink to={batchPath(batch.batchId)}>보기</TextLink>
        </p>
      ))}

      <ReceiveInto />
      <div className="space-y-1">
        <Button type="button" disabled={locked || preview.isError || preview.data === undefined} onClick={start}>
          {receive.isPending ? '훑는 중…' : '받기 시작'}
        </Button>
        <Note>받기를 누르면 서버가 한 번 더 훑은 뒤에 받기 시작합니다. 훑기가 끝나야 다음 화면으로 넘어갑니다.</Note>
      </div>
    </Page>
  )
}

function StorageOption({
  value,
  pick,
  onPick,
  label,
  text,
}: {
  value: StoragePick
  pick: StoragePick
  onPick: (value: StoragePick) => void
  label: string
  text: string
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="radio"
        name="storage"
        value={value}
        checked={pick === value}
        onChange={() => onPick(value)}
        className="mt-1"
      />
      <span>
        <span className="font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{text}</span>
      </span>
    </label>
  )
}

function PreviewNumbers({ data, receivedBefore }: { data: PreviewSourceResponse; receivedBefore: boolean }) {
  return (
    <div className="space-y-2 text-sm">
      <p className="text-xs text-muted-foreground">{scanModeText(data.scanMode)}</p>
      {data.repos >= 1 && <p>git 저장소 {formatCount(data.repos)}개를 찾았습니다.</p>}
      <p data-testid="preview-total">
        그 자리에 있는 것 {formatCount(data.total.count)}개({sizeText(data.total.bytes)}) → 받을 대상{' '}
        <strong>{formatCount(data.receive.count)}</strong>개({sizeText(data.receive.bytes)})
      </p>
      {data.receive.count === 0 ? (
        <p data-testid="preview-nothing">받을 대상이 없습니다(모두 빼는 것에 들었거나 빈 자리입니다).</p>
      ) : receivedBefore ? (
        <p data-testid="preview-includes-had">
          받을 대상에는 이미 받은 것도 들어 있습니다. 이 가운데 바뀐 것만 새로 받습니다. 몇 개가 새것인지는 받아 봐야
          압니다(영수증의 '이미 있던 것'에 나옵니다).
        </p>
      ) : null}
      <div>
        <p className="font-medium">빼는 것</p>
        {data.skipped.length === 0 ? (
          <Note>빼는 것이 없습니다.</Note>
        ) : (
          <ul className="list-disc pl-5" data-testid="preview-skipped">
            {data.skipped.map((line) => (
              <li key={line.key}>
                {line.label} · {formatCount(line.count)}개{line.bytes === null ? '' : ` · ${sizeText(line.bytes)}`}
              </li>
            ))}
          </ul>
        )}
        <Note>의존성 폴더, 빌드 결과, 비밀 값 파일, 임시 파일, 0바이트 파일 등은 기본 규칙으로 뺍니다.</Note>
      </div>
      <p data-testid="preview-extra">받으면 보관소가 늘어나는 용량: {sizeText(data.extraBytes)}</p>
    </div>
  )
}
