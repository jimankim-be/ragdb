# 이음: 디스크 정리

> 읽을 때: `guide/flow/disk-cleanup.md`를 읽으며 그 줄이 말하는 코드를 열 때

프로그램이 쓴 글입니다. 고치지 말고 service에서 npm run guide를 돌립니다.

| 줄 | 절 | 문서에 적힌 것 | 코드의 자리 | 확실함 | 까닭 |
|---|---|---|---|---|---|
| 11 | 시작되는 곳 | `GET /api/v1/disk` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 이 주소를 등록한 파일 |
| 12 | 시작되는 곳 | `POST /api/v1/disk/scans` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 이 주소를 등록한 파일 |
| 13 | 시작되는 곳 | `GET /api/v1/disk/findings` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 이 주소를 등록한 파일 |
| 13 | 시작되는 곳 | `GET /api/v1/disk/code` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 이 주소를 등록한 파일 |
| 13 | 시작되는 곳 | `GET /api/v1/disk/dups` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 이 주소를 등록한 파일 |
| 13 | 시작되는 곳 | `GET /api/v1/disk/sizes` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 이 주소를 등록한 파일 |
| 14 | 시작되는 곳 | `POST /api/v1/disk/dismissals` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 이 주소를 등록한 파일 |
| 15 | 시작되는 곳 | `POST /api/v1/disk/cleanup/setting` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 이 주소를 등록한 파일 |
| 16 | 시작되는 곳 | `POST /api/v1/disk/cleanup/plans` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 이 주소를 등록한 파일 |
| 17 | 시작되는 곳 | `POST /api/v1/disk/cleanup/runs` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 이 주소를 등록한 파일 |
| 19 | 시작되는 곳 | `service/apps/server/src/routes/v1/disk.ts` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 경로가 있음 |
| 23 | 찾기 | `service/apps/server/src/disk/service.ts` | `service/apps/server/src/disk/service.ts` | 확실 | 경로가 있음 |
| 23 | 찾기 | `createDiskService` | `service/apps/server/src/disk/service.ts` | 확실 | 정의가 한 곳 |
| 23 | 찾기 | `service/packages/ingest/src/disk` | `service/packages/ingest/src/disk/` | 확실 | 폴더가 있음 |
| 25 | 찾기 | `drives.ts` | `service/packages/ingest/src/disk/drives.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 26 | 찾기 | `walk.ts` | `service/packages/ingest/src/disk/walk.ts`, `service/packages/ingest/src/survey/walk.ts` | 아마 | 이름이 같은 파일이 여러 곳 |
| 26 | 찾기 | `walkDrive` | `service/packages/ingest/src/disk/walk.ts` | 확실 | 정의가 한 곳 |
| 27 | 찾기 | `rules.ts` | `service/apps/server/src/projects/sections/rules.ts`, `service/packages/ingest/src/disk/rules.ts`, `service/packages/store/src/rules.ts` | 아마 | 이름이 같은 파일이 여러 곳 |
| 28 | 찾기 | `measure.ts` | `service/packages/ingest/src/disk/measure.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 29 | 찾기 | `same.ts` | `service/packages/ingest/src/disk/same.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 29 | 찾기 | `findSameFiles` | `service/packages/ingest/src/disk/same.ts` | 확실 | 정의가 한 곳 |
| 30 | 찾기 | `disk_scan` | `service/packages/store/src/schema-disk.ts` | 확실 | 표의 형식이 있는 파일 |
| 30 | 찾기 | `disk_finding` | `service/packages/store/src/schema-disk.ts` | 확실 | 표의 형식이 있는 파일 |
| 30 | 찾기 | `disk_size_row` | `service/packages/store/src/schema-disk.ts` | 확실 | 표의 형식이 있는 파일 |
| 32 | 찾기 | `neverReason` | `service/packages/ingest/src/disk/rules.ts` | 확실 | 정의가 한 곳 |
| 38 | 찾기 | `areaOf` | `service/packages/ingest/src/disk/rules.ts` | 확실 | 정의가 한 곳 |
| 39 | 찾기 | `areaOf` | `service/packages/ingest/src/disk/rules.ts` | 확실 | 정의가 한 곳 |
| 43 | 찾기 | `whySentence` | `service/packages/ingest/src/disk/rules.ts` | 확실 | 정의가 한 곳 |
| 47 | 비우기 | `service/apps/server/src/disk/cleanup.ts` | `service/apps/server/src/disk/cleanup.ts` | 확실 | 경로가 있음 |
| 47 | 비우기 | `createDiskCleanup` | `service/apps/server/src/disk/cleanup.ts` | 확실 | 정의가 한 곳 |
| 51 | 지우는 길은 둘 | `wayOf` | `service/apps/server/src/disk/cleanup.ts` | 확실 | 정의가 한 곳 |
| 55 | 지우는 길은 둘 | `DISK_PURGE_DIR_NAMES` | `service/packages/contract/src/v1/disk.ts`, `web/src/real/api/disk.ts` | 아마 | 정의가 여러 곳 |
| 55 | 지우는 길은 둘 | `service/packages/ingest/src/disk/purge.ts` | `service/packages/ingest/src/disk/purge.ts` | 확실 | 경로가 있음 |
| 56 | 지우는 길은 둘 | `service/packages/ingest/src/disk/recycle.ts` | `service/packages/ingest/src/disk/recycle.ts` | 확실 | 경로가 있음 |
| 65 | 걸음 | `disk_cleanup_item` | `service/packages/store/src/schema-disk.ts` | 확실 | 표의 형식이 있는 파일 |
| 74 | 적히는 표 | `disk_cleanup_setting` | `service/packages/store/src/schema-disk.ts` | 확실 | 표의 형식이 있는 파일 |
| 75 | 적히는 표 | `disk_cleanup_run` | `service/packages/store/src/schema-disk.ts` | 확실 | 표의 형식이 있는 파일 |
| 76 | 적히는 표 | `disk_cleanup_item` | `service/packages/store/src/schema-disk.ts` | 확실 | 표의 형식이 있는 파일 |
| 77 | 적히는 표 | `disk_dismiss` | `service/packages/store/src/schema-disk.ts` | 확실 | 표의 형식이 있는 파일 |
| 81 | 실패하면 | `reasonText` | `service/apps/server/src/disk/cleanup.ts` | 확실 | 정의가 한 곳 |
| 90 | 울타리 | `fenceOf` | `service/packages/ingest/src/disk/cleanup-check.ts` | 확실 | 정의가 한 곳 |
| 90 | 울타리 | `insideFence` | `service/packages/ingest/src/disk/cleanup-check.ts` | 확실 | 정의가 한 곳 |
| 92 | 울타리 | `guide/flow/development.md` | `guide/flow/development.md` | 확실 | 경로가 있음 |
| 96 | 고칠 때 함께 볼 곳 | `service/scripts/rules.test.ts` | `service/scripts/rules.test.ts` | 확실 | 경로가 있음 |
| 96 | 고칠 때 함께 볼 곳 | `service/packages/ingest/src/disk` | `service/packages/ingest/src/disk/` | 확실 | 폴더가 있음 |
| 96 | 고칠 때 함께 볼 곳 | `service/apps/server/src/disk` | `service/apps/server/src/disk/` | 확실 | 폴더가 있음 |
| 96 | 고칠 때 함께 볼 곳 | `service/apps/server/src/routes/v1/disk.ts` | `service/apps/server/src/routes/v1/disk.ts` | 확실 | 경로가 있음 |
| 98 | 고칠 때 함께 볼 곳 | `purge.ts` | `service/packages/ingest/src/disk/purge.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 99 | 고칠 때 함께 볼 곳 | `recycle.ts` | `service/packages/ingest/src/disk/recycle.ts` | 확실 | 이름이 같은 파일이 한 곳 |
| 105 | 고칠 때 함께 볼 곳 | `service/packages/contract/src/v1/disk.ts` | `service/packages/contract/src/v1/disk.ts` | 확실 | 경로가 있음 |
| 105 | 고칠 때 함께 볼 곳 | `DISK_RULES` | `service/packages/contract/src/v1/disk.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 105 | 고칠 때 함께 볼 곳 | `DISK_RULE_INFO` | `service/packages/contract/src/v1/disk.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |
| 105 | 고칠 때 함께 볼 곳 | `service/packages/ingest/src/disk/rules.test.ts` | `service/packages/ingest/src/disk/rules.test.ts` | 확실 | 경로가 있음 |
| 106 | 고칠 때 함께 볼 곳 | `judgeWalkFile` | `service/packages/ingest/src/disk/rules.ts` | 확실 | 정의가 한 곳 |
| 106 | 고칠 때 함께 볼 곳 | `judgeRepoDirs` | `service/packages/ingest/src/disk/rules.ts` | 확실 | 정의가 한 곳 |
| 107 | 고칠 때 함께 볼 곳 | `service/packages/testkit/src/disk-fixture.ts` | `service/packages/testkit/src/disk-fixture.ts` | 확실 | 경로가 있음 |
| 107 | 고칠 때 함께 볼 곳 | `service/packages/testkit/src/fake-recycle.ts` | `service/packages/testkit/src/fake-recycle.ts` | 확실 | 경로가 있음 |
| 108 | 고칠 때 함께 볼 곳 | `service/apps/server/src/disk/cleanup.test.ts` | `service/apps/server/src/disk/cleanup.test.ts` | 확실 | 경로가 있음 |
| 108 | 고칠 때 함께 볼 곳 | `service/packages/ingest/src/disk/purge.test.ts` | `service/packages/ingest/src/disk/purge.test.ts` | 확실 | 경로가 있음 |
| 108 | 고칠 때 함께 볼 곳 | `service/e2e/disk-cleanup.e2e.test.ts` | `service/e2e/disk-cleanup.e2e.test.ts` | 확실 | 경로가 있음 |
