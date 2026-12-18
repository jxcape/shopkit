// 메인 화면의 셈(insight.js): 알림이 울리는 때와 안 울리는 때, 판매가 기준 수익, 품목별 추이 딱지와 판단, 둥근 선.
// 문턱값은 docs/overview.md의 표와 같아야 한다. 값을 바꾸면 이 시험과 그 표를 같이 고친다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from '../lib/dashboard.mjs';
import '../web/ledger.js';
import '../web/insight.js';

const { Ledger, Insight } = globalThis;
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);

/* 가게 하나. items: { 상품코드: { name, sold: [가져올 때마다 그 사이 팔린 수], first, safe, options } }.
   end 날짜에 마지막으로 가져오고, 그 앞으로 every일마다 가져왔다. 첫 번째가 시작점이다 */
function shop(items, { end = '2026-12-14', every = 7, reorderDays = 21, goods = new Map(), book = [], example = false } = {}) {
  const n = Math.max(...Object.values(items).map((x) => x.sold.length)) + 1;
  const snapshots = [];
  for (let k = 0; k < n; k++) {
    const date = iso(Date.parse(end) - (n - 1 - k) * every * DAY), rows = new Map();
    for (const [code, x] of Object.entries(items)) {
      for (const opt of x.options ?? ['M']) {
        const share = (x.options ?? ['M']).length;
        const cum = x.sold.slice(0, k).reduce((a, b) => a + b, 0) / share;
        rows.set(`${code}:${opt}`, { 품목코드: `${code}:${opt}`, 상품코드: code, 상품명: x.name, 품목명: opt, 재고수량: String((x.first ?? 100) / share - cum), 안전재고: String(x.safe ?? 0), 총누적판매량: String(cum + (x.before ?? 0)), 재고관리사용: '사용함', 수량체크기준: '결제기준' });
      }
    }
    snapshots.push({ id: date, date, mtime: 0, rows, bad: new Set() });
  }
  const st = build({ snapshots, book, info: { reorderDays }, goods });
  return Ledger.state({ ...st, example });
}
const kinds = (S, today = '2026-12-14') => Insight.alerts(S, today).map((a) => a.kind);
const alert = (S, kind, today = '2026-12-14') => Insight.alerts(S, today).find((a) => a.kind === kind);

test('문턱값은 문서의 표와 같다', () => {
  assert.deepEqual(Insight.RULES, {
    staleDays: 8, changeRatio: 0.3, changeMinQty: 5, moneyMinQty: 10, jumpRatio: 2, jumpMinQty: 5, jumpMinDiff: 4, runOutMinQty: 2,
    stepMinQty: 2, stepRatio: 0.25, slowHalf: 0.5, soonWeeks: 2, stopWeeks: 12, sparkWeeks: 8, monthlyFrom: 28, minDays: 7,
  });
});

test('판매는 지난번에 가져온 다음 날부터 이번 날까지 고르게 나눈다', () => {
  const S = shop({ P1: { name: '코트', sold: [14] } }, { every: 14 });
  const D = Insight.days(S);
  assert.equal(D.covered, 14);
  assert.equal(D.daily[0][0], 0, '시작점의 날에는 판매가 없다');
  assert.deepEqual([...D.daily[0].slice(1)], new Array(14).fill(1));
  assert.deepEqual(Insight.weeks(D.daily[0], D.n), [7, 7]);
});

test('알림: 품절은 최근에 팔렸거나 자료가 짧을 때만', () => {
  const sold = shop({ P1: { name: '코트', first: 20, sold: [5, 5, 5, 5] } });
  assert.match(alert(sold, 'soldout').text, /코트 M 품절/);
  // 4주 넘게 안 팔리고 비어 있던 것은 조용하다
  assert.ok(!kinds(shop({ P1: { name: '코트', first: 10, sold: [10, 0, 0, 0, 0] } })).includes('soldout'));
  // 처음 가져온 날 이미 0이면 알린다(언제 팔렸는지 모른다)
  const day1 = shop({ P1: { name: '코트', first: 0, before: 10, sold: [] } });
  assert.ok(kinds(day1).includes('soldout'));
});

test('알림: 입고 전 품절 예상은 리오더 기간을 알고, 최근 4주에 2장 넘게 팔린 품목만', () => {
  const fast = shop({ P1: { name: '비니', first: 40, sold: [8, 8, 8, 8] } });
  assert.match(alert(fast, 'runout').text, /비니 M 입고 전 품절 예상 · 재고 8장 · 주평균 판매 8장/);
  assert.ok(!kinds(shop({ P1: { name: '비니', first: 40, sold: [8, 8, 8, 8] } }, { reorderDays: null })).includes('runout'), '리오더 기간을 모르면 울리지 않는다');
  assert.ok(kinds(shop({ P1: { name: '비니', first: 40, sold: [8, 8, 8, 8] } }, { reorderDays: null })).includes('noreorder'), '대신 리오더 기간을 묻는다');
  // 한 장 팔리고 한 장 남은 것은 속도를 믿지 않는다
  assert.ok(!kinds(shop({ P1: { name: '머플러', first: 2, sold: [0, 0, 0, 1] } })).includes('runout'));
});

test('알림: 안전재고 미달', () => {
  assert.match(alert(shop({ P1: { name: '셔츠', first: 50, safe: 30, sold: [5, 5, 5, 5] } }, { reorderDays: 7 }), 'safe').text, /셔츠 M 안전재고 미달 · 재고 30장 · 안전재고 30장/);
  assert.ok(!kinds(shop({ P1: { name: '셔츠', first: 50, safe: 0, sold: [5, 5, 5, 5] } }, { reorderDays: 7 })).includes('safe'), '안전재고 0은 정하지 않은 것');
});

test('알림: 판매 증감은 30% 넘게 그리고 5장 넘게 달라야 울린다', () => {
  const two = (a, b) => shop({ P1: { name: '코트', first: 500, sold: [b, a] } });
  assert.match(alert(two(4, 12), 'down').text, /최근 7일 판매 감소 \(직전 7일 대비\) · 판매량 12장 → 4장 \(-67%\)/);
  assert.equal(alert(two(18, 12), 'up').kind, 'up');
  assert.ok(!kinds(two(1, 3)).some((k) => k === 'down' || k === 'up'), '작은 가게의 한두 장(−67%)은 울리지 않는다');
  assert.ok(!kinds(two(7, 12)).includes('down'), '5장 차이는 아직이다');
  assert.ok(kinds(two(6, 12)).includes('down'), '6장 차이(−50%)는 울린다');
  assert.ok(!kinds(two(40, 32)).includes('up'), '25%는 울리지 않는다');
  // 두 7일이 다 차야 견준다
  assert.ok(!kinds(shop({ P1: { name: '코트', first: 500, sold: [30] } })).some((k) => k === 'down' || k === 'up'));
});

test('알림: 매출·마진 증감은 두 7일에 10장 이상 팔렸을 때만, 팔린 수가 그대로여도 비싼 것이 덜 팔리면 울린다', () => {
  const goods = new Map([['P1', { price: 200000, cost: 80000 }], ['P2', { price: 10000, cost: 4000 }]]);
  const S = shop({ P1: { name: '코트', first: 500, sold: [6, 1] }, P2: { name: '양말', first: 500, sold: [4, 9] } }, { goods });
  const a = alert(S, 'down');
  assert.match(a.text, /매출 1,240,000원 → 290,000원 \(-77%\).*마진/);
  const small = shop({ P1: { name: '코트', first: 500, sold: [3, 1] }, P2: { name: '양말', first: 500, sold: [2, 3] } }, { goods });
  assert.ok(!kinds(small).includes('down'), '9장으로는 매출을 비교하지 않는다');
});

test('알림: 급상승 품목은 그 전 주들 평균의 두 배, 5장 이상, 4장 넘게 늘어야', () => {
  assert.match(alert(shop({ P1: { name: '비니', first: 500, sold: [3, 3, 3, 9] } }), 'jump').text, /비니 판매 급증 · 최근 7일 9장 \(직전 2주 평균 3장\)/);
  assert.ok(!kinds(shop({ P1: { name: '비니', first: 500, sold: [1, 1, 1, 4] } })).includes('jump'), '4장은 적다');
  assert.ok(!kinds(shop({ P1: { name: '비니', first: 500, sold: [5, 5, 5, 9] } })).includes('jump'), '두 배가 안 된다');
});

test('알림: 이력에 문제가 될 것 — 재고 갱신 지연, 사유 미확인, 판매가·원가 미등록, 재고관리 미사용', () => {
  const S = shop({ P1: { name: '코트', first: 100, sold: [5, 5] } });
  assert.ok(!kinds(S, '2026-12-21').includes('stale'), '7일은 아직');
  assert.match(alert(S, 'stale', '2026-12-22').text, /마지막 재고 가져오기 8일 전/);
  assert.equal(alert(S, 'stale', '2026-12-22').action.type, 'fetch');
  assert.ok(!kinds({ ...S, example: true }, '2027-01-30').includes('stale'), '예시 숫자에서는 울리지 않는다');
  assert.equal(alert(S, 'noprice').text, '판매가 미등록 상품 1개 · 매출에서 제외');
  const priced = shop({ P1: { name: '코트', first: 100, sold: [5, 5] } }, { goods: new Map([['P1', { price: 100000, cost: null }]]) });
  assert.deepEqual([kinds(priced).includes('noprice'), alert(priced, 'nocost').text], [false, '원가 미등록 상품 1개 · 마진에서 제외']);
  const cards = { ...S, cards: [{ code: 'P1:M', label: '코트 M', qty: 30, from: '2026-11-30', to: '2026-12-07' }], unused: 2, unusedNames: ['샘플 1', '샘플 2'] };
  assert.equal(alert(cards, 'unexplained').text, '코트 M 재고 30장 증가 · 사유 미확인');
  assert.equal(alert(cards, 'unexplained').action.type, 'ask');
  assert.equal(alert(cards, 'unused').text, '재고관리 미사용 품목 2개 · 계산에서 제외 · 샘플 1, 샘플 2');  // 실재고가 카페24와 다르거나 재고가 0보다 적은 품목은 '재고 불일치' 보기로 가는 알림 하나
  assert.ok(!kinds(S).includes('mismatch'));
  const marked = (kind, gone = false) => ({ ...S, computed: { ...S.computed, options: S.computed.options.map((o) => ({ ...o, alert_kind: kind, gone })) } });
  const n = S.computed.options.length;
  assert.equal(alert(marked('count'), 'mismatch').text, `재고 불일치 품목 ${n}개`);
  assert.equal(alert(marked('negative'), 'mismatch').text, `재고 불일치 품목 ${n}개`);
  assert.deepEqual(alert(marked('count'), 'mismatch').action, { type: 'view', view: 'check' });
  assert.ok(!kinds(marked('count', true)).includes('mismatch'), '카페24에서 없어진 품목은 세지 않는다');
});

test('알림은 급한 순: 품절 > 입고 전 품절 예상 > 안전재고 > 판매 감소 > 판매 급증 > 판매 증가 > 사유 미확인 > 판매가·원가 미등록. 없으면 빈 목록', () => {
  const S = shop({
    P1: { name: '코트', first: 20, sold: [5, 5, 5, 5] }, P2: { name: '비니', first: 60, sold: [3, 3, 3, 30] },
    P3: { name: '셔츠', first: 300, safe: 297, sold: [1, 1, 1, 1] },
  });
  const list = Insight.alerts({ ...S, cards: [{ code: 'P1:M', label: '코트 M', qty: -2, from: 'a', to: 'b' }] }, '2026-12-14');
  const order = list.map((a) => a.kind);
  assert.deepEqual(order.filter((k) => ['soldout', 'runout', 'safe', 'jump', 'up', 'unexplained', 'noprice'].includes(k)), ['soldout', 'runout', 'safe', 'jump', 'up', 'unexplained', 'noprice']);
  assert.deepEqual(list.map((a) => a.level), list.map((a) => a.level).slice().sort((a, b) => b - a));
  assert.deepEqual(Insight.alerts(shop({ P1: { name: '코트', first: 500, sold: [5, 5, 5, 5] } }, { goods: new Map([['P1', { price: 10, cost: 5 }]]) }), '2026-12-14'), []);
});

test('수익: 판매가 × 팔린 수. 원가를 아는 상품만 마진에 넣고, 모르는 상품 수를 센다', () => {
  const goods = new Map([['P1', { price: 100000, cost: 40000 }], ['P2', { price: 30000, cost: null }], ['P3', { price: null, cost: null }]]);
  const S = shop({ P1: { name: '코트', first: 500, sold: [7, 7, 7, 7, 7] }, P2: { name: '비니', first: 500, sold: [14, 14, 14, 14, 14] }, P3: { name: '양말', first: 500, sold: [7, 7, 7, 7, 7] } }, { end: '2026-11-30', goods });
  const p = Insight.profit(S);
  assert.equal(p.mode, 'month');
  assert.deepEqual([p.noPrice, p.noCost], [1, 1]);
  // 시작점이 10월 26일이라 11월은 30일 모두 안다: 하루에 코트 1장, 비니 2장, 양말 1장(판매가 모름)
  const nov = p.bars.find((b) => b.key === '2026-11');
  assert.deepEqual([Math.round(nov.qty), Math.round(nov.revenue), Math.round(nov.margin), nov.partial, nov.current], [30 * 4, 30 * (100000 + 60000), 30 * 60000, false, false]);
  assert.deepEqual([p.bars[0].partial, p.bars[0].firstDay], [true, 27]);
  assert.deepEqual(p.bars.map((b) => b.key), ['2026-10', '2026-11'], '10월 27일부터');
});

test('수익: 이번 달은 진행 중이고 지난달 같은 날짜까지와 견준다. 한 달이 안 되면 7일씩, 7일이 안 되면 쌓이는 중', () => {
  const goods = new Map([['P1', { price: 10000, cost: 4000 }]]);
  const S = shop({ P1: { name: '코트', first: 9000, sold: new Array(10).fill(70) } }, { end: '2026-12-14', goods });
  const p = Insight.profit(S);
  const [oct, nov, dec] = p.bars.slice(-3);
  assert.deepEqual([oct.partial, nov.partial, nov.current, dec.current, dec.lastDay], [true, false, false, true, 14]);
  assert.equal(nov.change, null, '앞 달이 일부면 견주지 않는다');
  assert.equal(Math.round(dec.change.revenue * 100), 0, '하루 10장씩: 12월 1~14일과 11월 1~14일은 같다');
  assert.equal(dec.change.sameDays, 14);
  const weekly = Insight.profit(shop({ P1: { name: '코트', first: 900, sold: [7, 14, 21] } }, { goods }));
  assert.deepEqual([weekly.mode, weekly.bars.map((b) => b.qty)], ['week', [7, 14, 21]]);
  assert.equal(Math.round(weekly.bars[2].change.revenue * 100), 50);
  const wait = Insight.profit(shop({ P1: { name: '코트', first: 900, sold: [3] } }, { every: 3, goods }));
  assert.deepEqual([wait.mode, wait.covered, wait.sofar.qty, wait.sofar.revenue], ['wait', 3, 3, 30000]);
  const first = Insight.profit(shop({ P1: { name: '코트', first: 900, sold: [] } }, { goods }));
  assert.deepEqual([first.mode, first.covered, first.bars], ['wait', 0, []]);
});

test('딱지: 다섯 가지와 자료 부족. 한두 장의 흔들림은 판매 유지', () => {
  const b = (...v) => Insight.badgeOf(v); // 새것부터
  assert.equal(b(12, 6, 3), 'rising', '느는 폭이 커진다');
  assert.equal(b(10, 4, 4), 'rising', '막 늘기 시작했다');
  assert.equal(b(14, 13, 5), 'slowing', '늘지만 느는 폭이 절반 아래로');
  assert.equal(b(12, 9, 3), 'slowing');
  assert.equal(b(6, 6, 7), 'steady');
  assert.equal(b(3, 2, 1), 'steady', '1장씩은 흔들림');
  assert.equal(b(5, 3, 3), 'steady', '2장 차이는 아직이다');
  assert.equal(b(3, 9, 9), 'falling');
  assert.equal(b(0, 0, 4), 'stopped');
  assert.equal(b(0, 0), 'stopped', '두 주 내리 0이면 두 주만으로도 멈춤');
  assert.equal(b(5, 3), 'gathering');
  assert.equal(b(), 'gathering');
});

test('품목별 추이: 판단은 리오더 기간과 남은 재고 ÷ 속도로, 급한 순으로', () => {
  const S = shop({
    P1: { name: '코트', first: 70, sold: [7, 7, 7, 7] },      // 42장 남음, 주 7장 → 6주: 리오더 3주 + 2주보다 길다
    P2: { name: '비니', first: 52, sold: [7, 7, 7, 7] },      // 24장 → 3.4주
    P3: { name: '셔츠', first: 40, sold: [7, 7, 7, 7] },      // 12장 → 1.7주
    P4: { name: '양말', first: 30, sold: [5, 5, 0, 0] },      // 멈춤
    P5: { name: '조끼', first: 20, sold: [5, 5, 5, 5] },      // 품절
    P6: { name: '니트', first: 400, sold: [9, 9, 9, 3] },     // 판매 감소, 오래 버팀
  });
  const items = Insight.items(S);
  assert.deepEqual(Object.fromEntries(items.map((x) => [x.item, x.decisionText])), {
    셔츠: '리오더 필요', 조끼: '품절 · 리오더 검토', 비니: '2주 내 리오더 검토', 코트: '추이 관찰', 양말: '리오더 중단', 니트: '리오더 중단',
  });
  assert.deepEqual(items.slice(0, 4).map((x) => x.item), ['셔츠', '조끼', '비니', '코트']);
  const shirt = items.find((x) => x.item === '셔츠');
  assert.deepEqual([shirt.v.slice(0, 4), shirt.left, Math.round(shirt.cover * 10) / 10, shirt.label], [[7, 7, 7, 7], 12, 1.7, '판매 유지']);
  assert.equal(items.find((x) => x.item === '니트').label, '판매 감소');
  const unknown = Insight.items(shop({ P1: { name: '코트', first: 70, sold: [7, 7, 7, 7] } }, { reorderDays: null }));
  assert.equal(unknown[0].decisionText, '리오더 기간 미입력');
  const day1 = Insight.items(shop({ P1: { name: '코트', first: 70, sold: [] } }));
  assert.deepEqual([day1[0].label, day1[0].decisionText, day1[0].v], ['', '–', []]);
});

test('둥근 선: 점을 모두 지나고, 두 점 사이를 넘치지 않으며, 0 아래로 내려가지 않는다', () => {
  const ys = [0, 0, 30, 2, 2, 25, 0, 0, 0, 40];
  const pts = ys.map((v, i) => [i * 20, 200 - v * 5]);
  const d = Insight.curve(pts);
  const segs = [...d.matchAll(/C([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)/g)].map((m) => m.slice(1).map(Number));
  assert.equal(segs.length, ys.length - 1);
  segs.forEach(([, c1, , c2, x1, y1], i) => {
    const y0 = pts[i][1];
    assert.deepEqual([x1, y1], pts[i + 1], '다음 점을 지난다');
    // 3차 베지어는 조절점들이 만든 테두리 안에 있다. 조절점이 두 점 사이에 있으면 곡선도 그 사이에 있다
    const lo = Math.min(y0, y1) - 0.06, hi = Math.max(y0, y1) + 0.06;
    assert.ok(c1 >= lo && c1 <= hi && c2 >= lo && c2 <= hi, `구간 ${i}: ${y0}→${y1} 조절점 ${c1}, ${c2}`);
  });
  assert.match(d, /^M0\.0 200\.0 C/);
  assert.equal(Insight.curve([[0, 1], [5, 2]]), 'M0.0 1.0 L5.0 2.0');
});

test('판매 흐름과 재고 표의 마진도 원가를 모르는 상품은 넣지 않는다(모르는 원가를 0으로 셈하지 않는다)', () => {
  const goods = new Map([['P1', { price: 100, cost: 40 }], ['P2', { price: 50, cost: null }]]);
  const S = shop({ P1: { name: '코트', first: 100, sold: [2, 2] }, P2: { name: '비니', first: 100, sold: [4, 4] } }, { goods });
  const by = Object.fromEntries(S.computed.options.map((o) => [o.item, [o.revenue, o.margin, o.price, o.cost]]));
  assert.deepEqual(by, { 코트: [400, 240, 100, 40], 비니: [400, 0, 50, null] });
  const week = S.computed.weekly.weeks.at(-1).items;
  assert.deepEqual([week.코트.margin, week.비니.margin, week.비니.revenue], [120, 0, 200]);
  const day = Ledger.daily(S.settings, S.options, S.records);
  assert.equal(day.options[1].margin.reduce((a, b) => a + b, 0), 0);
});

test('수익: 카페24 월별 매출이 있으면 우리가 다 세지 못한 달을 그것으로 채운다. 다 센 달은 우리 셈, 증감은 같은 셈끼리만', () => {
  const goods = new Map([['P1', { price: 10000, cost: 4000 }]]);
  const m = (month, net) => ({ month, orders: Math.round(net / 10000), items: 1, goods: net, shipping: 0, discount: 0, coupon: 0, paid: net, refund: 0, net });
  // 우리 자료는 11월 9일부터(11월은 일부), 12월 14일까지
  const items = { P1: { name: '코트', first: 9000, sold: [70, 70, 70, 70, 70] } };
  const monthly = { date: '2026-12-14', rows: [m('2026-07', 0), m('2026-08', 0), m('2026-09', 900000), m('2026-10', 1200000), m('2026-11', 2000000), m('2026-12', 1300000)] };
  const S = shop(items, { goods });
  const p = Insight.profit({ ...S, monthly });
  assert.equal(p.mode, 'month');
  assert.deepEqual(p.bars.map((b) => [b.key, b.source]), [['2026-09', 'cafe24'], ['2026-10', 'cafe24'], ['2026-11', 'cafe24'], ['2026-12', 'own']], '매출이 처음 있던 9월부터. 11월은 우리가 일부만 세어 카페24');
  const [sep, oct, nov, dec] = p.bars;
  assert.deepEqual([oct.revenue, oct.margin, Math.round(oct.change.revenue * 100), sep.change], [1200000, null, 33, null]);
  assert.deepEqual([nov.current, dec.crossSource, dec.change, dec.ext.net], [false, true, null, 1300000], '12월은 우리 셈(마진 있음), 카페24 숫자는 말풍선에');
  assert.ok(dec.margin > 0 && dec.current);
  // 판매가를 모르는 상품이 팔린 달은 카페24
  const half = shop({ P1: { name: '코트', first: 9000, sold: [70, 70, 70, 70, 70, 70, 70, 70, 70] }, P2: { name: '양말', first: 900, sold: [7, 7, 7, 7, 7, 7, 7, 7, 7] } }, { goods });
  assert.deepEqual(Insight.profit({ ...half, monthly }).bars.map((b) => [b.key, b.source]).slice(-3), [['2026-10', 'cafe24'], ['2026-11', 'cafe24'], ['2026-12', 'cafe24']]);
  // 자료가 며칠뿐이어도 카페24 숫자가 있으면 달마다. 그달이 진행 중이면 읽은 날까지
  const short = Insight.profit({ ...shop(items, { goods, every: 1 }), monthly });
  assert.deepEqual([short.mode, short.bars.at(-1).source, short.bars.at(-1).current, short.bars.at(-1).lastDay], ['month', 'cafe24', true, 14]);
  // 카페24에 매출이 하나도 없으면(빈 가게) 없는 것과 같다
  const empty = { date: '2026-12-14', rows: [m('2026-11', 0), m('2026-12', 0)] };
  assert.deepEqual([Insight.profit({ ...shop(items, { goods, every: 1 }), monthly: empty }).mode, Insight.profit({ ...S, monthly: empty }).hasExt], ['wait', false]);
});
