// 처음 준비 팝업과 단계 띠, 대화의 첫 말. 서버와 화면을 실제로 띄우고, 상태는 가짜로 넣어 화면이 어떻게 바뀌는지 본다.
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

/* files: 켜기 전에 둘 것 { 'home/data/onboard.json': '…' } */
async function open(t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-firstuse-'));
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); }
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
  await sleep(1500); // 켤 때의 확인이 끝나기를 조금 기다린다
  // 이 파일은 상태를 직접 넣어 가며 본다(set). 이 서버는 처음 준비를 끝내지 않은 서버라, 그 뒤에 서버가 알려 오는 진짜 상태가 넣어 둔 상태를 덮으면
  // 보던 화면이 바뀐다(느린 PC에서는 켤 때의 확인이 1.5초보다 늦게 끝나, 닫을 수 있어야 할 팝업이 막는 팝업으로 바뀌어 떨어졌다).
  // 그래서 여기서부터는 시험이 넣은 상태와, 화면이 지금 상태로 다시 그리는 것만 받는다
  // (화면을 새로 읽는 시험도 있어, 상태를 넣을 때마다 걸려 있는지 보고 건다)
  const hold = () => page.evaluate(() => {
    if (window.putStatus) return;
    const real = setStatus;
    let mine = false;
    window.putStatus = (st) => { mine = true; try { real(st); } finally { mine = false; } };
    setStatus = (st) => { if (mine || st === STATUS_NOW) real(st); };
  });
  await hold();
  const base = { onboarded: false, claude: 'out', cafe24: 'none', job: null, last: null, busy: false, icon: false, chrome: { state: 'unknown', use: false, had: false, browser: null }, sheets: { state: 'off', later: true } };
  const set = async (more) => { await hold(); return page.evaluate((st) => putStatus(st), { ...base, ...more }); };
  /* 상태를 넣고 그 자리에서 누른다. 넣는 것과 누르는 것 사이에 서버가 알려 온 진짜 상태로 다시 그려지면 누를 것이 사라진다 */
  const press = async (more, sel) => { await hold(); return page.evaluate(([st, q]) => { putStatus(st); document.querySelector(q).click(); }, [{ ...base, ...more }, sel]); };
  /* 잠깐 뜨는 글이 꼭 그 글이 될 때까지 기다린다(글을 읽고 견주는 사이에 다른 글로 바뀌지 않게 한 번에 본다) */
  const toastIs = (want) => page.waitForFunction((w) => document.querySelector('#toast').textContent === w, want);
  const text = (sel) => page.locator(sel).innerText();
  const shown = (sel) => page.locator(sel).isVisible();
  /* 뒤의 대시보드가 막혔나: 눌리지 않고(inert), 팝업 바탕이 비치지 않는다 */
  const blocked = () => page.evaluate(() => {
    const tab = document.querySelector('.tabs a'), r = tab.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const bg = getComputedStyle(document.querySelector('#first-use')).backgroundColor;
    return { inert: ['main', 'header', '#chat', '#chat-open'].every((q) => document.querySelector(q).inert), hit: Boolean(hit?.closest('#first-use')), opaque: !/rgba\(.*,\s*0?\.\d+\)$/.test(bg) && bg !== 'transparent' };
  });
  return { page, set, press, toastIs, text, shown, errors, blocked, dir };
}
const LAST = { date: '2026-12-14', at: Date.now(), items: 3 };

test('처음 준비: 닫을 수 없는 팝업이 뒤를 막고, 단계를 따라 넘어가고, 끝나면 대시보드가 나타난다', { skip: !exe && '브라우저가 없음', timeout: 90000 }, async (t) => {
  const { page, set, text, shown, errors, blocked } = await open(t);
  await set({});
  assert.ok(await shown('#first-use'));
  assert.deepEqual(await blocked(), { inert: true, hit: true, opaque: true });
  assert.ok(!(await shown('#steps')));
  assert.equal(await page.getByRole('button', { name: '나중에 하기' }).count(), 0); // 닫을 수 없다
  assert.equal(await page.getByRole('button', { name: '크게 보기' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '평소 크롬 탭으로 하기' }).count(), 0); // 곁길은 처음 준비에 없다
  assert.match(await text('#first-use'), /Claude에 연결해 주세요/);
  assert.equal(await page.locator('#first-use .first-use-btns button').count(), 1); // 큰 단추 하나

  await set({ claude: 'signing' }); // 브라우저에서 로그인하는 동안
  assert.match(await text('#first-use'), /열린 브라우저에서 Claude에 로그인해 주세요/);
  assert.ok(!(await shown('#job')));
  await set({ claude: 'in' }); // 돌아오면 이미 다음 단계
  assert.match(await page.locator('#first-use [aria-current="step"]').innerText(), /카페24 로그인/);
  await set({ claude: 'in', job: { phase: 'plain', browser: '크롬', via: null } }); // 보통 창 안내는 팝업 안에서만
  assert.match(await text('#first-use'), /열린 크롬 창에서 카페24에 로그인한 뒤/);
  assert.ok(await page.locator('#first-use').getByRole('button', { name: '로그인 완료' }).isVisible());
  assert.ok(!(await shown('#job')));
  await set({ claude: 'in', cafe24: 'in', job: { phase: 'read', page: 1, via: null } });
  assert.match(await text('#first-use'), /재고를 읽는 중이에요/);
  assert.deepEqual(await blocked(), { inert: true, hit: true, opaque: true });

  await set({ onboarded: true, claude: 'in', cafe24: 'in', last: LAST });
  assert.ok(!(await shown('#first-use')));
  assert.ok(!(await shown('#steps')));
  assert.equal((await blocked()).inert, false); // 대시보드가 나타난다
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('재고 품목 3개'));
  assert.deepEqual(errors, []);
});

test('실패하면 팝업 안에 [다시 하기], 같은 단계에서 두 번 넘게 실패해야 둘러보기 글이 나온다', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async (t) => {
  const { page, set, text, shown, errors, blocked } = await open(t);
  await set({ claude: 'in' });
  const browse = () => page.getByRole('button', { name: '예시 숫자로 먼저 둘러보기' }).count();
  for (let i = 1; i <= 3; i++) {
    await page.evaluate(() => Steps.failed('카페24 창을 열지 못했어요. 다시 눌러 주세요.'));
    assert.match(await text('#first-use'), /카페24 창을 열지 못했어요/);
    assert.ok(await page.getByRole('button', { name: '다시 하기' }).isVisible());
    assert.equal(await browse(), i > 2 ? 1 : 0, `${i}번째`);
  }
  await page.getByRole('button', { name: '예시 숫자로 먼저 둘러보기' }).click();
  assert.ok(!(await shown('#first-use')));
  assert.ok(await shown('#steps')); // 띠가 남는다
  assert.equal((await blocked()).inert, false);
  await page.getByRole('button', { name: '처음 준비 이어서 하기' }).click();
  assert.ok(await shown('#first-use'));
  assert.deepEqual(errors, []);
});

test('끝낸 뒤 연결이 풀리면 닫을 수 있는 팝업. 닫으면 띠로 남는다', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async (t) => {
  const { page, set, text, shown, errors, blocked } = await open(t);
  await set({ onboarded: true, claude: 'in', cafe24: 'out', last: LAST });
  assert.ok(await shown('#first-use'));
  assert.match(await text('#first-use'), /카페24 로그인이 풀렸어요/);
  assert.equal((await blocked()).inert, false); // 막지는 않는다
  await page.getByRole('button', { name: '나중에 하기' }).click();
  assert.ok(!(await shown('#first-use')));
  assert.match(await text('#steps'), /카페24 로그인이 풀렸어요/);
  await set({ onboarded: true, claude: 'checking', cafe24: 'in', last: LAST }); // 끝낸 PC는 켤 때 확인하는 동안 아무것도 띄우지 않는다
  assert.ok(!(await shown('#first-use')) && !(await shown('#steps')));
  await set({ onboarded: true, claude: 'in', cafe24: 'in', last: LAST });
  assert.doesNotMatch(await text('#page-foot'), /크롬 탭으로 읽기/); // 크롬 길은 화면에서 새로 고르지 않는다
  await set({ onboarded: true, claude: 'in', cafe24: 'in', last: LAST, chrome: { state: 'ready', use: true, had: true, browser: 'chrome' } });
  assert.match(await text('#page-foot'), /기본 창으로 읽기/); // 이미 고른 PC만 돌아올 길이 있다
  assert.deepEqual(errors, []);
});

test('예전에 가져온 재고가 있어도 처음 준비를 끝낸 표시가 없고 연결이 안 돼 있으면 막는 팝업', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async (t) => {
  const { set, shown, errors, blocked } = await open(t);
  await set({ onboarded: false, claude: 'in', cafe24: 'none', last: LAST, chrome: { state: 'unknown', use: false, had: true, browser: 'chrome' } });
  assert.ok(await shown('#first-use'));
  assert.equal((await blocked()).inert, true);
  assert.deepEqual(errors, []);
});

test('대화의 첫 말: 처음 준비를 끝냈으면 정해진 글, 설치할 때 나눈 말은 접어서', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async (t) => {
  const note = '# 설치 쪽지\n판: 0.3.11\n## 주인이 한 말\n- 다음 주에 겨울 신상 올릴 거라 그때 재고 같이 봐 줘\n## 있었던 일\n- 백신이 한 번 물어서 허용했다\n';
  const { page, errors } = await open(t, { 'home/data/onboard.json': JSON.stringify({ done: true }), 'home/data/install-note.md': note, login: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }) });
  await page.waitForSelector('#chat-log .welcome');
  const first = await page.locator('#chat-log .welcome').innerText();
  assert.match(first, /설치와 연결이 끝났어요/);
  assert.match(first, /이번 주 뭐 팔렸어\?/);
  assert.match(first, /설치할 때 나눈 말/);
  assert.ok(!(await page.locator('.install-said p').isVisible())); // 접혀 있다
  await page.getByRole('button', { name: '나중에 하기' }).click(); // 카페24는 이 시험에서 이어 두지 않았다. 끝낸 PC라 닫을 수 있다
  await page.locator('.install-said summary').click();
  assert.match(await page.locator('.install-said p').innerText(), /겨울 신상 올릴 거라/);
  assert.ok(!first.includes('백신')); // 주인이 한 말만 보인다
  assert.deepEqual(errors, []);
});

test('대화의 첫 말: 쪽지가 없어도 보이고, 처음 준비 전에는 보이지 않는다', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async (t) => {
  const a = await open(t, { 'home/data/onboard.json': JSON.stringify({ done: true }), login: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }) });
  await a.page.waitForSelector('#chat-log .welcome');
  assert.equal(await a.page.locator('.install-said').count(), 0);
  const b = await open(t);
  await sleep(500);
  assert.equal(await b.page.locator('#chat-log .welcome').count(), 0);
  assert.deepEqual([...a.errors, ...b.errors], []);
});

/* 자동으로 가져오기를 끝낸 PC의 상태 */
const AUTO = { on: true, why: null, running: null, joined: false, fails: 0, next: null, lost: null };
const READY = { onboarded: true, claude: 'in', cafe24: 'in', last: { ...LAST, at: new Date().setHours(15, 12) }, auto: AUTO };

test('본문 머리와 탭 줄: 마지막으로 확인한 때와 자동 스위치. 자동으로 가져오는 동안에는 안내를 띄우지 않고 [재고 가져오기]도 눌린다', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async (t) => {
  const { page, set, press, toastIs, text, shown, errors, dir } = await open(t);
  const sw = page.getByRole('switch', { name: '자동' });
  await set(READY);
  assert.match(await text('#page-when'), /오늘 오후 3:12 확인/);
  assert.doesNotMatch(await text('#page-when'), /저절로/);
  assert.equal(await sw.getAttribute('aria-checked'), 'true');
  assert.equal(await sw.getAttribute('title'), '켜 둔 동안 1시간마다 카페24 재고를 자동으로 가져와요. PC가 켜져 있으면 대시보드를 닫아 두어도 가져와요. 창은 뜨지 않아요');
  await set({ ...READY, auto: { ...AUTO, on: false } });
  assert.equal(await sw.getAttribute('aria-checked'), 'false');
  await set({ ...READY, auto: { ...AUTO, running: 'every' }, job: { phase: 'read', page: 1, quiet: true } });
  assert.match(await text('#page-when'), /카페24 확인하는 중/);
  assert.ok(!(await shown('#job')) && !(await shown('#first-use')));
  assert.ok(await page.getByRole('button', { name: '재고 가져오기' }).isEnabled()); // 누르면 그 일에 얹는다
  await set({ ...READY, auto: { ...AUTO, fails: 2, next: new Date().setHours(16, 40) } });
  assert.match(await text('#page-when'), /못 가져옴 · 오후 4:40에 다시/);
  await set({ ...READY, chrome: { state: 'ready', use: true, had: true, browser: 'chrome' }, auto: { ...AUTO, why: 'chrome' } });
  assert.match(await text('#page-when'), /크롬 탭으로 읽을 때는 쉬어요/);
  await set({ ...READY, onboarded: false, auto: { ...AUTO, why: 'first' } }); // 처음 준비 중에는 스위치를 보이지 않는다
  assert.equal(await sw.count(), 0);
  // 스위치를 누르면 서버에 남는다. 이 시험의 서버는 처음 준비 전이라 누른 뒤의 대답도 그 상태다. 준비가 끝난 상태로 넘어갈 때마다
  // 0.3초 뒤에 "준비가 끝났어요"가 뜨므로, 그 글이 지나간 뒤에 눌러 스위치의 글을 덮지 않게 한다
  await set(READY);
  await sleep(600);
  await press(READY, '.auto-sw');
  await toastIs('자동으로 가져오기를 껐어요. [재고 가져오기]를 누를 때만 가져와요.');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'home/data/auto.json'), 'utf8')).on, false);
  await set({ ...READY, auto: { ...AUTO, on: false } });
  await sleep(600);
  await press({ ...READY, auto: { ...AUTO, on: false } }, '.auto-sw');
  await toastIs('1시간마다 자동으로 가져와요.'); // 이 서버는 예약 작업을 두지 않았다
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'home/data/auto.json'), 'utf8')).on, true);
  assert.deepEqual(errors, []);
});

test('켜 둔 동안 자동으로 가져오다 로그인이 풀린 것을 알면 팝업 없이 위쪽에만. 열 때 알았거나 다시 열면 팝업으로 한 번', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async (t) => {
  const { page, set, text, shown, errors } = await open(t);
  await set(READY);
  await set({ ...READY, cafe24: 'out', job: { phase: 'read', page: 1, quiet: true }, auto: { ...AUTO, why: 'out', running: 'every' } });
  await set({ ...READY, cafe24: 'out', auto: { ...AUTO, why: 'out', lost: 'every' } });
  assert.ok(!(await shown('#first-use')) && !(await shown('#steps')));
  assert.match(await text('#page-when'), /로그인이 풀려 쉬는 중/);
  assert.ok(await page.getByRole('button', { name: '카페24 다시 연결' }).isVisible());
  await set({ ...READY, cafe24: 'out', auto: { ...AUTO, why: 'out', lost: 'every' } }); // 다음 상태가 와도 그대로
  assert.ok(!(await shown('#first-use')));
  // 사람이 다시 연결하면 그 안내는 보인다
  await set({ ...READY, cafe24: 'out', job: { phase: 'plain', browser: '크롬', via: null }, auto: { ...AUTO, why: 'out', lost: 'every' } });
  assert.match(await text('#first-use'), /로그인 완료/);
  await set({ ...READY, cafe24: 'out', auto: { ...AUTO, why: 'out', lost: 'every' } });
  assert.ok(!(await shown('#first-use')));
  // 다시 연 것과 같다(처음 받는 상태가 이미 풀림)
  await page.reload();
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW !== null);
  await sleep(1500);
  await set({ ...READY, cafe24: 'out', auto: { ...AUTO, why: 'out', lost: 'every' } });
  assert.ok(await shown('#first-use'));
  assert.match(await text('#first-use'), /카페24 로그인이 풀렸어요/);
  // 열 때(open) 해 본 가져오기에서 알았으면 그 자리에서 한 번 알린다
  await page.getByRole('button', { name: '나중에 하기' }).click();
  await page.reload();
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW !== null);
  await sleep(1500);
  await set(READY);
  await set({ ...READY, cafe24: 'out', auto: { ...AUTO, why: 'out', lost: 'open' } });
  assert.ok(await shown('#first-use'));
  assert.deepEqual(errors, []);
});

test('예약 작업: 스위치 설명에 PC가 켜져 있으면 닫아 두어도 가져온다고 적고, 작업을 두지 못한 PC는 "켜 둔 동안만 가져와요"', { skip: !exe && '브라우저가 없음', timeout: 60000 }, async (t) => {
  const { page, set, text, shown, errors } = await open(t);
  const sw = page.getByRole('switch', { name: '자동' });
  await set({ ...READY, daily: 'on' });
  assert.equal(await sw.getAttribute('title'), '켜 둔 동안 1시간마다 카페24 재고를 자동으로 가져와요. PC가 켜져 있으면 대시보드를 닫아 두어도 가져와요. 창은 뜨지 않아요');
  assert.doesNotMatch(await text('#page-when'), /켜 둔 동안만/);
  await set({ ...READY, daily: 'off' });
  assert.match(await text('#page-when'), /켜 둔 동안만 가져와요/);
  assert.doesNotMatch(await sw.getAttribute('title'), /닫아 두어도/);
  await set({ ...READY, daily: null }); // 윈도우가 아니거나 아직 모른다
  assert.doesNotMatch(await text('#page-when'), /켜 둔 동안만/);
  // 열어 둔 동안 예약 작업이 맡긴 가져오기에서 로그인이 풀린 것을 알았으면 팝업 없이 위쪽에만
  await set({ ...READY, daily: 'on' });
  await set({ ...READY, daily: 'on', cafe24: 'out', auto: { ...AUTO, why: 'out', lost: 'daily' } });
  assert.ok(!(await shown('#first-use')) && !(await shown('#steps')));
  assert.match(await text('#page-when'), /로그인이 풀려 쉬는 중/);
  assert.deepEqual(errors, []);
});
