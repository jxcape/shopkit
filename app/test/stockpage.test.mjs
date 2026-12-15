import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { PageError, readAllPages, readGoodsPage, readStockPage, toStockCells } from '../lib/stockpage.mjs';

const fixture = (name) => fs.readFileSync(new URL(`./fixture/${name}`, import.meta.url), 'utf8');
const real = fixture('stock-page-fixture.html');
const HEAD = /<table[\s\S]*<\/thead>/.exec(real)[0];
const page = (total, rows) => `${HEAD}<tbody class="center" id="eStockManageTable">${rows}</tbody></table><p class="total">[상품 총 <strong>1</strong>개 / 품목 총 <strong>${total}</strong>개]</p>`;
const optionCells = (code, option, { stock = 1, sold = '0 (0)', use = 'T', off = false } = {}) => `
  <td><input type="checkbox" class="rowChk" value="${code}"></td><td>${option}<input type="hidden" name="itemCodeList[]" value="${code}"></td>
  ${off ? '<td>-</td><td>-</td><td>-</td><td>-</td><td>-</td><td>-</td>' : `<td><select name="use_stock[${code}]"><option value="T" ${use === 'T' ? 'selected' : ''}>사용함</option><option value="F" ${use === 'F' ? 'selected' : ''}>사용안함</option></select></td>
  <td><select name="stock_importance[${code}]"><option selected>일반재고</option></select></td>
  <td><select name="stock_checking_type[${code}]"><option value="B">결제기준</option><option value="A" selected="selected">주문기준</option></select></td>
  <td><input type="text" name="stock_number[${code}]" value="${stock}"></td><td><input type="text" name="stock_warn_value[${code}]" value="2"></td><td><input type="checkbox" name="use_soldout[${code}]" value="T"></td>`}`;
const tail = (sold) => `<td>진열함</td><td>판매함</td><td>${sold}</td>`;
const product = (no, code, name, span) => `<td rowspan="${span}">${no}</td><td rowspan="${span}"><p><a class="txtLink eProductDetail">${name}</a></p><p class="txtCode">(${code})</p></td><td rowspan="${span}">0</td><td rowspan="${span}"><button></button></td>`;

test('시험 쇼핑몰의 실제 표', () => {
  const r = readStockPage(real);
  assert.equal(r.total, 2);
  assert.deepEqual(r.rows.map((x) => toStockCells(x, 'testmall')), [
    ['testmall', 'P000000J000A', 'P000000J', '샘플상품 2', '-', '사용함', '결제기준', '20', '0', '0'],
    ['testmall', 'P000000I000A', 'P000000I', '샘플상품 1', '-', '사용함', '결제기준', '50', '0', '0'],
  ]);
  assert.deepEqual(r.rows.map((x) => x.itemCode), ['P000000J000A', 'P000000I000A']);
});

test('빈 쪽', () => {
  const r = readStockPage(fixture('stock-page-empty.html'));
  assert.deepEqual(r, { total: 2, rows: [], size: null });
});

test('한 상품에 품목이 여럿이면 합쳐진 칸을 푼다', () => {
  const html = page(4, `
    <tr>${product(2, 'P00000AB', '코트', 3)}${optionCells('P00000AB000A', '블랙/M', { stock: '1,200' })}${tail('292 (280)')}</tr>
    <tr>${optionCells('P00000AB000B', '블랙/L', { stock: -3, use: 'F' })}${tail('1,004 (4)')}</tr>
    <tr>${optionCells('P00000AB000C', '그레이/M', { off: true })}${tail('-')}</tr>
    <tr>${product(1, 'P00000AC', '비니 <b>겨울</b>', 1)}${optionCells('P00000AC000A', '-')}${tail('7')}</tr>`);
  assert.deepEqual(readStockPage(html).rows.map((x) => toStockCells(x, 'm').slice(2)), [
    ['P00000AB', '코트', '블랙/M', '사용함', '주문기준', '1,200', '2', '292'],
    ['P00000AB', '코트', '블랙/L', '사용안함', '주문기준', '-3', '2', '1,004'],
    ['P00000AB', '코트', '그레이/M', '사용안함', '-', '-', '-', '-'],
    ['P00000AC', '비니 겨울', '-', '사용함', '주문기준', '1', '2', '7'],
  ]);
});

test('진열상태와 판매상태까지 합쳐져 있어도 읽는다', () => {
  const html = page(2, `
    <tr>${product(1, 'P00000AB', '코트', 2)}${optionCells('P00000AB000A', 'M', { stock: 5 })}<td rowspan="2">진열함</td><td rowspan="2">판매함</td><td>3 (3)</td></tr>
    <tr>${optionCells('P00000AB000B', 'L', { stock: 6 })}<td>4 (4)</td></tr>`);
  assert.deepEqual(readStockPage(html).rows.map((r) => [r.option, r.stock, r.sold]), [['M', '5', '3'], ['L', '6', '4']]);
});

test('모르는 모양이면 멈춘다', () => {
  assert.throws(() => readStockPage('<html><body>로그인</body></html>'), PageError);
  assert.throws(() => readStockPage(real.replace('<th scope="col">재고수량</th>', '<th scope="col">수량</th>')), PageError);
  assert.throws(() => readStockPage(real.replace('(P000000J)', '(P000000X)')), PageError);
});

test('카페24가 화면을 조금 바꾸면 빈 숫자를 저장하지 않고 멈춘다', () => {
  const changed = (from, to) => { const html = real.replaceAll(from, to); assert.notEqual(html, real); return () => readStockPage(html); };
  assert.throws(changed('name="stock_number[P000000J000A]"', 'name="stock_number"'), /재고가 숫자가 아님/);
  assert.throws(changed('name="use_stock[P000000J000A]"', 'name="use_stock"'), /재고관리 칸을 알 수 없음/);
  assert.throws(changed('>사용함</option>', '>사용</option>'), /재고관리 칸을 알 수 없음/);
  assert.throws(changed('<td>0 (0)</td>', '<td></td>'), /판매량이 숫자가 아님/);
  assert.throws(changed('<td>0 (0)</td>', '<td>0장</td>'), /판매량이 숫자가 아님/);
  assert.throws(changed('>샘플상품 1</a>', '></a>'), PageError);
  // 재고관리를 쓰지 않는 품목은 숫자가 없어도 된다
  assert.equal(readStockPage(page(1, `<tr>${product(1, 'P00000AB', '코트', 1)}${optionCells('P00000AB000A', 'M', { off: true })}${tail('-')}</tr>`)).rows[0].use, '사용안함');
});

test('여러 쪽을 이어 읽고 수를 맞춘다', async () => {
  const one = (i) => `<tr>${product(1, 'P0000' + i, '상품' + i, 1)}${optionCells(`P0000${i}000A`, '-', { stock: i })}${tail('1')}</tr>`;
  const pages = [page(3, one(101) + one(102)), page(3, one(103))];
  const rows = await readAllPages(async (n) => pages[n - 1]);
  assert.deepEqual(rows.map((r) => r.name), ['상품101', '상품102', '상품103']);
  // 수가 모자라면 저장할 것을 주지 않는다
  await assert.rejects(readAllPages(async (n) => (n === 1 ? page(3, one(101) + one(102)) : page(3, ''))), PageError);
  // 끝 쪽이 되풀이돼도 멈춘다
  await assert.rejects(readAllPages(async () => page(3, one(101) + one(102))), PageError);
  // 읽는 사이에 품목이 늘면 멈춘다
  await assert.rejects(readAllPages(async (n) => (n === 1 ? pages[0] : page(4, one(103)))), PageError);
  await assert.rejects(readAllPages(async () => page('x', one(101))), PageError);
});

test('N개씩보기: 첫 쪽에 골라져 있던 수를 둘째 쪽부터 그대로 넘긴다(쓰는 사람의 기억값을 바꾸지 않게)', async () => {
  const one = (i) => `<tr>${product(1, 'P0000' + i, '상품' + i, 1)}${optionCells(`P0000${i}000A`, '-', { stock: i })}${tail('1')}</tr>`;
  const select = (size) => `<select class="fSelect" name="limit">${[10, 20, 30, 50, 100].map((v) => `<option value="${v}"${v === size ? ' selected="selected"' : ''}>${v}개씩보기</option>`).join('')}</select>`;
  assert.equal(readStockPage(select(20) + page(1, one(101))).size, 20);
  assert.equal(readStockPage(page(1, one(101))).size, null, '고르는 칸이 없으면 모른다');
  const asked = [];
  const rows = await readAllPages(async (n, size) => { asked.push([n, size]); return select(30) + page(3, n === 1 ? one(101) + one(102) : one(103)); });
  assert.deepEqual([rows.length, asked], [3, [[1, null], [2, 30]]]);
  // 상품 목록도 같다. 진짜 화면에는 20개씩보기가 골라져 있었다
  const real = fs.readFileSync(new URL('./fixture/goods-list-fixture.html', import.meta.url), 'utf8');
  assert.equal(readGoodsPage(real).size, 20);
});
