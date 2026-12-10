// 가짜 쇼핑몰과 화면 없는 브라우저로 로그인 기다리기와 재고 읽기를 해 본다. 진짜 카페24에는 가지 않는다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Cafe24, SITE } from '../lib/cafe24.mjs';

function headless() {
  if (process.env.SHOPKIT_TEST_BROWSER) return process.env.SHOPKIT_TEST_BROWSER;
  const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(base)) return null;
  const found = fs.readdirSync(base, { recursive: true }).map(String).filter((p) => /chrome-headless-shell$/.test(p) && fs.statSync(path.join(base, p)).isFile()).sort();
  return found.length ? path.join(base, found.at(-1)) : null;
}
const exe = headless();

test('주소에서 몰 아이디 알아내기', () => {
  assert.equal(SITE.mallOf('https://testmall.cafe24.com/disp/admin/shop1/main/dashboard'), 'testmall');
  assert.equal(SITE.mallOf('https://testmall.cafe24.com/admin/php/main.php'), 'testmall');
  for (const u of ['https://eclogin.cafe24.com/Shop/', 'https://testmall.cafe24.com/product/list.html', 'http://testmall.cafe24.com/admin/php/', 'https://cafe24.com.evil.example/admin/', 'https://testmall.cafe24.com.evil.example/disp/admin/x', 'https://a.b.cafe24.com/admin/x', 'https://testmall.cafe24.com/admin/login.php', 'about:blank', '']) assert.equal(SITE.mallOf(u), null, u);
});

const row = (i) => `<tr><td>${i}</td><td><p><a class="txtLink">상품${i}</a></p><p class="txtCode">(P0000${i})</p></td><td>1</td><td></td><td><input type="checkbox" class="rowChk" value="P0000${i}000A"></td><td>검정/M</td><td><select name="use_stock[P0000${i}000A]"><option selected>사용함</option></select></td><td></td><td><select name="stock_checking_type[P0000${i}000A]"><option selected>결제기준</option></select></td><td><input name="stock_number[P0000${i}000A]" value="${i}"></td><td><input name="stock_warn_value[P0000${i}000A]" value="0"></td><td></td><td></td><td></td><td>${i} (1)</td></tr>`;
const fixture = fs.readFileSync(new URL('./fixture/stock-page-fixture.html', import.meta.url), 'utf8');
const head = /<table[\s\S]*<\/thead>/.exec(fixture)[0];
const stockPage = (rows, total) => `<!doctype html><meta charset="utf-8">${head}<tbody id="eStockManageTable">${rows.join('')}</tbody></table><p class="total">[상품 총 1개 / 품목 총 ${total}개]</p>`;

/* 가짜 쇼핑몰. 로그인 화면을 열고 잠시 뒤 저절로 로그인된다 */
async function mall(t, { total = 3, loginMs = 800 } = {}) {
  const asked = [];
  let logins = 0;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    asked.push(u.pathname + u.search);
    const inn = /sid=1/.test(req.headers.cookie ?? '');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (u.pathname === '/login') { logins++; return res.end(`<!doctype html><p>로그인</p><script>setTimeout(() => { document.cookie = 'sid=1'; location = '/admin/main'; }, ${loginMs})</script>`); }
    if (u.pathname === '/admin/main') return res.end('<p>관리자</p>');
    if (u.pathname === '/admin/stock') {
      if (!inn) return res.end("<script>alert('로그인이 필요합니다'); location = '/login';</script>");
      const n = Number(u.searchParams.get('page'));
      return res.end(stockPage(n === 1 ? [row(101), row(102)] : n === 2 ? [row(103)] : [], total));
    }
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-cafe24-'));
  t.after(async () => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const site = { login: `${origin}/login`, stock: (m, p) => `${origin}/admin/stock?limit=100&page=${p}`, mallOf: (u) => (u.startsWith(`${origin}/admin/`) ? 'testmall' : null) };
  const phases = [];
  const c = new Cafe24({ profile: path.join(dir, 'browser'), linkFile: path.join(dir, 'cafe24.json'), site, browser: () => exe, browserArgs: ['--headless', '--disable-gpu'], onChange: () => phases.push(c.job?.phase ?? null), loginTimeout: 20000 });
  return { c, asked, phases, dir, logins: () => logins };
}

test('처음: 로그인을 기다렸다가 끝까지 읽는다', { skip: !exe, timeout: 60000 }, async (t) => {
  const m = await mall(t);
  assert.equal(m.c.state, 'none');
  const rows = await m.c.fetchStock();
  assert.deepEqual(rows.map((r) => [r.name, r.option, r.stock, r.sold]), [['상품101', '검정/M', '101', '101'], ['상품102', '검정/M', '102', '102'], ['상품103', '검정/M', '103', '103']]);
  assert.equal(m.c.state, 'in');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(m.dir, 'cafe24.json'), 'utf8')), { mall: 'testmall', out: false }); // 남기는 것은 몰 아이디뿐
  assert.ok(m.phases.includes('login') && m.phases.includes('read'));
  assert.deepEqual([...new Set(m.asked.map((u) => u.split('?')[0]))].filter((u) => u !== '/favicon.ico').sort(), ['/admin/main', '/admin/stock', '/login']);
});

test('로그인이 풀렸으면 다시 로그인하기를 기다린다', { skip: !exe, timeout: 60000 }, async (t) => {
  const m = await mall(t);
  fs.writeFileSync(path.join(m.dir, 'cafe24.json'), JSON.stringify({ mall: 'testmall' }));
  const c = new Cafe24({ ...m.c, browserArgs: m.c.browserArgs });
  assert.equal(c.state, 'in');
  assert.equal((await c.fetchStock()).length, 3);
  assert.equal(m.logins(), 1);
});

test('읽은 수가 다르면 저장할 것을 주지 않는다', { skip: !exe, timeout: 60000 }, async (t) => {
  const m = await mall(t, { total: 5 });
  await assert.rejects(m.c.fetchStock(), /저장하지 않았어요/);
  assert.equal(m.c.job, null);
});

test('그만두기', { skip: !exe, timeout: 60000 }, async (t) => {
  const m = await mall(t, { loginMs: 60000 });
  const p = m.c.fetchStock();
  await assert.rejects(m.c.connect(), /보는 중/); // 겹쳐서 시작하지 않는다
  const wait = setInterval(() => { if (m.c.job?.phase === 'login') { m.c.cancel(); clearInterval(wait); } }, 100);
  await assert.rejects(p, /그만뒀어요/);
  assert.equal(m.c.state, 'none');
});
