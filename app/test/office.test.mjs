import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { csvLine } from '../lib/csv.mjs';
import { Office } from '../lib/office.mjs';
import { ensureShop, stockFiles } from '../lib/shop.mjs';
import { COLUMNS } from '../lib/stockfile.mjs';

function make(t, cafe24 = null) {
  const shop = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-office-')), '매장');
  t.after(() => fs.rmSync(path.dirname(shop), { recursive: true, force: true }));
  ensureShop(shop);
  const put = (id, ...items) => fs.writeFileSync(path.join(shop, '받은파일', `${id}.csv`), [COLUMNS, ...items.map(([code, stock, total]) => ['mall', code, code.slice(0, 2), '코트', code.slice(2), '사용함', '결제기준', stock, '0', total])].map(csvLine).join(''));
  return { shop, put, office: new Office({ shop, cafe24 }) };
}

test('채팅의 답과 화면의 숫자가 같다: 같은 날 두 번 가져와도', (t) => {
  const { put, office } = make(t);
  put('2026-03-02_재고', ['P1M', 60, 40], ['P1L', 5, 5]);
  put('2026-03-16_재고', ['P1M', 8, 92], ['P2S', 4, 3]);
  put('2026-03-16_재고_1530', ['P1M', 38, 92], ['P2S', 4, 3]);
  const st = office.state();
  for (const since of ['last', 'week', 'month']) {
    const r = office.compareForChat(since);
    assert.deepEqual([r.지난재고날짜, r.이번재고날짜, r.사이일수, r.팔린수합계], ['2026-03-02', '2026-03-16', 14, 55], since);
    assert.equal(r.팔린수합계, st.lastSold);
    assert.deepEqual(r.팔린품목.map((x) => [x.품목코드, x.팔린수]), [['P1M', 52], ['P2S', 3]]);
    assert.deepEqual(r.물어볼품목.map((x) => [x.품목코드, x.어떻게]), [['P1M', '30장 더 있음']]);
    assert.equal(r.물어볼품목수, st.cards.length);
  }
});

test('이번 주: 일주일 전에 가장 가까운 날과 견준다', (t) => {
  const { put, office } = make(t);
  put('2026-03-02_재고', ['P1M', 100, 0]);
  put('2026-03-09_재고', ['P1M', 90, 10]);
  put('2026-03-15_재고', ['P1M', 85, 15]);
  put('2026-03-16_재고', ['P1M', 84, 16]);
  assert.deepEqual(['last', 'week', 'month'].map((s) => { const r = office.compareForChat(s); return [r.지난재고날짜, r.팔린수합계]; }), [['2026-03-15', 1], ['2026-03-09', 6], ['2026-03-02', 16]]);
});

test('처음 쓰는 날 두 번 가져와 재고가 바뀌었으면 묻는다', (t) => {
  const { put, office } = make(t);
  assert.match(office.compareForChat('last'), /아직 가져온 재고가 없다/);
  put('2026-03-16_재고', ['P1M', 8, 92]);
  assert.match(office.compareForChat('last').알림, /시작점/);
  put('2026-03-16_재고_1530', ['P1M', 38, 92]);
  const r = office.compareForChat('week');
  assert.deepEqual([r.물어볼품목수, r.물어볼품목[0].어떻게, r.팔린수합계], [1, '30장 더 있음', undefined]);
  assert.deepEqual([office.state().cards.length, office.state().lastSold], [1, null]);
});

test('가져오기: 쇼핑몰과 품목코드를 같이 저장하고, 쓸 수 없는 것은 저장하지 않는다', async (t) => {
  const row = { itemCode: 'P1A', code: 'P1', name: '코트', option: 'M', use: '사용함', basis: '결제기준', stock: '3', safe: '0', sold: '2' };
  const cafe24 = { mall: 'mall', next: null, fetchStock: async () => cafe24.next };
  const { shop, office } = make(t, cafe24);
  for (const rows of [[], [{ ...row, use: '사용안함' }]]) { cafe24.next = { mall: 'mall', rows }; await assert.rejects(office.fetchStock()); }
  assert.equal(stockFiles(shop).length, 0);
  cafe24.next = { mall: 'mall', rows: [row] };
  assert.equal(await office.fetchStock(), 1);
  assert.match(fs.readFileSync(stockFiles(shop)[0].file, 'utf8'), /\r\nmall,P1A,P1,코트,M,사용함,결제기준,3,0,2\r\n$/);
  assert.equal(office.lastMall(), 'mall');
  // 다른 쇼핑몰로 바꾸면 전의 파일은 셈에서 빠지고 예시로 돌아간다
  cafe24.mall = 'other';
  assert.deepEqual([office.state().example, office.last()], [true, null]);
  assert.match(office.state().settings.notice, /쇼핑몰을 바꿨어요/);
});

test('가져오기: 상품 목록(판매가·공급가·분류)은 재고와 따로, 바뀌었을 때만 새 파일. 못 읽으면 지난번 것을 쓴다', async (t) => {
  const row = { itemCode: 'P1A', code: 'P1', name: '코트', option: 'M', use: '사용함', basis: '결제기준', stock: '3', safe: '0', sold: '2' };
  const goods = [{ code: 'P1', name: '코트', price: 189000, supply: 74000, category: '아우터' }];
  const cafe24 = { mall: 'mall', next: null, fetchStock: async () => cafe24.next };
  const { shop } = make(t, cafe24);
  let clock = Date.parse('2026-12-15T01:00:00Z');
  const office = new Office({ shop, cafe24, now: () => (clock += 61000) }); // 같은 분에 여러 번 받으면 파일 이름이 겹친다
  const files = (re) => fs.readdirSync(path.join(shop, '받은파일')).filter((n) => re.test(n.normalize('NFC'))).length;
  cafe24.next = { mall: 'mall', rows: [row], goods };
  await office.fetch();
  assert.deepEqual([files(/_재고/), files(/_상품/)], [1, 1]);
  assert.deepEqual(office.state().options.map((o) => [o.price, o.cost, o.category]), [[189000, 74000, '아우터']]);
  // 같은 상품 목록이면 새로 두지 않는다(재고는 사람이 시킨 가져오기라 늘 둔다)
  await office.fetch();
  assert.deepEqual([files(/_재고/), files(/_상품/)], [2, 1]);
  // 판매가만 바뀌었으면 상품 목록만 새로 둔다(저절로 가져오기에서 재고 숫자가 같을 때)
  cafe24.next = { mall: 'mall', rows: [row], goods: [{ ...goods[0], price: 199000 }] };
  await office.fetch({ keep: () => false });
  assert.equal(files(/_상품/), 2);
  assert.equal(office.state().options[0].price, 199000);
  // 못 읽었으면 지난번 것을 쓴다
  cafe24.next = { mall: 'mall', rows: [row], goods: null };
  await office.fetch();
  assert.deepEqual([files(/_상품/), office.state().options[0].price], [2, 199000]);
});

test('가져오기: 카페24 월별 매출도 바뀌었을 때만 받은파일에 두고, 화면 자료에 읽은 날과 함께 들어간다', async (t) => {
  const row = { itemCode: 'P1A', code: 'P1', name: '코트', option: 'M', use: '사용함', basis: '결제기준', stock: '3', safe: '0', sold: '2' };
  const month = (m, net) => ({ month: m, orders: net ? 1 : 0, items: net ? 1 : 0, goods: net, shipping: 0, discount: 0, coupon: 0, paid: net, refund: 0, net });
  const cafe24 = { mall: 'mall', next: null, fetchStock: async () => cafe24.next };
  const { shop } = make(t, cafe24);
  let clock = Date.parse('2026-12-15T01:00:00Z');
  const office = new Office({ shop, cafe24, now: () => (clock += 61000) });
  const files = () => fs.readdirSync(path.join(shop, '받은파일')).filter((n) => /_월매출/.test(n.normalize('NFC'))).length;
  cafe24.next = { mall: 'mall', rows: [row], monthly: [month('2026-11', 192000), month('2026-12', 0)] };
  await office.fetch();
  await office.fetch();
  assert.equal(files(), 1);
  const st = office.state();
  assert.deepEqual([st.monthly.date, st.monthly.rows.map((r) => [r.month, r.net])], ['2026-12-15', [['2026-11', 192000], ['2026-12', 0]]]);
  cafe24.next = { mall: 'mall', rows: [row], monthly: [month('2026-11', 192000), month('2026-12', 50000)] };
  await office.fetch();
  assert.equal(files(), 2);
  assert.equal(office.state().monthly.rows[1].net, 50000);
  cafe24.next = { mall: 'mall', rows: [row], monthly: null };
  await office.fetch();
  assert.deepEqual([files(), office.state().monthly.rows[1].net], [2, 50000], '못 읽었으면 지난번 것');
});

test('처음 보는 상품을 가리는 목록: 상품 목록 파일이 없으면 null, 이미지 칸이 없는 옛 파일이면 빈 목록(그날 사진을 받으러 다시 읽게), 있으면 상품코드들', (t) => {
  const { shop, office } = make(t);
  assert.equal(office.knownGoods('mall'), null);
  const file = (name, text) => fs.writeFileSync(path.join(shop, '받은파일', name), '\ufeff' + text);
  file('2026-03-15_상품_0900.csv', '몰아이디,상품코드,상품명,판매가,공급가,분류\r\nmall,P1,코트,1000,,\r\n');
  assert.deepEqual([...office.knownGoods('mall')], []);
  file('2026-03-16_상품_0900.csv', '몰아이디,상품코드,상품명,판매가,공급가,분류,이미지\r\nmall,P1,코트,1000,,,\r\nmall,P2,비니,500,,,https://ecimg.cafe24img.com/pg1/mall/web/product/tiny/a.jpg\r\n');
  assert.deepEqual([...office.knownGoods('mall')], ['P1', 'P2']);
});
