// 세로 스크롤 막대는 하나만: 미리 보기의 '스크롤 막대: 본문 하나'(대화 칸은 지금 그대로)와 대화 칸 후보(접기 1, 접기 2)에서
// 본문과 대화가 다 길어도 화면에 세로 막대가 둘 나오지 않는다.
// 가만히 둔 때, 대화 칸에 마우스를 올린 때, 대화를 굴리는 때, 좁은 창(대화 덮개를 연 때). 지금 모양은 견주려고 같이 센다.
// 막대가 그려지는 브라우저로 본다(Playwright가 기본으로 숨기는 막대를 켠다). 맥은 막대를 겹쳐 그려 폭이 0이라 이 검사가 하는 일이 없고, 윈도우에서 진짜로 센다.
// 새 판 알림이 대화 칸을 여닫는 단추와 겹치지 않는지도 본다.
// SHOPKIT_SHOTS에 폴더를 주면 상태마다 화면을 찍어 둔다(윈도우 Actions가 올려 둔다).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { listBrowsers } from '../lib/browser.mjs';
import { prepare, previewEnv } from '../preview/run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.SHOPKIT_SHOTS || null;

async function testBrowser() {
  if (process.env.SHOPKIT_TEST_BROWSER) return process.env.SHOPKIT_TEST_BROWSER;
  if (process.platform === 'win32') return (await listBrowsers())[0]?.exe ?? null;
  const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(base)) return null;
  return fs.readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().map((n) => path.join(base, n, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).filter((p) => fs.existsSync(p)).at(-1) ?? null;
}
const exe = await testBrowser();

/* 화면에 그려진 세로 스크롤 막대: 굴러가는 칸 가운데 막대 자리(테두리 뺀 폭 차이)가 있는 것 */
const bars = (page) => page.evaluate(() => [...document.querySelectorAll('*')].filter((n) => {
  const cs = getComputedStyle(n);
  if (!/(auto|scroll)/.test(cs.overflowY) || n.scrollHeight <= n.clientHeight + 1 || cs.visibility === 'hidden' || !n.getClientRects().length) return false;
  return n.offsetWidth - n.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth) > 0;
}).map((n) => n.id || n.className));

test('세로 스크롤 막대는 하나만: 대화 칸 후보에서 본문과 대화가 다 길어도, 올리거나 굴려도, 좁은 창에서도', { skip: !exe && '브라우저가 없음', timeout: 180000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-scroll-'));
  prepare(root, 'year', { turns: 14 });
  const p = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs')], { env: previewEnv(root, 0), stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (c) => { log += c; });
  const done = new Promise((r) => p.on('exit', r));
  let info = null;
  for (let i = 0; i < 200 && !info; i++) { await sleep(50); try { const s = JSON.parse(fs.readFileSync(path.join(root, 'home/data/server.json'), 'utf8')); if (s.pid === p.pid) info = s; } catch { /* 아직 */ } }
  assert.ok(info, log);
  // Playwright는 화면 없이 띄울 때 스크롤 막대를 숨긴다. 쓰는 사람의 브라우저처럼 그리게 한다
  const b = await chromium.launch({ executablePath: exe, headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  t.after(async () => { await b.close(); p.kill('SIGKILL'); await done; fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const seen = {};
  // now: 지금(막대 둘), one: 대화 칸은 지금 그대로 두고 스크롤 막대만 본문 하나, dock1·2: 대화 칸 후보(스크롤 막대를 고르지 않아도 본문 하나)
  for (const [name, look, dock, scroll] of [['now', '', '', ''], ['one', '', '', 'one'], ['dock1', 'ga', 'head', ''], ['dock2', 'na', 'bubble', '']]) {
    for (const [size, viewport] of [['wide', { width: 1366, height: 800 }], ['narrow', { width: 400, height: 800 }]]) {
      const ctx = await b.newContext({ viewport, hasTouch: size === 'narrow' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`http://127.0.0.1:${info.port}/`);
      await page.evaluate((pref) => localStorage.setItem('shopkit.preview.v1', JSON.stringify(pref)), { state: 'now', look, dock, scroll });
      await page.reload();
      await page.locator('#profit-chart svg').first().waitFor();
      await page.locator('#chat-log .msg').nth(20).waitFor({ state: 'attached' });
      await sleep(600);
      const shot = async (what) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}-${size}-${what}.png`) }); };
      const states = {};
      if (size === 'wide') {
        states.idle = await bars(page); await shot('idle');
        const r = await page.locator('#chat-log').boundingBox();
        await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
        await sleep(300);
        states.hover = await bars(page); await shot('hover');
        await page.mouse.wheel(0, -500);
        await sleep(150);
        states.scroll = await bars(page); await shot('scroll');
        // 위로 올려 둔 동안 맨 아래로 가는 단추가 뜬다(후보만)
        if (dock || scroll) assert.equal(await page.locator('.chat-jump').isVisible(), true, `${name}: 맨 아래로 단추`);
        if (!dock) assert.equal(await page.locator('#chat-rail').isVisible(), true, `${name}: 대화 칸 '지금'의 오른쪽 띠는 그대로`);
        if (scroll) {
          // 막대가 없어도 대화 칸을 누른 뒤 키보드로 굴리고, 위로 올려 둔 동안 새 글이 오면 단추에 '새 답'이 붙는다
          assert.equal(await page.locator('#chat-log').getAttribute('tabindex'), '0', `${name}: 키보드로 굴리기`);
          await page.locator('#chat-text').fill('이번 주 뭐 팔렸어?');
          await page.locator('#chat-text').press('Enter');
          await page.locator('#chat-log').evaluate((n) => { n.scrollTop = 0; });
          await page.locator('.chat-jump.new').waitFor({ timeout: 15000 });
          assert.match(await page.locator('.chat-jump').innerText(), /새 답/);
          await shot('newreply');
        }
      } else {
        states.idle = await bars(page); await shot('idle');
        await page.evaluate(() => Dock.set(true));
        await sleep(400);
        states.chat = await bars(page); await shot('chat');
        await page.locator('#chat-log').evaluate((n) => { n.scrollTop = n.scrollHeight / 2; });
        await sleep(150);
        states.scroll = await bars(page); await shot('scroll');
      }
      seen[`${name}-${size}`] = states;
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  }
  // 새 판 알림(오른쪽 아래)이 대화 칸을 여닫는 단추(지금의 띠, 접기 2의 둥근 단추)와 겹치지 않는다. 접은 때와 편 때, 넓은 창과 좁은 창
  for (const dock of ['', 'head', 'bubble']) for (const viewport of [{ width: 1366, height: 800 }, { width: 400, height: 800 }]) for (const open of [true, false]) {
    const ctx = await b.newContext({ viewport });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${info.port}/`);
    await page.evaluate((d) => localStorage.setItem('shopkit.preview.v1', JSON.stringify({ state: 'uOffer', dock: d })), dock);
    await page.reload();
    await page.locator('#update:not([hidden])').waitFor();
    await page.evaluate((o) => Dock.set(o, { keep: false, focus: false }), open);
    await sleep(400);
    const hit = await page.evaluate(() => {
      const u = document.querySelector('#update').getBoundingClientRect(), shown = (n) => n && n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden' && !n.closest('[hidden]');
      return ['#chat-rail', '#chat-toggle', '.dock-bubble', '.dock-head'].filter((q) => {
        const n = document.querySelector(q);
        if (!shown(n)) return false;
        const r = n.getBoundingClientRect();
        return Math.min(u.right, r.right) > Math.max(u.left, r.left) && Math.min(u.bottom, r.bottom) > Math.max(u.top, r.top);
      });
    });
    assert.deepEqual(hit, [], `${dock || 'now'} ${viewport.width} ${open ? '편 때' : '접은 때'}`);
    if (SHOTS && !open) await page.screenshot({ path: path.join(SHOTS, `update-${dock || 'now'}-${viewport.width}.png`) });
    await ctx.close();
  }
  console.log('세로 막대:', JSON.stringify(seen));
  for (const [key, states] of Object.entries(seen)) {
    if (key.startsWith('now')) continue;
    for (const [what, list] of Object.entries(states)) assert.ok(list.length <= 1, `${key} ${what}: ${list.join(', ')}`);
  }
  // 윈도우는 막대에 자리가 있다. 지금 모양에서 둘이 세어져야 이 검사가 막대를 제대로 센 것이다
  if (process.platform === 'win32') assert.ok(seen['now-wide'].idle.length >= 2, JSON.stringify(seen['now-wide']));
});
