// 구글 연결 표시와 채팅으로 시트 고치기의 화면. 서버와 화면을 실제로 띄우고, Claude Code와 구글 커넥터는 가짜(fake-claude.mjs, fake-google.mjs)를 쓴다.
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
import { readShared, shared } from './shared-file.mjs';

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
async function open(t, google, { width = 1280, height = 800, popup = 'close', files = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-sheetsui-'));
  fs.writeFileSync(path.join(dir, 'login'), JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
  fs.writeFileSync(path.join(dir, 'google.json'), JSON.stringify(google));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  // 처음 준비를 끝낸 PC로 연다. 그래야 팝업을 닫을 수 있다(끝내기 전의 팝업은 닫히지 않는다)
  if (popup === 'close') { fs.mkdirSync(path.join(dir, 'home/data'), { recursive: true }); fs.writeFileSync(path.join(dir, 'home/data/onboard.json'), JSON.stringify({ done: true })); }
  const env = { ...process.env, SHOPKIT_PORT: '0', SHOPKIT_HOME: path.join(dir, 'home'), SHOP_DIR: path.join(dir, '매장'), SHOPKIT_NO_BROWSER: '1', SHOPKIT_CLAUDE: path.join(HERE, 'fake-claude.mjs'), FAKE_DIR: dir };
  const p = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (c) => { log += c; });
  const done = new Promise((r) => p.on('exit', r));
  // 서버가 자리를 적거나 끝날 때까지 기다린다. 시간을 정해 두지 않는다: 브라우저 여럿이 함께 도는 윈도우 Actions에서는 켜지는 데 13초 넘게 걸린 적이 있다(시험 자체의 제한 시간이 막는다)
  let info = null;
  while (!info) {
    if (p.exitCode !== null) throw new Error(`서버가 켜지지 않고 끝났다(${p.exitCode}): ${log}`);
    await sleep(50);
    try { const s = JSON.parse(fs.readFileSync(path.join(dir, 'home/data/server.json'), 'utf8')); if (s.pid === p.pid) info = s; } catch { /* 아직 */ }
  }
  const b = await chromium.launch({ executablePath: exe, headless: true });
  t.after(async () => { await b.close(); p.kill('SIGKILL'); await done; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const page = await b.newPage({ viewport: { width, height } });
  const errors = [], trail = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${info.port}/?token=${info.token}`);
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW !== null && STATUS_NOW.claude === 'in');
  // 이 시험의 서버는 카페24에 이어지지 않았으므로 처음 준비 팝업이 뜬다. 팝업을 보는 시험이 아니면 닫는다
  if (popup === 'close') {
    await page.locator('#first-use').getByRole('button', { name: '나중에 하기' }).click();
    await page.locator('#first-use').waitFor({ state: 'hidden' });
  }
  const g = () => readShared(path.join(dir, 'google.json'));
  const setG = (more) => shared(path.join(dir, 'google.json'), (s) => { Object.assign(s, more); });
  return { page, errors, dir, g, setG, log: () => log, put: (name, text) => fs.writeFileSync(path.join(dir, name), text) };
}

test('구글 연결 표시: 안 이어졌으면 [구글 연결], 이으면 저절로 바뀌고 채팅에 해 볼 말이 붙는다', { skip: !exe && '브라우저가 없음', timeout: 90000 }, async (t) => {
  const { page, errors, setG, log } = await open(t, { sheets: null, drive: null, files: {} });
  const btn = page.locator('#status').getByRole('button', { name: '구글 연결' });
  await btn.waitFor({ timeout: 30000 });
  assert.equal(await page.locator('#chat-quick .chip.google').count(), 0);
  await btn.click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Claude의 연결 설정을 열었어요'));
  assert.match(log(), /열 주소: https:\/\/claude\.ai\/customize\/connectors/);
  setG({ sheets: 'connected' }); // Google Sheets만 켰다
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); // 브라우저에서 돌아왔다
  await page.locator('#status').getByRole('button', { name: /구글 시트만 연결됨/ }).waitFor({ timeout: 20000 });
  assert.equal(await page.locator('#chat-quick .chip.google').count(), 3, 'Sheets만 이어져도 채팅으로 다룬다');
  setG({ drive: 'connected' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.locator('#status').getByText('구글 연결됨').waitFor({ timeout: 20000 });
  assert.deepEqual(await page.locator('#chat-quick .chip.google').allInnerTexts(), ['재고 시트 열어 줘', '○○ 재고를 30으로 바꿔 줘', '카페24 재고를 구글 시트로 만들어 줘']);
  await page.locator('#chat-quick .chip.google').nth(1).click(); // 바꿀 자리가 있는 말은 입력 칸에 넣는다
  assert.equal(await page.locator('#chat-text').inputValue(), '○○ 재고를 30으로 바꿔 줘');
  assert.equal(await page.evaluate(() => { const i = document.querySelector('#chat-text'); return i.value.slice(i.selectionStart, i.selectionEnd); }), '○○');
  assert.deepEqual(errors, []);
});

test('채팅으로 칸 고치기: [네] 상자에 시트·탭·칸과 지금 값 → 새 값, 답에는 구글 시트에서 열기', { skip: !exe && '브라우저가 없음', timeout: 90000 }, async (t) => {
  const id = newId();
  const input = { sheet: urlFor(id), tab: '주문', cells: [{ cell: 'F3', value: 99000 }, { cell: 'D5', value: 7 }] };
  const { page, errors, g } = await open(t, { sheets: 'connected', drive: 'connected', files: { [id]: orderBook(10, 'shopkit 시험 주문표') } }, { files: { mode: 'tool', 'tool.json': JSON.stringify({ name: 'mcp__shop__change_sheet', input }) } });
  await page.locator('#chat-text').fill('비니 금액 99000으로 바꿔 줘');
  await page.locator('#chat-text').press('Enter');
  const box = page.locator('.chat-ask');
  await box.waitFor({ timeout: 30000 });
  assert.equal(await box.locator('.ask-q').innerText(), '‘shopkit 시험 주문표’의 ‘주문’ 탭에서 칸 2개를 바꿀까요?');
  assert.match(await box.innerText(), /바뀌는 칸 \(지금 → 새 값\)\s+F3 \(T-1002 · 금액\): ₩30,000 → ₩99,000\nD5 \(T-1004 · 수량\): 1 → 7/);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-ask.png') });
  await box.getByRole('button', { name: '네' }).click();
  const link = page.locator('.msg.claude a.sheet-link').last();
  await link.waitFor({ timeout: 30000 });
  assert.equal(await link.innerText(), '구글 시트에서 열기');
  assert.match(await link.getAttribute('href'), /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+\/edit#gid=0&range=F3$/);
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.deepEqual(g().files[id].tabs[0].rows[2][5], { n: 99000, t: '₩99,000', type: 'CURRENCY' });
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-done.png') });
  assert.deepEqual(errors, []);
});

test('처음 준비 팝업: 재고까지 끝내면 넷째 구글 연결(골라서)로 이어 가고, 나중에 하기로 넘긴다', { skip: !exe && '브라우저가 없음', timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t, { sheets: null, drive: null, files: {} }, { popup: 'keep' });
  await sleep(1500);
  const base = { onboarded: false, claude: 'in', cafe24: 'in', job: null, last: null, busy: false, icon: false, chrome: { state: 'unknown', use: false, had: false, browser: null }, sheets: { state: 'none', sheets: 'missing', drive: 'missing', later: false } };
  const set = (more) => page.evaluate((st) => setStatus(st), { ...base, ...more });
  const done = { onboarded: true, last: { date: '2026-12-14', at: Date.now(), items: 3 } }; // 재고까지 가져오면 서버가 끝낸 것으로 적는다
  await set({});
  assert.match(await page.locator('#first-use [aria-current="step"]').innerText(), /재고/);
  await set(done);
  assert.match(await page.locator('#first-use [aria-current="step"]').innerText(), /구글/);
  const text = await page.locator('#first-use').innerText();
  assert.match(text, /구글 시트도 쓸까요\?/);
  assert.ok(await page.locator('#first-use').getByRole('button', { name: '구글 연결' }).isVisible());
  assert.ok(await page.locator('#first-use').getByRole('button', { name: '나중에 하기' }).isVisible());
  assert.ok(!(await page.locator('#steps').isVisible()), '띠로는 알리지 않는다');
  // Sheets만 이어져도 끝난 것으로 본다
  await set({ ...done, sheets: { ...base.sheets, state: 'partial', sheets: 'connected' } });
  assert.ok(!(await page.locator('#first-use').isVisible()));
  await page.reload();
  await page.waitForFunction(() => STATUS_NOW !== null);
  await set({});
  await set(done);
  await page.locator('#first-use').getByRole('button', { name: '나중에 하기' }).click();
  await page.waitForFunction(async () => (await (await fetch('/api/status')).json()).sheets.later === true);
  await set({ ...done, sheets: { ...base.sheets, later: true } });
  assert.ok(!(await page.locator('#first-use').isVisible()));
  // 재고까지 끝난 사람에게는 새로 띄우지 않는다. 이 서버의 진짜 상태(카페24 안 이어짐)가 끼어들지 않게 알림 길을 막고 연다
  await page.route('**/api/live', (r) => r.abort());
  await page.reload();
  await page.waitForFunction(() => typeof setStatus === 'function');
  await set(done);
  assert.ok(!(await page.locator('#first-use').isVisible()));
  assert.deepEqual(errors, []);
});

test('시트 탭은 없다', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async (t) => {
  const { page, errors } = await open(t, { sheets: 'connected', drive: 'connected', files: {} });
  assert.deepEqual(await page.locator('.tabs a').allInnerTexts(), ['개요', '재고', '기록']);
  assert.equal(await page.locator('#view-sheets').count(), 0);
  assert.deepEqual(errors, []);
});
