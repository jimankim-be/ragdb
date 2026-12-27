# @ragdb/extract — 형식별 글 뽑기

원본 하나를 읽어 글을 뽑고, 데이터 폴더의 `derived/`에 `.md`로, 장부의 `derivation`에 한 줄로 남깁니다. `@ragdb/core`의 `Extractor` 포트를 구현합니다. 읽는 동안 네트워크를 쓰지 않고 다른 프로그램을 띄우지 않습니다.

```ts
import { createExtractor } from '@ragdb/extract'

const extractor = createExtractor({ store, blobStore, home, clock, ids })
extractor.list()                                   // 등록된 처리기
await extractor.extractBlob(scope, { sha256, fileName, sizeBytes, absPath? })
await extractor.readText(scope, sha256)            // 읽어 낸 글
```

## 읽는 형식

| 형식 | 읽는 것 |
| --- | --- |
| 글, 마크다운, 소스 코드, CSV, JSON, YAML | 글자 그대로. UTF-8, UTF-16, CP949 |
| DOCX | 제목, 문단, 목록, 표 |
| PDF | 쪽마다의 글 |
| HWPX, HWP 5.x | 문단과 표 안의 글 |
| XLSX | 시트마다의 표. 수식은 저장된 결과 |
| PPTX | 슬라이드의 제목, 글, 표, 메모 |
| HTML | 보이는 글 |
| EML, MBOX | 메일의 머리글과 본문 |
| 바로가기(`.url`, `.webloc`, `.gdoc` 등) | 가리키는 주소 |
| ZIP | 안의 파일 목록. 파일을 꺼내는 일은 `apps/server/src/archive-step.ts`가 합니다 |
| 그림, 소리, 영상, 실행 파일 | 파일 정보만 |

읽지 못하면 이유를 `password`, `corrupt`, `unsupported`, `too-large` 가운데 하나로 적습니다. 옛 오피스 형식(doc, xls, ppt)과 7z, rar, tar는 `unsupported`입니다.

## 규칙

- 형식은 파일의 내용을 먼저 보고, 알 수 없을 때 확장자를 봅니다.
- 같은 원본을 같은 처리기, 같은 판, 같은 설정으로는 한 번만 읽습니다. 실패도 마찬가지입니다. 처리기의 판이나 상한을 바꾸면 다시 읽습니다.
- `unpdf`나 `mammoth`의 판을 올리면 `PDF_ENGINE`, `DOCX_ENGINE` 상수를 같이 고칩니다. 시험이 설치된 판과 견줍니다.
- 글은 NFC로 맞추고 줄 끝을 `\n`으로 통일합니다.
- 글자 집합은 BOM, UTF-8, CP949 순으로 봅니다. CP949는 `src/encoding.ts`가 직접 풉니다. Node의 `euc-kr` 해석기가 확장 영역을 다르게 읽기 때문입니다.
- zip 형식은 항목 수, 항목 크기, 풀린 합계에 상한을 두고 크기와 CRC를 확인합니다. 상한의 기본값은 `src/limits.ts`에 있습니다.
- 문서가 정의한 XML 엔티티는 받지 않습니다.
- 압축 파일은 디스크에 풀지 않고 메모리에서 꺼냅니다. `..`이나 절대 경로가 든 이름은 꺼내지 않습니다.
- 받은 뒤에 원본이 바뀌거나 사라졌으면 읽지 않고 `unrecoverable`로 적습니다. 원본이 돌아오면 다시 읽습니다.

## 처리기를 더할 때

`src/processors`에 처리기를 만들고 `src/registry.ts`에 등록합니다. 형식 판별은 `src/detect.ts`에 있습니다. 시험은 `src/test-harness.ts`의 도우미를 씁니다.

점검: `npm run check:pkg -- extract`
