// 카페24 [상품 재고 관리] 화면과 [상품 목록] 화면의 표를 읽는다. 글만 읽고 아무것도 누르지 않는다.
import { parse } from 'parse5';
import { clean, toInt } from './stockfile.mjs';

/* 화면이 우리가 아는 모양이 아닐 때. 이때는 아무것도 저장하지 않는다 */
export class PageError extends Error {}

const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value;
const hasClass = (node, name) => (attr(node, 'class') || '').split(/\s+/).includes(name);
function* walk(node) { for (const c of node.childNodes || []) { yield c; yield* walk(c); } }
const all = (node, pred) => [...walk(node)].filter((c) => c.tagName && pred(c));
const first = (node, pred) => { for (const c of walk(node)) if (c.tagName && pred(c)) return c; return null; };
const textOf = (node) => clean([...walk(node)].filter((c) => c.nodeName === '#text').map((c) => c.value).join(' '));
const squeeze = (s) => s.replace(/\s/g, '');

/* rowspan·colspan으로 합쳐진 칸을 풀어 [줄][칸] 모양으로 만든다 */
function grid(rows) {
  const out = rows.map(() => []);
  rows.forEach((tr, r) => {
    let c = 0;
    for (const td of (tr.childNodes || []).filter((n) => n.tagName === 'td' || n.tagName === 'th')) {
      while (out[r][c]) c++;
      const rs = Math.max(1, Number(attr(td, 'rowspan')) || 1), cs = Math.max(1, Number(attr(td, 'colspan')) || 1);
      for (let y = r; y < Math.min(rows.length, r + rs); y++) for (let x = c; x < c + cs; x++) out[y][x] = td;
      c += cs;
    }
  });
  return out;
}

const NEED = { name: '상품명', option: '품목명', use: '재고관리사용', basis: '수량체크기준', stock: '재고수량', safe: '안전재고', total: '총누적판매량' };
/* 상품명 칸 안의 (P000000A) */
function codeIn(td) {
  const mark = first(td, (n) => hasClass(n, 'txtCode'));
  return /\(([A-Za-z0-9]{6,})\)\s*$/.exec(textOf(mark || td))?.[1] || null;
}

/* 칸 안의 값: 우리 품목의 입력칸이 있으면 그 값, 고르는 칸이면 고른 글, 아니면 보이는 글 */
function valueOf(td, itemCode) {
  const named = first(td, (n) => (n.tagName === 'input' || n.tagName === 'select') && (attr(n, 'name') || '').endsWith(`[${itemCode}]`));
  if (!named) return textOf(td);
  if (named.tagName === 'input') return clean(attr(named, 'value') ?? '');
  const options = all(named, (n) => n.tagName === 'option');
  const chosen = options.find((o) => attr(o, 'selected') !== undefined) || options[0];
  return chosen ? textOf(chosen) : '';
}

/* { total: 품목 총 M개(없으면 null), rows: [{itemCode, code, name, option, use, basis, stock, safe, sold}] } */
export function readStockPage(html) {
  const doc = parse(html);
  const total = /품목\s*총\s*([\d,]+)\s*개/.exec(textOf(doc))?.[1];
  const body = first(doc, (n) => n.tagName === 'tbody' && attr(n, 'id') === 'eStockManageTable');
  if (!body) throw new PageError('재고 표가 없음');
  const table = (() => { let n = body; while (n && n.tagName !== 'table') n = n.parentNode; return n; })();

  const head = grid(all(table, (n) => n.tagName === 'thead').flatMap((t) => (t.childNodes || []).filter((n) => n.tagName === 'tr')));
  const at = {};
  for (const row of head) row.forEach((th, i) => { for (const [k, label] of Object.entries(NEED)) if (th && squeeze(textOf(th)) === label) at[k] ??= i; });

  const rows = [];
  const cells = grid((body.childNodes || []).filter((n) => n.tagName === 'tr'));
  if (cells.length) {
    const missing = Object.entries(NEED).filter(([k]) => at[k] === undefined).map(([, label]) => label);
    if (missing.length) throw new PageError(`없는 칸: ${missing.join(', ')}`);
  }
  for (const row of cells) {
    const inRow = (pred) => { for (const td of new Set(row)) { const hit = td && first(td, pred); if (hit) return hit; } return null; };
    const box = inRow((n) => n.tagName === 'input' && hasClass(n, 'rowChk')) || inRow((n) => n.tagName === 'input' && attr(n, 'name') === 'itemCodeList[]');
    const itemCode = box ? clean(attr(box, 'value') ?? '') : '';
    if (!itemCode) throw new PageError('품목코드가 없는 줄');
    const nameCell = row[at.name];
    const code = nameCell ? codeIn(nameCell) : null;
    // 합쳐진 칸을 잘못 풀면 남의 상품명이 붙는다. 품목코드는 늘 상품코드로 시작하므로 어긋나면 멈춘다
    if (!code || !itemCode.startsWith(code)) throw new PageError('상품코드와 품목코드가 어긋남');
    const link = first(nameCell, (n) => n.tagName === 'a' && hasClass(n, 'txtLink'));
    const v = (k) => (row[at[k]] ? valueOf(row[at[k]], itemCode) : '');
    const item = {
      itemCode, code,
      name: link ? textOf(link) : clean(textOf(nameCell).replace(/\([^()]*\)\s*$/, '')),
      option: optionText(row[at.option]),
      use: v('use'), basis: v('basis'), stock: v('stock'), safe: v('safe'),
      sold: /^(-?[\d,]+)(\s*\(-?[\d,]+\))?$/.exec(v('total'))?.[1] ?? v('total'), // 292 (280) → 앞의 것
    };
    // 재고관리를 쓰지 않는 품목은 재고 칸이 모두 '-'로 나온다
    if (item.use === '-' && item.stock === '-' && item.safe === '-') item.use = '사용안함';
    check(item);
    rows.push(item);
  }
  return { total: total === undefined ? null : toInt(total), rows };
}
/* 카페24가 화면을 바꾸면 빈칸이나 엉뚱한 글이 읽힌다. 그런 숫자를 저장하느니 멈춘다 */
function check({ itemCode, name, use, stock, sold }) {
  if (!name) throw new PageError(`상품명이 빔 (${itemCode})`);
  if (use !== '사용함' && use !== '사용안함') throw new PageError(`재고관리 칸을 알 수 없음 (${itemCode}: ${use || '빈칸'})`);
  if (use === '사용함' && toInt(stock) === null) throw new PageError(`재고가 숫자가 아님 (${itemCode}: ${stock || '빈칸'})`);
  if (use === '사용함' && toInt(sold) === null) throw new PageError(`판매량이 숫자가 아님 (${itemCode}: ${sold || '빈칸'})`);
}
const optionText = (td) => (td ? textOf(td) : '') || '-';

/* 여러 쪽을 이어 읽는다. getPage(n) → html. 품목 총 M개와 읽은 수가 다르면 멈춘다 */
export async function readAllPages(getPage, { onPage = () => {}, maxPages = 500 } = {}) {
  const seen = new Map();
  let total = null;
  for (let n = 1; n <= maxPages; n++) {
    const page = readStockPage(await getPage(n));
    if (page.total === null) throw new PageError('품목이 모두 몇 개인지 나오지 않음');
    if (total !== null && page.total !== total) throw new PageError(`읽는 사이에 품목 수가 바뀜 (${total} → ${page.total})`);
    total = page.total;
    const before = seen.size;
    for (const r of page.rows) if (!seen.has(r.itemCode)) seen.set(r.itemCode, r);
    onPage({ page: n, read: seen.size, total });
    // 다 읽었거나, 빈 쪽이거나, 새것이 하나도 없으면(끝 쪽이 되풀이되면) 멈춘다
    if (seen.size >= total || seen.size === before) break;
  }
  if (seen.size !== total) throw new PageError(`품목 ${total}개 가운데 ${seen.size}개만 읽힘`);
  return [...seen.values()];
}

/* 받은 파일에 적을 칸 (stockfile.mjs의 COLUMNS 순서) */
export const toStockCells = (r, mall) => [mall, r.itemCode, r.code, r.name, r.option, r.use, r.basis, r.stock, r.safe, r.sold];

// ── 상품 목록 화면: 상품마다 판매가, 공급가, 분류
// 2026-12-15에 시험 쇼핑몰의 로그인이 풀려 있어 진짜 화면을 보지 못했다. 칸 이름으로만 찾고, 모르는 모양이면 멈춘다(재고 가져오기는 그대로 끝난다)
const GOODS_HEAD = { name: /^상품명$/, price: /^판매가$/, supply: /^공급가$/, category: /^(상품)?분류$/, code: /^상품코드$/ };
// 칸 안의 첫 금액: '189,000원', 'KRW 45,000', '32,000 29,000'(판매가 뒤에 할인가)
const won = (s) => { const m = /\d{1,3}(?:,\d{3})+|\d+/.exec(s); return m ? toInt(m[0]) : null; };

/* { total: 상품 총 N개(없으면 null), rows: [{code, name, price, supply, category}] }. 판매가 칸이 없으면 PageError */
export function readGoodsPage(html) {
  const doc = parse(html);
  const total = /상품\s*총\s*([\d,]+)\s*개/.exec(textOf(doc))?.[1] ?? /\[\s*총\s*([\d,]+)\s*개/.exec(textOf(doc))?.[1];
  // 머리 줄에 상품명과 판매가가 함께 있는 표
  for (const table of all(doc, (n) => n.tagName === 'table')) {
    const head = grid(all(table, (n) => n.tagName === 'thead').flatMap((t) => (t.childNodes || []).filter((n) => n.tagName === 'tr')));
    const at = {};
    for (const row of head) row.forEach((th, i) => { const t = th ? squeeze(textOf(th)) : ''; for (const [k, re] of Object.entries(GOODS_HEAD)) if (re.test(t)) at[k] ??= i; });
    if (at.name === undefined || at.price === undefined) continue;
    const rows = [];
    for (const tb of all(table, (n) => n.tagName === 'tbody')) {
      for (const row of grid((tb.childNodes || []).filter((n) => n.tagName === 'tr'))) {
        const cell = (k) => (at[k] === undefined || !row[at[k]] ? null : row[at[k]]);
        const nameCell = cell('name');
        if (!nameCell || (new Set(row).size === 1 && /없습니다/.test(textOf(nameCell)))) continue; // '검색된 상품이 없습니다' 한 칸
        const code = (cell('code') && /([A-Za-z0-9]{6,})/.exec(textOf(cell('code')))?.[1]) || codeIn(nameCell);
        if (!code) throw new PageError('상품코드가 없는 줄');
        const link = first(nameCell, (n) => n.tagName === 'a' && hasClass(n, 'txtLink'));
        const name = link ? textOf(link) : clean(textOf(nameCell).replace(/\([^()]*\)\s*$/, ''));
        const price = won(textOf(cell('price')));
        if (!name) throw new PageError(`상품명이 빔 (${code})`);
        if (price === null) throw new PageError(`판매가가 숫자가 아님 (${code})`);
        // 분류가 여럿이면(줄마다, 또는 쉼표로) 첫째 것, '남성 > 아우터'처럼 단계가 있으면 맨 끝 이름
        const catCell = cell('category');
        const leaves = catCell ? all(catCell, (n) => !(n.childNodes || []).some((c) => c.tagName) && textOf(n)).map(textOf) : [];
        const cat = catCell ? (leaves[0] ?? textOf(catCell)).split(/\s*,\s*/)[0].split(/\s*>\s*/).pop().trim() : '';
        rows.push({ code, name, price, supply: cell('supply') ? won(textOf(cell('supply'))) : null, category: cat === '-' ? '' : cat });
      }
    }
    return { total: total === undefined ? null : toInt(total), rows };
  }
  throw new PageError('상품 목록 표가 없음');
}

/* 여러 쪽을 이어 읽는다. 상품 총 N개와 읽은 수가 다르면 멈춘다 */
export async function readAllGoods(getPage, { maxPages = 100 } = {}) {
  const seen = new Map();
  let total = null;
  for (let n = 1; n <= maxPages; n++) {
    const page = readGoodsPage(await getPage(n));
    if (page.total === null) throw new PageError('상품이 모두 몇 개인지 나오지 않음');
    total = page.total;
    const before = seen.size;
    for (const r of page.rows) if (!seen.has(r.code)) seen.set(r.code, r);
    if (seen.size >= total || seen.size === before) break;
  }
  if (seen.size !== total) throw new PageError(`상품 ${total}개 가운데 ${seen.size}개만 읽힘`);
  return [...seen.values()];
}

/* 받은 파일에 적을 칸 (shop.mjs의 GOODS_COLUMNS 순서) */
export const toGoodsCells = (g, mall) => [mall, g.code, g.name, g.price ?? '', g.supply ?? '', g.category ?? ''];
