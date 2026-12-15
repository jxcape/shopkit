// 받은 재고 파일(csv) 하나를 읽는다. 읽기만 하고 고치지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from './csv.mjs';

// 품목은 품목코드로 알아본다. 품목코드는 쇼핑몰마다 겹치므로 어느 몰 것인지도 같이 적는다
export const COLUMNS = ['몰아이디', '품목코드', '상품코드', '상품명', '품목명', '재고관리사용', '수량체크기준', '재고수량', '안전재고', '총누적판매량'];
const NUMBER_COLUMNS = ['재고수량', '총누적판매량'];
const NOT_USED = new Set(['사용안함', '미사용', 'n', 'f', '아니오']);
const NUMBER = /^[+-]?(\d{1,3}(,\d{3})+|\d+)(\.0+)?$/;
const SPACE = new RegExp('[\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]+');

/* 파일을 읽을 수 없을 때 */
export class StockError extends Error {}

// 고칠 빈칸이 있는지만 먼저 본다. 대부분의 칸은 그대로라서 나누고 붙이지 않아도 된다(받은 파일을 처음 읽는 시간이 반쯤 준다)
const ODD_SPACE = new RegExp('[\\t-\\r\\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]|^ | $|  ');

/* 한글 저장 방식(NFC/NFD)과 빈칸 차이를 없앤다 */
export const clean = (text) => {
  const s = String(text).normalize('NFC');
  return ODD_SPACE.test(s) ? s.split(SPACE).filter(Boolean).join(' ') : s;
};
const squeeze = (text) => clean(text).replaceAll(' ', '');

/* 숫자면 정수, 아니면 null */
export function toInt(text) {
  const t = squeeze(text).replaceAll('−', '-');
  return NUMBER.test(t) ? Number(t.replaceAll(',', '').split('.')[0]) + 0 : null;
}

/* { mall, rows: Map(품목코드 → 줄), bad: Set(셈에서 뺄 품목코드) } */
export function readStock(file) {
  const name = path.basename(file);
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file)); } catch (e) {
    if (e.code && e.syscall) throw new StockError(`${name}: 파일을 열 수 없음 (${e.code})`);
    throw new StockError(`${name}: UTF-8 csv가 아님`);
  }
  const lines = parseCsv(text).filter(({ cells }) => cells.some((c) => c.trim()));
  if (!lines.length) throw new StockError(`${name}: 빈 파일`);
  const header = lines[0].cells.map(squeeze);
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) throw new StockError(`${name}: 없는 칸 ${missing.join(', ')}`);
  if (lines.length === 1) throw new StockError(`${name}: 품목이 한 줄도 없음`);

  const rows = new Map(), bad = new Set(), malls = new Set();
  for (const { cells } of lines.slice(1)) {
    const row = {};
    header.forEach((c, i) => { if (i < cells.length) row[c] = clean(cells[i]); });
    const key = row.품목코드 ?? '';
    if (row.몰아이디) malls.add(row.몰아이디);
    const extra = cells.slice(header.length).some((c) => c.trim());
    if (cells.length < header.length || extra) { bad.add(key); continue; } // 칸 수가 맞지 않음
    if (!key || !row.상품코드 || !row.몰아이디) continue;
    if (rows.has(key)) bad.add(key); else rows.set(key, row); // 같은 품목이 두 줄이면 어느 쪽이 맞는지 모른다
  }
  if (malls.size !== 1) throw new StockError(`${name}: 몰아이디가 없거나 여럿임`);
  if (![...rows.keys()].some((k) => !bad.has(k))) throw new StockError(`${name}: 읽을 수 있는 줄이 없음`);
  return { mall: [...malls][0], rows, bad };
}

/* 받은 파일들은 같은 줄을 같이 쓴다(shop.mjs). 줄마다 한 번만 읽어 둔다 */
const once = (fn) => { const seen = new WeakMap(); return (row) => { if (!seen.has(row)) seen.set(row, fn(row)); return seen.get(row); }; };
/* [재고수량, 총누적판매량]. 숫자가 아닌 칸은 null */
export const readNumbers = once((row) => NUMBER_COLUMNS.map((column) => toInt(row[column])));
export const isUnused = once((row) => NOT_USED.has(squeeze(row.재고관리사용).toLowerCase()));
export const isOrderBased = once((row) => squeeze(row.수량체크기준).includes('주문기준'));
