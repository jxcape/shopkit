// 미리 보기(npm run preview): 임시 폴더에서만 돌고 진짜 매장 폴더와 data를 건드리지 않는다. 열쇠 없이 열리고, 미리 보기 줄로 자료와 화면 상태를 고른다.
// 카페24와 Claude는 가짜다. 미리 보기가 아닌 대시보드에는 미리 보기 줄이 없다.
// 진짜 집 폴더 대신 시험용 집 폴더(HOME)와 임시 폴더(TMPDIR)를 주고 run.mjs를 그대로 켠다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { listBrowsers } from '../lib/browser.mjs';
import { paths } from '../lib/env.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(HERE, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

async function testBrowser() {
  if (process.env.SHOPKIT_TEST_BROWSER) return process.env.SHOPKIT_TEST_BROWSER;
  if (process.platform === 'win32') return (await listBrowsers())[0]?.exe ?? null;
  const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(base)) return null;
  return fs.readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().map((n) => path.join(base, n, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).filter((p) => fs.existsSync(p)).at(-1) ?? null;
}
const exe = await testBrowser();

/* 폴더 안의 파일과 그 내용 */
function tree(dir) {
  const out = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8'); } };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

/* 이 PC 안의 대시보드에 묻는다. 바꾸는 요청은 화면처럼 Origin과 머리글을 붙인다 */
function client(port) {
  const origin = `http://127.0.0.1:${port}`;
  let cookie = '';
  return {
    async open() {
      const r = await fetch(`${origin}/`, { redirect: 'manual' });
      const to = r.headers.get('location');
      const r2 = await fetch(`${origin}${to}`, { redirect: 'manual' });
      cookie = (r2.headers.get('set-cookie') ?? '').split(';')[0];
      return { status: r.status, to, cookie };
    },
    get: async (p) => { const r = await fetch(`${origin}${p}`, { headers: { Cookie: cookie } }); return { status: r.status, text: await r.text() }; },
    post: async (p, body = {}) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { Cookie: cookie, Origin: origin, 'X-Shopkit': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() }; },
  };
}

test('미리 보기: 임시 폴더에서만 돌고, 열쇠 없이 열리며, 자료를 바꾸고 가짜 카페24·Claude로 가져오기와 채팅이 된다. 진짜 매장 폴더와 data는 그대로다', { timeout: 120000 }, async (t) => {
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-previewtest-'));
  const home = path.join(box, 'home'), tmp = path.join(box, 'tmp');
  fs.mkdirSync(home); fs.mkdirSync(tmp);
  // 시험용 집 폴더의 '진짜' 자리(매장 폴더와 프로그램 data)에 파일을 하나씩 둔다
  const was = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  Object.assign(process.env, { HOME: home, USERPROFILE: home });
  const real = paths({ SHOPKIT_HOME: '', SHOP_DIR: '' }); // 집 폴더가 home일 때의 진짜 자리
  for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  assert.ok(real.shop.startsWith(home) && real.root.startsWith(home), '시험용 집 폴더 안');
  fs.mkdirSync(path.join(real.shop, '받은파일'), { recursive: true });
  fs.writeFileSync(path.join(real.shop, '받은파일', '2026-12-01_재고.csv'), '그대로 있어야 하는 파일');
  fs.mkdirSync(real.data, { recursive: true });
  fs.writeFileSync(path.join(real.data, 'cafe24.json'), '{"mall":"realmall"}');
  const before = { shop: tree(real.shop), root: tree(real.root) };

  const port = await freePort();
  const env = { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: tmp, TEMP: tmp, TMP: tmp, SHOPKIT_PREVIEW_PORT: String(port) };
  for (const k of Object.keys(env)) if (/^(SHOPKIT_(HOME|PORT)|SHOP_DIR)$/.test(k)) delete env[k];
  const runner = spawn(process.execPath, [path.join(APP, 'preview', 'run.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const s of [runner.stdout, runner.stderr]) s.on('data', (c) => { log += c; });
  const gone = new Promise((r) => runner.on('exit', r));
  const roots = () => fs.readdirSync(tmp).filter((n) => n.startsWith('shopkit-preview-')).map((n) => path.join(tmp, n));
  t.after(async () => {
    // 윈도우에서는 끝내라는 신호를 받지 못하므로 서버도 직접 끝낸다
    for (const r of roots()) { try { process.kill(JSON.parse(fs.readFileSync(path.join(r, 'home/data/server.json'), 'utf8')).pid); } catch { /* 이미 꺼짐 */ } }
    runner.kill('SIGKILL');
    await gone;
    fs.rmSync(box, { recursive: true, force: true, maxRetries: 5 });
  });
  // 바쁜 윈도우 시험 PC에서는 15초 안에 한 줄도 나오지 않은 적이 있다. 켜지면 바로 넘어간다
  for (let i = 0; i < 600 && !log.includes(`미리 보기: http://127.0.0.1:${port}/`); i++) await sleep(100);
  assert.match(log, new RegExp(`미리 보기: http://127.0.0.1:${port}/`), log);
  const [root] = roots();
  assert.ok(root && fs.existsSync(path.join(root, '.shopkit-preview')), '임시 폴더에 미리 보기 표시');

  const c = client(port);
  const opened = await c.open();
  assert.equal(opened.status, 303, '열쇠 없이 열면 열쇠를 붙여 다시 연다');
  assert.match(opened.cookie, new RegExp(`^shopkit_${port}=`));
  const page = await c.get('/');
  assert.match(page.text, /<script src="preview-bar\.js"><\/script>/);
  assert.equal((await c.get('/preview-bar.js')).status, 200);
  // 부품 모음: 화면의 부품을 진짜 스타일로 놓은 쪽
  assert.match((await c.get('/preview-parts.html')).text, /<title>부품 모음<\/title>/);
  assert.equal((await c.get('/preview-parts.css')).status, 200);
  assert.equal(JSON.parse((await c.get('/api/health')).text).preview > 0, true);
  // 처음 자료는 '몇 주 쌓임'. 처음 준비는 끝났고 카페24는 이어진 것으로 보인다
  const info = JSON.parse((await c.get('/api/preview/info')).text);
  assert.equal(info.scene, 'weeks');
  assert.deepEqual(info.scenes.map((s) => s.id), ['first', 'weeks', 'alerts', 'year', 'nocost', 'short', 'none']);
  // 새 판: 미리 보기에서는 받지도 바꾸지도 않는다
  assert.deepEqual([(await c.post('/api/update/start', { version: '9.9.9' })).status, (await c.post('/api/update/start')).json.error], [409, '미리 보기에서는 새 판을 받지 않아요.']);
  // Claude 확인(가짜 Claude Code를 한 번 켠다)이 끝날 때까지 기다린다. 바쁜 윈도우 Actions에서는 1초를 넘는다
  let st = null;
  for (let i = 0; i < 150 && st?.claude !== 'in'; i++) { if (st) await sleep(100); st = JSON.parse((await c.get('/api/status')).text); }
  assert.deepEqual([st.onboarded, st.claude, st.cafe24], [true, 'in', 'in']);
  const state = JSON.parse((await c.get('/api/state')).text);
  assert.equal(state.example, false);
  assert.ok(state.daily.rows.length > 300 && state.monthly.rows.length === 12, '카페24 월별·일별 매출이 있다');
  // 자료 바꾸기: 임시 매장 폴더만 바뀐다
  const shop = path.join(root, '매장');
  const stockFiles = () => fs.readdirSync(path.join(shop, '받은파일')).filter((n) => /_재고/.test(n.normalize('NFC'))).length;
  assert.equal((await c.post('/api/preview/data', { scene: 'first' })).json.scene, 'first');
  assert.equal(stockFiles(), 1);
  assert.equal((await c.post('/api/preview/data', { scene: 'nope' })).status, 400);
  // 재고 가져오기(가짜 카페24): 단계를 흉내 내고 가장 최근 재고를 다시 받은 것으로 둔다
  assert.equal((await c.post('/api/stock/fetch')).status, 200);
  for (let i = 0; i < 100 && stockFiles() < 2; i++) await sleep(100);
  assert.equal(stockFiles(), 2);
  // 채팅(가짜 Claude): 정해 둔 답
  assert.equal((await c.post('/api/chat', { text: '리오더 대상 있어?' })).status, 200);
  let feed = '';
  for (let i = 0; i < 100 && !feed.includes('리오더를 볼 품목은'); i++) { await sleep(150); if (JSON.parse((await c.get('/api/chat/now')).text).turn === null) feed = (await c.get('/api/chats/feed')).text; }
  assert.match(feed, /리오더를 볼 품목은/);
  // 진짜 자리는 그대로다
  assert.deepEqual({ shop: tree(real.shop), root: tree(real.root) }, before);

  // 화면: 미리 보기 줄과 화면 상태, 번호
  if (exe) {
    const b = await chromium.launch({ executablePath: exe, headless: true });
    t.after(() => b.close());
    const p = await (await b.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(`http://127.0.0.1:${port}/`);
    await p.locator('#pv-bar').waitFor();
    await p.selectOption('#pv-bar select[aria-label="화면"]', 'c1');
    await p.locator('#first-use').getByText('Claude에 연결해 주세요.').waitFor();
    assert.equal(await p.locator('#pv-bar').evaluate((n) => n.inert), false, '처음 준비 팝업이 막아도 줄은 쓸 수 있다');
    await p.check('#pv-bar input[type=checkbox]');
    await p.locator('.pv-num').first().waitFor();
    assert.ok(await p.locator('.pv-num').count() >= 3);
    await p.selectOption('#pv-bar select[aria-label="화면"]', 'now');
    await p.locator('#first-use').waitFor({ state: 'hidden' });
    await p.selectOption('#pv-bar select[aria-label="막대 → 일별"]', 'click');
    assert.equal(await p.evaluate(() => Overview.drillHow()), 'click');
    // 후보를 고르지 않으면 <html>에 표시가 없다. 알림이 많은 자료: 급한 것은 세 줄까지 줄로, 나머지는 '기타' 한 줄
    assert.deepEqual(await p.evaluate(() => ({ ...document.documentElement.dataset })), {});
    await Promise.all([p.waitForResponse((r) => r.url().endsWith('/api/preview/data')), p.selectOption('#pv-bar select[aria-label="자료"]', 'alerts')]);
    const why = async () => JSON.stringify({ alerts: await p.locator('#alerts').innerText().catch(() => null), info: (await c.get('/api/preview/info')).text });
    await p.waitForFunction(() => document.querySelectorAll('#alerts > .alert-row').length === 3 && document.querySelectorAll('#alerts .todo').length > 3, null, { timeout: 15000 }).catch(async () => assert.fail(`알림 많음 자료: ${await why()}`));
    assert.match(await p.locator('#alerts .todo-line').innerText(), /^기타/);
    // 구글 단계의 상태: 누른 뒤에는 처음 준비 팝업에 두 줄과 걸음이 보인다
    await Promise.all([p.waitForEvent('load'), p.selectOption('#pv-bar select[aria-label="화면"]', 'g2')]);
    await p.locator('#first-use .g-rows').waitFor();
    assert.equal(await p.locator('#first-use .g-rows li').count(), 2);
    assert.match(await p.locator('#first-use').innerText(), /구글\(골라서\)/);
    await Promise.all([p.waitForEvent('load'), p.selectOption('#pv-bar select[aria-label="화면"]', 'g5')]);
    await p.locator('#first-use .g-rows').waitFor();
    assert.doesNotMatch(await p.locator('#first-use').innerText(), /구글\(골라서\)/, '위쪽 단추로 열면 단계 줄이 없다');
    // 새 판 알림: 오른쪽 아래에 뜬다. [나중에]를 누르면 사라진다
    const state = () => p.evaluate(() => JSON.parse(localStorage.getItem('shopkit.preview.v1')).state);
    await Promise.all([p.waitForEvent('load'), p.selectOption('#pv-bar select[aria-label="화면"]', 'uOffer')]);
    await p.locator('#update').getByText('새 판이 나왔어요').waitFor();
    await p.locator('#update').getByRole('button', { name: '나중에' }).click();
    await p.locator('#update').waitFor({ state: 'hidden' });
    // [지금 업데이트]를 누르면 쓰는 사람이 보는 차례가 그대로 지나간다(받거나 바꾸지는 않는다): 받는 중 → 바꾸는 중 → 다시 켜는 중 → 새로 읽힘 → 바뀌었어요 → 사라짐
    await p.reload();
    await p.locator('#update').getByRole('button', { name: '지금 업데이트' }).waitFor();
    // 지나간 단계는 화면 안에서 적어 둔다(단계마다 1~2초만 머물러, 밖에서 하나씩 기다리면 느린 PC에서 놓친다). 새로 읽혀도 남게 sessionStorage에
    await p.evaluate(() => {
      const seen = [];
      new MutationObserver(() => {
        const now = document.querySelector('#update .update-steps .now')?.textContent;
        if (now && seen.at(-1) !== now) { seen.push(now); sessionStorage.setItem('pv-steps', JSON.stringify(seen)); }
      }).observe(document.querySelector('#update'), { childList: true, subtree: true, characterData: true });
    });
    const reloaded = p.waitForEvent('load', { timeout: 60000 });
    await p.locator('#update').getByRole('button', { name: '지금 업데이트' }).click();
    await reloaded;
    assert.deepEqual(JSON.parse(await p.evaluate(() => sessionStorage.getItem('pv-steps'))), ['받는 중', '바꾸는 중', '다시 켜는 중']);
    await p.locator('#update').getByText(/바뀌었어요$/).waitFor();
    assert.equal(await state(), 'uDone');
    await p.locator('#update').waitFor({ state: 'hidden', timeout: 15000 });
    assert.equal(await state(), 'now', '끝까지 본 뒤에는 알림 없는 화면으로 돌아온다');
    assert.deepEqual((await c.post('/api/update/start')).status, 409, '서버는 받지 않았다');
    await Promise.all([p.waitForEvent('load'), p.selectOption('#pv-bar select[aria-label="화면"]', 'uChat')]);
    await p.locator('#chat-log .chat-ask').getByText(/바꿀까요\?/).waitFor();
    // 흐름 1: 수익 그래프 아래 설명. 흐름 2: 대화 칸 맨 아래의 오늘의 알림
    await Promise.all([p.waitForEvent('load'), p.selectOption('#pv-bar select[aria-label="화면"]', 'now')]);
    await Promise.all([p.waitForEvent('load'), p.selectOption('#pv-bar select[aria-label="흐름"]', '12')]);
    await p.locator('#profit-explain').waitFor();
    assert.match(await p.locator('#profit-explain').innerText(), /매출/);
    await p.locator('#chat-log .chat-first').waitFor();
    assert.match(await p.locator('#chat-log .chat-first').innerText(), /오늘의 알림/);
    assert.deepEqual(errors, []);
  }

  // 끄면 임시 폴더를 지운다(윈도우는 끝내라는 신호가 없어 보지 않는다)
  if (process.platform !== 'win32') {
    runner.kill('SIGINT');
    await gone;
    assert.equal(fs.existsSync(root), false, log);
  }
});

test('미리 보기가 아닌 대시보드에는 미리 보기 줄이 없다. 미리 보기 표시가 없는 매장 폴더로는 미리 보기를 붙이지 않는다', { timeout: 60000 }, async (t) => {
  for (const preview of [false, true]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-nopreview-'));
    const home = path.join(dir, 'user');
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(dir, 'login'), JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
    const env = { ...process.env, HOME: home, USERPROFILE: home, SHOPKIT_PORT: '0', SHOPKIT_HOME: path.join(dir, 'home'), SHOP_DIR: path.join(dir, '매장'), SHOPKIT_NO_BROWSER: '1', SHOPKIT_CLAUDE: path.join(HERE, 'fake-claude.mjs'), FAKE_DIR: dir, ...(preview ? { SHOPKIT_PREVIEW: '1' } : {}) };
    delete env.CLAUDE_CONFIG_DIR;
    const p = spawn(process.execPath, [path.join(APP, 'server.mjs')], { env, stdio: 'ignore' });
    const done = new Promise((r) => p.on('exit', r));
    t.after(async () => { p.kill('SIGKILL'); await done; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
    let info = null;
    for (let i = 0; i < 200 && !info; i++) { await sleep(50); try { const s = JSON.parse(fs.readFileSync(path.join(dir, 'home/data/server.json'), 'utf8')); if (s.pid === p.pid) info = s; } catch { /* 아직 */ } }
    assert.ok(info);
    const origin = `http://127.0.0.1:${info.port}`;
    assert.equal((await fetch(`${origin}/`, { redirect: 'manual' })).status, 401, '열쇠 없이는 열리지 않는다');
    const r = await fetch(`${origin}/?token=${info.token}`, { redirect: 'manual' });
    const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
    const html = await (await fetch(`${origin}/`, { headers: { Cookie: cookie } })).text();
    assert.match(html, /<script src="status\.js"><\/script>/);
    assert.doesNotMatch(html, /preview/);
    assert.equal((await fetch(`${origin}/preview-bar.js`, { headers: { Cookie: cookie } })).status, 404);
    assert.equal((await fetch(`${origin}/preview-parts.html`, { headers: { Cookie: cookie } })).status, 404);
    assert.equal((await fetch(`${origin}/api/preview/info`, { headers: { Cookie: cookie } })).status, 404);
    assert.equal(JSON.parse(await (await fetch(`${origin}/api/health`)).text()).preview, undefined);
  }
});

test('쓰는 사람에게 가는 묶음에는 미리 보기 폴더를 넣지 않는다', () => {
  const build = fs.readFileSync(path.join(APP, '..', 'windows', 'build.ps1'), 'utf8');
  assert.match(build, /Remove-Item "\$stage\/app\/preview" -Recurse/);
});
