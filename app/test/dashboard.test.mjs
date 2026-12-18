import assert from 'node:assert/strict';
import test from 'node:test';
import { build, labelOf, pastDays, soldSince, splitOption } from '../lib/dashboard.mjs';
import { example } from '../lib/example.mjs';
import '../web/ledger.js';

const { Ledger } = globalThis;
/* snap('2026-03-02', { 'P1 M': [재고, 누적], … }). 품목코드는 'P1:M'이고, 다섯째 칸으로 화면에 보이는 이름만 바꿀 수 있다 */
const snap = (id, items) => ({
  id, date: id.slice(0, 10), mtime: 0, bad: new Set(),
  rows: new Map(Object.entries(items).map(([k, [stock, total, use = '사용함', basis = '결제기준', shown]]) => {
    const [code, option] = k.split(' ');
    return [`${code}:${option}`, { 품목코드: `${code}:${option}`, 상품코드: code, 상품명: code === 'P1' ? '코트' : code === 'P2' ? '비니' : '셔츠', 품목명: shown ?? option, 재고관리사용: use, 수량체크기준: basis, 재고수량: String(stock), 안전재고: '0', 총누적판매량: String(total) }];
  })),
});
const line = (날짜, 종류, 수량, 메모 = '', 품목명 = 'M', 상품코드 = 'P1') => ({ 날짜, 품목코드: `${상품코드}:${품목명}`, 상품코드, 상품명: '코트', 품목명, 종류, 수량, 메모, cells: [] });
const run = (snapshots, book, info, counts) => { const st = build({ snapshots, book, info, counts }); return st && { ...st, ...Ledger.state(st) }; };
const A = '2026-03-02', B = '2026-03-09', C = '2026-03-16';

test('자료가 없으면 아무것도 만들지 않는다', () => assert.equal(run([]), null));

test('첫 자료는 기초: 숫자는 나오고 판매 흐름에는 들어가지 않는다', () => {
  const s = run([snap(A, { 'P1 M': [10, 40] })]);
  const o = s.computed.options[0];
  assert.deepEqual([o.made, o.sold, o.left, o.sold_ratio], [50, 40, 10, 0.8]);
  assert.equal(o.rate4, 0);
  assert.equal(o.status, 'unknown');
  assert.equal(s.computed.weekly.weeks.flatMap((w) => w.options.map((x) => x.sales)).reduce((a, b) => a + b, 0), 0);
  assert.equal(Ledger.daily(s.settings, s.options, s.records).options[0].sales.reduce((a, b) => a + b, 0), 0);
  const f = Ledger.itemFlow(s.settings, s.options, s.records, '코트');
  assert.deepEqual([f.sold, f.cum, f.stock, f.steps.map((x) => x.kind)], [[0], [40], [10], ['기초']]);
  assert.deepEqual([s.start, s.prev, s.lastSold, s.cards], [A, null, null, []]);
});

test('두 번째 자료부터 판매가 쌓인다', () => {
  const s = run([snap(A, { 'P1 M': [10, 40] }), snap(B, { 'P1 M': [3, 47] })], [], { reorderDays: 21 });
  const o = s.computed.options[0];
  assert.deepEqual([o.made, o.sold, o.left], [50, 47, 3]);
  assert.equal(o.rate4, 7); // 한 주에 7장. 4로 나누지 않는다
  assert.equal(o.alert_kind, 'reorder');
  assert.equal(s.lastSold, 7);
  assert.deepEqual(s.computed.weekly.weeks.map((w) => w.options[0].sales), [0, 7]);
  assert.equal(run([snap(A, { 'P1 M': [10, 40] }), snap(B, { 'P1 M': [3, 47] })]).computed.options[0].alert_kind, ''); // 리오더 기간을 모르면 알리지 않는다
});

test('4주가 넘으면 최근 4주만 센다', () => {
  const days = ['2026-03-02', '2026-03-09', '2026-03-16', '2026-03-23', '2026-03-30', '2026-04-06'];
  const s = run(days.map((d, i) => snap(d, { 'P1 M': [100 - i * 4 - (i > 0 ? 20 : 0), 40 + i * 4 + (i > 0 ? 20 : 0)] })));
  assert.equal(s.computed.options[0].rate4, 4); // 첫 주에 24장, 그 뒤 네 주에 4장씩
});

test('설명이 필요한 품목이 카드가 되고, 적으면 사라진다', () => {
  const two = [snap(A, { 'P1 블랙/M': [10, 40], 'P2 -': [20, 5] }), snap(B, { 'P1 블랙/M': [38, 42], 'P2 -': [18, 5] })];
  const s = run(two);
  assert.deepEqual(s.cards.map((c) => [c.label, c.qty, c.from, c.to, c.justRead]), [['코트 블랙 M', 30, A, B, false], ['비니', -2, A, B, true]]);
  // 답하기 전에도 재고는 카페24와 같다
  assert.deepEqual(s.computed.options.map((o) => o.left), [38, 18]);
  const t = run(two, [line(B, '리오더', 30, `${A}~${B}`, '블랙/M'), line(B, '씨딩', -2, `${A}~${B}`, '-', 'P2')]);
  assert.deepEqual(t.cards, []);
  assert.deepEqual(t.computed.options.map((o) => [o.made, o.sold, o.left, o.out_other]), [[80, 42, 38, 0], [25, 5, 18, 2]]);
  // 일부만 적으면 나머지를 묻는다
  assert.deepEqual(run(two, [line(B, '리오더', 28, `${A}~${B}`, '블랙/M')]).cards.map((c) => c.qty), [2, -2]);
});

test('돌아온 옷: 카페24가 재고를 되돌렸으면 묻지 않고, 아니면 묻는다', () => {
  const back = run([snap(A, { 'P1 M': [10, 40] }), snap(B, { 'P1 M': [11, 39] })]);
  assert.deepEqual(back.cards, []);
  assert.deepEqual([back.computed.options[0].sold, back.computed.options[0].left], [39, 11]);
  const two = [snap(A, { 'P1 M': [10, 40] }), snap(B, { 'P1 M': [10, 39] })];
  assert.deepEqual(run(two).cards.map((c) => c.qty), [-1]);
  const o = run(two, [line(B, '반품(판매 불가)', -1, `${A}~${B}`)]).computed.options[0];
  assert.deepEqual([o.sold, o.left, o.out_other], [39, 10, 1]); // 환불은 판매에서 한 번만 뺀다
});

test('말로 먼저 적은 것은 다시 묻지 않는다', () => {
  const told = [line('2026-03-05', '지인 판매', -1, '')];
  // 카페24 재고도 고쳤으면 같은 일이다
  const fixed = run([snap(A, { 'P1 M': [10, 40] }), snap(B, { 'P1 M': [9, 40] })], told);
  assert.deepEqual([fixed.cards, fixed.computed.options[0].left, fixed.computed.options[0].sold], [[], 9, 41]);
  // 안 고쳤으면 카페24보다 한 장 적게 보인다
  const notYet = run([snap(A, { 'P1 M': [10, 40] }), snap(B, { 'P1 M': [10, 40] })], told);
  assert.deepEqual([notYet.cards, notYet.computed.options[0].left], [[], 9]);
  // 다음 주에 고쳤으면 그때 맞춰진다
  const later = run([snap(A, { 'P1 M': [10, 40] }), snap(B, { 'P1 M': [10, 40] }), snap(C, { 'P1 M': [9, 40] })], told);
  assert.deepEqual([later.cards, later.computed.options[0].left], [[], 9]);
  // 기초보다 앞의 일은 기초 재고에 이미 들어 있다
  assert.equal(run([snap(B, { 'P1 M': [10, 40] })], told).computed.options[0].left, 10);
});

test('예전에 모름으로 적은 줄은 미확인 종류로 셈에 들어간다', () => {
  const told = [line(B, '모름', 5, `${A}~${B}`)];
  const s = run([snap(A, { 'P1 M': [10, 40] }), snap(B, { 'P1 M': [15, 40] })], told);
  assert.deepEqual([s.cards, s.computed.options[0].left, s.records.filter((r) => r.src === 'book').map((r) => [r.type, r.qty])], [[], 15, [['미확인', 5]]]);
});

test('사이에 있던 재고 파일을 지워도 이미 적은 것을 다시 묻지 않는다', () => {
  const told = [line(B, '리오더', 30, `${A}~${B}`)];
  const s = run([snap(A, { 'P1 M': [10, 40] }), snap(C, { 'P1 M': [38, 42] })], told);
  assert.deepEqual([s.cards, s.computed.options[0].left], [[], 38]);
});

test('판매 숫자가 늦게 바뀐 것은 다음번에 저절로 지워진다', () => {
  const s = run([snap(A, { 'P1 M': [10, 40] }), snap(B, { 'P1 M': [9, 40] }), snap(C, { 'P1 M': [9, 41] })]);
  assert.deepEqual([s.cards, s.computed.options[0].left], [[], 9]);
});

test('이름을 바꿔도 같은 품목이다: 판매도 장부 기록도 남는다', () => {
  const told = [line(B, '리오더', 25, `${A}~${B}`, '블랙/M')];
  const s = run([snap(A, { 'P1 블랙/M': [100, 40] }), snap(B, { 'P1 블랙/M': [120, 45] }), snap(C, { 'P1 블랙/M': [60, 105, '사용함', '결제기준', '블랙/M (예약)'] })], told);
  assert.deepEqual(s.options.map((o) => o.option), ['블랙/M (예약)']);
  assert.equal(s.lastSold, 60);
  assert.deepEqual(s.computed.weekly.weeks.map((w) => w.options[0].sales), [0, 5, 60]);
  assert.deepEqual(s.records.filter((r) => r.src === 'book').map((r) => [r.type, r.qty]), [['리오더', 25]]);
  assert.deepEqual([s.cards, s.computed.options[0].left], [[], 60]);
});

test('새로 등록한 품목의 판매는 처음부터 센다', () => {
  const s = run([snap(A, { 'P1 M': [10, 40] }), snap(B, { 'P1 M': [8, 42], 'P1 L': [25, 5] })]);
  assert.deepEqual(s.computed.weekly.weeks.at(-1).options.map((o) => o.sales), [2, 5]);
  assert.equal(s.lastSold, 7);
});

test('지운 상품의 지난 판매는 사라지지 않는다', () => {
  const told = [line(B, '씨딩', -2, `${A}~${B}`, '-', 'P2')];
  const snaps = [snap(A, { 'P1 M': [10, 40], 'P2 -': [20, 5] }), snap(B, { 'P1 M': [8, 42], 'P2 -': [12, 11] }), snap(C, { 'P1 M': [7, 43] })];
  const s = run(snaps, told);
  const [coat, beanie] = s.computed.options;
  assert.deepEqual([beanie.item, beanie.gone, beanie.left, beanie.sold, beanie.made, beanie.status, beanie.alert], ['비니 (삭제된 품목)', true, 0, 11, 25, 'gone', '']);
  assert.deepEqual([coat.gone, coat.left], [false, 7]);
  assert.deepEqual(s.computed.weekly.weeks.map((w) => w.options[1].sales), [0, 6, 0]);
  assert.ok(s.records.some((r) => r.src === 'book' && r.code === 'P2:-'));
  assert.deepEqual([...soldSince(s.records, A)], [['P1:M', 3], ['P2:-', 6]]); // 4주 전과 견줄 때도 들어간다
  assert.equal(s.lastSold, 1);
  assert.deepEqual(s.cards, []); // 없어진 것은 묻지 않는다
  const f = Ledger.itemFlow(s.settings, s.options, s.records, '비니 (삭제된 품목)');
  assert.deepEqual([f.cum.at(-1), f.stock.at(-1)], [11, 0]);
  // 다시 나타나면 이어서 센다
  const back = run([...snaps, snap('2026-03-23', { 'P1 M': [7, 43], 'P2 -': [10, 13] })], told);
  assert.deepEqual([back.options.map((o) => o.gone), back.computed.options[1].left, back.lastSold], [[false, false], 10, 2]);
});

test('같은 날 두 번 가져오면: 지난번은 다른 날에서 고르고, 바뀐 재고는 묻는다', () => {
  const s = run([snap(A, { 'P1 M': [60, 40] }), snap(B, { 'P1 M': [8, 92] }), snap(`${B} 1530`, { 'P1 M': [38, 92] })]);
  assert.deepEqual([s.lastSold, s.prev.date], [52, A]);
  assert.deepEqual(s.cards.map((c) => [c.qty, c.from, c.to]), [[30, B, `${B} 1530`]]);
  // 처음 쓰는 날 두 번 가져온 때
  const day1 = run([snap(B, { 'P1 M': [8, 92] }), snap(`${B} 1530`, { 'P1 M': [38, 92] })]);
  assert.deepEqual([day1.lastSold, day1.prev, day1.cards.map((c) => c.qty)], [null, null, [30]]);
  const told = run([snap(B, { 'P1 M': [8, 92] }), snap(`${B} 1530`, { 'P1 M': [38, 92] })], [line(B, '리오더', 30, `${B}~${B} 1530`)]);
  assert.deepEqual([told.cards, told.computed.options[0].left], [[], 38]);
  // 지난번 날에도 여러 번 가져왔으면 그날의 마지막 것
  assert.deepEqual(pastDays([snap(A, {}), snap(`${A} 0900`, {}), snap(B, {}), snap(`${B} 1530`, {})]).map((x) => x.id), [`${A} 0900`]);
});

test('재고관리를 쓰지 않는 품목과 읽을 수 없는 줄은 뺀다', () => {
  const s = run([snap(A, { 'P1 M': [10, 40], 'P1 L': ['-', '-', '사용안함'], 'P2 -': ['x', 5] })]);
  assert.deepEqual([s.options.length, s.unused, s.unread], [1, 1, 1]);
});

test('실재고', () => {
  const s = run([snap(A, { 'P1 M': [10, 40] }), snap(B, { 'P1 M': [8, 42] })], [], {}, [line(A, '', 9), line(B, '', 7)]);
  const o = s.computed.options[0];
  assert.deepEqual([o.counted, o.counted_date, o.diff, o.alert_kind], [7, B, -1, 'count']);
});

test('상품명이 같은 다른 상품, 색상·사이즈 나누기', () => {
  const s = run([snap(A, { 'P3 M': [1, 0], 'P4 M': [2, 0] })]);
  assert.deepEqual(s.options.map((o) => o.item), ['셔츠 (P3)', '셔츠 (P4)']);
  for (const [o, want] of [['블랙/M', ['블랙', 'M']], ['-', ['기본', 'FREE']], ['M', ['기본', 'M']], ['검정', ['검정', 'FREE']], ['색상=블랙, 사이즈=XL', ['블랙', 'XL']], ['L / 화이트', ['화이트', 'L']], ['블랙/M/기모', ['블랙', 'M 기모']]]) assert.deepEqual(splitOption(o), want, o);
});

test('예시 자료도 셈이 맞는다', () => {
  for (const day of ['2026-12-10', '2027-03-01']) {
    const st = example(day), s = Ledger.state(st);
    assert.equal(st.example, true);
    for (const it of s.computed.items) {
      const f = Ledger.itemFlow(s.settings, s.options, s.records, it.item);
      assert.deepEqual([f.cum.at(-1), f.stock.at(-1), f.ceiling.at(-1)], [it.sold, it.left, it.made]);
      assert.ok(it.left >= 0);
    }
  }
});
