# @ragdb/jobs — 작업 대기열과 일꾼

장부의 `job` 표를 대기열로 쓰고, `worker_threads` 일꾼으로 비웁니다. `@ragdb/core`의 `JobQueue`, `JobRunner` 포트를 구현합니다.

```ts
import { createJobQueue, createJobRunner } from '@ragdb/jobs'

const queue = createJobQueue({ store, clock, ids })
const runner = createJobRunner({ queue, home, assembly: { modulePath: '<일꾼 조립 모듈의 절대 경로>' }, clock, workers: 2 })

await queue.enqueue(scope, [{ kind: 'scan_source', payload: { … }, batchId, dedupeKey }])
await runner.drain(scope, { batchId })   // 명령줄: 비워질 때까지
await runner.start(scope)                // 서버: 계속 돎
await runner.stop()
```

| 파일 | 하는 일 |
| --- | --- |
| `src/queue.ts` | 넣기, 집기, 결과 적기, 다시 시도, 막힘 풀기, 묶음 멈춤·취소, 진행 세기, 끝난 줄 정리 |
| `src/runner.ts` | 일꾼 띄우기, 제한 시간 지키기, 죽은 일꾼 다시 띄우기 |
| `src/worker-entry.ts` | 일꾼 스레드의 진입 파일. 자기 연결로 장부를 열고 조립 모듈에서 처리기를 얻습니다 |
| `src/tuning.ts` | 다시 시도 간격, 빌림 길이 같은 조절 값 |

## 줄 하나의 한살이

```
queued ──집음──▶ leased ──끝남──────────────▶ done
   ▲               ├─ 실패(다시 시도 가능) ──▶ queued
   │               ├─ 실패(한도 닿음) ───────▶ failed
   │               └─ 막힘 ──▶ blocked ──풀림──▶ queued
   └── 빌림 만료 ──┘
```

## 규칙

- 함수는 스레드를 넘지 못하므로 처리기 대신 조립 모듈의 경로를 넘깁니다. 서버의 것은 `apps/server/src/worker-assembly.ts`입니다.
- 시도 횟수는 집을 때 올립니다. 막힘으로 끝난 시도와 `stop`으로 끊은 시도는 세지 않습니다.
- 결과는 지금 그 줄을 빌린 일꾼만 적을 수 있습니다. 빌림을 잃은 일꾼의 결과는 버립니다.
- 이어서 넣을 작업(`next`)은 끝남과 같은 트랜잭션에서 넣습니다.
- 겹침 방지 키가 같은 줄은 하나만 둡니다. 실패하거나 취소된 줄이면 되살립니다. 정리된 뒤에는 같은 키로 다시 들어올 수 있으므로 처리기는 같은 입력에 같은 결과를 내야 합니다.
- 제한 시간을 넘긴 작업은 일꾼을 끝내고 실패로 적은 뒤 새 일꾼을 띄웁니다.
- 처리기나 능력이 없는 작업은 `blocked`로 옮기고, 그것을 가진 일꾼이 뜨면 풉니다.
- `failed`와 `blocked`는 사람이 봐야 하므로 정리(`prune`)에서 지우지 않습니다.

점검: `npm run check:pkg -- jobs`
