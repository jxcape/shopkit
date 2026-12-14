// 시트 탭 화면. 서버와 화면을 실제로 띄우고, Claude Code와 구글 커넥터는 가짜(fake-claude.mjs, fake-google.mjs)를 쓴다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { listBrowsers } from '../lib/browser.mjs';
import { newId, orderBook, urlFor } from './fake-google.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function testBrowser() {
  if (process.env.SHOPKIT_TEST_BROWSER) return process.env.SHOPKIT_TEST_BROWSER;
  if (process.platform === 'win32') return (await listBrowsers())[0]?.exe ?? null;
  const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(base)) return null;
  return fs.readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().map((n) => path.join(base, n, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).filter((p) => fs.existsSync(p)).at(-1) ?? null;
}
const exe = await testBrowser();

/* google: fake-google.mjs의 상태. 켜기 전에 둔다 */
async function open(t, google, { width = 1280, height = 800, hash = '#sheets' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-sheetsui-'));
  fs.writeFileSync(path.join(dir, 'login'), JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
  fs.writeFileSync(path.join(dir, 'google.json'), JSON.stringify(google));
  const env = { ...process.env, SHOPKIT_PORT: '0', SHOPKIT_HOME: path.join(dir, 'home'), SHOP_DIR: path.join(dir, '매장'), SHOPKIT_NO_BROWSER: '1', SHOPKIT_CLAUDE: path.join(HERE, 'fake-claude.mjs'), FAKE_DIR: dir };
  const p = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (c) => { log += c; });
  const done = new Promise((r) => p.on('exit', r));
  let info = null;
  for (let i = 0; i < 200 && !info; i++) { await sleep(50); try { const s = JSON.parse(fs.readFileSync(path.join(dir, 'home/data/server.json'), 'utf8')); if (s.pid === p.pid) info = s; } catch { /* 아직 */ } }
  const b = await chromium.launch({ executablePath: exe, headless: true });
  t.after(async () => { await b.close(); p.kill('SIGKILL'); await done; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const page = await b.newPage({ viewport: { width, height } });
  const errors = [], trail = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', async (r) => { if (r.url().includes('/api/sheets')) trail.push(`${Date.now() % 100000} ${r.request().method()} ${new URL(r.url()).pathname} ${r.status()} ${(await r.text().catch(() => '')).slice(0, 80)}`); });
  page.on('console', (m) => trail.push(`console ${m.text().slice(0, 120)}`));
  await page.goto(`http://127.0.0.1:${info.port}/?token=${info.token}`);
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW !== null && STATUS_NOW.claude === 'in');
  await page.evaluate((h) => { location.hash = h; }, hash);
  // 이 시험의 서버는 카페24에 이어지지 않았으므로 처음 준비 팝업이 뜬다. 시트를 보는 시험에서는 닫는다
  if (hash === '#sheets') {
    await page.locator('#first-use').getByRole('button', { name: '나중에 하기' }).click();
    await page.locator('#first-use').waitFor({ state: 'hidden' });
  }
  const g = () => JSON.parse(fs.readFileSync(path.join(dir, 'google.json'), 'utf8'));
  const setG = (more) => { const f = path.join(dir, 'google.json'); fs.writeFileSync(`${f}.t`, JSON.stringify({ ...g(), ...more })); fs.renameSync(`${f}.t`, f); };
  return { page, errors, dir, g, setG, log: () => log, trail };
}

test('연결이 없으면 안내와 단추 하나, 이으면 저절로 넘어간다', { skip: !exe && '브라우저가 없음', timeout: 90000 }, async (t) => {
  const id = newId();
  const { page, errors, setG, log } = await open(t, { sheets: null, drive: null, files: { [id]: orderBook() } });
  await page.locator('#sh-link').getByText('Google Sheets와 Google Drive를 한 번 이어 주세요').waitFor();
  await page.getByRole('button', { name: '구글 연결 열기' }).click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('커넥터 화면을 열었어요'));
  assert.match(log(), /열 주소: https:\/\/claude\.ai\/customize\/connectors/);
  await page.locator('#sh-link').getByText('열린 브라우저의 커넥터 화면에서').waitFor();
  // 하나만 이었다
  setG({ sheets: 'connected' });
  await page.getByRole('button', { name: '다 이었어요' }).click();
  await page.locator('#sh-link').getByText('Google Drive가 아직이에요').waitFor();
  assert.ok(await page.locator('.sh-open.big').isVisible(), '시트만 이어도 열 수는 있다');
  setG({ drive: 'connected' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); // 브라우저에서 돌아왔다
  await page.locator('#sh-link').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('구글 시트와 이어졌어요'));
  assert.deepEqual(errors, []);
});

test('주소로 열고, 탭을 고르고, 숫자를 고쳐 새 시트로 저장한다. 창은 그대로이고 표 안만 움직인다', { skip: !exe && '브라우저가 없음', timeout: 120000 }, async (t) => {
  const id = newId();
  const { page, errors, g } = await open(t, { sheets: 'connected', drive: 'connected', files: { [id]: orderBook(300) } });
  const form = page.locator('.sh-open.big');
  await form.waitFor();
  await form.locator('input').fill('https://example.com/x');
  await form.getByRole('button', { name: '가져오기' }).click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('구글 시트 주소를 붙여 넣어 주세요'));
  await form.locator('input').fill(urlFor(id));
  await form.getByRole('button', { name: '가져오기' }).click();
  await page.locator('.sh-table').waitFor();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('시트를 가져왔어요'));
  assert.match(await page.locator('.sh-pick').innerText(), /shopkit 시험 주문표/);
  assert.equal(await page.locator('.sh-table thead th').nth(1).innerText(), '주문번호');
  assert.equal(await page.locator('[data-r="1"][data-c="1"]').innerText(), '2026. 12. 1');
  assert.equal(await page.locator('[data-r="2"][data-c="5"]').innerText(), '₩30,000');

  // 창은 움직이지 않고 표 안만 움직인다. 맨 윗줄과 첫 열은 붙어 있다
  const before = await page.evaluate(() => {
    const grid = document.querySelector('#sh-grid');
    grid.scrollTop = 2000; grid.scrollLeft = 300; grid.dispatchEvent(new Event('scroll'));
    window.scrollTo(0, 1000);
    return { page: window.scrollY, scrolled: grid.scrollTop };
  });
  assert.equal(before.page, 0, '창은 움직이지 않는다');
  assert.ok(before.scrolled > 0);
  await sleep(100);
  const stuck = await page.evaluate(() => {
    const grid = document.querySelector('#sh-grid').getBoundingClientRect();
    const head = document.querySelector('.sh-table thead th:nth-child(2)').getBoundingClientRect();
    const firstCol = document.querySelector('.sh-table tbody tr:not(.gap) .c0').getBoundingClientRect();
    return { top: Math.round(head.top - grid.top), left: Math.round(firstCol.left - grid.left), far: Boolean(document.querySelector('[data-r="70"]')) };
  });
  assert.deepEqual(stuck, { top: 1, left: 47, far: true });
  await page.evaluate(() => { const grid = document.querySelector('#sh-grid'); grid.scrollTop = 0; grid.scrollLeft = 0; grid.dispatchEvent(new Event('scroll')); });

  // 탭 여럿: 합친 칸과 식
  await page.locator('#sh-tabs').getByRole('tab', { name: '요약' }).click();
  await page.locator('.sh-table thead th[colspan="3"]').getByText('12월 주문 요약').waitFor();
  await page.locator('[data-r="2"][data-c="1"]').click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('식('));
  assert.equal(await page.locator('.sh-editor').count(), 0, '식 칸은 열리지 않는다');
  await page.locator('#sh-tabs').getByRole('tab', { name: '주문' }).click();
  await page.locator('[data-r="1"][data-c="1"]').click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('날짜는 아직'));

  // 고치고 되돌리기
  await page.locator('[data-r="2"][data-c="5"]').click();
  await page.locator('.sh-editor input').fill('99,000');
  await page.locator('.sh-editor input').press('Enter');
  await page.locator('[data-r="2"][data-c="5"].edited').getByText('₩99,000').waitFor();
  await page.locator('[data-r="5"][data-c="3"]').click();
  await page.locator('.sh-editor input').fill('7');
  await page.locator('.sh-editor').getByRole('button', { name: '확인' }).click();
  await page.locator('#sh-edit').getByText('고친 칸 2개').waitFor();
  await page.locator('[data-r="5"][data-c="3"]').click();
  await page.locator('.sh-editor').getByRole('button', { name: '원래대로' }).click();
  await page.locator('#sh-edit').getByText('고친 칸 1개').waitFor();

  // 새로 고쳐도(껐다 켠 것처럼) 고친 칸이 남는다
  await page.reload();
  await page.locator('#first-use').getByRole('button', { name: '나중에 하기' }).click();
  await page.locator('[data-r="2"][data-c="5"].edited').waitFor();

  // 저장
  await page.locator('#sh-edit').getByRole('button', { name: '구글에 새 시트로 저장' }).click();
  await page.locator('.sh-job.done').getByText('저장했어요').waitFor({ timeout: 30000 });
  assert.match(await page.locator('.sh-pick').innerText(), /대시보드에서 고침/);
  assert.equal(await page.locator('.sh-job.done a').getAttribute('href'), urlFor(Object.keys(g().files).find((x) => x !== id)));
  assert.equal(await page.locator('#sh-edit').innerText(), '숫자 칸을 누르면 고칠 수 있어요. 식이 든 칸은 잠겨 있어요.');
  assert.equal(await page.locator('[data-r="2"][data-c="5"]').innerText(), '₩99,000');
  assert.deepEqual([...new Set(g().calls)].sort(), ['copy_file', 'get_spreadsheet', 'update_spreadsheet']);
  assert.deepEqual(errors, []);
});

test('좁은 창에서도 표가 남은 칸을 채운다', { skip: !exe && '브라우저가 없음', timeout: 90000 }, async (t) => {
  const id = newId();
  const { page, errors, log, g, trail } = await open(t, { sheets: 'connected', drive: 'connected', files: { [id]: orderBook(60) } }, { width: 390, height: 780 });
  await page.locator('.sh-open.big input').fill(urlFor(id));
  await page.locator('.sh-open.big').getByRole('button', { name: '가져오기' }).click();
  try { await page.locator('.sh-table').waitFor({ timeout: 20000 }); } catch (e) {
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    const seen = await page.evaluate(async () => ({ list: await (await fetch('/api/sheets')).json(), status: STATUS_NOW.sheets, input: document.querySelector('.sh-open input')?.value, head: document.querySelector('#sh-head').hidden }));
    throw new Error(`${e.message}\n알림: ${await page.locator('#toast').innerText()}\n화면: ${JSON.stringify(seen).slice(0, 800)}\n구글: ${JSON.stringify(g().calls)}\n길: ${trail.join('\n')}\n서버: ${log().slice(-1500)}`);
  }
  // 이 서버는 카페24에 이어지지 않아 처음 할 일 띠가 남아 있다. 준비를 끝낸 화면처럼 띠를 치우고 잰다
  await page.evaluate(() => { document.querySelector('#steps').hidden = true; window.dispatchEvent(new Event('resize')); });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  const measure = () => page.evaluate(() => {
    window.scrollTo(0, 1000);
    const g = document.querySelector('#sh-grid').getBoundingClientRect();
    return { y: window.scrollY, right: Math.round(window.innerWidth - g.right), grid: Math.round(g.height), bottom: Math.round(window.innerHeight - g.bottom) };
  });
  const m = await measure();
  assert.equal(m.y, 0, '창이 움직이지 않는다');
  assert.ok(m.right >= 8, `표가 오른쪽 끝을 넘는다 ${JSON.stringify(m)}`);
  // 표의 아래 끝이 창 아래(채팅 단추 자리 76px과 여백)까지 내려와 남은 칸을 채운다. 글꼴에 따라 위쪽 높이가 달라서 높이 자체는 넉넉히 본다
  assert.ok(m.grid > 200 && m.bottom >= 0 && m.bottom <= 100, JSON.stringify(m));
  // 넓은 창에서 좁은 창으로 줄여도
  await page.setViewportSize({ width: 1280, height: 800 });
  await sleep(200);
  await page.setViewportSize({ width: 390, height: 780 });
  await sleep(200);
  const m2 = await measure();
  assert.ok(m2.y === 0 && m2.right >= 8 && m2.bottom >= 0 && m2.bottom <= 100, JSON.stringify(m2));
  assert.deepEqual(errors, []);
});

test('처음 준비 팝업: 재고까지 끝내면 넷째 구글 시트로 이어 가고, 나중에 하기로 넘긴다', { skip: !exe && '브라우저가 없음', timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t, { sheets: null, drive: null, files: {} }, { hash: '#overview' });
  await sleep(1500);
  const base = { claude: 'in', cafe24: 'in', job: null, last: null, busy: false, icon: false, chrome: { state: 'unknown', use: false, had: false, browser: null }, sheets: { state: 'none', sheets: 'missing', drive: 'missing', later: false, job: null } };
  const set = (more) => page.evaluate((st) => setStatus(st), { ...base, ...more });
  await set({});
  assert.match(await page.locator('#first-use [aria-current="step"]').innerText(), /재고/);
  await set({ last: { date: '2026-12-14', at: Date.now(), items: 3 } });
  assert.match(await page.locator('#first-use [aria-current="step"]').innerText(), /구글 시트/);
  assert.match(await page.locator('#first-use').innerText(), /Google Sheets와 Google Drive를 이으면/);
  assert.ok(await page.locator('#first-use').getByRole('button', { name: '구글 연결 열기' }).isVisible());
  assert.ok(!(await page.locator('#steps').isVisible()), '띠로는 알리지 않는다');
  await page.locator('#first-use').getByRole('button', { name: '나중에 하기' }).click();
  await page.waitForFunction(async () => (await (await fetch('/api/status')).json()).sheets.later === true);
  await set({ last: { date: '2026-12-14', at: Date.now(), items: 3 }, sheets: { ...base.sheets, later: true } });
  assert.ok(!(await page.locator('#first-use').isVisible()));
  assert.ok(!(await page.locator('#steps').isVisible()));
  // 재고까지 끝난 사람에게는 새로 띄우지 않는다. 이 서버의 진짜 상태(카페24 안 이어짐)가 끼어들지 않게 알림 길을 막고 연다
  await page.route('**/api/live', (r) => r.abort());
  await page.reload();
  await page.waitForFunction(() => typeof setStatus === 'function');
  await set({ last: { date: '2026-12-14', at: Date.now(), items: 3 } });
  assert.ok(!(await page.locator('#first-use').isVisible()));
  assert.deepEqual(errors, []);
});
