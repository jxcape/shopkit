// 평소 크롬으로 읽기. 크롬 확장 대신 가짜를 붙여 순서를 보고, 쪽에서 도는 글(GRAB)은 화면 없는 브라우저로 본다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { browserAt, listBrowsers } from '../lib/browser.mjs';
import { SITE } from '../lib/cafe24.mjs';
import { ChromeLink, GRAB, LOOK, SIGN_IN, STORE, allowTool, tabsIn, textOf, unmark } from '../lib/chrome.mjs';
import { readStockPage } from '../lib/stockpage.mjs';

const fixture = fs.readFileSync(new URL('./fixture/stock-page-fixture.html', import.meta.url), 'utf8');
const head = /<table[\s\S]*<\/thead>/.exec(fixture)[0];
const row = (i) => `<tr><td>${i}</td><td><p><a class="txtLink" onclick="x()">상품${i}</a></p><p class="txtCode">(P0000${i})</p></td><td>1</td><td></td><td><input type="checkbox" class="rowChk" value="P0000${i}000A"></td><td>검정/M</td><td><select name="use_stock[P0000${i}000A]"><option value="T" selected>사용함</option><option value="F">사용안함</option></select></td><td></td><td><select name="stock_checking_type[P0000${i}000A]"><option>결제기준</option><option selected>주문기준</option></select></td><td><input name="stock_number[P0000${i}000A]" value="${i}"></td><td><input name="stock_warn_value[P0000${i}000A]" value="0"></td><td></td><td></td><td></td><td>${i} (1)</td></tr>`;
const page = (rows, total) => `<!doctype html><html><head><meta charset="utf-8"><script>var big = "${'x'.repeat(5000)}";</script><style>td{color:red}</style></head><body>${head}<tbody id="eStockManageTable">${rows.join('')}</tbody></table><p class="total">[상품 총 1개 / 품목 총 ${total}개]</p></body></html>`;

test('도구의 대답을 어떤 모양으로 받아도 읽는다', () => {
  assert.equal(textOf({ content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }), 'a\nb');
  assert.equal(textOf({ result: { content: [{ type: 'text', text: 'x' }] } }), 'x');
  assert.equal(textOf({ toolResult: 'y' }), 'y');
  const marked = `<<SK${encodeURIComponent('{"url":"https://a.cafe24.com/x?y=1&z=한글"}')}KS>>`;
  assert.equal(unmark(marked), '{"url":"https://a.cafe24.com/x?y=1&z=한글"}');
  assert.equal(unmark(JSON.stringify({ result: marked })), '{"url":"https://a.cafe24.com/x?y=1&z=한글"}'); // JSON으로 한 번 더 싸여 와도
  assert.equal(unmark('아무것도 없음'), null);
  assert.deepEqual(tabsIn('Tab Context:\n- Available tabs:\n  • tabId 1234: "New Tab" (chrome://newtab/)\n  • tabId 99: "재고" (https://a.cafe24.com/disp/admin)'), [{ id: 1234, url: 'chrome://newtab/' }, { id: 99, url: 'https://a.cafe24.com/disp/admin' }]);
  assert.deepEqual(tabsIn('{"availableTabs":[{"tabId":7,"title":"","url":"about:blank"}],"tabGroupId":3}'), [{ id: 7, url: 'about:blank' }]);
  assert.deepEqual(tabsIn('Created tab {"id": 55}'), [{ id: 55, url: '' }]);
});

test('허락을 물어 오면 카페24에서 하는 크롬 일만 된다', () => {
  assert.equal(allowTool('mcp__claude-in-chrome__navigate', { url: 'https://testmall.cafe24.com/disp/admin' }), true);
  assert.equal(allowTool('mcp__claude-in-chrome__navigate', { url: 'eclogin.cafe24.com/Shop/' }), true);
  assert.equal(allowTool('mcp__claude-in-chrome__javascript_tool', { tabId: 1, text: '1' }), true);
  for (const url of ['https://cafe24.com.evil.example/', 'https://evil.example/?cafe24.com', 'file:///C:/x', 'javascript:alert(1)']) assert.equal(allowTool('mcp__claude-in-chrome__navigate', { url }), false, url);
  assert.equal(allowTool('Bash', { command: 'dir' }), false);
});

/* 가짜 크롬 확장: 탭 하나, 가짜 쇼핑몰. loginAfter번 쳐다본 뒤에 로그인된다 */
function fakeChrome({ dialog = { allowed: true, subscriber: true, wsl: false, installed: true, connected: true }, linked = true, loginAfter = 0, total = 3, mallName = 'testmall' } = {}) {
  const f = { url: 'about:blank', looks: 0, signedIn: loginAfter === 0, calls: [], closed: 0, stored: null };
  const pageAt = (u) => {
    const x = new URL(u);
    if (x.host === `${mallName}.cafe24.com` && x.pathname.endsWith('ManageStockManage')) {
      const n = Number(x.searchParams.get('page') || 1); // 첫 쪽은 주소에 아무것도 붙이지 않는다
      return page(n === 1 ? [row(101), row(102)] : n === 2 ? [row(103)] : [], total);
    }
    return '<p>다른 쪽</p>';
  };
  const go = (u) => { f.url = f.signedIn || u === SITE.login ? u : SITE.login; };
  f.open = () => ({
    dialog: async () => dialog,
    async call(name, args) {
      f.calls.push(name);
      if (!linked) throw Object.assign(new Error('MCP server not connected: claude-in-chrome'));
      if (name === 'list_connected_browsers') return '[{"deviceId":"d1","name":"Chrome"}]';
      if (name === 'tabs_context_mcp') return 'Tab Context:\n- Available tabs:\n  • tabId 7: "New Tab" (chrome://newtab/)';
      if (name === 'tabs_close_mcp') { f.closed++; return 'closed'; }
      if (name === 'navigate') { go(args.url); return `Navigated to ${args.url}`; }
      assert.equal(name, 'javascript_tool');
      assert.equal(args.tabId, 7);
      if (args.text === LOOK) {
        if (!f.signedIn && ++f.looks >= loginAfter) { f.signedIn = true; f.url = `https://${mallName}.cafe24.com/disp/admin/shop1/main/dashboard`; }
        const html = f.url.startsWith('https') ? pageAt(f.url) : '';
        const table = html.includes('eStockManageTable') && html.includes('품목 총');
        return JSON.stringify({ result: `<<SK${encodeURIComponent(JSON.stringify({ url: f.url, table }))}KS>>` });
      }
      if (args.text === GRAB) { f.stored = encodeURIComponent(pageAt(f.url)); return `<<SK${f.stored.length}KS>>`; }
      const [, from, to] = /slice\((\d+), (\d+)\)/.exec(args.text);
      return `<<SK${f.stored.slice(Number(from), Number(to))}KS>>`;
    },
    close() {},
  });
  return f;
}
function link(t, f, more = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-chrome-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const phases = [];
  const c = new ChromeLink({ dir, site: SITE, find: () => 'claude', open: f.open, pollMs: 5, loginTimeout: 3000, onChange: () => { if (c.job && phases.at(-1) !== c.job.phase) phases.push(c.job.phase); }, ...more });
  return { c, phases, dir };
}

test('깔렸는지, 이어졌는지 알아낸다', async (t) => {
  const cases = [
    [{ allowed: true, subscriber: false, wsl: false, installed: false }, true, 'off'], // Claude 연결 전
    [{ allowed: false, subscriber: true, wsl: false, installed: true }, true, 'off'], // 조직이 막음
    [{ allowed: true, subscriber: true, wsl: false, installed: false }, true, 'none'],
    [{ allowed: true, subscriber: true, wsl: false, installed: true }, false, 'installed'], // 확장에서 로그인 전
    [{ allowed: true, subscriber: true, wsl: false, installed: true }, true, 'ready'],
    [{ commands: [] }, true, 'off'], // 이 판의 Claude Code는 알려 주지 않는다
  ];
  for (const [dialog, linked, want] of cases) assert.equal(await link(t, fakeChrome({ dialog, linked })).c.check(), want, JSON.stringify(dialog));
});

test('새 탭에서 재고를 끝까지 읽고 탭을 닫는다', async (t) => {
  const f = fakeChrome();
  const { c, phases } = link(t, f);
  await c.check();
  const out = await c.fetchStock('testmall');
  assert.equal(out.mall, 'testmall');
  assert.deepEqual(out.rows.map((r) => [r.itemCode, r.stock, r.basis]), [['P0000101000A', '101', '주문기준'], ['P0000102000A', '102', '주문기준'], ['P0000103000A', '103', '주문기준']]);
  assert.equal(f.closed, 1);
  assert.deepEqual(phases, ['open', 'read']);
  assert.equal(c.job, null);
});

test('로그인이 풀려 있으면 열린 탭에서 로그인하라고 하고 기다린다', async (t) => {
  const f = fakeChrome({ loginAfter: 10 });
  const { c, phases } = link(t, f);
  await c.check();
  const out = await c.fetchStock('testmall');
  assert.equal(out.rows.length, 3);
  assert.ok(phases.includes('tab'), phases.join());
});

test('쇼핑몰을 모르면 로그인 화면을 열고 로그인한 쇼핑몰을 읽는다', async (t) => {
  const f = fakeChrome({ loginAfter: 2 });
  const { c } = link(t, f);
  await c.check();
  assert.equal((await c.fetchStock(null)).mall, 'testmall');
});

test('[카페24 연결]: 로그인돼 있으면 바로 연결되고, 아니면 열린 탭에서 로그인하기를 기다린다', async (t) => {
  const signed = fakeChrome();
  const a = link(t, signed);
  await a.c.check();
  assert.equal(await a.c.connect('testmall'), 'testmall');
  assert.deepEqual(a.phases, ['open', 'check']);
  assert.equal(signed.closed, 1);
  assert.equal(a.c.mall, 'testmall');
  assert.equal(new ChromeLink({ dir: a.dir, site: SITE }).mall, 'testmall'); // 껐다 켜도 남는다

  const out = fakeChrome({ loginAfter: 10 });
  const b = link(t, out);
  await b.c.check();
  assert.equal(await b.c.connect(null), 'testmall'); // 쇼핑몰을 모르면 로그인 화면에서
  assert.deepEqual(b.phases, ['open', 'tab']);
  assert.equal(out.calls.filter((n) => n === 'navigate').length, 1);

  const c = link(t, fakeChrome({ linked: false }));
  c.c.state = 'ready';
  assert.equal(await c.c.connect('testmall'), null); // 이어져 있지 않으면 보통 창으로
  assert.equal(c.c.mall, null);
});

test('이어져 있지 않으면 null을 주고 다른 길로 가게 한다', async (t) => {
  const f = fakeChrome({ linked: false });
  const { c } = link(t, f);
  assert.equal(await c.fetchStock('testmall'), null); // 아직 확인 전
  c.state = 'ready';
  assert.equal(await c.fetchStock('testmall'), null);
  assert.equal(c.state, 'installed');
  assert.equal(c.job, null);
});

test('기다리다 그만둘 수 있다', async (t) => {
  const f = fakeChrome({ loginAfter: 1000 });
  const { c } = link(t, f);
  await c.check();
  const reading = c.fetchStock('testmall');
  setTimeout(() => c.cancel(), 50);
  await assert.rejects(reading, { message: '그만뒀어요.' });
  assert.equal(f.closed, 1);
});

test('웹스토어는 크롬이나 엣지로 열고, 크롬 길을 고른 것은 남는다', async (t) => {
  const opened = [];
  const f = fakeChrome();
  const make = (list) => link(t, f, { browsers: async () => list, launch: (exe, url) => opened.push([exe, url]) });
  const whale = browserAt('C:\\Naver\\whale.exe'), chrome = browserAt('C:\\Google\\chrome.exe'), edge = browserAt('C:\\Edge\\msedge.exe');
  const { c, dir } = make([whale, chrome, edge]);
  assert.deepEqual(await c.openStore(), { browser: 'chrome' }); // 기본이 웨일이면 크롬
  assert.deepEqual(opened.at(-1), [chrome.exe, STORE]);
  assert.deepEqual(await make([edge, chrome]).c.openStore(), { browser: 'edge' });
  await assert.rejects(make([whale]).c.openStore(), { message: /크롬을 찾지 못했어요/ });
  assert.equal(c.use, false); // 고르기 전에는 쓰지 않는다
  c.choose(true);
  assert.equal(new ChromeLink({ dir, site: SITE }).view.use, true);
});

test('우리가 연 웹스토어에서 확장을 깔면 확장의 로그인 쪽을 한 번 열어 준다', async (t) => {
  const opened = [];
  let installed = false;
  const f = fakeChrome();
  const base = f.open;
  f.open = () => ({ ...base(), dialog: async () => ({ allowed: true, subscriber: true, wsl: false, installed, connected: false }), call: async (name) => { if (name === 'list_connected_browsers') throw new Error('No browsers are connected'); return ''; } });
  const chrome = browserAt('C:\\Google\\chrome.exe');
  const { c } = link(t, f, { browsers: async () => [chrome], launch: (exe, url) => opened.push(url) });
  assert.equal(await c.check(), 'none');
  await c.openStore();
  installed = true;
  assert.equal(await c.check(), 'installed');
  assert.deepEqual(opened, [STORE, SIGN_IN]);
  await c.check();
  assert.deepEqual(opened, [STORE, SIGN_IN]); // 한 번만
  await c.openSignIn(); // [로그인 화면 열기]
  assert.deepEqual(opened.at(-1), SIGN_IN);
});

/* 쪽에서 도는 GRAB이 덜어 낸 글을 읽어도 원래 쪽과 같은 품목이 나와야 한다 */
async function testBrowser() {
  if (process.env.SHOPKIT_TEST_BROWSER) return process.env.SHOPKIT_TEST_BROWSER;
  if (process.platform === 'win32') return (await listBrowsers())[0]?.exe ?? null;
  const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(base)) return null;
  return fs.readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().map((n) => path.join(base, n, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).filter((p) => fs.existsSync(p)).at(-1) ?? null;
}
const exe = await testBrowser();
test('쪽에서 덜어 낸 글로도 같은 품목을 읽는다', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async () => {
  const b = await chromium.launch({ executablePath: exe, headless: true });
  try {
    const p = await b.newPage();
    for (const html of [fixture, page([row(101), row(102), row(103)], 3)]) {
      await p.setContent(html);
      const size = Number(unmark(await p.evaluate(GRAB)));
      let raw = '';
      for (let from = 0; from < size; from += 30000) raw += unmark(await p.evaluate(`'<<SK' + window.__shopkit.slice(${from}, ${from + 30000}) + 'KS>>'`), false);
      const grabbed = decodeURIComponent(raw);
      assert.ok(!grabbed.includes('<script') && !grabbed.includes('onclick'), '덜어 낼 것이 남았다');
      assert.deepEqual(readStockPage(grabbed), readStockPage(await p.content()));
      assert.deepEqual(JSON.parse(unmark(await p.evaluate(LOOK))), { url: 'about:blank', table: true });
    }
  } finally { await b.close(); }
});
