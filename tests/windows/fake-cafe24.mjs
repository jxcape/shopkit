// 시험용 가짜 카페24 쇼핑몰. 예약 작업이 진짜로 한 번 돌 때(claude-app.ps1) 재고 관리, 상품 목록, 월별 매출, 일별 매출 화면을 준다.
// 진짜 카페24에는 가지 않는다. 화면 모양은 app/test/cafe24.test.mjs와 같은 진짜 화면(app/test/fixture)에서 줄만 바꿔 만든다.
// 로그인은 묻지 않는다(쿠키를 보지 않는다).
// node fake-cafe24.mjs <포트를 적을 파일> [품목 수] [N개씩보기] [쪽마다 늦출 ms]
// GET /counts: 지금까지 받은 화면 요청 수 { stock, goods, monthly, daily, other }
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [portFile, items = '100', perPage = '20', slow = '300'] = process.argv.slice(2);
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'app', 'test', 'fixture');
const read = (name) => fs.readFileSync(path.join(FIX, name), 'utf8');
const STOCK = read('stock-page-fixture.html'), GOODS = read('goods-list-fixture.html'), MONTHLY = read('monthly-empty.html'), DAILY = read('daily-empty.html');

const head = /<table[\s\S]*<\/thead>/.exec(STOCK)[0];
/* 품목 하나(상품 하나에 품목 하나). 상품코드 P0000001, 품목코드 P0000001000A */
const row = (i) => {
  const code = `P${String(i).padStart(7, '0')}`, item = `${code}000A`;
  return `<tr><td>${i}</td><td><p><a class="txtLink">상품${i}</a></p><p class="txtCode">(${code})</p></td><td>1</td><td></td><td><input type="checkbox" class="rowChk" value="${item}"></td><td>검정/M</td><td><select name="use_stock[${item}]"><option selected>사용함</option></select></td><td></td><td><select name="stock_checking_type[${item}]"><option selected>결제기준</option></select></td><td><input name="stock_number[${item}]" value="${i % 37}"></td><td><input name="stock_warn_value[${item}]" value="0"></td><td></td><td></td><td></td><td>${i % 11} (1)</td></tr>`;
};
const total = Number(items);
let size = Number(perPage); // 카페24처럼 주소에 limit이 붙으면 그 수를 기억한다
const stockPage = (n) => {
  const rows = Array.from({ length: total }, (_, i) => row(i + 1)).slice((n - 1) * size, n * size);
  return `<!doctype html><meta charset="utf-8"><select class="fSelect" name="limit">${[10, 20, 30, 50, 100].map((v) => `<option value="${v}"${v === size ? ' selected="selected"' : ''}>${v}개씩보기</option>`).join('')}</select>${head}<tbody id="eStockManageTable">${rows.join('')}</tbody></table><p class="total">[상품 총 ${total}개 / 품목 총 ${total}개]</p>`;
};
/* 상품 목록: 재고에 있는 상품을 모두 한 쪽에(진짜 화면의 줄 하나를 본떠 상품만 바꾼다). 진짜 쇼핑몰처럼 재고와 상품 목록의 상품이 같아야
   보통 시간의 가져오기가 '처음 보는 상품'이라며 상품 목록을 다시 읽지 않는다 */
const GOODS_ROW = /<tr class="ec-product-manage-list"[\s\S]*?<\/tr>/.exec(GOODS)[0];
const goodsPage = () => GOODS.replace(/<tbody class="center" id="product-list">[\s\S]*<\/tbody>/, `<tbody class="center" id="product-list">${Array.from({ length: total }, (_, k) => {
  const code = `P${String(k + 1).padStart(7, '0')}`;
  return GOODS_ROW.replaceAll('P000000J', code).replace('샘플상품 2', `상품${k + 1}`).replaceAll('product_no=10', `product_no=${k + 1}`);
}).join('')}</tbody>`).replace(/총 <strong>\d+<\/strong>개/, `총 <strong>${total}</strong>개`);
const monthlyPage = (rows) => MONTHLY.replace(/(<caption>월별 매출내역<\/caption>[\s\S]*?)<tbody class="empty">[\s\S]*?<\/tbody>/, (_, a) => `${a}<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>`);
const MONTH = ['2026-11', '3', '3', '189,000', '3,000', '0', '0', '192,000', '0', '192,000'];
/* 일별 매출: 월별의 2026-11 매출을 그달 3일과 15일에 나눠 둔다. 주소의 기간 안의 날만 줄로 낸다 */
const SALE_DAYS = { '2026-11-03': '61,000', '2026-11-15': '131,000' };
const dailyPage = (from, to) => DAILY.replace(/(<caption>일별 매출내역<\/caption>[\s\S]*?)<tbody class="empty">[\s\S]*?<\/tbody>/, (_, a) => `${a}<tbody>${Object.entries(SALE_DAYS).filter(([d]) => d >= from && d <= to).map(([d, w]) => `<tr><td>${d}</td><td>1</td><td>1</td><td>${w}</td><td>0</td><td>0</td><td>0</td><td>${w}</td><td>0</td><td>${w}</td></tr>`).join('')}</tbody>`);

const counts = { stock: 0, goods: 0, monthly: 0, daily: 0, other: 0 };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (u.pathname === '/counts') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(counts)); }
  const later = (html) => setTimeout(() => res.end(html), Number(slow)); // 진짜 쇼핑몰은 한 쪽에 0.33~0.39초(docs/cafe24.md)
  if (u.pathname.endsWith('/ManageStockManage')) {
    counts.stock++;
    if (u.searchParams.get('limit')) size = Number(u.searchParams.get('limit'));
    return later(stockPage(Number(u.searchParams.get('page') || 1)));
  }
  if (u.pathname.endsWith('/productmanage')) { counts.goods++; return later(goodsPage()); }
  if (u.pathname.endsWith('/DailyMonthly')) { counts.monthly++; return later(u.search ? monthlyPage([MONTH, ['합계', ...MONTH.slice(1)]]) : MONTHLY); }
  if (u.pathname.endsWith('/DailyList')) { counts.daily++; return later(u.search ? dailyPage(u.searchParams.get('sStartDate') ?? '', u.searchParams.get('sEndDate') ?? '') : DAILY); }
  counts.other++;
  res.statusCode = 404;
  res.end();
});
server.listen(0, '127.0.0.1', () => fs.writeFileSync(portFile, String(server.address().port)));
