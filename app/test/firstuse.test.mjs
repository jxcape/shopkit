// 처음 준비 팝업과 단계 띠. 서버와 화면을 실제로 띄우고, 상태는 가짜로 넣어 화면이 어떻게 바뀌는지 본다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { listBrowsers } from '../lib/browser.mjs';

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

async function open(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-firstuse-'));
  const env = { ...process.env, SHOPKIT_PORT: '0', SHOPKIT_HOME: path.join(dir, 'home'), SHOP_DIR: path.join(dir, '매장'), SHOPKIT_NO_BROWSER: '1', SHOPKIT_CLAUDE: path.join(HERE, 'fake-claude.mjs'), FAKE_DIR: dir };
  const p = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs')], { env, stdio: 'ignore' });
  const done = new Promise((r) => p.on('exit', r));
  let info = null;
  for (let i = 0; i < 200 && !info; i++) { await sleep(50); try { const s = JSON.parse(fs.readFileSync(path.join(dir, 'home/data/server.json'), 'utf8')); if (s.pid === p.pid) info = s; } catch { /* 아직 */ } }
  const b = await chromium.launch({ executablePath: exe, headless: true });
  t.after(async () => { await b.close(); p.kill('SIGKILL'); await done; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const page = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${info.port}/?token=${info.token}`);
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW !== null);
  await sleep(1500); // 켤 때의 확인이 끝나 서버가 더 알려 올 것이 없게
  const base = { claude: 'out', cafe24: 'none', job: null, last: null, busy: false, icon: false, chrome: { state: 'unknown', use: false, had: false, browser: null } };
  const set = (more) => page.evaluate((st) => setStatus(st), { ...base, ...more });
  const text = (sel) => page.locator(sel).innerText();
  const shown = (sel) => page.locator(sel).isVisible();
  return { page, set, text, shown, errors };
}

test('처음 준비: 팝업이 단계를 따라 바뀌고, 나중에 하기로 띠가 되고, 다 끝나면 닫힌다', { skip: !exe && '브라우저가 없음', timeout: 90000 }, async (t) => {
  const { page, set, text, shown, errors } = await open(t);

  await set({});
  assert.ok(await shown('#first-use'));
  assert.ok(!(await shown('#steps')));
  assert.match(await text('#first-use'), /Claude 앱의 로그인은 앱 안에서만 쓰여서/);
  assert.match(await page.locator('#first-use [aria-current="step"]').innerText(), /Claude 연결/);

  await set({ claude: 'signing' }); // 브라우저에서 로그인하는 동안의 안내도 팝업 안에
  assert.match(await text('#first-use'), /열린 브라우저에서 Claude에 로그인해 주세요/);
  assert.ok(!(await shown('#job')));

  await set({ claude: 'in' }); // 브라우저에서 돌아오면 이미 다음 단계
  assert.match(await page.locator('#first-use [aria-current="step"]').innerText(), /카페24 로그인/);
  assert.ok(await page.getByRole('button', { name: '카페24 로그인' }).isVisible());
  assert.ok(await page.getByRole('button', { name: '평소 크롬 탭으로 하기' }).isVisible()); // 크롬 길은 작게

  await set({ claude: 'in', job: { phase: 'plain', browser: '크롬', via: null } }); // 보통 창 안내는 팝업 안에서만
  assert.match(await text('#first-use'), /열린 크롬 창에서 카페24에 로그인한 뒤 \[로그인 다 했어요\]를 눌러 주세요/);
  const done = page.locator('#first-use').getByRole('button', { name: '로그인 다 했어요' });
  const front = page.locator('#first-use').getByRole('button', { name: '창 앞으로' });
  assert.ok(await done.isVisible() && await front.isVisible());
  assert.equal(await page.locator('#first-use').getByRole('button', { name: '닫았어요' }).count(), 0);
  const [big, small] = [await done.boundingBox(), await front.boundingBox()]; // 그 단계에서 가장 큰 단추
  assert.ok(big.width * big.height > 2 * small.width * small.height);
  assert.ok(!(await shown('#job')));
  await set({ claude: 'in', job: { phase: 'plain', browser: '크롬', via: null, notYet: true } });
  assert.match(await text('#first-use'), /아직 로그인이 안 됐어요\. 열린 크롬 창에서/);
  await set({ claude: 'in', job: { phase: 'check', browser: '크롬', via: null } });
  assert.match(await text('#first-use'), /로그인을 확인하는 중이에요/);

  await set({ claude: 'in', cafe24: 'in', job: { phase: 'read', page: 1, via: null } });
  assert.match(await text('#first-use'), /재고를 읽는 중이에요/);

  await page.getByRole('button', { name: '나중에 하기' }).click();
  assert.ok(!(await shown('#first-use')));
  assert.ok(await shown('#steps'));
  assert.ok(await shown('#job')); // 팝업을 닫으면 위쪽 줄에 다시 보인다
  await set({ claude: 'in', cafe24: 'in' });
  await page.getByRole('button', { name: '크게 보기' }).click();
  assert.ok(await shown('#first-use'));
  assert.match(await page.locator('#first-use [aria-current="step"]').innerText(), /재고/);

  await set({ claude: 'in', cafe24: 'in', last: { date: '2026-12-14', at: Date.now(), items: 3 } });
  assert.ok(!(await shown('#first-use')));
  assert.ok(!(await shown('#steps')));
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('재고 품목 3개'));
  assert.deepEqual(errors, []);
});

test('가져온 적이 있으면 팝업 없이 띠로만 알린다', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async (t) => {
  const { page, set, text, shown, errors } = await open(t);
  const last = { date: '2026-12-14', at: Date.now(), items: 3 };
  await set({ claude: 'in', cafe24: 'out', last });
  assert.ok(!(await shown('#first-use')));
  assert.match(await text('#steps'), /카페24 로그인이 풀렸어요/);
  await set({ claude: 'in', cafe24: 'out', last, job: { phase: 'plain', browser: '엣지', via: null } }); // 위쪽 줄도 팝업과 같은 단추
  assert.match(await text('#job'), /열린 엣지 창에서 카페24에 로그인한 뒤 \[로그인 다 했어요\]를 눌러 주세요/);
  assert.deepEqual(await page.locator('#job button').allInnerTexts(), ['로그인 다 했어요', '창 앞으로', '그만두기']);
  assert.match(await page.locator('#job button').first().getAttribute('class'), /\bgo\b/);
  await set({ claude: 'in', cafe24: 'out', last });
  await set({ claude: 'in', cafe24: 'none', last, chrome: { state: 'unknown', use: false, had: true, browser: 'chrome' } }); // 크롬 탭으로 쓰던 PC가 새 판으로
  assert.match(await text('#steps'), /이제부터는 재고를 가져올 때 창이 뜨지 않아요/);
  await set({ claude: 'in', cafe24: 'in', last });
  assert.ok(!(await shown('#steps')));
  assert.match(await text('#status'), /평소 크롬 탭으로 읽기/); // 다 연결한 뒤에도 바꿀 수 있는 자리
  await set({ claude: 'in', cafe24: 'in', last, chrome: { state: 'none', use: true, had: false, browser: null } });
  assert.match(await text('#steps'), /Claude 확장을 추가해요/); // 고르면 확장 안내가 그때 나온다
  assert.deepEqual(errors, []);
});
