# @ragdb/blobstore — 원본 보관소

받은 파일의 원본을 내용의 해시로 보관합니다. `@ragdb/core`의 `BlobStore` 포트를 구현하며, 파일만 다루고 장부는 모릅니다.

```ts
import { createBlobStore } from '@ragdb/blobstore'
const blobStore = createBlobStore({ home })   // home 은 core 의 DataHome
```

| 함수 | 하는 일 |
| --- | --- |
| `putFile`, `putBytes` | 원본을 넣습니다. 같은 내용이 있으면 `created: false` |
| `hashFile` | 복사하지 않고 해시만 계산합니다 |
| `has`, `pathOf` | 있는지, 어디에 있는지 |
| `openRead`, `readBytes` | 읽기. `readBytes`의 기본 상한은 64MB |

## 규칙

- 자리는 `blobs/<workspace_id>/sha256/ab/cd/<해시>`입니다. 한 번 넣은 파일은 고치지 않습니다.
- 임시 파일에 쓰고, 복사본의 해시를 다시 계산해 견준 뒤 이름을 바꿉니다. 파일이 잠겨 있으면 잠깐씩 쉬며 다시 시도합니다.
- `expectedSha256`과 복사본의 해시가 다르면 읽는 중에 바뀐 파일로 보고 `conflict`로 실패합니다.
- 실패는 예외가 아니라 `PortResult`로 돌려줍니다. 넣기의 실패에는 읽을 파일 쪽(`source`)인지 보관소 쪽(`store`)인지가 `detail.side`에 붙습니다.
- 작업 공간 ID와 해시의 모양이 틀리면 거절합니다. 보관소 밖의 경로를 가리키지 못하게 하기 위해서입니다.

점검: `npm run check:pkg -- blobstore`
