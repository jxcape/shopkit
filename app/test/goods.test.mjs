// 판매가·원가·분류: 카페24 상품 목록 화면 읽기(가짜 화면), 받은파일과 장부에 두기, 둘을 합치는 순서, 채팅이 적기 전에 보일 글.
// 진짜 상품 목록 화면은 2026-12-15에 시험 쇼핑몰의 로그인이 풀려 있어 보지 못했다. 아래 화면은 재고 화면의 짜임을 본떠 지어낸 것이다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { addGoods, readGoodsBook } from '../lib/book.mjs';
import { build } from '../lib/dashboard.mjs';
import { planGoods, readGoods } from '../lib/goods.mjs';
import { ensureShop, readGoodsFile, readSnapshots, saveGoods, saveStock } from '../lib/shop.mjs';
import { PageError, readAllGoods, readGoodsPage, toGoodsCells } from '../lib/stockpage.mjs';
import { COLUMNS } from '../lib/stockfile.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-goods-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
let n = 0;
const newShop = () => { const s = path.join(dir, String(++n)); ensureShop(s); return s; };

const HEAD = '<table class="eChkColor"><thead><tr><th><input type="checkbox"></th><th>No</th><th>상품구분</th><th>상품코드</th><th>상품명</th><th><span>판매가</span></th><th>공급가</th><th>상품분류</th><th>진열상태</th></tr></thead>';
const row = (no, code, name, price, supply, cat) => `<tr><td><input type="checkbox" class="rowChk" value="${no}"></td><td>${no}</td><td>기본</td><td>${code}</td><td><p><a class="txtLink" href="#">${name}</a></p></td><td>${price}</td><td>${supply}</td><td>${cat}</td><td>진열함</td></tr>`;
const page = (total, rows) => `<!doctype html><div class="mState"><p class="total">[총 <strong>${total}</strong>개]</p></div>${HEAD}<tbody>${rows.join('')}</tbody></table>`;

test('상품 목록 화면: 칸 이름으로 판매가·공급가·분류를 찾는다', () => {
  const html = page(3, [
    row(3, 'P00000AB', '울 코트', '189,000원', '74,000', '<ul><li>남성 &gt; 아우터</li><li>BEST</li></ul>'),
    row(2, 'P00000AC', '비니 <b>겨울</b>', '<strong>32,000</strong><br><span class="discount">29,000</span>', '-', '-'),
    row(1, 'P00000AD', '머플러', 'KRW 45,000', '', '잡화, 겨울'),
  ]);
  const r = readGoodsPage(html);
  assert.equal(r.total, 3);
  assert.deepEqual(r.rows, [
    { code: 'P00000AB', name: '울 코트', price: 189000, supply: 74000, category: '아우터' },
    { code: 'P00000AC', name: '비니 겨울', price: 32000, supply: null, category: '' },
    { code: 'P00000AD', name: '머플러', price: 45000, supply: null, category: '잡화' },
  ]);
  assert.deepEqual(toGoodsCells(r.rows[1], 'm'), ['m', 'P00000AC', '비니 겨울', 32000, '', '']);
});

test('상품 목록 화면: 상품코드가 상품명 칸 안에 있어도, 공급가·분류 칸이 없어도 읽는다', () => {
  const html = `<p>[상품 총 1개]</p><table><thead><tr><th>상품명</th><th>판매가</th></tr></thead><tbody><tr><td><a class="txtLink">셔츠</a><p class="txtCode">(P0000ABC)</p></td><td>59,000</td></tr></tbody></table>`;
  assert.deepEqual(readGoodsPage(html), { total: 1, rows: [{ code: 'P0000ABC', name: '셔츠', price: 59000, supply: null, category: '' }] });
  assert.deepEqual(readGoodsPage(page(0, ['<tr><td colspan="9">검색된 상품 내역이 없습니다.</td></tr>'])).rows, []);
});

test('상품 목록 화면: 모르는 모양이면 멈춘다', () => {
  assert.throws(() => readGoodsPage('<table><thead><tr><th>상품명</th><th>가격</th></tr></thead></table>'), PageError);
  assert.throws(() => readGoodsPage(page(1, [row(1, 'P00000AB', '코트', '문의', '', '')])), /판매가가 숫자가 아님/);
  assert.throws(() => readGoodsPage(page(1, [row(1, '', '코트', '1,000', '', '')])), /상품코드가 없는 줄/);
});

test('상품 목록 화면: 여러 쪽을 이어 읽고, 수가 안 맞으면 멈춘다', async () => {
  const pages = { 1: page(3, [row(3, 'P00000A1', '가', '1,000', '', ''), row(2, 'P00000A2', '나', '2,000', '', '')]), 2: page(3, [row(1, 'P00000A3', '다', '3,000', '', '')]) };
  assert.deepEqual((await readAllGoods(async (k) => pages[k])).map((g) => g.code), ['P00000A1', 'P00000A2', 'P00000A3']);
  await assert.rejects(readAllGoods(async (k) => (k === 1 ? pages[1] : page(3, []))), /3개 가운데 2개만/);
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
