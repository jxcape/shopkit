import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { addCount, addRecord, readBook, readCounts, removeRecord } from '../lib/book.mjs';
import { ensureShop, saveStock, shopInfo, stockFiles } from '../lib/shop.mjs';

function makeShop(t) {
  const shop = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-shop-')), '매장');
  t.after(() => fs.rmSync(path.dirname(shop), { recursive: true, force: true }));
  ensureShop(shop);
  return shop;
}
const book = (shop) => path.join(shop, '장부/기록.csv');
const old = (shop) => fs.readdirSync(path.join(shop, '장부/지난판')).map((n) => n.normalize('NFC')).sort();
const record = { date: '2026-03-09', code: 'P001', name: '코트, 겨울', option: '검정/M', kind: '리오더', qty: 30, memo: '2026-03-02~2026-03-09' };

test('매장 폴더를 만들고, 있는 파일은 건드리지 않는다', (t) => {
  const shop = makeShop(t);
  for (const f of ['CLAUDE.md', '규칙/용어.md', '규칙/계산법.md', '규칙/고친것.md', '.claude/settings.json', '받은파일', '장부/지난판', '보고']) assert.ok(fs.existsSync(path.join(shop, f)), f);
  fs.writeFileSync(path.join(shop, 'CLAUDE.md'), '내가 고친 것');
  fs.rmSync(path.join(shop, '규칙/용어.md'));
  ensureShop(shop);
  assert.equal(fs.readFileSync(path.join(shop, 'CLAUDE.md'), 'utf8'), '내가 고친 것');
  assert.ok(fs.existsSync(path.join(shop, '규칙/용어.md')));
});

test('가게 정보', (t) => {
  const shop = makeShop(t);
  assert.deepEqual(shopInfo(shop), { name: null, reorderDays: null });
  for (const [line, want] of [['21일', 21], ['보통 3주', 21], ['한 달 (30일)', 30], ['모름', null]]) {
    fs.writeFileSync(path.join(shop, 'CLAUDE.md'), `# 규칙\n- 가게 이름: 우리 가게\n- 리오더가 들어오기까지: ${line}\n`);
    assert.deepEqual(shopInfo(shop), { name: '우리 가게', reorderDays: want }, line);
  }
});

test('재고 저장: 같은 날이면 시각을 붙이고 덮어쓰지 않는다', (t) => {
  const shop = makeShop(t), rows = [['P001', '코트', '검정/M', '사용함', '결제기준', '10', '0', '5']];
  const at = (h, m, s = 0) => new Date(2026, 2, 9, h, m, s);
  assert.equal(saveStock(shop, rows, at(9, 5)), '2026-03-09_재고.csv');
  assert.equal(saveStock(shop, rows, at(15, 30)), '2026-03-09_재고_1530.csv');
  assert.equal(saveStock(shop, rows, at(15, 30, 7)), '2026-03-09_재고_153007.csv');
  fs.writeFileSync(path.join(shop, '받은파일/메모.txt'), 'x');
  fs.writeFileSync(path.join(shop, '받은파일', '2026-03-01_재고.csv'.normalize('NFD')), 'x');
  assert.deepEqual(stockFiles(shop).map((f) => f.id), ['2026-03-01', '2026-03-09', '2026-03-09 1530', '2026-03-09 153007']);
  assert.ok(fs.readFileSync(path.join(shop, '받은파일/2026-03-09_재고.csv'), 'utf8').startsWith('﻿상품코드,상품명,품목명,재고관리사용,수량체크기준,재고수량,안전재고,총누적판매량\r\n'));
});

test('장부에 적기: 적기 전 판이 지난판에 남는다', (t) => {
  const shop = makeShop(t);
  addRecord(shop, record);
  assert.deepEqual(old(shop), []); // 처음에는 복사할 것이 없다
  const before = fs.readFileSync(book(shop));
  assert.equal(before.toString('utf8'), '﻿날짜,상품코드,상품명,품목명,종류,수량,메모\r\n2026-03-09,P001,"코트, 겨울",검정/M,리오더,30,2026-03-02~2026-03-09\r\n');
  addRecord(shop, { ...record, kind: '지인 판매', qty: -1, memo: '=1+1' });
  assert.equal(old(shop).length, 1);
  assert.deepEqual(fs.readFileSync(path.join(shop, '장부/지난판', old(shop)[0])), before);
  addRecord(shop, { ...record, kind: '모름', qty: -2 });
  assert.equal(old(shop).length, 2);
  assert.deepEqual(readBook(shop).map((r) => [r.종류, r.수량, r.메모]), [['리오더', 30, '2026-03-02~2026-03-09'], ['지인 판매', -1, "'=1+1"], ['모름', -2, '2026-03-02~2026-03-09']]);
});

test('장부: 틀린 것은 적지 않는다', (t) => {
  const shop = makeShop(t);
  for (const bad of [{ kind: '폐기' }, { qty: 0 }, { qty: 1.5 }, { qty: -30 }, { date: '2026-13-40' }, { date: '어제' }, { kind: '지인 판매' }]) assert.throws(() => addRecord(shop, { ...record, ...bad }), JSON.stringify(bad));
  assert.ok(!fs.existsSync(book(shop)));
});

test('장부: 엑셀이 다른 방식으로 저장했어도 이어 적는다', (t) => {
  const shop = makeShop(t);
  // '날짜,상품코드,상품명,품목명,종류,수량,메모' 다음 줄에 기록 하나 (euc-kr)
  const head = Buffer.from('b3afc2a52cbbf3c7b0c4dab5e52cbbf3c7b0b8ed2cc7b0b8f1b8ed2cc1beb7f92cbcf6b7ae2cb8deb8f0', 'hex');
  fs.writeFileSync(book(shop), Buffer.concat([head, Buffer.from('\r\n2026/3/2,P001,coat,M,'), Buffer.from('bec6b5f2', 'hex'), Buffer.from(',-1,')]));
  addRecord(shop, record);
  const rows = readBook(shop);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].날짜, '2026-03-02');
  assert.equal(rows[1].상품명, '코트, 겨울');
});

test('장부: 한 줄 지우기', (t) => {
  const shop = makeShop(t);
  addRecord(shop, record);
  addRecord(shop, { ...record, qty: 5 });
  addRecord(shop, record);
  const row = readBook(shop)[2];
  removeRecord(shop, row);
  assert.deepEqual(readBook(shop).map((r) => r.수량), [30, 5]);
  removeRecord(shop, row);
  assert.deepEqual(readBook(shop).map((r) => r.수량), [5]);
  assert.throws(() => removeRecord(shop, row));
  assert.equal(old(shop).length, 4);
});

test('실재고', (t) => {
  const shop = makeShop(t);
  addCount(shop, { date: '2026-03-09', code: 'P001', name: '코트', option: '검정/M', qty: 0 });
  assert.deepEqual(readCounts(shop).map((r) => [r.날짜, r.상품코드, r.수량]), [['2026-03-09', 'P001', 0]]);
  assert.throws(() => addCount(shop, { date: '2026-03-09', code: 'P001', name: '코트', option: '검정/M', qty: -1 }));
});
