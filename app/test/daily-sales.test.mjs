// 일별 매출: 카페24 일별 매출 화면 읽기(가짜 화면), 받은파일에 합쳐 두기, 막대 하나의 날마다 값(수익 변화에서 일별로 바꿀 때).
// fixture/daily-empty.html은 2026-12-15 시험 쇼핑몰의 진짜 화면에서 떼어 낸 것이다(쇼핑몰 아이디는 지웠다). 매출이 없어서 숫자가 있는 줄은 진짜 화면의 짜임에 넣어 만든다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { build } from '../lib/dashboard.mjs';
import { Office } from '../lib/office.mjs';
import { ensureShop, readDailyFile, readSnapshots } from '../lib/shop.mjs';
import { formValues, monthlyDefaults, PageError, readDailyPage, selectedRows, toDailyCells } from '../lib/stockpage.mjs';
import '../web/ledger.js';
import '../web/insight.js';

const { Insight, Ledger } = globalThis;
const DAILY = fs.readFileSync(new URL('./fixture/daily-empty.html', import.meta.url), 'utf8');
const page = (rows) => DAILY.replace(/(<caption>일별 매출내역<\/caption>[\s\S]*?)<tbody class="empty">[\s\S]*?<\/tbody>/, (_, a) => `${a}<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>`);
const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);

test('일별 매출 화면: 검색 칸의 기본값(주문 경로, 몇 줄씩, 기간)과 표를 읽는다', () => {
  assert.equal(/devcat|cafe24\.com/.test(DAILY), false, '시험 자료에 쇼핑몰 아이디가 없다');
  assert.deepEqual(monthlyDefaults(DAILY), [['sp_CAFE24', 'T'], ['sp_MOBILE', 'T'], ['sp_MOBILE_D', 'T'], ['sp_NCHECKOUT', 'T'], ['sp_KAKAOPAY', 'T'], ['st_mileage', 'T'], ['st_deposit', 'T']]);
  assert.equal(selectedRows(DAILY), 10);
  assert.deepEqual(formValues(DAILY, ['sStartDate', 'sEndDate', 'searchDateRange']), { searchDateRange: '7', sStartDate: '2026-12-08', sEndDate: '2026-12-15' });
  assert.deepEqual(readDailyPage(DAILY), [], '매출이 없으면 "검색 결과가 없습니다." 한 칸');
  const rows = readDailyPage(page([
    ['2026-12-03', '2', '3', '120,000', '3,000', '6,000', '0', '117,000', '0', '117,000'],
    ['2026.12.04 (금)', '1', '1', '59,000', '0', '0', '1,000', '58,000', '58,000', '0'],
    ['2026년 12월 5일', '0', '0', '0', '0', '0', '0', '0', '20,000', '-20,000'],
    ['합계', '3', '4', '179,000', '3,000', '6,000', '1,000', '175,000', '78,000', '97,000'],
  ]));
  assert.deepEqual(rows.map((r) => [r.day, r.orders, r.paid, r.refund, r.net]), [['2026-12-03', 2, 117000, 0, 117000], ['2026-12-04', 1, 58000, 58000, 0], ['2026-12-05', 0, 0, 20000, -20000]]);
  assert.deepEqual(toDailyCells(rows[0], 'mall'), ['mall', '2026-12-03', 2, 3, 120000, 3000, 6000, 0, 117000, 0, 117000]);
  assert.throws(() => readDailyPage('<table><caption>일별 매출내역</caption><thead><tr><th>일자</th><th>매출</th></tr></thead></table>'), /칸이 없음: 주문수/);
  assert.throws(() => readDailyPage('<p>다른 화면</p>'), PageError);
  assert.throws(() => readDailyPage(page([['2026-12-03', '1', '1', '문의', '0', '0', '0', '1', '0', '1']])), /숫자가 아님/);
});

test('가져오기: 일별 매출은 읽은 달만 바꾸고 앞서 읽은 달과 합쳐 두며, 같으면 새 파일을 만들지 않는다. 다 읽은 달을 카페24 읽기에 알려 준다', async (t) => {
  const shop = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-daily-')), '매장');
  t.after(() => fs.rmSync(path.dirname(shop), { recursive: true, force: true }));
  ensureShop(shop);
  const row = { itemCode: 'P1A', code: 'P1', name: '코트', option: 'M', use: '사용함', basis: '결제기준', stock: '3', safe: '0', sold: '2' };
  const day = (d, net) => ({ day: d, orders: net ? 1 : 0, items: net ? 1 : 0, goods: net, shipping: 0, discount: 0, coupon: 0, paid: net, refund: 0, net });
  const month = (m, last, sale = {}) => Array.from({ length: last }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`).map((d) => day(d, sale[d] ?? 0));
  const asked = [];
  const cafe24 = { mall: 'mall', next: null, fetchStock: async (o) => { asked.push(o.dailyHave('mall')); return cafe24.next; } };
  let clock = Date.parse('2026-12-15T01:00:00Z');
  const office = new Office({ shop, cafe24, now: () => (clock += 61000) });
  const files = () => fs.readdirSync(path.join(shop, '받은파일')).filter((n) => /_일매출/.test(n.normalize('NFC'))).length;
  cafe24.next = { mall: 'mall', rows: [row], daily: { months: ['2026-12', '2026-11', '2026-10'], rows: [...month('2026-10', 31), ...month('2026-11', 30, { '2026-11-03': 61000 }), ...month('2026-12', 15)] } };
  await office.fetch();
  assert.equal(files(), 1);
  assert.deepEqual([...asked[0]], [], '처음에는 다 읽은 달이 없다');
  // 같은 날 다시 읽어도 같으면 그대로
  await office.fetch();
  assert.equal(files(), 1);
  assert.deepEqual([...asked[1]].sort(), ['2026-10', '2026-11'], '말일까지 있는 달은 다 읽은 달');
  // 이번 달과 지난달만 다시 읽었다: 10월은 그대로 남고 12월은 새 숫자
  cafe24.next = { mall: 'mall', rows: [row], daily: { months: ['2026-12', '2026-11'], rows: [...month('2026-11', 30, { '2026-11-03': 61000 }), ...month('2026-12', 15, { '2026-12-15': 9000 })] } };
  await office.fetch();
  assert.equal(files(), 2);
  const got = readDailyFile(shop, 'mall');
  assert.deepEqual([got.rows.length, got.rows[0].day, got.rows.at(-1).day, got.rows.filter((r) => r.net).map((r) => [r.day, r.net])], [76, '2026-10-01', '2026-12-15', [['2026-11-03', 61000], ['2026-12-15', 9000]]]);
  assert.deepEqual(office.state().daily.rows.length, 76, '화면 자료에 들어간다');
  // 못 읽었으면 지난번 것
  cafe24.next = { mall: 'mall', rows: [row], daily: null };
  await office.fetch();
  assert.equal(files(), 2);
  assert.equal(readSnapshots(shop, 'mall').snapshots.length, 4, '재고는 그대로 저장한다');
});

/* 11월 23일(시작점)부터 12월 14일까지 우리 자료(7일마다 가져옴, 판매는 11월 24일부터 앎), 카페24 일별 매출은 12월 1~10일만 */
function sample() {
  const end = '2026-12-14', snapshots = [];
  for (let k = 0; k <= 3; k++) {
    const date = iso(Date.parse(end) - (3 - k) * 7 * DAY), sold = k * 7;
    snapshots.push({ id: date, date, mtime: 0, bad: new Set(), rows: new Map([['P1:M', { 품목코드: 'P1:M', 상품코드: 'P1', 상품명: '코트', 품목명: 'M', 재고수량: String(100 - sold), 안전재고: '0', 총누적판매량: String(sold), 재고관리사용: '사용함', 수량체크기준: '결제기준' }]]) });
  }
  const daily = { date: '2026-12-10', rows: Array.from({ length: 10 }, (_, i) => ({ day: `2026-12-${String(i + 1).padStart(2, '0')}`, orders: i % 3 ? 1 : 0, items: 1, goods: 0, shipping: 0, discount: 0, coupon: 0, paid: 0, refund: 0, net: i % 3 ? 9000 : 0 })) };
  const monthly = { date: '2026-12-10', rows: [{ month: '2026-11', orders: 9, items: 9, goods: 1, shipping: 0, discount: 0, coupon: 0, paid: 1, refund: 0, net: 500000 }, { month: '2026-12', orders: 5, items: 5, goods: 1, shipping: 0, discount: 0, coupon: 0, paid: 1, refund: 0, net: 60000 }] };
  const st = build({ snapshots, goods: new Map([['P1', { price: 10000, cost: 4000 }]]), monthly, daily });
  return Ledger.state(st);
}

test('막대 하나의 날마다 값: 같은 셈으로, 자료가 없는 날(null)과 0원인 날을 나누고, 이번 달은 오늘까지', () => {
  const S = sample(), D = Insight.days(S), p = Insight.profit(S, D);
  assert.equal(p.mode, 'month');
  const [nov, dec] = p.bars;
  assert.deepEqual([nov.source, dec.source, nov.first, nov.last, dec.first, dec.last], ['cafe24', 'own', '2026-11-01', '2026-11-30', '2026-12-01', '2026-12-31']);
  assert.ok(nov.drill && dec.drill, '우리 자료가 11월 24일부터 있어 11월도 일별로 볼 수 있다');
  // 12월(우리 셈): 1~14일은 우리 자료, 15~16일(오늘)은 자료 없음, 17일부터는 그리지 않는다
  const d = Insight.dayBars(S, D, dec, '2026-12-16');
  assert.equal(d.source, 'own');
  assert.deepEqual([d.days.length, d.days[0].date, d.days.at(-1).date], [16, '2026-12-01', '2026-12-16']);
  assert.deepEqual(d.days.map((x) => (x.own ? 'o' : '-')).join(''), 'oooooooooooooo--');
  assert.ok(d.days.slice(0, 14).every((x) => x.own.qty === 1 && x.own.revenue === 10000 && x.own.margin === 6000 && x.own.span === 7), '7일치를 고르게 나눈 값');
  // 카페24 일별 매출도 붙는다: 0원인 날(1일)은 0, 읽지 않은 날(11일부터)은 null
  assert.deepEqual(d.days.slice(0, 3).map((x) => x.cafe24?.net), [0, 9000, 9000]);
  assert.equal(d.days[10].cafe24, null);
  // 11월(카페24 집계 막대): 카페24 일별 매출이 11월에 없으면 우리 셈의 날들로(11월 24일부터)
  const n = Insight.dayBars(S, D, nov, '2026-12-16');
  assert.equal(n.source, 'own');
  assert.deepEqual([n.days.length, n.days.findIndex((x) => x.own), n.days[23].date], [30, 23, '2026-11-24']);
  // 지난달 막대는 오늘과 상관없이 말일까지, 이번 달이 시작 전이면 날이 없다
  assert.equal(Insight.dayBars(S, D, { ...dec, first: '2027-01-01', last: '2027-01-31' }, '2026-12-16').days.length, 0);
  // 카페24 막대이고 그달 카페24 일별이 있으면 카페24
  const ext = Insight.dayBars(S, D, { ...dec, source: 'cafe24' }, '2026-12-16');
  assert.deepEqual([ext.source, ext.days.filter((x) => x.cafe24).length], ['cafe24', 10]);
});
