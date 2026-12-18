// 장부: 재고가 바뀐 까닭을 적은 기록.csv와 직접 센 실재고를 적은 실재고.csv. 적기 전에 지금 판을 지난판에 복사한다.
import fs from 'node:fs';
import path from 'node:path';
import { clean, toInt } from './stockfile.mjs';
import { csvLine, parseCsv } from './csv.mjs';
import { localDate, writeFileSafe } from './env.mjs';
import { Say } from './http.mjs';
import { findName, inShop } from './shop.mjs';

/* 엑셀이 날짜를 2026/3/2처럼 바꿔 놓아도 읽는다. 못 읽으면 null */
function readDate(text) {
  const d = /^(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})/.exec(text);
  return d ? `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}` : null;
}
/* 금액 칸: '12,000', '12,000원'. 비었으면 null, 숫자가 아니면 NaN */
export function readWon(text) {
  const t = clean(text ?? '').replace(/원$/, '').trim();
  if (!t) return null;
  const n = toInt(t);
  return n === null || n < 0 ? NaN : n;
}

// 품목은 몰아이디와 품목코드로 알아본다. 상품명과 품목명은 사람이 읽으라고 같이 적는다.
// keep(row): 셈에 넣을 수 있게 고친 줄, 어느 품목인지 알 수 없으면 null
const dated = (row) => {
  row.수량 = toInt(row.수량);
  row.날짜 = readDate(row.날짜);
  return row.날짜 && row.수량 !== null && row.품목코드 && row.몰아이디 ? row : null;
};
// 예전에 '모름'으로 적은 줄은 읽을 때 '미확인'과 같은 종류로 본다. 새로 적는 것은 '미확인'
export const kindOf = (kind) => (kind === '모름' ? '미확인' : kind);
const kindNow = (row) => { row.종류 = kindOf(row.종류); return dated(row); };
export const BOOK = { name: '기록', columns: ['날짜', '상품코드', '상품명', '품목명', '종류', '수량', '메모', '품목코드', '몰아이디'], keep: kindNow };
export const COUNT = { name: '실재고', columns: ['날짜', '상품코드', '상품명', '품목명', '수량', '품목코드', '몰아이디'], keep: dated };
/* 상품마다 판매가·원가·분류. 주인이 채팅으로 알려 준 것을 적는다. 줄마다 알려 준 칸만 차 있고, 같은 상품은 뒤에 적은 것이 이긴다 */
export const GOODS = {
  name: '상품정보', columns: ['날짜', '상품코드', '상품명', '판매가', '원가', '분류', '몰아이디'],
  keep(row) {
    row.날짜 = readDate(row.날짜) ?? '';
    for (const k of ['판매가', '원가']) row[k] = readWon(row[k]);
    if (Number.isNaN(row.판매가)) row.판매가 = null; // 엑셀에서 손으로 잘못 적은 칸은 모르는 것으로 둔다
    if (Number.isNaN(row.원가)) row.원가 = null;
    return row.상품코드 && row.몰아이디 ? row : null;
  },
};
const CODES = ['품목코드', '몰아이디'];
/* 종류마다 재고를 늘리는지(+1) 줄이는지(-1). 0은 그때그때 다르다 */
export const KINDS = { 리오더: 1, 반품: 1, '지인 판매': -1, 씨딩: -1, 불량: -1, '반품(판매 불가)': -1, 기타: 0, 미확인: 0 };

const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES', 'ETXTBSY']);
const busy = (e, name) => (BUSY.has(e.code) ? new Say(`${name} 파일이 다른 곳에서 열려 있어요. 엑셀을 닫고 다시 해 주세요.`, 409) : e);

/* 엑셀이 다른 방식으로 저장해도 읽는다 */
function readText(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('euc-kr').decode(buf); }
}

/* 줄마다 { cells: 원래 칸, 날짜, 상품코드, … }. 어느 품목인지 알 수 없는 줄은 건너뛰고 skipped로 센다 */
function readTable(shop, kind) {
  const file = inShop(shop, '장부', `${kind.name}.csv`);
  const text = readText(file);
  if (text === null) return { file, text: null, rows: [], skipped: 0 };
  const lines = parseCsv(text).filter(({ cells }) => cells.some((c) => c.trim()));
  const header = (lines[0]?.cells ?? []).map((c) => clean(c));
  const rows = [];
  let skipped = 0;
  for (const { cells } of lines.slice(1)) {
    const row = { cells };
    for (const c of kind.columns) row[c] = header.includes(c) ? clean(cells[header.indexOf(c)] ?? '') : '';
    if (kind.keep(row)) rows.push(row); else skipped++;
  }
  return { file, text, rows, skipped };
}
/* 그 쇼핑몰의 줄들과, 셈에 넣지 못한 줄 수 */
const ofMall = (shop, kind, mall) => { const t = readTable(shop, kind); return { rows: t.rows.filter((r) => r.몰아이디 === mall), skipped: t.skipped }; };
export const readBook = (shop, mall) => ofMall(shop, BOOK, mall);
export const readCounts = (shop, mall) => ofMall(shop, COUNT, mall);
export const readGoodsBook = (shop, mall) => ofMall(shop, GOODS, mall);

/* 지금 판을 지난판에 복사하고, 복사본이 생긴 것을 본 뒤에 돌아온다 */
export function backup(shop, file, name, ext = '.csv') {
  const dir = inShop(shop, '장부', '지난판');
  fs.mkdirSync(dir, { recursive: true });
  const day = localDate();
  for (let i = 1; i < 10000; i++) {
    const copy = `${name}_${day}_${i}${ext}`;
    if (findName(dir, copy)) continue;
    const to = path.join(dir, copy);
    try { fs.copyFileSync(file, to, fs.constants.COPYFILE_EXCL); } catch (e) { if (e.code === 'EEXIST') continue; throw e; }
    if (fs.statSync(to).size !== fs.statSync(file).size) throw new Error('복사본의 크기가 다름');
    return to;
  }
  throw new Error('지난판이 너무 많음');
}

/* 엑셀이 식으로 읽지 않게 */
const plain = (s) => { const t = clean(s); return /^[=+\-@]/.test(t) ? `'${t}` : t; };

function rewrite(shop, kind, change) {
  const { file, text } = readTable(shop, kind);
  try {
    if (text !== null) backup(shop, file, kind.name);
    let next = text === null || !text.trim() ? csvLine(kind.columns) : text;
    if (!/[\r\n]$/.test(next)) next += '\r\n';
    writeFileSafe(file, '\ufeff' + change(next).replace(/^\ufeff/, ''));
  } catch (e) { throw busy(e, kind.name); }
}

/* 줄들의 칸을 지금 파일의 칸 순서에 맞춰 끝에 붙인다 */
function append(shop, kind, ...rows) {
  rewrite(shop, kind, (text) => {
    let header = parseCsv(text)[0].cells.map((c) => clean(c));
    const lacks = kind.columns.filter((c) => !header.includes(c));
    if (lacks.length && lacks.every((c) => CODES.includes(c))) {
      // 품목코드가 없던 때의 장부: 있던 줄은 그대로 두고 칸만 늘린다
      text = parseCsv(text).filter(({ cells }) => cells.some((c) => c.trim())).map(({ cells }, i) => csvLine(i ? header.map((_, k) => cells[k] ?? '').concat(lacks.map(() => '')) : [...header, ...lacks])).join('');
      header = [...header, ...lacks];
    } else if (lacks.length) throw new Say(`${kind.name} 파일의 맨 윗줄이 바뀌어서 적지 못했어요. 채팅에 "장부 봐 줘"라고 해 주세요.`, 409);
    return text + rows.map((row) => csvLine(header.map((c) => row[c] ?? ''))).join('');
  });
}

/* 장부에 한 줄. 적힌 줄을 돌려준다 */
export function addRecord(shop, { date, mall, item, code, name, option, kind, qty, memo = '' }) {
  if (!mall || !item) throw new Say('그 품목이 지금 재고에 없어요.');
  if (!(kind in KINDS)) throw new Say('종류를 다시 골라 주세요.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new Say('날짜를 다시 골라 주세요.');
  if (!Number.isInteger(qty) || qty === 0 || Math.abs(qty) > 1e6) throw new Say('수량은 1 이상의 숫자로 적어 주세요.');
  if (KINDS[kind] && Math.sign(qty) !== KINDS[kind]) throw new Say('종류와 수량이 맞지 않아요.');
  const row = { 날짜: date, 상품코드: code, 상품명: name, 품목명: option, 종류: kind, 수량: String(qty), 메모: plain(memo).slice(0, 200), 품목코드: item, 몰아이디: mall };
  append(shop, BOOK, row);
  return row;
}

export function addCount(shop, { date, mall, item, code, name, option, qty }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new Say('날짜를 다시 골라 주세요.');
  if (!Number.isInteger(qty) || qty < 0 || qty > 1e6) throw new Say('실재고는 0 이상의 숫자로 적어 주세요.');
  append(shop, COUNT, { 날짜: date, 상품코드: code, 상품명: name, 품목명: option, 수량: String(qty), 품목코드: item, 몰아이디: mall });
}

/* 상품정보에 줄들을 적는다. rows: [{date, mall, code, name, price?, cost?, category?}]. 알려 주지 않은 칸은 비워 둔다 */
export function addGoods(shop, rows) {
  if (!rows.length) throw new Say('적을 것이 없어요.');
  append(shop, GOODS, ...rows.map((r) => ({ 날짜: r.date, 상품코드: r.code, 상품명: plain(r.name), 판매가: r.price ?? '', 원가: r.cost ?? '', 분류: plain(r.category ?? '').slice(0, 30), 몰아이디: r.mall })));
}

/* 똑같은 줄 하나를 지운다(맨 뒤엣것). 지운 줄을 돌려준다 */
export function removeRecord(shop, target) {
  const same = (r) => BOOK.columns.every((c) => String(r[c] ?? '') === String(target[c] ?? ''));
  const hit = readTable(shop, BOOK).rows.findLast(same);
  if (!hit) throw new Say('이미 지워졌거나 바뀐 줄이에요. 화면을 새로 고쳐 주세요.', 409);
  rewrite(shop, BOOK, (text) => {
    const raw = JSON.stringify(hit.cells);
    const lines = parseCsv(text);
    const at = lines.findLastIndex((l) => JSON.stringify(l.cells) === raw);
    return lines.filter((l, i) => i !== at && l.cells.some((c) => c.trim())).map((l) => csvLine(l.cells)).join('');
  });
  return hit;
}
