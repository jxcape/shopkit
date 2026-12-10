// 지난 재고와 이번 재고를 견준다. 파일은 읽기만 한다.
// plugins/fashion-shop/skills/stock-check/scripts/compare_stock.py 와 같은 셈이다 (test/compare.test.mjs가 두 결과를 맞춰 본다).
import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from './csv.mjs';

export const COLUMNS = ['상품코드', '상품명', '품목명', '재고관리사용', '수량체크기준', '재고수량', '안전재고', '총누적판매량'];
const NUMBER_COLUMNS = ['재고수량', '총누적판매량'];
const USED = new Set(['사용함', '사용', 'y', 't', '예']);
const NOT_USED = new Set(['사용안함', '미사용', 'n', 'f', '아니오']);
const NUMBER = /^[+-]?(\d{1,3}(,\d{3})+|\d+)(\.0+)?$/;
const SPACE = new RegExp('[\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]+');

/* 견주기를 시작할 수 없을 때 */
export class StockError extends Error {}

/* 한글 저장 방식(NFC/NFD)과 빈칸 차이를 없앤다 */
export const clean = (text) => String(text).normalize('NFC').split(SPACE).filter(Boolean).join(' ');
const squeeze = (text) => clean(text).replaceAll(' ', '');

/* 숫자면 정수, 아니면 null */
export function toInt(text) {
  const t = squeeze(text).replaceAll('−', '-');
  return NUMBER.test(t) ? Number(t.replaceAll(',', '').split('.')[0]) + 0 : null;
}

export function fileDate(file) {
  const m = /\d{4}-\d{2}-\d{2}/.exec(path.basename(file));
  if (!m) return null;
  const ms = Date.parse(m[0] + 'T00:00:00Z');
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== m[0] ? null : ms;
}

const problem = (name, line, code, option, reason) => ({ 파일: name, 줄: line, 상품코드: code, 품목명: option, 까닭: reason });
const SEP = '\u0000';
export const keyOf = (code, option) => code + SEP + option;
export const splitKey = (key) => key.split(SEP);
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/* { rows: Map(열쇠 → 줄), problems, bad: Set(셈에서 뺄 열쇠) } */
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

  const groups = new Map(), problems = [], bad = new Set();
  for (const { line, cells } of lines.slice(1)) {
    const row = {};
    header.forEach((c, i) => { if (i < cells.length) row[c] = clean(cells[i]); });
    row.줄 = line;
    const code = row.상품코드 ?? '', option = row.품목명 ?? '', key = keyOf(code, option);
    const extra = cells.slice(header.length).some((c) => c.trim());
    if (cells.length < header.length || extra) {
      problems.push(problem(name, line, code, option, '칸 수가 맞지 않음'));
      bad.add(key);
    } else if (!code) problems.push(problem(name, line, code, option, '상품코드가 빔'));
    else if (groups.has(key)) groups.get(key).push(row);
    else groups.set(key, [row]);
  }
  const rows = new Map();
  for (const [key, list] of groups) {
    rows.set(key, list[0]);
    if (list.length > 1) {
      problems.push(problem(name, list[0].줄, ...splitKey(key), `같은 품목이 ${list.length}줄 (${list.map((r) => r.줄).join(', ')})`));
      bad.add(key);
    }
  }
  return { rows, problems, bad };
}

/* [재고수량, 총누적판매량, 확인할 줄]. 숫자가 아닌 칸은 null */
export function readNumbers(name, key, row) {
  const problems = [];
  const values = NUMBER_COLUMNS.map((column) => {
    const v = toInt(row[column]);
    if (v === null) problems.push(problem(name, row.줄, ...splitKey(key), `${column}이 숫자가 아님 (${row[column] || '빈 칸'})`));
    return v;
  });
  return [...values, problems];
}
export const useState = (row) => squeeze(row.재고관리사용).toLowerCase();
export const isUnused = (row) => NOT_USED.has(useState(row));
export const isOrderBased = (row) => squeeze(row.수량체크기준).includes('주문기준');

/* 파이썬 round(x, 1)과 같다 (딱 가운데면 짝수 쪽) */
function round1(x) {
  if (Math.abs((x * 4) % 2) === 1) { const low = Math.floor(x * 10); return (low % 2 === 0 ? low : low + 1) / 10; }
  return Number(x.toFixed(1));
}

export function compare(lastPath, nowPath, reorderDays = null) {
  const lastName = path.basename(lastPath), nowName = path.basename(nowPath);
  const lastDate = fileDate(lastPath), nowDate = fileDate(nowPath);
  const days = lastDate !== null && nowDate !== null ? Math.round((nowDate - lastDate) / 86400000) : null;
  if (days !== null && days < 0) throw new StockError('지난 파일이 이번 파일보다 새것임. 순서를 바꿔야 함');
  if (reorderDays !== null && !days) throw new StockError('두 파일 이름의 날짜로 기간을 알 수 없어 리오더를 셈할 수 없음');

  const last = readStock(lastPath), now = readStock(nowPath);
  const problems = [...last.problems, ...now.problems];
  const files = [[lastName, last.rows], [nowName, now.rows]];
  const keys = [...new Set([...last.rows.keys(), ...now.rows.keys()])].filter((k) => !last.bad.has(k) && !now.bad.has(k))
    .sort((a, b) => { const x = splitKey(a), y = splitKey(b); return byCode(x[0], y[0]) || byCode(x[1], y[1]); });

  let unused = 0;
  const compared = [], fresh = [], gone = [];
  for (const key of keys) {
    const rows = files.filter(([, m]) => m.has(key)).map(([name, m]) => [name, m.get(key)]);
    if (rows.some(([, row]) => isUnused(row))) { unused++; continue; }
    for (const [name, row] of rows) {
      if (!USED.has(useState(row))) problems.push(problem(name, row.줄, ...splitKey(key), `재고관리사용을 알 수 없음 (${row.재고관리사용 || '빈 칸'}). 쓰는 품목으로 셈함`));
    }
    const numbers = rows.map(([name, row]) => readNumbers(name, key, row));
    for (const n of numbers) problems.push(...n[2]);
    const [code, option] = splitKey(key);
    const item = { 상품코드: code, 상품명: rows.at(-1)[1].상품명, 품목명: option };
    if (rows.length === 1) {
      [item.재고, item.총누적판매량] = numbers[0];
      (now.rows.has(key) ? fresh : gone).push(item);
      continue;
    }
    if (numbers.some((n) => n[2].length)) continue;
    const [[lastStock, lastTotal], [nowStock, nowTotal]] = numbers;
    const sold = nowTotal - lastTotal;
    Object.assign(item, { 지난재고: lastStock, 이번재고: nowStock, 팔린수: sold, 설명필요수: nowStock - lastStock + sold, 주문기준: rows.some(([, r]) => isOrderBased(r)) });
    compared.push(item);
  }

  const result = {
    지난파일: lastName, 이번파일: nowName, 사이일수: days,
    견준품목수: compared.length,
    팔린수합계: compared.reduce((a, i) => a + i.팔린수, 0),
    설명필요: compared.filter((i) => i.설명필요수).sort((a, b) => Math.abs(b.설명필요수) - Math.abs(a.설명필요수)),
    팔린품목: compared.filter((i) => i.팔린수).sort((a, b) => b.팔린수 - a.팔린수),
    새품목: fresh, 사라진품목: gone, 재고관리안쓰는품목수: unused, 확인할줄: problems,
  };
  if (reorderDays !== null) {
    result.리오더볼품목 = result.팔린품목.filter((i) => i.팔린수 > 0)
      .map((i) => ({ ...i, 남은일수: round1(Math.max(i.이번재고, 0) * days / i.팔린수) }))
      .filter((i) => i.남은일수 < reorderDays)
      .sort((a, b) => a.남은일수 - b.남은일수);
  }
  return result;
}
