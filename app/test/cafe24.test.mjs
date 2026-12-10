// 가짜 쇼핑몰과 화면 없는 브라우저로 로그인 기다리기와 재고 읽기를 해 본다. 진짜 카페24에는 가지 않는다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Cafe24, SITE, findBrowser } from '../lib/cafe24.mjs';

/* 시험에 쓸 브라우저. 로그인이 남는지 보려면 크롬이나 엣지 그대로여야 한다(headless shell은 안 된다) */
function browser() {
  if (process.env.SHOPKIT_TEST_BROWSER) return process.env.SHOPKIT_TEST_BROWSER;
  if (process.platform === 'win32') return findBrowser();
  const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(base)) return null;
  const found = fs.readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().map((n) => path.join(base, n, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).filter((p) => fs.existsSync(p));
  return found.at(-1) ?? null;
}
const exe = browser();
const opts = { skip: !exe && '브라우저가 없음', timeout: 90000 };

test('주소에서 몰 아이디 알아내기', () => {
  assert.equal(SITE.mallOf('https://testmall.cafe24.com/disp/admin/shop1/main/dashboard'), 'testmall');
  assert.equal(SITE.mallOf('https://testmall.cafe24.com/admin/php/main.php'), 'testmall');
  for (const u of ['https://eclogin.cafe24.com/Shop/', 'https://testmall.cafe24.com/product/list.html', 'http://testmall.cafe24.com/admin/php/', 'https://cafe24.com.evil.example/admin/', 'https://testmall.cafe24.com.evil.example/disp/admin/x', 'https://a.b.cafe24.com/admin/x', 'https://testmall.cafe24.com/admin/login.php', 'about:blank', '']) assert.equal(SITE.mallOf(u), null, u);
});

const row = (i) => `<tr><td>${i}</td><td><p><a class="txtLink">상품${i}</a></p><p class="txtCode">(P0000${i})</p></td><td>1</td><td></td><td><input type="checkbox" class="rowChk" value="P0000${i}000A"></td><td>검정/M</td><td><select name="use_stock[P0000${i}000A]"><option selected>사용함</option></select></td><td></td><td><select name="stock_checking_type[P0000${i}000A]"><option selected>결제기준</option></select></td><td><input name="stock_number[P0000${i}000A]" value="${i}"></td><td><input name="stock_warn_value[P0000${i}000A]" value="0"></td><td></td><td></td><td></td><td>${i} (1)</td></tr>`;
const fixture = fs.readFileSync(new URL('./fixture/stock-page-fixture.html', import.meta.url), 'utf8');
const head = /<table[\s\S]*<\/thead>/.exec(fixture)[0];
const stockPage = (rows, total) => `<!doctype html><meta charset="utf-8">${head}<tbody id="eStockManageTable">${rows.join('')}</tbody></table><p class="total">[상품 총 1개 / 품목 총 ${total}개]</p>`;

/* 가짜 쇼핑몰. 로그인 화면을 열면 잠시 뒤 m.as로 로그인된다. 로그인은 브라우저를 닫으면 사라지는 쿠키다 */
async function mall(t, { total = 3, loginMs = 500, as = 'testmall', link = null, confirm = false, ...more } = {}) {
  const m = { asked: [], logins: 0, as, valid: 1, phases: [], dialogs: [] };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    m.asked.push(u.pathname);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (u.pathname === '/login') {
      m.logins++;
      return res.end(`<!doctype html><p>로그인</p><script>setTimeout(() => { ${confirm ? "if (!confirm('다른 곳에서 접속 중입니다. 계속할까요?')) return;" : ''} document.cookie = 'sid=${m.as}.${m.valid}; path=/'; location = '/${m.as}/admin/main'; }, ${loginMs})</script>`);
    }
    const [, id, , what] = u.pathname.split('/');
    if (what === 'main') return res.end('<p>관리자</p>');
    if (what === 'stock') {
      if (!(req.headers.cookie ?? '').includes(`sid=${id}.${m.valid}`)) return res.end("<script>alert('로그인이 필요합니다'); location = '/login';</script>");
      const n = Number(u.searchParams.get('page'));
      return res.end(stockPage(n === 1 ? [row(101), row(102)] : n === 2 ? [row(103)] : [], total));
    }
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-cafe24-'));
  t.after(async () => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); });
  m.linkFile = path.join(dir, 'cafe24.json');
  m.profile = path.join(dir, 'browser');
  if (link) fs.writeFileSync(m.linkFile, JSON.stringify(link));
  m.saved = () => JSON.parse(fs.readFileSync(m.linkFile, 'utf8'));
  m.c = new Cafe24({
    profile: m.profile, linkFile: m.linkFile, browser: () => exe, headless: true, loginTimeout: 30000,
    site: { login: `${origin}/login`, stock: (id, p) => `${origin}/${id}/admin/stock?limit=100&page=${p}`, mallOf: (u) => (u.startsWith(origin) ? /^\/([a-z]+)\/admin\//.exec(new URL(u).pathname)?.[1] ?? null : null) },
    onChange: () => m.phases.push(m.c.job?.phase ?? null),
    // 사람이 조금 있다가 [확인]을 누른다
    onDialog: (d) => { m.dialogs.push(d.message()); setTimeout(() => d.accept().catch(() => {}), 1500); },
    ...more,
  });
  return m;
}
const until = async (fn) => { for (let i = 0; i < 300; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error('기다리다 지쳤다: ' + fn); };

test('로그인을 기다렸다가 끝까지 읽고, 다음에는 로그인 없이 읽는다', opts, async (t) => {
  const m = await mall(t);
  assert.equal(m.c.state, 'none');
  const reading = m.c.fetchStock();
  await until(() => m.phases.includes('login'));
  assert.ok(!fs.existsSync(path.join(m.profile, 'DevToolsActivePort'))); // 다른 프로그램이 붙을 포트를 열지 않는다
  const { mall: id, rows } = await reading;
  assert.equal(id, 'testmall');
  assert.deepEqual(rows.map((r) => [r.itemCode, r.name, r.option, r.stock, r.sold]), [['P0000101000A', '상품101', '검정/M', '101', '101'], ['P0000102000A', '상품102', '검정/M', '102', '102'], ['P0000103000A', '상품103', '검정/M', '103', '103']]);
  assert.equal(m.c.state, 'in');
  assert.deepEqual(m.saved(), { mall: 'testmall', out: false }); // 남기는 것은 몰 아이디뿐
  assert.ok(m.phases.includes('read'));
  assert.deepEqual([...new Set(m.asked)].filter((u) => u !== '/favicon.ico').sort(), ['/login', '/testmall/admin/main', '/testmall/admin/stock']);
  assert.equal((await m.c.fetchStock()).rows.length, 3);
  assert.equal(m.logins, 1);
});

test('로그인이 풀렸으면 다시 로그인하기를 기다린다', opts, async (t) => {
  const m = await mall(t, { link: { mall: 'testmall' } });
  assert.equal(m.c.state, 'in');
  assert.equal((await m.c.fetchStock()).rows.length, 3);
  assert.deepEqual([m.logins, m.dialogs], [1, ['로그인이 필요합니다']]);
});

test('로그인하다 뜨는 확인 창은 사람이 누를 때까지 그대로 둔다', opts, async (t) => {
  const m = await mall(t, { confirm: true });
  await m.c.connect();
  assert.equal(m.c.state, 'in');
  assert.deepEqual([m.logins, m.dialogs], [1, ['다른 곳에서 접속 중입니다. 계속할까요?']]);
  assert.ok(m.phases.includes('dialog'));
});

test('다른 쇼핑몰로 로그인하면 묻고, 그만두면 아무것도 바꾸지 않는다', opts, async (t) => {
  const m = await mall(t, { link: { mall: 'oldmall' }, as: 'newmall' });
  const p = m.c.fetchStock();
  p.catch(() => {});
  await until(() => m.c.job?.phase === 'mall');
  assert.deepEqual([m.c.job.from, m.c.job.to, m.c.mall], ['oldmall', 'newmall', 'oldmall']);
  m.c.answerMall(false);
  await assert.rejects(p, /바꾸지 않았어요/);
  assert.equal(m.saved().mall, 'oldmall');
  assert.ok(!m.asked.includes('/newmall/admin/stock'));
  assert.throws(() => m.c.answerMall(true), /지나간/);
});

test('다른 쇼핑몰로 로그인하고 바꾸면 그 쇼핑몰을 읽는다', opts, async (t) => {
  // 연결 정보는 지워졌지만 받은 파일에 지난번 쇼핑몰이 남아 있을 때
  const m = await mall(t, { as: 'newmall', lastMall: () => 'oldmall' });
  const p = m.c.fetchStock();
  await until(() => m.c.job?.phase === 'mall');
  m.c.answerMall(true);
  const { mall: id, rows } = await p;
  assert.deepEqual([id, rows.length, m.c.mall], ['newmall', 3, 'newmall']);
});

test('같은 쇼핑몰이면 묻지 않는다', opts, async (t) => {
  const m = await mall(t, { lastMall: () => 'testmall' });
  await m.c.connect();
  assert.ok(!m.phases.includes('mall'));
});

test('읽은 수가 다르면 저장할 것을 주지 않는다', opts, async (t) => {
  const m = await mall(t, { total: 5 });
  await assert.rejects(m.c.fetchStock(), /저장하지 않았어요/);
  assert.equal(m.c.job, null);
});

test('그만두기', opts, async (t) => {
  const m = await mall(t, { loginMs: 60000 });
  const p = m.c.fetchStock();
  p.catch(() => {});
  await assert.rejects(m.c.connect(), /보는 중/); // 겹쳐서 시작하지 않는다
  await until(() => m.c.job?.phase === 'login');
  m.c.cancel();
  await assert.rejects(p, /그만뒀어요/);
  assert.equal(m.c.state, 'none');
});
