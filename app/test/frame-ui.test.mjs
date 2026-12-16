// 틀 후보(미리 보기의 '틀')와 결 후보('결'): 고르지 않으면 화면은 지금 그대로이고, 고르면 위쪽 줄에 모여 있던 것이 자리별로 나뉜다.
// 옮겨 놓은 탭, [재고 가져오기], 자동 스위치가 그대로 일하는지, 할 일이 있는 연결 상태가 숨지 않는지 본다.
// 1. 위 한 줄: 탭이 맨 위 줄의 이름 옆. 1-2. 탭은 제목 아래: 탭이 본문 머리 아래로 내려오고 자주 누르는 것이 그 줄의 오른쪽 끝.
// 결은 색과 선만 바꾼다. 틀·모양과 함께 골라도 화면이 그려지고 대화를 보내고 받는지 본다.
// SHOPKIT_SHOTS에 폴더를 주면 틀마다 화면을 찍어 둔다.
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

/* 화면의 틀을 잰다: 조각이 어느 자리에 있는지와 위쪽 줄·본문의 자리 */
const measure = (page) => page.evaluate(() => {
  const box = (q) => { const n = document.querySelector(q); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
  const inside = (q, home) => Boolean(document.querySelector(`${home} ${q}`));
  const shown = (n) => n.getClientRects().length > 0;
  return {
    top: box('.top'), main: box('main'), head: box('#page-head'), foot: box('#page-foot'), bar: box('#pv-bar'), tabs: box('.tabs'),
    tabsIn: document.querySelector('.tabs').parentElement.className,
    fetchInStatus: inside('.btn.fetch', '#status'), fetchInActs: inside('.btn.fetch', '.page-head-acts'), switchInActs: inside('.auto-sw', '.page-head-acts'),
    offInFoot: inside('.btn.ghost', '#page-foot'), footIn: document.querySelector('#page-foot')?.parentElement.tagName ?? null,
    status: [...document.querySelectorAll('#status > *')].filter(shown).map((n) => n.textContent.trim()),
    footText: document.querySelector('#page-foot')?.textContent ?? '',
    subtitle: document.querySelector('#subtitle').textContent,
  };
});

test('틀 후보: 고르지 않으면 지금 그대로, 고르면 조각이 자리로 나뉘고 옮긴 단추와 탭이 그대로 일한다. 결 후보를 얹어도 대화가 된다', { skip: !exe && '브라우저가 없음', timeout: 180000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-frame-'));
  prepare(root, 'weeks');
  const p = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs')], { env: previewEnv(root, 0), stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (c) => { log += c; });
  const done = new Promise((r) => p.on('exit', r));
  let info = null;
  for (let i = 0; i < 200 && !info; i++) { await sleep(50); try { const s = JSON.parse(fs.readFileSync(path.join(root, 'home/data/server.json'), 'utf8')); if (s.pid === p.pid) info = s; } catch { /* 아직 */ } }
  assert.ok(info, log);
  const b = await chromium.launch({ executablePath: exe, headless: true });
  t.after(async () => { await b.close(); p.kill('SIGKILL'); await done; fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

  const open = async (pref, viewport) => {
    const ctx = await b.newContext({ viewport });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${info.port}/`);
    await page.evaluate((x) => localStorage.setItem('shopkit.preview.v1', JSON.stringify(x)), { state: 'now', ...pref });
    await page.reload();
    await page.locator('#profit-chart svg').first().waitFor();
    await page.locator('#status > *').first().waitFor({ state: 'attached' });
    await sleep(500);
    return { ctx, page, errors };
  };
  const WIDE = { width: 1366, height: 800 }, NARROW = { width: 400, height: 800 };

  // 고르지 않으면 틀 조각이 하나도 생기지 않는다
  {
    const { ctx, page, errors } = await open({}, WIDE);
    const m = await measure(page);
    assert.equal(m.head, null, '본문 머리가 없다');
    assert.equal(m.foot, null, '맨 아래 한 줄이 없다');
    assert.equal(m.tabsIn, 'top', '탭은 위쪽 줄 아래 그대로');
    assert.equal(m.fetchInStatus, true, '[재고 가져오기]는 위쪽 줄에 그대로');
    assert.deepEqual(await page.evaluate(() => ({ ...document.documentElement.dataset })), {});
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  for (const frame of ['top', 'under']) {
    const { ctx, page, errors } = await open({ frame }, WIDE);
    const m = await measure(page);
    assert.equal(m.fetchInStatus, false, `${frame}: [재고 가져오기]는 위쪽 줄에 없다`);
    assert.equal(m.fetchInActs && m.switchInActs, true, `${frame}: [재고 가져오기]와 자동 스위치는 한자리에`);
    assert.equal(m.offInFoot, true, `${frame}: 끄기는 아래 한 줄에`);
    assert.equal(m.footIn, 'MAIN');
    assert.match(m.footText, /매장 대시보드 \d+\.\d+\.\d+/, `${frame}: 판 번호`);
    assert.match(m.subtitle, /재고 · 품목 \d+개/, `${frame}: 언제 재고인지`);
    assert.ok(m.top.h <= 60 && m.top.w > 600 && m.top.y === m.bar.y + m.bar.h, `${frame}: 위쪽 줄은 한 줄 ${JSON.stringify(m.top)}`);
    assert.deepEqual(m.status, ['연결됨'], `${frame}: 모두 이어져 있으면 하나로 줄인다`);
    if (frame === 'top') {
      assert.equal(m.tabsIn, 'top-row', '탭이 이름 옆 줄에');
      assert.ok(m.tabs.y < m.head.y, '탭은 본문 머리 위');
    } else {
      assert.equal(m.tabsIn, 'page-tabs', '탭이 본문 안의 줄에');
      assert.ok(m.tabs.y >= m.head.y + m.head.h - 1, `탭은 본문 머리 아래: ${JSON.stringify([m.tabs, m.head])}`);
    }
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `frame-${frame}-wide.png`) });

    // 옮긴 탭: 누르면 화면이 바뀌고 본문 머리는 그대로 있다
    await page.locator('.tabs a[data-tab="stock"]').click();
    await page.locator('#view-stock:not([hidden])').waitFor();
    assert.equal(await page.locator('#view-overview').isHidden(), true);
    assert.equal(await page.locator('#page-head').isVisible(), true);
    await page.locator('.tabs a[data-tab="overview"]').click();
    await page.locator('#view-overview:not([hidden])').waitFor();

    // 옮긴 자동 스위치: 끄면 다시 그려져도 같은 자리에 꺼진 채로 있다
    await page.locator('.page-head-acts .auto-sw').click();
    await page.locator('.page-head-acts .auto-sw[aria-checked="false"]').waitFor();
    assert.equal(await page.locator('#status .auto-sw').count(), 0);
    await page.locator('.page-head-acts .auto-sw').click();
    await page.locator('.page-head-acts .auto-sw[aria-checked="true"]').waitFor();

    // 옮긴 [재고 가져오기]: 누르면 하는 일 안내가 위쪽 줄 아래에 뜨고, 끝나면 사라진다
    await page.locator('.page-head-acts .btn.fetch').click();
    await page.locator('#job:not([hidden])').waitFor();
    const job = await page.evaluate(() => { const j = document.querySelector('#job'), r = j.getBoundingClientRect(); return { w: Math.round(r.width), inTop: Boolean(j.closest('.top')) }; });
    assert.ok(job.inTop && job.w > 400, JSON.stringify(job));
    await page.locator('#job').waitFor({ state: 'hidden', timeout: 20000 });
    assert.equal(await page.locator('.page-head-acts .btn.fetch').isEnabled(), true);
    assert.deepEqual(errors, [], frame);
    await ctx.close();

    // 할 일이 있는 연결 상태는 줄이지 않는다: 카페24 로그인이 풀리면 [카페24 다시 연결]이 보인다
    {
      const lost = await open({ frame, state: 'lostQuiet' }, WIDE);
      const s = await measure(lost.page);
      assert.ok(s.status.includes('카페24 다시 연결'), JSON.stringify(s.status));
      assert.ok(!s.status.includes('연결됨'), JSON.stringify(s.status));
      assert.match(await lost.page.locator('#page-head').innerText(), /로그인이 풀려 쉬는 중/);
      assert.deepEqual(lost.errors, [], `${frame} lost`);
      await lost.ctx.close();
    }

    // 좁은 창: 위쪽 줄이 위에 가로로 놓이고, 본문 머리는 그 아래, 아래 한 줄은 본문 끝에 있다
    {
      const narrow = await open({ frame }, NARROW);
      const n = await measure(narrow.page);
      assert.ok(n.top.w > 300 && n.top.h <= (frame === 'top' ? 110 : 60), `${frame} 좁은 창의 위쪽 줄: ${JSON.stringify(n.top)}`);
      assert.equal(n.footIn, 'MAIN', `${frame} 좁은 창`);
      assert.ok(n.head.y >= n.top.y + n.top.h, `${frame} 좁은 창: 본문 머리는 위쪽 줄 아래`);
      if (SHOTS) await narrow.page.screenshot({ path: path.join(SHOTS, `frame-${frame}-narrow.png`) });
      assert.deepEqual(narrow.errors, [], `${frame} narrow`);
      await narrow.ctx.close();
    }
  }

  // 결 후보: 틀, 모양과 함께 얹는다. 바탕이 흰색이 되고, 모양만 바뀐 보내기 단추로 말을 보내 답을 받는다
  {
    const { ctx, page, errors } = await open({ frame: 'under', look: 'na', skin: 'paper' }, WIDE);
    assert.deepEqual(await page.evaluate(() => ({ ...document.documentElement.dataset })), { frame: 'under', look: 'na', skin: 'paper' });
    assert.equal(await page.locator('link[href="look-skin-paper.css"]').count(), 1);
    await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)');
    // 급한 알림은 줄로 바로 보이고, 나머지는 '그 밖에' 한 줄에 이름과 수로
    assert.equal(await page.locator('#alerts > .alert-row.hot').count(), 1);
    assert.match(await page.locator('#alerts .todo-line').innerText(), /그 밖에[\s\S]*원가 모름\s*1/);
    assert.equal(await page.locator('#chat-send').getAttribute('class'), 'btn primary');
    await page.locator('#chat-text').fill('이번 주 뭐 팔렸어?');
    await page.locator('#chat-send').click();
    await page.waitForFunction(() => document.querySelector('#chat-send').textContent === '보내기' && document.querySelectorAll('#chat-log > .msg.me').length >= 3, null, { timeout: 30000 });
    assert.match(await page.locator('#chat-log > .msg.claude').last().innerText(), /\S/);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'skin-paper-wide.png') });
    assert.deepEqual(errors, [], '결');
    await ctx.close();
  }
});
