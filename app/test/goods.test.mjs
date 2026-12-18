// 판매가·원가·분류와 월별 매출: 카페24 상품 목록 화면과 월별 매출 화면 읽기, 받은파일과 장부에 두기, 둘을 합치는 순서, 채팅이 적기 전에 보일 글.
// fixture/goods-list-fixture.html과 monthly-empty.html은 2026-12-15 시험 쇼핑몰의 진짜 화면에서 떼어 낸 것이다(쇼핑몰 주소는 testmall).
// 시험 쇼핑몰은 상품이 둘이고 매출이 없어서, 쪽이 여럿인 목록과 숫자가 있는 월별 매출은 진짜 화면의 짜임에 줄만 바꿔 넣어 만든다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { addGoods, readGoodsBook } from '../lib/book.mjs';
import { build } from '../lib/dashboard.mjs';
import { planGoods, readGoods } from '../lib/goods.mjs';
import { ensureShop, readGoodsFile, readMonthlyFile, readSnapshots, sameAsLast, saveGoods, saveMonthly, saveStock } from '../lib/shop.mjs';
import { monthlyDefaults, PageError, photoUrl, readAllGoods, readGoodsPage, readMonthlyPage, toGoodsCells, toMonthlyCells } from '../lib/stockpage.mjs';
import { COLUMNS } from '../lib/stockfile.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-goods-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
let n = 0;
const newShop = () => { const s = path.join(dir, String(++n)); ensureShop(s); return s; };

const REAL = fs.readFileSync(new URL('./fixture/goods-list-fixture.html', import.meta.url), 'utf8');
const ROW = /<tr class="ec-product-manage-list"[\s\S]*?<\/tr>/.exec(REAL)[0];
/* 진짜 화면의 줄 하나를 본떠 상품을 바꾼 줄 */
const goodsRow = (no, code, name, price) => ROW.replaceAll('P000000J', code).replace('샘플상품 2', name).replace('<td class="right">10,000</td>', `<td class="right">${price}</td>`).replaceAll('product_no=10', `product_no=${no}`);
/* 진짜 화면에 줄과 상품 수만 바꿔 넣은 쪽 */
const goodsPage = (total, rows) => REAL.replace(/<tbody class="center" id="product-list">[\s\S]*<\/tbody>/, `<tbody class="center" id="product-list">${rows.join('')}</tbody>`).replace(/총 <strong>\d+<\/strong>개/, `총 <strong>${total}</strong>개`);

test('상품 목록 화면(진짜): 상품코드, 상품명, 판매가와 대분류 목록을 읽는다. 공급가와 상품분류는 기본 칸에 없다', () => {
  const r = readGoodsPage(REAL);
  assert.equal(r.total, 2);
  assert.deepEqual(r.rows, [
    { code: 'P000000J', name: '샘플상품 2', price: 10000, supply: null, category: '', image: '' },
    { code: 'P000000I', name: '샘플상품 1', price: 5000, supply: null, category: '', image: '' },
  ]);
  assert.deepEqual(r.categories.map((c) => [c.no, c.name]), [['23', '미진열'], ['24', 'Outerwear'], ['25', 'Tops'], ['26', 'Dresses'], ['27', 'Bottoms'], ['28', 'Accessories']]);
  assert.deepEqual([r.hasSupply, r.hasCategory], [false, false]);
  assert.deepEqual(toGoodsCells(r.rows[1], 'm'), ['m', 'P000000I', '샘플상품 1', 5000, '', '', '']);
});

// 2026-12-18 시험 쇼핑몰에 사진을 넣은 뒤의 진짜 줄: 상품명 칸의 <span class="frame"> 안에 작은목록이미지
const PHOTO = '//ecimg.cafe24img.com/pg0000000000000000/testmall/web/product/tiny/20261218/7cb989aedb9eeb096f047bb932c32ba8.jpg';
test('상품 목록 화면: 상품명 칸의 사진 주소를 읽고, 사진이 없는 상품(카페24의 빈 그림)은 빈 칸', () => {
  const r = readGoodsPage(REAL.replace('//img.echosting.cafe24.com/thumb/44x44.gif', PHOTO));
  assert.deepEqual(r.rows.map((x) => [x.code, x.image]), [['P000000J', 'https:' + PHOTO], ['P000000I', '']]);
  assert.equal(toGoodsCells(r.rows[0], 'm')[6], 'https:' + PHOTO);
});

test('사진 주소: 카페24 사진 서버의 상품 사진만 https로 받는다', () => {
  assert.equal(photoUrl(PHOTO), 'https:' + PHOTO);
  assert.equal(photoUrl('http://testmall.cafe24.com/web/product/tiny/a.jpg'), 'https://testmall.cafe24.com/web/product/tiny/a.jpg');
  for (const bad of ['//img.echosting.cafe24.com/thumb/44x44.gif', '/web/product/tiny/a.jpg', 'https://evil.example/web/product/a.jpg', 'https://cafe24img.com.evil.example/web/product/a.jpg',
    'javascript:alert(1)', 'data:image/png;base64,AAAA', '', null]) assert.equal(photoUrl(bad), '', String(bad));
});

test('받은파일의 상품 목록: 사진 주소를 두고 읽는다. 이미지 칸이 없는 옛 파일은 image가 null이고 판매가·분류는 그대로 읽는다', () => {
  const shop = newShop();
  saveGoods(shop, [['m', 'P1', '코트', 1000, '', 'Outer', 'https:' + PHOTO], ['m', 'P2', '비니', 500, '', '', '']], new Date(2026, 11, 18, 9));
  assert.deepEqual([...readGoodsFile(shop, 'm')].map(([c, g]) => [c, g.price, g.image]), [['P1', 1000, 'https:' + PHOTO], ['P2', 500, '']]);
  assert.equal(readGoods(shop, 'm').get('P1').image, 'https:' + PHOTO);
  const old = newShop();
  fs.writeFileSync(path.join(old, '받은파일', '2026-12-17_상품_0900.csv'), '\ufeff몰아이디,상품코드,상품명,판매가,공급가,분류\r\nm,P1,코트,1000,,Outer\r\n');
  assert.deepEqual([...readGoodsFile(old, 'm')].map(([c, g]) => [c, g.price, g.category, g.image]), [['P1', 1000, 'Outer', null]]);
  assert.equal(readGoods(old, 'm').get('P1').image, '');
});

test('상품 목록 화면: 주인이 [설정]에서 공급가와 상품분류를 켜 두었으면 같이 읽는다. 분류는 첫째 것의 대분류', () => {
  const html = REAL.replace(/(<th scope="col" column-name="product_price">\s*판매가\s*<\/th>)/, '$1<th scope="col" column-name="product_buy">공급가</th><th scope="col" column-name="category">상품분류</th>')
    .replace('<td class="right">10,000</td>', '<td class="right">10,000</td><td class="right">9,000</td><td class="left">Outerwear &gt; Jackets<br>Tops &gt; Shirts</td>')
    .replace('<td class="right">5,000</td>', '<td class="right">5,000</td><td class="right">-</td><td class="left">-</td>');
  const r = readGoodsPage(html);
  assert.deepEqual(r.rows.map((x) => [x.code, x.price, x.supply, x.category]), [['P000000J', 10000, 9000, 'Outerwear'], ['P000000I', 5000, null, '']]);
  assert.deepEqual([r.hasSupply, r.hasCategory], [true, true]);
});

test('상품 목록 화면: 금액 칸이 여러 모양이어도 첫 금액, 검색 결과가 없으면 빈 목록', () => {
  const r = readGoodsPage(goodsPage(3, [goodsRow(1, 'P00000AB', '울 코트', '189,000원'), goodsRow(2, 'P00000AC', '비니 <b>겨울</b>', '<strong>32,000</strong><br><span>29,000</span>'), goodsRow(3, 'P00000AD', '머플러', 'KRW 45,000')]));
  assert.deepEqual(r.rows.map((x) => [x.code, x.name, x.price]), [['P00000AB', '울 코트', 189000], ['P00000AC', '비니 겨울', 32000], ['P00000AD', '머플러', 45000]]);
  assert.deepEqual(readGoodsPage(goodsPage(0, ['<tr><td colspan="9">검색된 상품 내역이 없습니다.</td></tr>'])).rows, []);
});

test('상품 목록 화면: 모르는 모양이면 멈춘다', () => {
  assert.throws(() => readGoodsPage('<table><thead><tr><th>상품명</th><th>가격</th></tr></thead></table>'), PageError);
  assert.throws(() => readGoodsPage(goodsPage(1, [goodsRow(1, 'P00000AB', '코트', '문의')])), /판매가가 숫자가 아님/);
});

test('상품 목록 화면: 여러 쪽을 이어 읽고, 수가 안 맞으면 멈춘다', async () => {
  const pages = { 1: goodsPage(3, [goodsRow(1, 'P00000A1', '가', '1,000'), goodsRow(2, 'P00000A2', '나', '2,000')]), 2: goodsPage(3, [goodsRow(3, 'P00000A3', '다', '3,000')]) };
  let first = null;
  assert.deepEqual((await readAllGoods(async (k) => pages[k], { onFirst: (p) => { first = p; } })).map((g) => g.code), ['P00000A1', 'P00000A2', 'P00000A3']);
  assert.equal(first.categories.length, 6);
  await assert.rejects(readAllGoods(async (k) => (k === 1 ? pages[1] : goodsPage(3, []))), /3개 가운데 2개만/);
});

const MONTHLY = fs.readFileSync(new URL('./fixture/monthly-empty.html', import.meta.url), 'utf8');
/* 진짜 월별 매출내역 표의 빈 줄 자리에 달마다 줄을 넣는다: [일자, 주문수, 품목수, 상품구매금액, 배송비, 할인, 쿠폰, 결제합계, 환불합계, 순매출] */
const monthlyPage = (rows) => MONTHLY.replace(/(<caption>월별 매출내역<\/caption>[\s\S]*?)<tbody class="empty">[\s\S]*?<\/tbody>/, (_, a) => `${a}<tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="right"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody>`);

test('월별 매출 화면(진짜, 매출 없음): 체크된 주문 경로를 옮기고, 빈 표는 빈 목록', () => {
  assert.deepEqual(monthlyDefaults(MONTHLY), [['sp_CAFE24', 'T'], ['sp_MOBILE', 'T'], ['sp_MOBILE_D', 'T'], ['sp_NCHECKOUT', 'T'], ['sp_KAKAOPAY', 'T'], ['st_mileage', 'T'], ['st_deposit', 'T']]);
  assert.deepEqual(readMonthlyPage(MONTHLY), []);
  assert.throws(() => readMonthlyPage('<table><caption>월별 매출내역</caption><thead><tr><th>일자</th><th>매출</th></tr></thead></table>'), /칸이 없음: 주문수/);
  assert.throws(() => monthlyDefaults('<p>다른 화면</p>'), PageError);
});

test('월별 매출 화면: 숫자가 있으면 달마다 읽고 합계 줄은 건너뛴다', () => {
  const html = monthlyPage([
    ['2026-10', '12', '15', '1,480,000', '36,000', '74,000', '10,000', '1,432,000', '59,000', '1,373,000'],
    ['2026-11', '3', '3', '189,000', '3,000', '0', '-', '192,000', '0', '192,000'],
    ['합계', '15', '18', '1,669,000', '39,000', '74,000', '10,000', '1,624,000', '59,000', '1,565,000'],
  ]);
  const rows = readMonthlyPage(html);
  assert.deepEqual(rows, [
    { month: '2026-10', orders: 12, items: 15, goods: 1480000, shipping: 36000, discount: 74000, coupon: 10000, paid: 1432000, refund: 59000, net: 1373000 },
    { month: '2026-11', orders: 3, items: 3, goods: 189000, shipping: 3000, discount: 0, coupon: 0, paid: 192000, refund: 0, net: 192000 },
  ]);
  assert.deepEqual(toMonthlyCells(rows[1], 'm'), ['m', '2026-11', 3, 3, 189000, 3000, 0, 0, 192000, 0, 192000]);
  assert.deepEqual(readMonthlyPage(monthlyPage([['2026년 9월', '1', '1', '1,000', '0', '0', '0', '1,000', '0', '1,000']])).map((r) => r.month), ['2026-09']);
  assert.throws(() => readMonthlyPage(monthlyPage([['2026-10', '1', '1', '문의', '0', '0', '0', '1', '0', '1']])), /숫자가 아님/);
});

test('월별 매출을 받은파일에 두고 그 쇼핑몰의 가장 최근 것을 읽는다. 같으면 새로 두지 않는다', () => {
  const shop = newShop();
  const cells = [['m', '2026-11', 3, 3, 189000, 3000, 0, 0, 192000, 0, 192000], ['m', '2026-12', 0, 0, 0, 0, 0, 0, 0, 0, 0]];
  saveMonthly(shop, cells, new Date('2026-12-15T03:00:00'));
  assert.ok(sameAsLast(shop, cells, '월매출'));
  assert.ok(!sameAsLast(shop, [cells[0]], '월매출'));
  const got = readMonthlyFile(shop, 'm');
  assert.deepEqual([got.date, got.rows.map((r) => [r.month, r.net])], ['2026-12-15', [['2026-11', 192000], ['2026-12', 0]]]);
  assert.equal(readMonthlyFile(shop, 'other'), null);
  assert.deepEqual(readSnapshots(shop, 'm').uncounted, [], '셈에 넣지 못한 재고 파일로 알리지 않는다');
});

test('받은파일의 상품 목록과 장부의 상품정보를 합친다. 주인이 알려 준 것이 먼저, 공급가는 판매가보다 작을 때만 원가', () => {
  const shop = newShop();
  saveGoods(shop, [['m', 'P1', '코트', 189000, 74000, '아우터'], ['m', 'P2', '조끼', 98000, 98000, ''], ['m', 'P3', '비니', 32000, 0, '잡화'], ['other', 'P1', '남의 코트', 1, '', '']].map((r) => r.map(String)));
  addGoods(shop, [{ date: '2026-12-14', mall: 'm', code: 'P2', name: '조끼', cost: 39000 }, { date: '2026-12-14', mall: 'm', code: 'P3', name: '비니', category: '모자' }]);
  addGoods(shop, [{ date: '2026-12-15', mall: 'm', code: 'P2', name: '조끼', cost: 41000, price: 99000 }]);
  const g = readGoods(shop, 'm');
  assert.deepEqual(Object.fromEntries([...g].map(([k, v]) => [k, [v.price, v.cost, v.category, v.from]])), {
    P1: [189000, 74000, '아우터', { price: 'cafe24', cost: 'cafe24', category: 'cafe24' }],
    P2: [99000, 41000, '', { price: 'owner', cost: 'owner' }],
    P3: [32000, null, '모자', { price: 'cafe24', category: 'owner' }],
  });
  assert.equal(readGoodsFile(shop, 'other').get('P1').name, '남의 코트');
  // 엑셀에서 손으로 잘못 적은 칸은 모르는 것으로, 품목을 알 수 없는 줄은 센다
  const file = path.join(shop, '장부', '상품정보.csv');
  fs.appendFileSync(file, '2026-12-16,P1,코트,,싸게,,m\r\n,,,1000,,,m\r\n');
  const book = readGoodsBook(shop, 'm');
  assert.deepEqual([book.rows.at(-1).원가, book.skipped], [null, 1]);
  // 받은파일의 상품 목록은 재고 파일이 아니다. 셈에 넣지 못한 파일로 알리지 않는다
  saveStock(shop, [['m', 'P1A', 'P1', '코트', 'M', '사용함', '결제기준', '3', '0', '5']]);
  const snap = readSnapshots(shop, 'm');
  assert.deepEqual([snap.snapshots.length, snap.uncounted], [1, []]);
  assert.deepEqual(fs.readdirSync(path.join(shop, '장부', '지난판')).length, 1, '두 번째로 적기 전에 지난판을 남겼다');
  assert.ok(COLUMNS.includes('안전재고'));
});

test('대시보드 자료에 판매가·원가·분류와 안전재고가 들어간다', () => {
  const rows = new Map([['P1A', { 품목코드: 'P1A', 상품코드: 'P1', 상품명: '코트', 품목명: '검정/M', 재고관리사용: '사용함', 수량체크기준: '결제기준', 재고수량: '3', 안전재고: '5', 총누적판매량: '10' }]]);
  const st = build({ snapshots: [{ id: 'd', date: '2026-12-01', mtime: 0, rows, bad: new Set() }], goods: new Map([['P1', { price: 100, cost: 40, category: '아우터' }]]) });
  assert.deepEqual([st.options[0].price, st.options[0].cost, st.options[0].category, st.options[0].safe], [100, 40, '아우터', 5]);
});

test('채팅이 적기 전에 보일 글: 지금 값 → 새 값, 그대로, 원가가 판매가보다 높으면 알림', () => {
  const products = [{ code: 'P1', name: '울 코트' }, { code: 'P2', name: '코트 안감' }, { code: 'P3', name: '비니' }];
  const goods = new Map([['P1', { price: 189000, cost: 70000, category: '아우터' }]]);
  const p = planGoods(products, goods, [{ product: '울 코트', cost: 74000, category: '아우터' }, { product: 'p3', price: 32000, cost: 40000 }], { mall: 'm', date: '2026-12-15' });
  assert.equal(p.ask.q, '상품 2개의 원가·분류·판매가를 이렇게 적을까요?');
  assert.equal(p.ask.added, '울 코트: 원가 70,000원 → 74,000원, 분류 아우터 (그대로)\n비니: 판매가 32,000원, 원가 40,000원');
  assert.equal(p.ask.note, '비니는 원가가 판매가보다 높거나 같아요.');
  assert.deepEqual(p.rows[1], { date: '2026-12-15', mall: 'm', code: 'P3', name: '비니', price: 32000, cost: 40000, category: null });
  assert.throws(() => planGoods(products, goods, [{ product: '코트', cost: 1 }], { mall: 'm', date: 'd' }), /여럿이다: 울 코트\(P1\), 코트 안감\(P2\)/);
  assert.throws(() => planGoods(products, goods, [{ product: '셔츠', cost: 1 }], { mall: 'm', date: 'd' }), /지금 재고에 없다/);
  assert.throws(() => planGoods(products, goods, [{ product: '비니' }], { mall: 'm', date: 'd' }), /적을 값이 없다/);
  assert.throws(() => planGoods(products, goods, [{ product: '비니', cost: 1.5 }], { mall: 'm', date: 'd' }), /정수/);
  assert.throws(() => planGoods(products, goods, [{ product: '비니', cost: 1 }, { product: 'P3', price: 2 }], { mall: 'm', date: 'd' }), /두 번/);
});
