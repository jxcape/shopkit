// 가짜 쇼핑몰과 화면 없는 브라우저로 로그인 기다리기와 재고 읽기를 해 본다. 진짜 카페24에는 가지 않는다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { browserAt, listBrowsers } from '../lib/browser.mjs';
import { Cafe24, SITE } from '../lib/cafe24.mjs';

/* 시험에 쓸 브라우저들. 로그인이 남는지 보려면 크롬이나 엣지 그대로여야 한다(headless shell은 안 된다).
   윈도우에서는 깔려 있는 크롬과 엣지를 모두 쓴다 */
async function browsers() {
  if (process.env.SHOPKIT_TEST_BROWSER) return [browserAt(process.env.SHOPKIT_TEST_BROWSER)];
  if (process.platform === 'win32') return listBrowsers();
  const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().map((n) => path.join(base, n, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).filter((p) => fs.existsSync(p)).slice(-1).map(browserAt);
}
const BROWSERS = await browsers();
/* 브라우저마다 한 번씩 */
function each(name, fn, { skip = false, timeout = 90000 } = {}) {
  if (!BROWSERS.length) test(name, { skip: '브라우저가 없음' });
  for (const b of BROWSERS) test(`${b.label}: ${name}`, { skip, timeout }, (t) => fn(t, b));
}

test('주소에서 몰 아이디 알아내기', () => {
  assert.equal(SITE.mallOf('https://testmall.cafe24.com/disp/admin/shop1/main/dashboard'), 'testmall');
  assert.equal(SITE.mallOf('https://testmall.cafe24.com/admin/php/main.php'), 'testmall');
  for (const u of ['https://eclogin.cafe24.com/Shop/', 'https://testmall.cafe24.com/product/list.html', 'http://testmall.cafe24.com/admin/php/', 'https://cafe24.com.evil.example/admin/', 'https://testmall.cafe24.com.evil.example/disp/admin/x', 'https://a.b.cafe24.com/admin/x', 'https://testmall.cafe24.com/admin/login.php', 'about:blank', '']) assert.equal(SITE.mallOf(u), null, u);
  assert.deepEqual(SITE.mallsIn(['.cafe24.com', 'eclogin.cafe24.com', 'testmall.cafe24.com', '.testmall.cafe24.com', 'www.google.com', 'a.b.cafe24.com', 'xcafe24.com']), ['testmall']);
});

const row = (i) => `<tr><td>${i}</td><td><p><a class="txtLink">상품${i}</a></p><p class="txtCode">(P0000${i})</p></td><td>1</td><td></td><td><input type="checkbox" class="rowChk" value="P0000${i}000A"></td><td>검정/M</td><td><select name="use_stock[P0000${i}000A]"><option selected>사용함</option></select></td><td></td><td><select name="stock_checking_type[P0000${i}000A]"><option selected>결제기준</option></select></td><td><input name="stock_number[P0000${i}000A]" value="${i}"></td><td><input name="stock_warn_value[P0000${i}000A]" value="0"></td><td></td><td></td><td></td><td>${i} (1)</td></tr>`;
const fixture = fs.readFileSync(new URL('./fixture/stock-page-fixture.html', import.meta.url), 'utf8');
const head = /<table[\s\S]*<\/thead>/.exec(fixture)[0];
const stockPage = (rows, total) => `<!doctype html><meta charset="utf-8">${head}<tbody id="eStockManageTable">${rows.join('')}</tbody></table><p class="total">[상품 총 1개 / 품목 총 ${total}개]</p>`;

/* 가짜 쇼핑몰. 로그인 화면을 열면 잠시 뒤 m.as로 로그인된다. 로그인은 브라우저를 닫으면 사라지는 쿠키다 */
async function mall(t, b, { total = 3, loginMs = 500, as = 'testmall', link = null, confirm = false, ...more } = {}) {
  const m = { asked: [], logins: 0, as, valid: 1, loginMs, phases: [], dialogs: [] };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    m.asked.push(u.pathname);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (u.pathname === '/login') {
      m.logins++;
      return res.end(`<!doctype html><p>로그인</p><script>setTimeout(() => { ${confirm ? "if (!confirm('다른 곳에서 접속 중입니다. 계속할까요?')) return;" : ''} document.cookie = 'sid=${m.as}.${m.valid}; path=/'; location = '/${m.as}/admin/main'; }, ${m.loginMs})</script>`);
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
  m.dir = dir;
  m.profile = path.join(dir, b.folder);
  if (link) fs.writeFileSync(m.linkFile, JSON.stringify(link));
  m.saved = () => JSON.parse(fs.readFileSync(m.linkFile, 'utf8'));
  m.c = new Cafe24({
    dir, linkFile: m.linkFile, browsers: async () => [b], headless: true, loginTimeout: 30000,
    site: { login: `${origin}/login`, stock: (id, p) => `${origin}/${id}/admin/stock?limit=100&page=${p}`, mallOf: (u) => (u.startsWith(origin) ? /^\/([a-z]+)\/admin\//.exec(new URL(u).pathname)?.[1] ?? null : null), mallsIn: (domains) => (domains.length ? [m.as] : []) },
    onChange: () => m.phases.push(m.c.job?.phase ?? null),
    // 사람이 조금 있다가 [확인]을 누른다
    onDialog: (d) => { m.dialogs.push(d.message()); setTimeout(() => d.accept().catch(() => {}), 1500); },
    ...more,
  });
  return m;
}
const until = async (fn) => { for (let i = 0; i < 300; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error('기다리다 지쳤다: ' + fn); };

each('로그인을 기다렸다가 끝까지 읽고, 다음에는 로그인 없이 읽는다', async (t, b) => {
  const m = await mall(t, b);
  assert.equal(m.c.state, 'none');
  const reading = m.c.fetchStock();
  await until(() => m.phases.includes('login'));
  assert.ok(!fs.existsSync(path.join(m.profile, 'DevToolsActivePort'))); // 다른 프로그램이 붙을 포트를 열지 않는다
  const { mall: id, rows } = await reading;
  assert.equal(id, 'testmall');
  assert.deepEqual(rows.map((r) => [r.itemCode, r.name, r.option, r.stock, r.sold]), [['P0000101000A', '상품101', '검정/M', '101', '101'], ['P0000102000A', '상품102', '검정/M', '102', '102'], ['P0000103000A', '상품103', '검정/M', '103', '103']]);
  assert.equal(m.c.state, 'in');
  assert.deepEqual(m.saved(), { mall: 'testmall', out: false, exe: b.exe }); // 비밀번호나 쿠키는 남기지 않는다
  assert.ok(m.phases.includes('read'));
  assert.deepEqual([...new Set(m.asked)].filter((u) => u !== '/favicon.ico').sort(), ['/login', '/testmall/admin/main', '/testmall/admin/stock']);
  assert.equal((await m.c.fetchStock()).rows.length, 3);
  assert.equal(m.logins, 1);
});

each('로그인이 풀렸으면 다시 로그인하기를 기다린다', async (t, b) => {
  const m = await mall(t, b, { link: { mall: 'testmall' } });
  assert.equal(m.c.state, 'in');
  assert.equal((await m.c.fetchStock()).rows.length, 3);
  assert.deepEqual([m.logins, m.dialogs], [1, ['로그인이 필요합니다']]);
});

each('로그인하다 뜨는 확인 창은 사람이 누를 때까지 그대로 둔다', async (t, b) => {
  const m = await mall(t, b, { confirm: true });
  await m.c.connect();
  assert.equal(m.c.state, 'in');
  assert.deepEqual([m.logins, m.dialogs], [1, ['다른 곳에서 접속 중입니다. 계속할까요?']]);
  assert.ok(m.phases.includes('dialog'));
});

each('다른 쇼핑몰로 로그인하면 묻고, 그만두면 아무것도 바꾸지 않는다', async (t, b) => {
  const m = await mall(t, b, { link: { mall: 'oldmall' }, as: 'newmall' });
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

each('다른 쇼핑몰로 로그인하고 바꾸면 그 쇼핑몰을 읽는다', async (t, b) => {
  // 연결 정보는 지워졌지만 받은 파일에 지난번 쇼핑몰이 남아 있을 때
  const m = await mall(t, b, { as: 'newmall', lastMall: () => 'oldmall' });
  const p = m.c.fetchStock();
  await until(() => m.c.job?.phase === 'mall');
  m.c.answerMall(true);
  const { mall: id, rows } = await p;
  assert.deepEqual([id, rows.length, m.c.mall], ['newmall', 3, 'newmall']);
});

each('같은 쇼핑몰이면 묻지 않는다', async (t, b) => {
  const m = await mall(t, b, { lastMall: () => 'testmall' });
  await m.c.connect();
  assert.ok(!m.phases.includes('mall'));
});

/* 보통 창을 쓰는 사람 흉내. login이면 로그인하고, 창을 닫은 뒤 after 상태가 된다(hidden이면 브라우저가 뒤에 남는다) */
function person(m, { login = true, after = 'none' } = {}) {
  m.plain = [];
  return ({ exe, profile, url }) => {
    const w = { state: 'start', ended: false };
    m.plain.push(w);
    const browsing = (async () => {
      const ctx = await chromium.launchPersistentContext(profile, { executablePath: exe, headless: true, viewport: null, chromiumSandbox: true });
      w.state = 'open';
      m.loginMs = login ? 300 : 60000;
      const p = ctx.pages()[0];
      await p.goto(url);
      if (login) await p.waitForURL(/admin\/main/);
      else await p.waitForTimeout(500);
      m.loginMs = 60000; // 앱이 붙은 창에서는 로그인이 막힌다
      await ctx.close();
      w.state = after;
    })();
    return { state: () => w.state, end: async () => { w.ended = true; await browsing; w.state = 'none'; } };
  };
}
async function blocked(t, b, how, more) {
  const m = await mall(t, b, { loginMs: 60000, ...more });
  m.c.plain = person(m, how);
  return m;
}
const other = async (m) => { await until(() => m.c.job?.phase === 'login'); m.c.useOtherWindow(); };

each('구글 로그인이 막히면 보통 창에서 로그인하고, 다음부터는 처음부터 그 길로 간다', async (t, b) => {
  const m = await blocked(t, b);
  assert.throws(() => m.c.useOtherWindow(), /기다리는 중이 아니에요/);
  const p = m.c.fetchStock();
  await other(m);
  assert.equal((await p).rows.length, 3);
  assert.deepEqual(m.saved(), { mall: 'testmall', out: false, plain: true, kept: [b.kind], exe: b.exe });
  assert.deepEqual([m.plain.length, m.plain[0].ended], [1, true]);
  assert.ok(m.phases.indexOf('login') < m.phases.indexOf('plain') && m.phases.indexOf('plain') < m.phases.indexOf('check'));
  // 로그인이 살아 있으면 창을 또 띄우지 않는다
  assert.equal((await m.c.fetchStock()).rows.length, 3);
  assert.equal(m.plain.length, 1);
  // 로그인이 풀리면 붙은 창에서 기다리지 않고 바로 보통 창을 띄운다
  m.valid++;
  m.phases.length = 0;
  assert.equal((await m.c.fetchStock()).rows.length, 3);
  assert.deepEqual([m.plain.length, m.phases.includes('login')], [2, false]);
  // 연결 단추도 마찬가지다
  m.valid++;
  m.phases.length = 0;
  await m.c.connect();
  assert.deepEqual([m.plain.length, m.phases.includes('login'), m.c.state], [3, false, 'in']);
});

each('보통 창에서 다른 쇼핑몰로 로그인해도 묻는다', async (t, b) => {
  const m = await blocked(t, b, {}, { link: { mall: 'oldmall', plain: true }, as: 'newmall' });
  const p = m.c.connect();
  p.catch(() => {});
  await until(() => m.c.job?.phase === 'mall');
  m.c.answerMall(false);
  await assert.rejects(p, /바꾸지 않았어요/);
  assert.equal(m.saved().mall, 'oldmall');
});

each('로그인하지 않고 창을 닫으면 쉬운 말로 알린다', async (t, b) => {
  const m = await blocked(t, b, { login: false });
  const p = m.c.connect();
  p.catch(() => {});
  await other(m);
  await assert.rejects(p, /아직 로그인이 안 됐어요/);
  assert.deepEqual([m.c.state, m.c.job, m.plain.length], ['none', null, 1]);
  assert.ok(!fs.existsSync(m.linkFile) || !m.saved().plain);
});

each('창을 닫아도 브라우저가 뒤에서 계속 돌면 끝내고 이어 간다', async (t, b) => {
  const m = await blocked(t, b, { after: 'hidden' }, { hiddenMs: 4000 });
  const p = m.c.connect();
  await other(m);
  await p;
  assert.deepEqual([m.c.state, m.plain[0].ended], ['in', true]);
});

each('창을 닫은 것을 알아채지 못하면 사람이 [닫았어요]를 누른다', async (t, b) => {
  const m = await blocked(t, b, { after: 'open' });
  const p = m.c.connect();
  await other(m);
  await until(() => m.c.job?.phase === 'plain' && m.asked.includes('/testmall/admin/main'));
  m.c.otherWindowClosed();
  await p;
  assert.equal(m.c.state, 'in');
  assert.throws(() => m.c.otherWindowClosed(), /지나간/);
});

each('보통 창을 기다리다 그만두기', async (t, b) => {
  const m = await blocked(t, b, { login: false, after: 'open' });
  const p = m.c.connect();
  p.catch(() => {});
  await other(m);
  await until(() => m.c.job?.phase === 'plain');
  m.c.cancel();
  await assert.rejects(p, /그만뒀어요/);
  assert.equal(m.plain[0].ended, true);
});

each('진짜 보통 창을 띄우고, 사람이 닫은 것을 알아채고, 로그인을 이어받는다', async (t, b) => {
  const m = await mall(t, b, { loginMs: 60000, loginTimeout: 120000 });
  const t0 = Date.now(), log = (s) => t.diagnostic(`${((Date.now() - t0) / 1000).toFixed(1)}초 ${s}`);
  let last = null;
  const watching = setInterval(() => { const now = m.c.job?.phase ?? null; if (now !== last) { last = now; log(`phase ${now}`); } }, 100);
  t.after(() => clearInterval(watching));
  // 사람이 로그인하고 X를 누르는 것과 같다(WM_CLOSE)
  const script = '$ids = Get-CimInstance Win32_Process -Filter "Name=\'$($env:E)\'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:P) -and -not $_.CommandLine.Contains(\'--type=\') } | ForEach-Object { $_.ProcessId }; Get-Process -Id $ids | ForEach-Object { "$($_.Id) $($_.CloseMainWindow())" }';
  const signIn = async () => {
    await until(() => m.c.job?.phase === 'plain');
    m.asked.length = 0;
    m.loginMs = 800;
    await until(() => m.asked.includes('/testmall/admin/main'));
    m.loginMs = 60000;
    log('로그인됨. 창을 닫는다');
    for (let i = 0; i < 20; i++) {
      const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { env: { ...process.env, P: m.profile, E: path.basename(b.exe) }, encoding: 'utf8' }).trim();
      log(`닫기: ${out}`);
      if (/True/.test(out)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
  };
  for (let round = 1; round <= 3; round++) {
    const p = m.c.fetchStock();
    p.catch(() => {});
    if (round === 1) await other(m); // 둘째부터는 처음부터 보통 창이 뜬다
    await signIn();
    assert.equal((await p).rows.length, 3);
    log(`${round}번째 다 읽음`);
    assert.equal(m.saved().plain, true);
    m.valid++; // 로그인이 풀린다
  }
  assert.equal(m.phases.filter((x, i) => x === 'login' && m.phases[i - 1] !== 'login').length, 1);
}, { skip: process.platform !== 'win32' && '윈도우에서만', timeout: 180000 });

each('로그인이 남아 있으면 그 브라우저를, 새로 로그인해야 하면 지금의 기본 브라우저를 쓴다', async (t, b) => {
  const other = BROWSERS.find((x) => x.kind !== b.kind); // 브라우저가 하나뿐인 PC에서는 흉내만 낸다
  const two = other ?? { ...b, kind: 'two', label: '둘째', folder: 'two' };
  let list = [b];
  const m = await mall(t, b, { browsers: async () => list });
  await m.c.fetchStock();
  list = [two, b];
  await m.c.fetchStock();
  assert.deepEqual([m.logins, fs.existsSync(path.join(m.dir, two.folder))], [1, false]); // 기본 브라우저가 바뀌어도 로그인이 풀리지 않는다
  m.valid++;
  const p = m.c.fetchStock();
  p.catch(() => {});
  await until(() => m.c.job?.phase === 'login');
  assert.deepEqual([m.c.job.browser, m.c.state, fs.existsSync(path.join(m.dir, two.folder))], [two.label, 'out', true]);
  if (!other) { m.c.cancel(); return assert.rejects(p, /그만뒀어요/); }
  assert.equal((await p).rows.length, 3);
  assert.equal(m.saved().exe, two.exe);
});

each('띄우지 못하는 브라우저는 말없이 건너뛴다', async (t, b) => {
  const broken = { kind: 'whale', label: '웨일', folder: 'browser-whale', exe: path.join(os.tmpdir(), '없는 브라우저.exe') };
  const m = await mall(t, b, { browsers: async () => [broken, b] });
  assert.equal((await m.c.fetchStock()).rows.length, 3);
  assert.equal(m.saved().exe, b.exe);
  const none = await mall(t, b, { browsers: async () => [] });
  await assert.rejects(none.c.connect(), /찾지 못했어요/);
});

each('엣지로만 연결하던 때의 기록이 있으면 기본 브라우저로 다시 로그인하게 한다', async (t, b) => {
  const m = await mall(t, b, { link: { mall: 'testmall', out: false } });
  const p = m.c.fetchStock();
  p.catch(() => {});
  await until(() => m.c.job?.phase === 'login');
  assert.deepEqual([m.c.state, m.c.job.browser], ['out', b.label]);
  await p;
  assert.equal(m.saved().exe, b.exe);
  // 보통 창으로 로그인하던 PC는 새 브라우저에서도 그 길로 간다. 그 브라우저의 설정부터 켠다
  const q = await blocked(t, b, {}, { link: { mall: 'testmall', out: false, plain: true }, browsers: async () => [{ ...b, kind: 'new' }] });
  await q.c.fetchStock();
  assert.deepEqual([q.plain.length, q.saved().kept], [1, ['edge', 'new']]);
});

each('읽은 수가 다르면 저장할 것을 주지 않는다', async (t, b) => {
  const m = await mall(t, b, { total: 5 });
  await assert.rejects(m.c.fetchStock(), /저장하지 않았어요/);
  assert.equal(m.c.job, null);
});

each('그만두기', async (t, b) => {
  const m = await mall(t, b, { loginMs: 60000 });
  const p = m.c.fetchStock();
  p.catch(() => {});
  await assert.rejects(m.c.connect(), /보는 중/); // 겹쳐서 시작하지 않는다
  await until(() => m.c.job?.phase === 'login');
  m.c.cancel();
  await assert.rejects(p, /그만뒀어요/);
  assert.equal(m.c.state, 'none');
});
