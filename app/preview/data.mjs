// 미리 보기의 자료: 지어낸 가게 하나를 날마다 팔리게 흉내 내고, 고른 모습(첫날, 몇 주, 알림 많음, 1년)대로
// 카페24에서 가져온 것과 같은 모양의 파일을 임시 매장 폴더에 쓴다. 상품, 숫자, 쇼핑몰 이름은 모두 지어낸 것이다.
// 쓰는 곳은 미리 보기의 임시 폴더뿐이다(옆에 .shopkit-preview 표시가 있어야 쓴다).
import fs from 'node:fs';
import path from 'node:path';
import { BOOK } from '../lib/book.mjs';
import { csvLine } from '../lib/csv.mjs';
import { DAILY_COLUMNS, GOODS_COLUMNS, MONTHLY_COLUMNS } from '../lib/shop.mjs';
import { COLUMNS } from '../lib/stockfile.mjs';

export const MALL = 'preview-shop';
export const MARK = '.shopkit-preview';
export const SCENES = [
  { id: 'first', name: '가져온 첫날' },
  { id: 'weeks', name: '몇 주 쌓임' },
  { id: 'alerts', name: '알림 많음' },
  { id: 'year', name: '1년치 매출' },
  { id: 'nocost', name: '원가 없음' },
  { id: 'short', name: '가져온 날이 적음' },
  { id: 'none', name: '아직 안 가져옴(예시)' },
];

const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const midnight = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

// rate: 품목 하나가 하루에 팔리는 수(평균). season: 달(1~12)마다 곱하는 수
const WINTER = [1.5, 1.3, 0.8, 0.5, 0.4, 0.3, 0.3, 0.4, 0.7, 1.1, 1.5, 1.7];
const ALL_YEAR = [0.9, 0.9, 1.1, 1.1, 1, 0.9, 0.8, 0.9, 1, 1.1, 1.1, 1.2];
const GOODS = [
  { code: 'P0000A01', name: '울 코트', category: '아우터', price: 189000, supply: 74000, colors: ['검정', '베이지'], sizes: ['S', 'M', 'L'], rate: 0.12, season: WINTER },
  { code: 'P0000A02', name: '패딩 조끼', category: '아우터', price: 98000, supply: 39000, colors: ['카키'], sizes: ['M', 'L'], rate: 0.3, season: WINTER },
  { code: 'P0000A03', name: '옥스퍼드 셔츠', category: '상의', price: 59000, supply: 21000, colors: ['흰색', '하늘'], sizes: ['M', 'L'], rate: 0.2, season: ALL_YEAR },
  { code: 'P0000A04', name: '라운드 니트', category: '상의', price: 72000, supply: 28000, colors: ['회색', '남색'], sizes: ['M', 'L'], rate: 0.16, season: WINTER },
  { code: 'P0000A05', name: '비니', category: '잡화', price: 32000, supply: 9000, colors: ['검정', '회색', '밤색'], sizes: ['FREE'], rate: 0.35, season: WINTER },
  { code: 'P0000A06', name: '머플러', category: '잡화', price: 45000, supply: null, colors: ['빨강'], sizes: ['FREE'], rate: 0.2, season: WINTER },
  { code: 'P0000A07', name: '와이드 팬츠', category: '하의', price: 69000, supply: 26000, colors: ['검정'], sizes: ['M', 'L'], rate: 0.22, season: ALL_YEAR },
];

/* 모습마다: 재고를 처음 가져온 날(오늘에서 며칠 전), 가져온 날들, 품목마다 판매를 바꾸는 것, 알림을 부르는 것들 */
const PLANS = {
  first: { start: 0, fetches: () => [0], dailyMonths: 3 },
  weeks: { start: 34, fetches: () => [...range(34, 14, 3), ...range(13, 0, 1)], dailyMonths: 12 },
  alerts: {
    start: 44, fetches: () => [...range(44, 21, 3), ...range(20, 9, 1)], dailyMonths: 12, reorderWeeks: 3,
    // 지난 7일에 급히 늘거나 줄고, 하나는 바닥나고, 하나는 안전재고 아래
    trend: (g, ago) => (g.code === 'P0000A07' && ago <= 15 ? 4 : g.code === 'P0000A03' && ago <= 15 ? 0.15 : 1),
    stock: { 'P0000A05/밤색': 6, 'P0000A02/카키/M': 9, 'P0000A01/검정/M': 5 },
    safe: { 'P0000A01/검정/M': 6 },
    lost: { at: 14, code: 'P0000A04/남색/L', qty: -3 }, // 두 번 가져온 사이에 판매 없이 3장이 빈다
    noPrice: 'P0000A06', noCost: 'P0000A04', unused: 'P0000A03/하늘/M',
  },
  year: { start: 380, fetches: () => [...range(380, 61, 7), ...range(60, 15, 2), ...range(14, 0, 1)], dailyMonths: 12 },
  // 원가(공급가)를 아는 상품이 둘뿐: 마진과 그 설명에 '원가를 모르는 …'이 보인다
  nocost: { start: 50, fetches: () => [...range(50, 15, 3), ...range(14, 0, 1)], dailyMonths: 12, noCost: ['P0000A01', 'P0000A03', 'P0000A04', 'P0000A05', 'P0000A07'] },
  // 가져온 지 아흐레: 견줄 앞 기간의 우리 자료가 모자라다
  short: { start: 9, fetches: () => range(9, 0, 1), dailyMonths: 2 },
};
function* rangeGen(from, to, step) { for (let d = from; d >= to; d -= step) yield d; }
const range = (from, to, step) => [...rangeGen(from, to, step)];

const optionsOf = (g) => g.colors.flatMap((c, ci) => g.sizes.map((s, si) => ({
  g, key: [g.code, c, ...(s === 'FREE' ? [] : [s])].join('/'), code: `${g.code}000${String.fromCharCode(65 + ci * g.sizes.length + si)}`,
  option: s === 'FREE' ? c : `${c}/${s}`, share: (s === 'M' ? 1.3 : s === 'S' ? 0.7 : 1) * [1, 0.75, 0.55][ci],
})));

/* 오늘(now)을 기준으로 그 모습의 파일들: { files: [[이름, 줄들, mtime]], book, info } */
export function scene(id, now = Date.now()) {
  const plan = PLANS[id];
  if (!plan) return null;
  let seed = 20261216;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const poisson = (l) => { let k = 0, p = 1; const L = Math.exp(-l); do { k++; p *= rnd(); } while (p > L); return k - 1; };
  const today = midnight(now), opts = GOODS.flatMap(optionsOf);
  const first = today - 380 * DAY; // 카페24 월별·일별 매출은 1년 넘게 거슬러 셈한다
  const fetchDays = plan.fetches().map((ago) => today - ago * DAY);
  const startDay = today - plan.start * DAY;
  // 날마다 품목마다 판매. 재고를 가져오기 시작한 날부터는 재고도 센다
  const sold = new Map(opts.map((o) => [o.code, 0]));
  const stock = new Map(), safe = new Map(), restocks = [];
  const daily = new Map(); // 날 → { orders, items, goods, … }
  const snaps = [];
  let fi = 0;
  for (let t = first; t <= today; t += DAY) {
    const ago = Math.round((today - t) / DAY), d = new Date(t), dow = d.getDay(), month = d.getMonth();
    if (t === startDay) for (const o of opts) {
      const left = plan.stock?.[o.key] ?? Math.round(o.g.rate * o.share * 30 * (plan.start > 60 ? 2 : 1.6) + 8);
      stock.set(o.code, left); safe.set(o.code, plan.safe?.[o.key] ?? 0);
    }
    let goods = 0, items = 0, orders = 0;
    for (const o of opts) {
      const lambda = o.g.rate * o.share * o.g.season[month] * (dow === 0 || dow === 6 ? 1.35 : 1) * (plan.trend?.(o.g, ago) ?? 1);
      let q = poisson(lambda);
      if (stock.has(o.code)) {
        q = Math.min(q, stock.get(o.code));
        stock.set(o.code, stock.get(o.code) - q);
        // 바닥나면 다음에 가져오는 날 리오더로 채운다(알림 모습의 바닥·품절 품목은 채우지 않는다)
        if (stock.get(o.code) <= 1 && !plan.stock?.[o.key] && ago > 3) { const n = Math.round(o.g.rate * o.share * 40 + 10); stock.set(o.code, stock.get(o.code) + n); restocks.push({ t, o, n }); }
      }
      sold.set(o.code, sold.get(o.code) + q);
      goods += q * o.g.price; items += q; orders += q ? Math.max(1, Math.round(q * 0.8)) : 0;
    }
    const discount = Math.round((goods * (0.03 + rnd() * 0.04)) / 100) * 100, shipping = orders * 3000 * (rnd() < 0.5 ? 1 : 0);
    const refund = rnd() < 0.06 && goods ? Math.round(goods * 0.3 / 1000) * 1000 : 0;
    const paid = goods + shipping - discount;
    daily.set(dayKey(t), { orders, items, goods, shipping, discount, coupon: 0, paid, refund, net: paid - refund });
    // 재고를 가져온 날: 그날 판매까지 든 재고
    if (fi < fetchDays.length && t === fetchDays[fi]) {
      if (plan.lost && ago === plan.lost.at) { const o = opts.find((x) => x.key === plan.lost.code); stock.set(o.code, stock.get(o.code) + plan.lost.qty); }
      const at = ago === 0 ? Math.max(t + 60000, Math.min(now - 40 * 60000, t + 21 * 3600000)) : t + (10 + (fi % 9)) * 3600000;
      snaps.push({ t, at, rows: opts.map((o) => [o.code, stock.get(o.code), sold.get(o.code), safe.get(o.code)]) });
      fi++;
    }
  }
  const files = [];
  const name = (t, what, at) => `${dayKey(t)}_${what}_${pad(new Date(at).getHours())}${pad(new Date(at).getMinutes())}.csv`;
  const byCode = new Map(opts.map((o) => [o.code, o]));
  for (const s of snaps) {
    files.push([name(s.t, '재고', s.at), [COLUMNS, ...s.rows.map(([code, left, total, sf]) => {
      const o = byCode.get(code), off = plan.unused === o.key;
      return [MALL, code, o.g.code, o.g.name, o.option, off ? '사용안함' : '사용함', '결제기준', off ? '-' : String(left), off ? '-' : String(sf), off ? '-' : String(total)];
    })], s.at]);
  }
  const last = snaps.at(-1);
  // 상품 목록(판매가, 공급가, 분류). 알림 모습에서는 한 상품의 판매가를 모른다
  files.push([name(last.t, '상품', last.at), [GOODS_COLUMNS, ...GOODS.map((g) => [MALL, g.code, g.name, plan.noPrice === g.code ? '' : g.price, [].concat(plan.noCost || []).includes(g.code) ? '' : g.supply ?? '', g.category])], last.at]);
  // 카페24 월별 매출: 이번 달까지 12달
  const months = [];
  for (let k = 11; k >= 0; k--) { const d = new Date(new Date(today).getFullYear(), new Date(today).getMonth() - k, 1); months.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`); }
  const sum = (month) => { const out = { orders: 0, items: 0, goods: 0, shipping: 0, discount: 0, coupon: 0, paid: 0, refund: 0, net: 0 }; for (const [k, v] of daily) if (k.startsWith(month)) for (const f in out) out[f] += v[f]; return out; };
  const cells = (v) => [v.orders, v.items, v.goods, v.shipping, v.discount, v.coupon, v.paid, v.refund, v.net];
  files.push([name(last.t, '월매출', last.at), [MONTHLY_COLUMNS, ...months.map((m) => [MALL, m, ...cells(sum(m))])], last.at]);
  // 카페24 일별 매출: 첫날은 세 달, 그 뒤로는 열두 달을 다 채운 모습
  const keep = new Set(months.slice(-plan.dailyMonths));
  files.push([name(last.t, '일매출', last.at), [DAILY_COLUMNS, ...[...daily].filter(([k]) => keep.has(k.slice(0, 7)) && k <= dayKey(last.t)).map(([k, v]) => [MALL, k, ...cells(v)])], last.at]);
  // 장부: 리오더로 채운 것(가져온 날 사이에 들어온 것으로 적는다)
  const book = [];
  for (const r of restocks) {
    const i = snaps.findIndex((s) => s.t >= r.t);
    if (i < 1) continue;
    book.push([dayKey(snaps[i].t), r.o.g.code, r.o.g.name, r.o.option, '리오더', String(r.n), `${dayKey(snaps[i - 1].t)}~${dayKey(snaps[i].t)}`, r.o.code, MALL]);
  }
  return { files, book: book.length ? [BOOK.columns, ...book] : null, reorderWeeks: plan.reorderWeeks ?? null };
}

/* 임시 매장 폴더(shop)를 그 모습으로 바꾼다. 옆에 표시 파일이 없으면 아무것도 하지 않는다(진짜 매장 폴더를 지우지 않게) */
export function writeScene(shop, id, now = Date.now()) {
  if (!fs.existsSync(path.join(path.dirname(shop), MARK))) throw new Error('미리 보기의 임시 폴더가 아니에요');
  const got = id === 'none' ? { files: [], book: null, reorderWeeks: null } : scene(id, now);
  if (!got) throw new Error(`모르는 모습: ${id}`);
  for (const dir of ['받은파일', '장부']) {
    const at = path.join(shop, dir);
    fs.mkdirSync(at, { recursive: true });
    for (const n of fs.readdirSync(at)) if (/\.csv$/i.test(n)) fs.rmSync(path.join(at, n), { force: true });
  }
  const put = (file, rows, mtime) => { fs.writeFileSync(file, '﻿' + rows.map(csvLine).join('')); if (mtime) fs.utimesSync(file, new Date(mtime), new Date(mtime)); };
  for (const [n, rows, mtime] of got.files) put(path.join(shop, '받은파일', n), rows, mtime);
  if (got.book) put(path.join(shop, '장부', `${BOOK.name}.csv`), got.book);
  fs.writeFileSync(path.join(shop, 'CLAUDE.md'), `# 가게 작업 규칙\n\n- 가게 이름: 미리 보기 가게\n- 재고를 세는 단위: 색상·사이즈\n- 리오더가 들어오기까지: ${got.reorderWeeks ? `${got.reorderWeeks}주` : '모름'}\n`);
  return id;
}
