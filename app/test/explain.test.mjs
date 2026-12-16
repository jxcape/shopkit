// 흐름 후보 1의 셈: 고른 기간(달, 7일, 날)이 앞 기간과 얼마나 다른지와 그 차이를 품목마다 나눈 것, 그리고 한계(원가 모름, 앞 기간 자료 모자람, 팔린 수가 적음, 며칠치를 나눈 날).
// 날마다 팔린 수를 정해 둔 가게를 만들어, 기대값을 손으로 센 값과 견준다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from '../lib/dashboard.mjs';
import '../web/ledger.js';
import '../web/insight.js';

const { Insight, Ledger } = globalThis;
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);

/* 가게: start 날짜에 처음 가져오고, 그 뒤로 every일마다 가져온다. sold(item, date)가 그날 팔린 수 */
function shop({ start, end, every = 1, sold, goods, monthly = null }) {
  const items = Object.keys(goods), snapshots = [], total = Object.fromEntries(items.map((k) => [k, 0]));
  for (let t = Date.parse(start); t <= Date.parse(end); t += DAY) {
    const date = iso(t);
    if (date > start) for (const k of items) total[k] += sold(k, date);
    if ((t - Date.parse(start)) / DAY % every !== 0 && date !== end) continue;
    const rows = new Map(items.map((k) => [`${k}:M`, { 품목코드: `${k}:M`, 상품코드: k, 상품명: goods[k].name, 품목명: 'M', 재고수량: String(10000 - total[k]), 안전재고: '0', 총누적판매량: String(total[k]), 재고관리사용: '사용함', 수량체크기준: '결제기준' }]));
    snapshots.push({ id: date, date, mtime: 0, rows, bad: new Set() });
  }
  const st = build({ snapshots, goods: new Map(items.map((k) => [k, { price: goods[k].price, cost: goods[k].cost }])), monthly });
  return Ledger.state(st);
}
const day = (date) => Number(date.slice(8, 10));

test('달: 진행 중인 달은 지난달의 같은 날까지와 견주고, 그 차이를 품목마다 나눈다. 원가를 모르는 품목은 마진에서 빠졌다고 알린다', () => {
  // 코트(1만원, 원가 4천원): 11월은 날마다 2장, 12월은 날마다 3장. 비니(5천원, 원가 모름): 11월 날마다 4장, 12월 날마다 2장
  const S = shop({ start: '2026-10-31', end: '2026-12-14', goods: { P1: { name: '코트', price: 10000, cost: 4000 }, P2: { name: '비니', price: 5000, cost: null } },
    sold: (k, d) => (k === 'P1' ? (d < '2026-12-01' ? 2 : 3) : (d < '2026-12-01' ? 4 : 2)) });
  const D = Insight.days(S), p = Insight.profit(S, D), dec = p.bars.at(-1);
  assert.deepEqual([dec.key, dec.source, dec.current], ['2026-12', 'own', true]);
  const e = Insight.explain(S, D, { kind: 'month', first: dec.first, last: '2026-12-14', source: dec.source });
  assert.deepEqual([e.now.from, e.now.to, e.before.from, e.before.to], ['2026-12-01', '2026-12-14', '2026-11-01', '2026-11-14']);
  // 12월 1~14일: 코트 42장 42만원, 비니 28장 14만원 = 56만원. 11월 1~14일: 코트 28장 28만원, 비니 56장 28만원 = 56만원
  assert.deepEqual([e.now.qty, e.now.revenue, e.before.qty, e.before.revenue], [70, 560000, 84, 560000]);
  assert.deepEqual([e.delta.revenue, e.ratio.revenue, e.delta.qty], [0, 0, -14]);
  // 마진은 원가를 아는 코트만: 42장 × 6천 = 25.2만, 28장 × 6천 = 16.8만
  assert.deepEqual([e.now.margin, e.before.margin, e.delta.margin], [252000, 168000, 84000]);
  // 품목마다: 코트 +14만원, 비니 −14만원(차이가 같으면 이름 순)
  assert.deepEqual(e.items.map((x) => [x.item, x.delta]), [['비니', -140000], ['코트', 140000]]);
  assert.deepEqual(e.limits.map((l) => l.kind), ['noCost']);
  assert.deepEqual(e.limits[0].items, ['비니']);
  // 지난 달(11월, 다 찬 달)은 10월 전체와 견준다. 10월은 31일 하루만 있으니(시작점) 자료가 모자라다
  const nov = p.bars.find((b) => b.key === '2026-11');
  const en = Insight.explain(S, D, { kind: 'month', first: nov.first, last: nov.last, source: nov.source });
  assert.deepEqual([en.before, en.limits.map((l) => l.kind), en.limits[0].have, en.limits[0].need], [null, ['short'], 0, 31]);
});

test('날: 한 주 전 같은 요일과 견주고, 팔린 수가 적으면 믿기 어렵다고, 며칠치를 고르게 나눈 날이면 그렇다고 알린다', () => {
  const goods = { P1: { name: '코트', price: 10000, cost: 4000 } };
  // 날마다 가져옴: 12월 14일 3장, 12월 7일 1장
  const S = shop({ start: '2026-11-30', end: '2026-12-14', goods, sold: (k, d) => (d === '2026-12-14' ? 3 : d === '2026-12-07' ? 1 : 0) });
  const D = Insight.days(S);
  const e = Insight.explain(S, D, { kind: 'day', first: '2026-12-14', last: '2026-12-14', source: 'own' });
  assert.deepEqual([e.before.from, e.now.revenue, e.before.revenue, e.delta.revenue, e.ratio.revenue], ['2026-12-07', 30000, 10000, 20000, 2]);
  assert.deepEqual(e.limits.map((l) => l.kind), ['few']);
  assert.equal(e.limits[0].qty, 4);
  // 7일마다 가져오면 그날 값은 7일치를 나눈 것이다
  const W = shop({ start: '2026-11-16', end: '2026-12-14', every: 7, goods, sold: () => 2 });
  const DW = Insight.days(W);
  const ew = Insight.explain(W, DW, { kind: 'day', first: '2026-12-14', last: '2026-12-14', source: 'own' });
  assert.deepEqual(ew.limits.map((l) => [l.kind, l.days ?? l.qty]), [['few', 4], ['spread', 7]]);
});

test('7일: 그 전 7일과 견준다. 판매가를 모르면 팔린 수로 센다', () => {
  const S = shop({ start: '2026-11-30', end: '2026-12-14', goods: { P1: { name: '코트', price: null, cost: null }, P2: { name: '비니', price: null, cost: null } },
    sold: (k, d) => (k === 'P1' ? (day(d) > 7 ? 2 : 1) : 1) });
  const D = Insight.days(S);
  const e = Insight.explain(S, D, { kind: 'week', first: '2026-12-08', last: '2026-12-14', source: 'own' });
  assert.equal(e.money, false);
  assert.deepEqual([e.before.from, e.before.to, e.now.qty, e.before.qty, e.delta.qty], ['2026-12-01', '2026-12-07', 21, 14, 7]);
  assert.deepEqual(e.items.map((x) => [x.item, x.delta]), [['코트', 7]]);
  assert.deepEqual(e.limits, []);
});

test('카페24 집계의 달: 우리 자료가 그달을 다 담지 못하면 카페24 순매출로만 견주고, 품목별 숫자는 없다고 알린다. 진행 중인 달은 견주지 않는다', () => {
  const m = (month, net) => ({ month, orders: 1, items: 1, goods: net, shipping: 0, discount: 0, coupon: 0, paid: net, refund: 0, net });
  const monthly = { date: '2026-12-14', rows: [m('2026-10', 800000), m('2026-11', 1000000), m('2026-12', 300000)] };
  const S = shop({ start: '2026-11-20', end: '2026-12-14', goods: { P1: { name: '코트', price: 10000, cost: 4000 } }, sold: () => 1, monthly });
  const D = Insight.days(S), p = Insight.profit(S, D);
  const nov = p.bars.find((b) => b.key === '2026-11');
  assert.equal(nov.source, 'cafe24');
  const e = Insight.explain(S, D, { kind: 'month', first: nov.first, last: nov.last, source: nov.source });
  assert.deepEqual([e.ext, e.now.revenue, e.before.revenue, e.delta.revenue, e.ratio.revenue, e.items], [true, 1000000, 800000, 200000, 0.25, []]);
  assert.deepEqual(e.limits.map((l) => l.kind), ['noItems']);
  const dec = Insight.explain(S, D, { kind: 'month', first: '2026-12-01', last: '2026-12-14', source: 'cafe24' });
  assert.equal(dec.ext, false, '12월은 우리 자료가 1일부터 14일까지 다 있어 우리 셈으로 본다');
});
