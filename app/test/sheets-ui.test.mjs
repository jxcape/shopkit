// 구글 켜는 안내와 채팅으로 시트 고치기의 화면. 서버와 화면을 실제로 띄우고, Claude Code와 구글 커넥터는 가짜(fake-claude.mjs, fake-google.mjs)를 쓴다.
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

const shot = async (page, name, opts = {}) => { if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', `-${name}.png`), ...opts }); };
const DRIVE_URL = 'https://claude.ai/directory/b89f7865-a755-4f86-8062-c3bd651740ce';

test('구글 단추: 위쪽에서 누르면 켜는 법이 팝업에 남고, [켜기]는 커넥터마다 주소를 열고, 켜지는 대로 줄이 바뀌다 둘 다 켜지면 닫힌다', { skip: !exe && '브라우저가 없음', timeout: 120000 }, async (t) => {
  const { page, errors, setG, log } = await open(t, { sheets: null, drive: null, files: {} });
  const btn = page.locator('#status').getByRole('button', { name: 'Claude에서 구글 시트 켜기' });
  await btn.waitFor({ timeout: 30000 });
  assert.equal(await page.locator('#chat-quick .chip.google').count(), 0);
  await shot(page, 'top-button', { clip: { x: 0, y: 0, width: 1280, height: 140 } });
  await btn.click();
  const pop = page.locator('#first-use');
  await pop.waitFor();
  const row = (which) => pop.locator(`.g-row[data-which="${which}"]`);
  assert.equal(await pop.locator('.first-use-text').innerText(), 'Claude에서 켜 주세요.');
  assert.deepEqual(await pop.locator('.g-name b').allInnerTexts(), ['Google Sheets', 'Google Drive']);
  assert.deepEqual(await pop.locator('.g-name small').allInnerTexts(), ['꼭 필요: 시트 읽기와 고치기', '이름으로 찾기, 새 시트 만들기']);
  for (const w of ['sheets', 'drive']) assert.match(await row(w).locator('.g-state').innerText(), /^안 켜짐\s*켜기$/);
  assert.deepEqual(await pop.locator('.g-steps li').allInnerTexts(), ['열린 Claude 페이지의 검색 칸에 Google Sheets를 쳐서 눌러 주세요.', '[연결](Connect)을 눌러 주세요.', '구글 계정을 고르고 허용해 주세요.']);
  assert.equal(await pop.locator('.g-login').innerText(), 'Claude 로그인 화면이 나오면 Claude 앱과 같은 계정으로 로그인해 주세요.');
  assert.equal(await pop.locator('.steps-row').count(), 0, '위쪽에서 연 안내에는 처음 준비의 단계 줄이 없다');
  assert.ok(await pop.getByRole('button', { name: '닫기' }).isVisible());
  await shot(page, 'top-open');
  // [켜기]: Sheets는 Connectors directory, Drive는 Google Drive의 디렉터리 페이지. 걸음은 마지막으로 누른 것을 따른다
  const opened = async (url) => { // 서버는 SHOPKIT_NO_BROWSER면 브라우저 대신 '열 주소'를 적는다
    for (let i = 0; !log().includes(`열 주소: ${url}\n`) && i < 100; i++) await sleep(100);
    assert.ok(log().includes(`열 주소: ${url}\n`), log());
  };
  await row('sheets').getByRole('button', { name: 'Google Sheets 켜기' }).click();
  await opened('https://claude.ai/customize/connectors');
  await row('drive').getByRole('button', { name: 'Google Drive 켜기' }).click();
  await opened(DRIVE_URL);
  assert.deepEqual(await pop.locator('.g-steps li').allInnerTexts(), ['열린 Claude 페이지에서 Google Drive의 [연결](Connect)을 눌러 주세요.', '구글 계정을 고르고 허용해 주세요.']);
  // 예전 안내는 9초 토스트였다. 안내는 켜질 때까지 남는다
  await sleep(10000);
  assert.ok(await pop.isVisible());
  assert.equal(await page.locator('#toast.show').count(), 0, '토스트로 안내하지 않는다');
  setG({ sheets: 'connected' }); // Google Sheets만 켰다
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); // 브라우저에서 돌아왔다
  await row('sheets').locator('.st.ok').waitFor({ timeout: 20000 });
  assert.equal(await row('sheets').locator('.g-state').innerText(), '켜짐');
  assert.equal(await row('sheets').getByRole('button').count(), 0);
  assert.match(await row('drive').locator('.g-state').innerText(), /^안 켜짐\s*켜기$/);
  assert.equal(await pop.locator('.first-use-text').innerText(), '이제 채팅으로 시트를 다룰 수 있어요.');
  assert.ok(await pop.isVisible(), 'Drive가 남아 안내는 그대로다');
  assert.ok(await page.locator('#status').getByRole('button', { name: /구글 시트만 연결됨/ }).isVisible());
  assert.equal(await page.locator('#chat-quick .chip.google').count(), 3, 'Sheets만 이어져도 채팅으로 다룬다');
  await shot(page, 'top-sheets');
  setG({ drive: 'connected' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await pop.waitFor({ state: 'hidden', timeout: 20000 });
  assert.equal(await page.locator('#toast').innerText(), '구글과 이어졌어요.');
  assert.ok(await page.locator('#status').getByText('구글 연결됨').isVisible());
  await shot(page, 'top-ready');
  assert.deepEqual(await page.locator('#chat-quick .chip.google').allInnerTexts(), ['재고 시트 열어 줘', '○○ 재고를 30으로 바꿔 줘', '카페24 재고를 구글 시트로 만들어 줘']);
  await page.locator('#chat-quick .chip.google').nth(1).click(); // 바꿀 자리가 있는 말은 입력 칸에 넣는다
  assert.equal(await page.locator('#chat-text').inputValue(), '○○ 재고를 30으로 바꿔 줘');
  assert.equal(await page.evaluate(() => { const i = document.querySelector('#chat-text'); return i.value.slice(i.selectionStart, i.selectionEnd); }), '○○');
  assert.deepEqual(errors, []);
});

test('구글 안내: [닫기]로 닫고, 좁은 창에서도 줄과 [켜기]가 옆으로 넘치지 않는다', { skip: !exe && '브라우저가 없음', timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t, { sheets: null, drive: null, files: {} }, { width: 400, height: 760 });
  const btn = page.locator('#status').getByRole('button', { name: 'Claude에서 구글 시트 켜기' });
  await btn.waitFor({ timeout: 30000 });
  await shot(page, 'narrow-top');
  await btn.click();
  const pop = page.locator('#first-use');
  await pop.locator('.g-rows').waitFor();
  const box = pop.locator('.first-use-box');
  assert.ok(await box.evaluate((b) => b.scrollWidth <= b.clientWidth), '옆으로 넘치지 않는다');
  for (const b of await pop.getByRole('button', { name: /켜기$/ }).all()) {
    const r = await b.boundingBox();
    assert.ok(r && r.x >= 0 && r.x + r.width <= 400, '[켜기]가 창 안에 있다');
  }
  await shot(page, 'narrow-open');
  await pop.getByRole('button', { name: '닫기' }).click();
  await pop.waitFor({ state: 'hidden' });
  assert.ok(await btn.isVisible());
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

for (const [tag, size] of [['', {}], ['-narrow', { width: 400, height: 760 }]]) test(`처음 준비 팝업${tag ? '(좁은 창)' : ''}: 재고까지 끝내면 넷째 구글(골라서)로 이어 가고, 누르면 켜는 법이 펼쳐져 둘 다 켜질 때까지 남고, 나중에 하기로 넘긴다`, { skip: !exe && '브라우저가 없음', timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t, { sheets: null, drive: null, files: {} }, { popup: 'keep', ...size });
  await sleep(1500);
  const base = { onboarded: false, claude: 'in', cafe24: 'in', job: null, last: null, busy: false, icon: false, chrome: { state: 'unknown', use: false, had: false, browser: null }, sheets: { state: 'none', sheets: 'missing', drive: 'missing', later: false } };
  const set = (more) => page.evaluate((st) => setStatus(st), { ...base, ...more });
  const done = { onboarded: true, last: { date: '2026-12-14', at: Date.now(), items: 3 } }; // 재고까지 가져오면 서버가 끝낸 것으로 적는다
  const pop = page.locator('#first-use');
  await set({});
  assert.match(await pop.locator('[aria-current="step"]').innerText(), /재고/);
  await set(done);
  assert.match(await pop.locator('[aria-current="step"]').innerText(), /구글/);
  // 누르기 전: 한 문장, 단추 하나
  assert.equal(await pop.locator('.first-use-text').innerText(), '채팅으로 구글 시트도 다룰까요?');
  assert.equal(await pop.locator('.first-use-note').count(), 0, '풀이 줄을 붙이지 않는다');
  assert.equal(await pop.locator('.g-rows').count(), 0, '안내는 누른 뒤에 펼친다');
  const main = pop.getByRole('button', { name: 'Claude에서 구글 시트 켜기' });
  assert.ok(await main.isVisible());
  assert.ok(await pop.getByRole('button', { name: '나중에 하기' }).isVisible());
  assert.ok(!(await page.locator('#steps').isVisible()), '띠로는 알리지 않는다');
  await shot(page, `step4-before${tag}`);
  // 안내를 펼치지 않았으면 Sheets만 이어져도 끝난 것으로 본다
  await set({ ...done, sheets: { ...base.sheets, state: 'partial', sheets: 'connected' } });
  assert.ok(!(await pop.isVisible()));

  // 누른 뒤: 같은 팝업에 줄 둘과 걸음. Sheets만 켜지면 그 줄에 표시가 붙고 남으며, 둘 다 켜지면 닫힌다
  await page.reload();
  await page.waitForFunction(() => STATUS_NOW !== null);
  await set({});
  await set(done);
  await main.click();
  assert.match(await pop.locator('[aria-current="step"]').innerText(), /구글/, '처음 준비의 단계 줄은 그대로');
  assert.equal(await pop.locator('.first-use-text').innerText(), 'Claude에서 켜 주세요.');
  assert.equal(await pop.locator('.g-row').count(), 2);
  assert.equal(await pop.locator('.g-steps li').count(), 3);
  assert.ok(await pop.getByRole('button', { name: '나중에 하기' }).isVisible());
  await shot(page, `step4-after${tag}`);
  await set({ ...done, sheets: { ...base.sheets, state: 'partial', sheets: 'connected' } });
  assert.ok(await pop.isVisible(), '안내를 펼친 동안은 Drive가 남아도 닫지 않는다');
  assert.equal(await pop.locator('.g-row[data-which="sheets"] .g-state').innerText(), '켜짐');
  assert.equal(await pop.locator('.first-use-text').innerText(), '이제 채팅으로 시트를 다룰 수 있어요.');
  assert.deepEqual(await pop.locator('.g-steps li').allInnerTexts(), ['열린 Claude 페이지에서 Google Drive의 [연결](Connect)을 눌러 주세요.', '구글 계정을 고르고 허용해 주세요.']);
  await shot(page, `step4-sheets${tag}`);
  await set({ ...done, sheets: { ...base.sheets, state: 'ready', sheets: 'connected', drive: 'connected' } });
  assert.ok(!(await pop.isVisible()));
  await sleep(500); // 준비 끝 알림이 구글 알림을 덮지 않는다
  assert.equal(await page.locator('#toast').innerText(), '구글과 이어졌어요.');
  await shot(page, `step4-ready${tag}`);

  // 펼친 뒤에도 [나중에 하기]로 넘긴다
  await page.reload();
  await page.waitForFunction(() => STATUS_NOW !== null);
  await set({});
  await set(done);
  await main.click();
  await pop.getByRole('button', { name: '나중에 하기' }).click();
  await page.waitForFunction(async () => (await (await fetch('/api/status')).json()).sheets.later === true);
  await set({ ...done, sheets: { ...base.sheets, later: true } });
  assert.ok(!(await pop.isVisible()));
  // 재고까지 끝난 사람에게는 새로 띄우지 않는다. 이 서버의 진짜 상태(카페24 안 이어짐)가 끼어들지 않게 알림 길을 막고 연다
  await page.route('**/api/live', (r) => r.abort());
  await page.reload();
  await page.waitForFunction(() => typeof setStatus === 'function');
  await set(done);
  assert.ok(!(await pop.isVisible()));
  assert.deepEqual(errors, []);
});

test('시트 탭은 없다', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async (t) => {
  const { page, errors } = await open(t, { sheets: 'connected', drive: 'connected', files: {} });
  assert.deepEqual(await page.locator('.tabs a').allInnerTexts(), ['개요', '재고', '기록']);
  assert.equal(await page.locator('#view-sheets').count(), 0);
  assert.deepEqual(errors, []);
});
