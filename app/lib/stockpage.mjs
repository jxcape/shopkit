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

/* 화면의 'N개씩보기'에서 지금 골라진 수(카페24가 이 계정에 기억해 둔 수). 없으면 null */
function pageSizeOf(doc) {
  const pick = first(doc, (n) => n.tagName === 'select' && attr(n, 'name') === 'limit');
  if (!pick) return null;
  const options = all(pick, (n) => n.tagName === 'option');
  const chosen = options.find((o) => attr(o, 'selected') !== undefined) || options[0];
  const v = Number(chosen && attr(chosen, 'value'));
  return Number.isInteger(v) && v > 0 ? v : null;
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

/* { total: 품목 총 M개(없으면 null), rows: [{itemCode, code, name, option, use, basis, stock, safe, sold}], size: 지금 'N개씩보기'(없으면 null) } */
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
  return { total: total === undefined ? null : toInt(total), rows, size: pageSizeOf(doc) };
}
/* 카페24가 화면을 바꾸면 빈칸이나 엉뚱한 글이 읽힌다. 그런 숫자를 저장하느니 멈춘다 */
function check({ itemCode, name, use, stock, sold }) {
  if (!name) throw new PageError(`상품명이 빔 (${itemCode})`);
  if (use !== '사용함' && use !== '사용안함') throw new PageError(`재고관리 칸을 알 수 없음 (${itemCode}: ${use || '빈칸'})`);
  if (use === '사용함' && toInt(stock) === null) throw new PageError(`재고가 숫자가 아님 (${itemCode}: ${stock || '빈칸'})`);
  if (use === '사용함' && toInt(sold) === null) throw new PageError(`판매량이 숫자가 아님 (${itemCode}: ${sold || '빈칸'})`);
}
const optionText = (td) => (td ? textOf(td) : '') || '-';

/* 여러 쪽을 이어 읽는다. getPage(n, size) → html. size는 첫 쪽에 골라져 있던 'N개씩보기'다.
   카페24는 주소에 붙은 limit을 그 계정의 'N개씩보기'로 기억하므로, 둘째 쪽부터도 그 수를 그대로 붙여 쓰는 사람의 기억값을 바꾸지 않는다.
   품목 총 M개와 읽은 수가 다르면 멈춘다 */
export async function readAllPages(getPage, { onPage = () => {}, maxPages = 1000 } = {}) {
  const seen = new Map();
  let total = null, size = null;
  for (let n = 1; n <= maxPages; n++) {
    const page = readStockPage(await getPage(n, size));
    if (n === 1) size = page.size;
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

// ── 상품 목록 화면(상품 > 상품목록, /disp/admin/shop1/product/productmanage): 상품마다 판매가, 그리고 켜 두었으면 공급가와 상품분류
// 2026-12-15 시험 쇼핑몰: 기본 칸은 No, 상품구분, 상품코드, 상품명, 판매가, 할인가, 모바일 할인가, 바로구매 URL이다. 머리 칸마다 column-name이 있다.
// 공급가(product_buy)와 상품분류(category)는 화면 오른쪽 위 [설정]에서 주인이 켜야 나온다. 켜져 있으면 같이 읽는다
const GOODS_HEAD = {
  name: [/^상품명$/, 'product_name'], price: [/^판매가$/, 'product_price'], supply: [/^공급가$/, 'product_buy'],
  category: [/^(상품)?분류$/, 'category'], code: [/^상품코드$/, 'product_code'],
};
// 칸 안의 첫 금액: '189,000원', 'KRW 45,000', '32,000 29,000'(판매가 뒤에 할인가)
const won = (s) => { const m = /\d{1,3}(?:,\d{3})+|\d+/.exec(s); return m ? toInt(m[0]) : null; };
/* '총 2개'(<p class="total">), 없으면 '[총 N개]', '상품 총 N개' */
function goodsTotal(doc) {
  const box = first(doc, (n) => hasClass(n, 'total'));
  const t = box ? textOf(box) : textOf(doc);
  return /총\s*([\d,]+)\s*개/.exec(t)?.[1] ?? null;
}
/* 분류 칸의 첫 분류의 대분류 이름: 'Outerwear > Jackets' → 'Outerwear'. 대분류 목록으로 읽을 때와 같은 이름이 되게 맨 앞 단계를 쓴다 */
function topCategory(cell) {
  const leaves = all(cell, (n) => !(n.childNodes || []).some((c) => c.tagName) && textOf(n)).map(textOf);
  const cat = (leaves[0] ?? textOf(cell)).split(/\s*,\s*/)[0].split(/\s*>\s*/)[0].trim();
  return cat === '-' ? '' : cat;
}

/* 상품명 칸의 작은 사진(작은목록이미지, 긴 쪽 100px) 주소. 사진이 없는 상품은 카페24가 빈 그림(img.echosting.cafe24.com/thumb/44x44.gif)을 둔다.
   대시보드가 이 주소를 그대로 띄우므로 카페24 사진 서버의 상품 사진(https, *.cafe24img.com·*.cafe24.com, 경로에 /web/product/)만 받고 나머지는 ''.
   받는 범위는 http.mjs의 img-src와 같다. 2026-12-18 시험 쇼핑몰: //ecimg.cafe24img.com/pg…/쇼핑몰아이디/web/product/tiny/20261218/….jpg */
export function photoUrl(src) {
  let u;
  try { u = new URL(String(src ?? '').trim(), 'https://cafe24.invalid'); } catch { return ''; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  if (!/(^|\.)(cafe24img|cafe24)\.com$/.test(u.hostname) || !u.pathname.includes('/web/product/')) return '';
  u.protocol = 'https:';
  return u.href;
}
const photoIn = (cells) => {
  for (const td of new Set(cells)) for (const img of all(td, (n) => n.tagName === 'img')) { const url = photoUrl(attr(img, 'src')); if (url) return url; }
  return '';
};

/* { total: 상품 총 N개(없으면 null), rows: [{code, name, price, supply, category, image}], categories: [{no, name}] 대분류(고르는 칸에 있으면) }.
   판매가 칸이 없으면 PageError */
export function readGoodsPage(html) {
  const doc = parse(html);
  const total = goodsTotal(doc);
  // 검색 칸의 첫 분류 고르기: <option value="24">(대분류) Outerwear</option>
  const pick = first(doc, (n) => n.tagName === 'select' && attr(n, 'name') === 'categorys[]');
  const categories = pick ? all(pick, (n) => n.tagName === 'option' && /^\d+$/.test(attr(n, 'value') ?? ''))
    .map((o) => ({ no: attr(o, 'value'), name: textOf(o).replace(/^\(대분류\)\s*/, '') })).filter((c) => c.name) : [];
  // 머리 줄에 상품명과 판매가가 함께 있는 표
  for (const table of all(doc, (n) => n.tagName === 'table')) {
    const head = grid(all(table, (n) => n.tagName === 'thead').flatMap((t) => (t.childNodes || []).filter((n) => n.tagName === 'tr')));
    const at = {};
    for (const row of head) {
      row.forEach((th, i) => {
        if (!th) return;
        const t = squeeze(textOf(th)), col = attr(th, 'column-name');
        for (const [k, [re, name]] of Object.entries(GOODS_HEAD)) if (col === name || re.test(t)) at[k] ??= i;
      });
    }
    if (at.name === undefined || at.price === undefined) continue;
    const rows = [];
    for (const tb of all(table, (n) => n.tagName === 'tbody')) {
      for (const row of grid((tb.childNodes || []).filter((n) => n.tagName === 'tr'))) {
        const cell = (k) => (at[k] === undefined || !row[at[k]] ? null : row[at[k]]);
        const nameCell = cell('name');
        if (!nameCell || (new Set(row).size === 1 && /없습니다/.test(textOf(nameCell)))) continue; // '검색된 상품 내역이 없습니다' 한 칸
        const code = (cell('code') && /([A-Za-z0-9]{6,})/.exec(textOf(cell('code')))?.[1]) || codeIn(nameCell);
        if (!code) throw new PageError('상품코드가 없는 줄');
        const link = first(nameCell, (n) => n.tagName === 'a' && hasClass(n, 'txtLink'));
        const name = link ? textOf(link) : clean(textOf(nameCell).replace(/\([^()]*\)\s*$/, ''));
        const price = won(textOf(cell('price')));
        if (!name) throw new PageError(`상품명이 빔 (${code})`);
        if (price === null) throw new PageError(`판매가가 숫자가 아님 (${code})`);
        rows.push({ code, name, price, supply: cell('supply') ? won(textOf(cell('supply'))) : null, category: cell('category') ? topCategory(cell('category')) : '', image: photoIn(row) });
      }
    }
    return { total: total === null ? null : toInt(total), rows, categories, hasSupply: at.supply !== undefined, hasCategory: at.category !== undefined, size: pageSizeOf(doc) };
  }
  throw new PageError('상품 목록 표가 없음');
}

/* 여러 쪽을 이어 읽는다. 상품 총 N개와 읽은 수가 다르면 멈춘다 */
export async function readAllGoods(getPage, { maxPages = 1000, onFirst = () => {} } = {}) {
  const seen = new Map();
  let total = null, size = null;
  for (let n = 1; n <= maxPages; n++) {
    const page = readGoodsPage(await getPage(n, size));
    if (page.total === null) throw new PageError('상품이 모두 몇 개인지 나오지 않음');
    if (n === 1) { onFirst(page); size = page.size; }
    total = page.total;
    const before = seen.size;
    for (const r of page.rows) if (!seen.has(r.code)) seen.set(r.code, r);
    if (seen.size >= total || seen.size === before) break;
  }
  if (seen.size !== total) throw new PageError(`상품 ${total}개 가운데 ${seen.size}개만 읽힘`);
  return [...seen.values()];
}

/* 받은 파일에 적을 칸 (shop.mjs의 GOODS_COLUMNS 순서) */
export const toGoodsCells = (g, mall) => [mall, g.code, g.name, g.price ?? '', g.supply ?? '', g.category ?? '', g.image ?? ''];

// ── 월별 매출 화면(통계 > 매출분석 > 월별 매출, /disp/admin/shop1/report/DailyMonthly)
// 검색 칸은 POST 폼이지만 같은 이름으로 주소에 붙여도(GET) 받는다. 주문 경로(PC쇼핑몰, 모바일, 마켓 …) 체크 칸은 쇼핑몰마다 다르므로
// 먼저 기본 화면을 열어 체크된 칸을 그대로 옮긴다. 2026-12-15 시험 쇼핑몰은 매출이 없어 '검색 결과가 없습니다.'만 봤다
const MONTH_HEAD = { day: '일자', orders: '주문수', items: '품목수', goods: '상품구매금액', shipping: '배송비', discount: '할인', coupon: '쿠폰', paid: '결제합계', refund: '환불합계', net: '순매출' };

/* 기본 화면의 검색 칸에서 체크된 칸들(주문 경로, 적립금·예치금 포함): [[이름, 값]] */
export function monthlyDefaults(html) {
  const form = first(parse(html), (n) => n.tagName === 'form' && attr(n, 'id') === 'searchForm');
  if (!form) throw new PageError('월별 매출 검색 칸이 없음');
  return all(form, (n) => n.tagName === 'input' && attr(n, 'type') === 'checkbox' && attr(n, 'checked') !== undefined && attr(n, 'name'))
    .map((n) => [attr(n, 'name'), attr(n, 'value') ?? 'T']);
}

/* 검색 칸의 숨은 칸 값들: { 이름: 값 }. 없는 이름은 뺀다 */
export function formValues(html, names) {
  const form = first(parse(html), (n) => n.tagName === 'form' && attr(n, 'id') === 'searchForm');
  const out = {};
  for (const n of form ? all(form, (x) => x.tagName === 'input' && names.includes(attr(x, 'name'))) : []) out[attr(n, 'name')] ??= attr(n, 'value') ?? '';
  return out;
}

/* 검색 칸의 '몇 줄씩 보기'(name="rows")에 골라져 있는 수. 없으면 null */
export function selectedRows(html) {
  const sel = first(parse(html), (n) => n.tagName === 'select' && attr(n, 'name') === 'rows');
  const opt = sel && (first(sel, (n) => n.tagName === 'option' && attr(n, 'selected') !== undefined) ?? first(sel, (n) => n.tagName === 'option'));
  const v = opt ? Number(attr(opt, 'value') ?? textOf(opt)) : NaN;
  return Number.isInteger(v) && v > 0 ? v : null;
}

/* 월별·일별 매출내역 표. caption으로 표를 찾고, 일자 칸에서 when(정규식)으로 달이나 날을 읽는다. 합계 줄과 '검색 결과가 없습니다.'는 건너뛴다 */
function readSalesTable(html, caption, when, what) {
  const doc = parse(html);
  const table = all(doc, (n) => n.tagName === 'table').find((t) => caption.test(textOf(first(t, (n) => n.tagName === 'caption') ?? t)));
  if (!table) throw new PageError(`${what} 매출내역 표가 없음`);
  const head = grid(all(table, (n) => n.tagName === 'thead').flatMap((t) => (t.childNodes || []).filter((n) => n.tagName === 'tr')));
  const at = {};
  for (const row of head) row.forEach((th, i) => { if (!th || th.attrs?.find((a) => a.name === 'colspan' && a.value !== '1')) return; const t = squeeze(textOf(th)); for (const [k, label] of Object.entries(MONTH_HEAD)) if (t === label) at[k] ??= i; });
  const missing = Object.entries(MONTH_HEAD).filter(([k]) => at[k] === undefined).map(([, label]) => label);
  if (missing.length) throw new PageError(`${what} 매출 칸이 없음: ${missing.join(', ')}`);
  const out = [];
  for (const tb of all(table, (n) => n.tagName === 'tbody')) {
    for (const row of grid((tb.childNodes || []).filter((n) => n.tagName === 'tr'))) {
      if (new Set(row).size === 1) continue; // '검색 결과가 없습니다.' 한 칸
      const key = when(textOf(row[at.day] ?? { childNodes: [] }));
      if (!key) continue; // 합계 줄
      const m = { key };
      for (const k of Object.keys(MONTH_HEAD).filter((x) => x !== 'day')) {
        const v = toInt(textOf(row[at[k]]).replace(/원$/, '').replace(/^-$/, '0'));
        if (v === null) throw new PageError(`${what} 매출이 숫자가 아님 (${key} ${MONTH_HEAD[k]})`);
        m[k] = v;
      }
      out.push(m);
    }
  }
  return out;
}

/* [{ month: 'YYYY-MM', orders, items, goods, shipping, discount, coupon, paid, refund, net }]. 매출이 없으면 [] */
export function readMonthlyPage(html) {
  const month = (t) => { const d = /(\d{4})\D{1,3}(\d{1,2})(?!\d)/.exec(t); return d && `${d[1]}-${d[2].padStart(2, '0')}`; };
  return readSalesTable(html, /월별\s*매출내역/, month, '월별').map(({ key, ...m }) => ({ month: key, ...m }));
}

// ── 일별 매출 화면(통계 > 매출분석 > 일별 매출, /disp/admin/shop1/report/DailyList). 칸은 월별과 같고 표 이름은 '일별 매출내역'이다.
// 기간은 검색 칸의 숨은 칸 sStartDate, sEndDate(2026-12-08 모양)이고 처음에는 최근 7일(searchDateRange=7)이다.
// 2026-12-15 시험 쇼핑몰(매출 없음)에서 본 화면으로 만들었다. 숫자가 있는 줄의 일자 모양은 보지 못해서 2026-12-08, 2026.12.08, 2026년 12월 8일을 모두 읽는다
/* [{ day: 'YYYY-MM-DD', orders, …, net }]. 매출이 없으면 [] */
export function readDailyPage(html) {
  const day = (t) => { const d = /(\d{4})\D{1,3}(\d{1,2})\D{1,3}(\d{1,2})(?!\d)/.exec(t); return d && `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`; };
  return readSalesTable(html, /일별\s*매출내역/, day, '일별').map(({ key, ...m }) => ({ day: key, ...m }));
}

/* 받은 파일에 적을 칸 (shop.mjs의 MONTHLY_COLUMNS 순서) */
export const toMonthlyCells = (m, mall) => [mall, m.month, m.orders, m.items, m.goods, m.shipping, m.discount, m.coupon, m.paid, m.refund, m.net];
/* 받은 파일에 적을 칸 (shop.mjs의 DAILY_COLUMNS 순서) */
export const toDailyCells = (m, mall) => [mall, m.day, m.orders, m.items, m.goods, m.shipping, m.discount, m.coupon, m.paid, m.refund, m.net];
