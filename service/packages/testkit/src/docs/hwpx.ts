/**
 * 작은 HWPX 만들기(시험 자료용). HWPX 는 zip + XML 입니다(OWPML).
 * 들어가는 것: mimetype(압축 없이 첫 항목), version.xml, Contents/content.hpf · header.xml · section0.xml,
 * META-INF/container.xml · manifest.xml, Preview/PrvText.txt.
 *
 * 본문은 Contents/section0.xml 의 <hp:p><hp:run><hp:t>글</hp:t></hp:run></hp:p> 에 있습니다.
 * 한컴오피스로 열어 확인한 파일이 아닙니다(이 PC 에 한컴오피스가 없습니다). 구조는 공개된 OWPML 을 따랐습니다.
 */
import { XML_HEAD, xmlEscape, zipDeterministic } from '../zip.ts'

export type HwpxBlock = { type: 'paragraph'; text: string } | { type: 'table'; rows: string[][] }

const NS =
  'xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" ' +
  'xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" ' +
  'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf/"'

function paragraph(id: number, text: string): string {
  return `<hp:p id="${id}" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0"><hp:t>${xmlEscape(text)}</hp:t></hp:run></hp:p>`
}

export function buildHwpx(blocks: readonly HwpxBlock[], options: { title?: string } = {}): Uint8Array {
  let nextId = 1
  const body = blocks
    .map((block) => {
      if (block.type === 'paragraph') return paragraph(nextId++, block.text)
      const rowCount = block.rows.length
      const colCount = Math.max(...block.rows.map((row) => row.length))
      const rows = block.rows
        .map(
          (row, r) =>
            `<hp:tr>${row
              .map(
                (cell, c) =>
                  `<hp:tc name="" header="0" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="1"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER">${paragraph(nextId++, cell)}</hp:subList><hp:cellAddr colAddr="${c}" rowAddr="${r}"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="12000" height="1000"/></hp:tc>`,
              )
              .join('')}</hp:tr>`,
        )
        .join('')
      return `<hp:p id="${nextId++}" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0"><hp:tbl id="${nextId++}" rowCnt="${rowCount}" colCnt="${colCount}" cellSpacing="0" borderFillIDRef="1">${rows}</hp:tbl></hp:run></hp:p>`
    })
    .join('')
  const plain = blocks.map((block) => (block.type === 'paragraph' ? block.text : block.rows.map((row) => row.join('\t')).join('\n'))).join('\n')
  const title = xmlEscape(options.title ?? '')

  return zipDeterministic([
    { name: 'mimetype', data: 'application/hwp+zip', store: true },
    { name: 'version.xml', data: `${XML_HEAD}<hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="1" os="1" xmlVersion="1.4" application="ragdb fixture" appVersion="1"/>` },
    {
      name: 'META-INF/container.xml',
      data: `${XML_HEAD}<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/><ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/></ocf:rootfiles></ocf:container>`,
    },
    {
      name: 'META-INF/manifest.xml',
      data: `${XML_HEAD}<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>`,
    },
    {
      name: 'Contents/content.hpf',
      data:
        `${XML_HEAD}<opf:package ${NS} version="" unique-identifier="" id=""><opf:metadata><opf:title>${title}</opf:title><opf:language>ko</opf:language>` +
        '<opf:meta name="creator" content="text">도서관 시험 자료</opf:meta><opf:meta name="CreatedDate" content="text">2026-01-05T00:00:00Z</opf:meta></opf:metadata>' +
        '<opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/><opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/></opf:manifest>' +
        '<opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0" linear="yes"/></opf:spine></opf:package>',
    },
    {
      name: 'Contents/header.xml',
      data:
        `${XML_HEAD}<hh:head ${NS} version="1.4" secCnt="1"><hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/>` +
        '<hh:refList><hh:fontfaces itemCnt="1"><hh:fontface lang="HANGUL" fontCnt="1"><hh:font id="0" face="함초롬바탕" type="TTF" isEmbedded="0"/></hh:fontface></hh:fontfaces>' +
        '<hh:charProperties itemCnt="1"><hh:charPr id="0" height="1000" textColor="#000000" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1"/></hh:charProperties>' +
        '<hh:paraProperties itemCnt="1"><hh:paraPr id="0" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="1" suppressLineNumbers="0" checked="0"/></hh:paraProperties>' +
        '<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles></hh:refList></hh:head>',
    },
    { name: 'Contents/section0.xml', data: `${XML_HEAD}<hs:sec ${NS}>${body}</hs:sec>` },
    { name: 'Preview/PrvText.txt', data: plain },
  ])
}
