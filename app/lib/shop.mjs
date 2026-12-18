// 매장 폴더: 처음 만들기, 받은 재고 파일 찾기, 가게 정보 읽기.
import fs from 'node:fs';
import path from 'node:path';
import { APP_DIR, localDate, localHm, localHms } from './env.mjs';
import { clean, COLUMNS, readStock, StockError } from './stockfile.mjs';
import { csvLine, parseCsv } from './csv.mjs';

const TEMPLATE = path.join(APP_DIR, 'shop-template');
const FOLDERS = ['받은파일', '장부', '장부/지난판', '보고', '규칙'];

/* 폴더 안에서 이름으로 찾는다. 맥에서 온 파일은 한글이 풀린 모양(NFD)일 수 있다 */
export function findName(dir, name) {
  try { return fs.readdirSync(dir).find((n) => n.normalize('NFC') === name) ?? null; } catch { return null; }
}
export function inShop(shop, ...parts) {
  let cur = shop;
  for (const p of parts) cur = path.join(cur, findName(cur, p) ?? p);
  return cur;
}

/* 없는 것만 만든다. 있는 파일은 건드리지 않는다 */
export function ensureShop(shop, template = TEMPLATE) {
  fs.mkdirSync(shop, { recursive: true });
  for (const f of FOLDERS) fs.mkdirSync(inShop(shop, ...f.split('/')), { recursive: true });
  const copy = (from, parts) => {
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
      const name = e.name.normalize('NFC'), to = [...parts, name];
      if (e.isDirectory()) { fs.mkdirSync(inShop(shop, ...to), { recursive: true }); copy(path.join(from, e.name), to); continue; }
      try { fs.copyFileSync(path.join(from, e.name), inShop(shop, ...to), fs.constants.COPYFILE_EXCL); } catch (err) { if (err.code !== 'EEXIST') throw err; }
    }
  };
  copy(template, []);
}

const listNames = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
const STOCK_FILE = /^(\d{4}-\d{2}-\d{2})_재고(?:_(\d{4}(?:\d{2})?))?\.csv$/;
const GOODS_FILE = /^(\d{4}-\d{2}-\d{2})_상품(?:_(\d{4}(?:\d{2})?))?\.csv$/;
const MONTHLY_FILE = /^(\d{4}-\d{2}-\d{2})_월매출(?:_(\d{4}(?:\d{2})?))?\.csv$/;
const DAILY_FILE = /^(\d{4}-\d{2}-\d{2})_일매출(?:_(\d{4}(?:\d{2})?))?\.csv$/;
/* 카페24 상품 목록에서 읽은 판매가·공급가·분류·사진 주소를 둘 때의 칸. 이미지 칸은 0.3.18에 더했다(그 전 파일에는 없다) */
export const GOODS_COLUMNS = ['몰아이디', '상품코드', '상품명', '판매가', '공급가', '분류', '이미지'];
/* 카페24 월별 매출 화면의 달마다 숫자를 둘 때의 칸 */
export const MONTHLY_COLUMNS = ['몰아이디', '월', '주문수', '품목수', '상품구매금액', '배송비', '할인', '쿠폰', '결제합계', '환불합계', '순매출'];
/* 카페24 일별 매출 화면의 날마다 숫자. 읽은 달의 날은 매출이 없어도 0으로 한 줄씩 있다. 줄이 없는 날은 읽지 않은 날이다 */
export const DAILY_COLUMNS = ['몰아이디', '날짜', '주문수', '품목수', '상품구매금액', '배송비', '할인', '쿠폰', '결제합계', '환불합계', '순매출'];
const RECEIVED = { 재고: [STOCK_FILE, COLUMNS], 상품: [GOODS_FILE, GOODS_COLUMNS], 월매출: [MONTHLY_FILE, MONTHLY_COLUMNS], 일매출: [DAILY_FILE, DAILY_COLUMNS] };

/* 받은 재고 파일을 오래된 것부터: [{ id: '2026-03-09' 또는 '2026-03-09 1530', date, file, mtime }] */
export const stockFiles = (shop) => receivedFiles(shop, STOCK_FILE);
function receivedFiles(shop, pattern) {
  const dir = inShop(shop, '받은파일');
  return listNames(dir).map((n) => {
    const m = pattern.exec(n.normalize('NFC'));
    if (!m) return null;
    const file = path.join(dir, n), st = fs.statSync(file, { throwIfNoEntry: false });
    return st?.isFile() ? { id: m[1] + (m[2] ? ' ' + m[2] : ''), date: m[1], file, mtime: st.mtimeMs, size: st.size } : null;
  }).filter(Boolean).sort((a, b) => (a.id < b.id ? -1 : 1));
}

const cache = new Map();
/* 품목 줄은 지난 파일과 같은 것이 대부분이다. 같은 줄은 한 벌만 두고 같이 쓴다. 받은 파일이 천 개쯤 쌓여도 메모리가 늘지 않게 */
const shared = new Map();
const sameRow = (a, b) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every((c) => a[c] === b[c]); };
function share(stock) {
  for (const [code, row] of stock.rows) {
    const key = `${stock.mall}\u0001${code}`, old = shared.get(key);
    if (old && sameRow(old, row)) stock.rows.set(code, old); else shared.set(key, row);
  }
  return stock;
}
function readCached(f) {
  const sig = `${f.mtime}:${f.size}`;
  let hit = cache.get(f.file);
  if (hit?.sig !== sig) {
    try { hit = { sig, stock: share(readStock(f.file)) }; } catch (e) {
      if (!(e instanceof StockError)) throw e;
      hit = { sig, stock: null };
    }
    cache.set(f.file, hit);
  }
  return hit.stock;
}
/* 셈에 넣을 재고 파일들. mall이 있으면 그 쇼핑몰 것만, 없으면 가장 최근 파일의 쇼핑몰 것만 쓴다.
   others: 다른 쇼핑몰 것이라 뺀 수, uncounted: 어느 쇼핑몰의 어떤 품목인지 몰라 셈에 넣지 못한 csv의 이름 */
export function readSnapshots(shop, mall = null) {
  const all = [], uncounted = [];
  const files = stockFiles(shop), known = new Set(files.map((f) => path.basename(f.file)));
  for (const f of files) { const stock = readCached(f); if (stock) all.push({ ...f, ...stock }); else uncounted.push(path.basename(f.file)); }
  for (const n of listNames(inShop(shop, '받은파일'))) if (/^[^.].*\.csv$/i.test(n) && !known.has(n) && ![GOODS_FILE, MONTHLY_FILE, DAILY_FILE].some((re) => re.test(n.normalize('NFC')))) uncounted.push(n);
  const which = mall ?? all.at(-1)?.mall ?? null;
  const snapshots = all.filter((s) => s.mall === which);
  return { mall: which, snapshots, others: all.length - snapshots.length, uncounted: uncounted.map((n) => n.normalize('NFC').replace(/\.csv$/i, '')) };
}

/* 가장 최근에 받은 파일이 이 줄들과 똑같으면 그 파일({ id, date, file, mtime }), 아니면 null. 줄의 순서는 보지 않는다.
   저절로 가져온 숫자가 지난번과 같으면 새 파일을 만들지 않으려고 쓴다. what: '재고', '상품'(상품 목록), '월매출', '일매출' */
export function sameAsLast(shop, rows, what = '재고') {
  const last = receivedFiles(shop, RECEIVED[what][0]).at(-1);
  if (!last) return null;
  let text;
  try { text = fs.readFileSync(last.file, 'utf8'); } catch { return null; }
  const key = (cells) => JSON.stringify(cells.map((c) => String(c ?? '')));
  const old = parseCsv(text.replace(/^\ufeff/, '')).map((l) => l.cells).filter((cells) => cells.some((c) => c.trim()));
  if (!old.length || key(old[0]) !== key(RECEIVED[what][1]) || old.length - 1 !== rows.length) return null;
  const a = old.slice(1).map(key).sort(), b = rows.map(key).sort();
  return a.every((x, i) => x === b[i]) ? last : null;
}

/* 가져온 재고를 받은파일에 둔다. 앞에 둔 파일은 덮어쓰지 않는다 */
export const saveStock = (shop, rows, now = new Date()) => saveReceived(shop, '재고', COLUMNS, rows, now);
/* 카페24 상품 목록에서 읽은 것(판매가·공급가·분류)을 받은파일에 둔다. 재고와 같은 규칙이다 */
export const saveGoods = (shop, rows, now = new Date()) => saveReceived(shop, '상품', GOODS_COLUMNS, rows, now);
/* 카페24 월별 매출을 받은파일에 둔다 */
export const saveMonthly = (shop, rows, now = new Date()) => saveReceived(shop, '월매출', MONTHLY_COLUMNS, rows, now);

/* 카페24 일별 매출을 받은파일에 둔다. 읽은 달만이 아니라 앞서 읽어 둔 달까지 합친 한 벌이다(office.mjs) */
export const saveDaily = (shop, rows, now = new Date()) => saveReceived(shop, '일매출', DAILY_COLUMNS, rows, now);

const SALES_KEYS = { orders: '주문수', items: '품목수', goods: '상품구매금액', shipping: '배송비', discount: '할인', coupon: '쿠폰', paid: '결제합계', refund: '환불합계', net: '순매출' };
/* 월별·일별 매출 파일 가운데 그 쇼핑몰의 가장 최근 것: { date: 읽은 날, rows: [{[when]: 'YYYY-MM' 또는 'YYYY-MM-DD', orders, …, net}] }. 없으면 null */
function readSalesFile(shop, mall, pattern, columns, label, when, shape) {
  for (const f of receivedFiles(shop, pattern).reverse()) {
    let lines;
    try { lines = parseCsv(fs.readFileSync(f.file, 'utf8').replace(/^\ufeff/, '')).filter(({ cells }) => cells.some((c) => c.trim())); } catch { continue; }
    const head = (lines[0]?.cells ?? []).map((c) => clean(c));
    if (!columns.every((c) => head.includes(c))) continue;
    const at = (cells, c) => clean(cells[head.indexOf(c)] ?? '');
    const mine = lines.slice(1).filter(({ cells }) => at(cells, '몰아이디') === mall);
    if (!mine.length && lines.length > 1) continue; // 다른 쇼핑몰의 것
    const num = (t) => (/^-?\d+$/.test(t) ? Number(t) : 0);
    return { date: f.date, rows: mine.map(({ cells }) => ({ [when]: at(cells, label), ...Object.fromEntries(Object.entries(SALES_KEYS).map(([k, c]) => [k, num(at(cells, c))])) })).filter((r) => shape.test(r[when])) };
  }
  return null;
}
/* 그 쇼핑몰의 가장 최근 월별 매출: { date: 읽은 날, rows: [{month, orders, items, goods, shipping, discount, coupon, paid, refund, net}] }. 없으면 null */
export const readMonthlyFile = (shop, mall) => readSalesFile(shop, mall, MONTHLY_FILE, MONTHLY_COLUMNS, '월', 'month', /^\d{4}-\d{2}$/);
/* 그 쇼핑몰의 가장 최근 일별 매출: { date: 읽은 날, rows: [{day, orders, …, net}] }. 없으면 null */
export const readDailyFile = (shop, mall) => readSalesFile(shop, mall, DAILY_FILE, DAILY_COLUMNS, '날짜', 'day', /^\d{4}-\d{2}-\d{2}$/);

/* 그 쇼핑몰의 가장 최근 상품 목록: Map(상품코드 → {name, price, supply, category, image}). 없으면 빈 Map.
   image는 사진 주소(없으면 ''), 이미지 칸이 없는 파일이면 null(사진을 아직 읽지 않음) */
export function readGoodsFile(shop, mall) {
  const dir = inShop(shop, '받은파일');
  const names = listNames(dir).filter((n) => GOODS_FILE.test(n.normalize('NFC'))).sort((a, b) => (a.normalize('NFC') < b.normalize('NFC') ? 1 : -1));
  for (const n of names) {
    let lines;
    try { lines = parseCsv(fs.readFileSync(path.join(dir, n), 'utf8').replace(/^\ufeff/, '')).filter(({ cells }) => cells.some((c) => c.trim())); } catch { continue; }
    const head = (lines[0]?.cells ?? []).map((c) => clean(c));
    if (!GOODS_COLUMNS.every((c) => c === '이미지' || head.includes(c))) continue;
    const at = (cells, c) => clean(cells[head.indexOf(c)] ?? '');
    const rows = lines.slice(1).filter(({ cells }) => at(cells, '몰아이디') === mall);
    if (!rows.length) continue; // 다른 쇼핑몰의 것
    const num = (t) => (/^\d+$/.test(t) ? Number(t) : null);
    return new Map(rows.map(({ cells }) => [at(cells, '상품코드'), { name: at(cells, '상품명'), price: num(at(cells, '판매가')), supply: num(at(cells, '공급가')), category: at(cells, '분류'), image: head.includes('이미지') ? at(cells, '이미지') : null }]));
  }
  return new Map();
}

function saveReceived(shop, what, columns, rows, now) {
  const dir = inShop(shop, '받은파일');
  fs.mkdirSync(dir, { recursive: true });
  const text = '\ufeff' + [columns, ...rows].map(csvLine).join('');
  const day = localDate(now);
  for (const name of [`${day}_${what}.csv`, `${day}_${what}_${localHm(now)}.csv`, `${day}_${what}_${localHms(now)}.csv`]) {
    if (findName(dir, name)) continue;
    const tmp = path.join(dir, `.${process.pid}.tmp`);
    try {
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, path.join(dir, name));
      return name;
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  throw new StockError('같은 시각의 파일이 이미 있음');
}

/* CLAUDE.md에 적힌 가게 이름과 리오더 기간(일). 없거나 모름이면 null */
export function shopInfo(shop) {
  let text = '';
  try { text = fs.readFileSync(path.join(shop, 'CLAUDE.md'), 'utf8').normalize('NFC'); } catch { /* 없으면 모름 */ }
  const line = (label) => new RegExp(`^[ \\t]*[-*]?[ \\t]*${label}[ \\t]*:[ \\t]*(.*)$`, 'm').exec(text)?.[1].trim() || '';
  const name = line('가게 이름');
  const m = /(\d+(?:\.\d+)?)\s*(일|주|개월|달)/.exec(line('리오더가 들어오기까지'));
  const days = m ? Math.round(Number(m[1]) * { 일: 1, 주: 7, 개월: 30, 달: 30 }[m[2]]) : null;
  return { name: /^(모름|없음|\{.*\})$/.test(name) ? null : name || null, reorderDays: days || null };
}

/* 바뀌었는지 알아보는 표시 */
export function signature(shop) {
  const one = (p) => { const s = fs.statSync(p, { throwIfNoEntry: false }); return s ? `${s.mtimeMs}:${s.size}` : '-'; };
  const received = inShop(shop, '받은파일');
  return [...listNames(received).map((n) => `${n}:${one(path.join(received, n))}`), one(inShop(shop, '장부', '기록.csv')), one(inShop(shop, '장부', '실재고.csv')), one(inShop(shop, '장부', '상품정보.csv')), one(path.join(shop, 'CLAUDE.md'))].join('|');
}
