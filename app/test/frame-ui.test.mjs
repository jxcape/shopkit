// 미리 보기의 틀 후보('틀'), 결 후보('결'), 대화 칸 후보('대화 칸'): 고르지 않으면 화면은 지금 그대로다.
// 틀: 위쪽 줄에 모여 있던 것이 자리별로 나뉜다(맨 위 한 줄, 본문 머리, 탭 줄, 아래 한 줄). 옮겨 놓은 탭, [재고 가져오기], 자동 스위치가 그대로 일하고,
//     할 일이 있는 연결 상태는 숨지 않는다.
// 결: 색과 선만 바꾼다. 틀·모양과 함께 골라도 화면이 그려지고 아이콘이 붙는다.
// 대화 칸: 띠 없이 칸 머리에서 접고 구석 단추로 편다. 대화를 나눠 목록에서 고르고, 새 대화를 연다.
// SHOPKIT_SHOTS에 폴더를 주면 화면을 찍어 둔다.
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
const skip = !exe && '브라우저가 없음';
const WIDE = { width: 1366, height: 800 }, NARROW = { width: 400, height: 800 };

/* 미리 보기 서버를 켜고, 고른 값으로 화면을 여는 것을 준다 */
async function start(t) {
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
  return async (pref, viewport) => {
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
}

/* 화면의 틀을 잰다: 조각이 어느 자리에 있는지와 위쪽 줄·본문의 자리 */
const measure = (page) => page.evaluate(() => {
  const box = (q) => { const n = document.querySelector(q); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
  const inside = (q, home) => Boolean(document.querySelector(`${home} ${q}`));
  const shown = (n) => n.getClientRects().length > 0;
  return {
    top: box('.top'), main: box('main'), head: box('#page-head'), foot: box('#page-foot'), bar: box('#pv-bar'), tabs: box('.tabs'), title: box('#subtitle'),
    tabsIn: document.querySelector('.tabs').parentElement.className,
    fetchInStatus: inside('.btn.fetch', '#status'), fetchInActs: inside('.btn.fetch', '.page-tabs .page-head-acts'), switchInActs: inside('.auto-sw', '.page-tabs .page-head-acts'),
    offInFoot: inside('.btn.ghost', '#page-foot'), footIn: document.querySelector('#page-foot')?.parentElement.tagName ?? null,
    status: [...document.querySelectorAll('#status > *')].filter(shown).map((n) => n.textContent.trim()),
    footText: document.querySelector('#page-foot')?.textContent ?? '',
    subtitle: document.querySelector('#subtitle').textContent,
  };
});

test('틀 후보: 고르지 않으면 지금 그대로, 고르면 조각이 자리로 나뉘고 옮긴 단추와 탭이 그대로 일한다', { skip, timeout: 180000 }, async (t) => {
  const open = await start(t);
  // 고르지 않으면 틀 조각이 하나도 생기지 않는다
  {
    const { ctx, page, errors } = await open({}, WIDE);
    const m = await measure(page);
    assert.equal(m.head, null, '본문 머리가 없다');
    assert.equal(m.foot, null, '맨 아래 한 줄이 없다');
    assert.equal(m.tabsIn, 'top', '탭은 위쪽 줄 아래 그대로');
    assert.equal(m.fetchInStatus, true, '[재고 가져오기]는 위쪽 줄에 그대로');
    assert.equal(await page.locator('.ic, .side-fab, .side-name').count(), 0, '아이콘과 대화 칸 후보의 조각도 없다');
    assert.deepEqual(await page.evaluate(() => ({ ...document.documentElement.dataset })), {});
    assert.deepEqual(errors, []);
    await ctx.close();
  }

  const { ctx, page, errors } = await open({ frame: 'under' }, WIDE);
  const m = await measure(page);
  assert.equal(m.fetchInStatus, false, '[재고 가져오기]는 위쪽 줄에 없다');
  assert.equal(m.fetchInActs && m.switchInActs, true, '[재고 가져오기]와 자동 스위치는 탭 줄의 오른쪽에');
  assert.equal(m.offInFoot, true, '끄기는 아래 한 줄에');
  assert.equal(m.footIn, 'MAIN');
  assert.match(m.footText, /매장 대시보드 \d+\.\d+\.\d+/, '판 번호');
  assert.match(m.subtitle, /재고 · 품목 \d+개/, '언제 재고인지');
  assert.ok(m.top.h === 44 && m.top.w > 600 && m.top.y === m.bar.y + m.bar.h, `위쪽 줄은 44px 한 줄 ${JSON.stringify(m.top)}`);
  assert.deepEqual(m.status, ['연결됨'], '모두 이어져 있으면 하나로 줄인다');
  assert.equal(m.tabsIn, 'page-tabs', '탭이 본문 안의 줄에');
  assert.ok(m.tabs.y >= m.head.y + m.head.h - 1, `탭은 본문 머리 아래: ${JSON.stringify([m.tabs, m.head])}`);
  // 본문의 좌우 여백: 넓은 창에서 본문이 880px보다 좁아지지 않게 줄어든다(이 창에서는 대화 칸 옆 본문 칸이 938px이라 29px)
  assert.ok(m.title.x - m.main.x >= 20 && m.title.x - m.main.x <= 98, `좌우 여백 ${m.title.x - m.main.x}px`);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'frame-under-wide.png') });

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
  assert.deepEqual(errors, []);
  await ctx.close();

  // 할 일이 있는 연결 상태는 줄이지 않는다: 카페24 로그인이 풀리면 [카페24 다시 연결]이 보인다
  {
    const lost = await open({ frame: 'under', state: 'lostQuiet' }, WIDE);
    const s = await measure(lost.page);
    assert.ok(s.status.includes('카페24 다시 연결'), JSON.stringify(s.status));
    assert.ok(!s.status.includes('연결됨'), JSON.stringify(s.status));
    assert.match(await lost.page.locator('#page-head').innerText(), /로그인이 풀려 쉬는 중/);
    assert.deepEqual(lost.errors, [], 'lost');
    await lost.ctx.close();
  }

  // 좁은 창: 위쪽 줄은 그대로 한 줄, 본문 머리와 탭 줄은 그 아래, 아래 한 줄은 본문 끝에 있다
  {
    const narrow = await open({ frame: 'under' }, NARROW);
    const n = await measure(narrow.page);
    assert.ok(n.top.w > 300 && n.top.h === 44, `좁은 창의 위쪽 줄: ${JSON.stringify(n.top)}`);
    assert.equal(n.footIn, 'MAIN');
    assert.ok(n.head.y >= n.top.y + n.top.h && n.tabs.y >= n.head.y + n.head.h - 1, '본문 머리는 위쪽 줄 아래, 탭은 그 아래');
    if (SHOTS) await narrow.page.screenshot({ path: path.join(SHOTS, 'frame-under-narrow.png') });
    assert.deepEqual(narrow.errors, [], 'narrow');
    await narrow.ctx.close();
  }
});

test('결 후보와 대화 칸 후보: 색과 선이 바뀌고 아이콘이 붙는다. 대화는 나눠서 목록에서 고르고, 띠 없이 칸 머리에서 접고 구석 단추로 편다', { skip, timeout: 180000 }, async (t) => {
  const open = await start(t);
  const { ctx, page, errors } = await open({ frame: 'under', look: 'na', skin: 'paper', dock: 'side' }, WIDE);
  assert.deepEqual(await page.evaluate(() => ({ ...document.documentElement.dataset })), { frame: 'under', look: 'na', skin: 'paper', dock: 'side' });
  await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)');
  // 아이콘: 가게 이름, 탭 셋, 개요의 덩어리 제목 넷
  assert.equal(await page.locator('.top-name > .ic').count(), 1);
  assert.equal(await page.locator('.tabs a > .ic').count(), 3);
  assert.equal(await page.locator('#view-overview .card-top h2 > .ic').count(), 4);
  // 급한 알림은 줄로 바로 보이고, 나머지는 '그 밖에' 한 줄에 이름과 수로
  assert.equal(await page.locator('#alerts > .alert-row.hot').count(), 1);
  assert.match(await page.locator('#alerts .todo-line').innerText(), /그 밖에[\s\S]*원가 모름\s*1/);

  // 대화 칸: 띠가 없고, 처음에는 오늘 시작한 대화가 그 대화의 첫 물음을 이름으로 달고 열린다
  const said = () => page.locator('#chat-log > .msg').allInnerTexts();
  const name = () => page.locator('.side-name-text').innerText();
  await page.waitForFunction(() => document.querySelector('.side-name-text')?.textContent === '이번 주 뭐 팔렸어?');
  assert.equal(await page.locator('#chat-rail').isVisible(), false, '띠를 쓰지 않는다');
  assert.equal(await page.locator('.side-fab').isVisible(), false, '열려 있는 동안 구석 단추는 없다');
  assert.equal((await said()).length, 4);
  assert.equal(await page.locator('#chat-quick').isVisible(), false, '말이 있는 대화에서는 예시 말을 보이지 않는다');

  // 새 대화: 화면이 비고 예시 말이 보인다. 보내면 그 물음이 이름이 되고 목록에 둘이 된다(새것부터)
  await page.locator('.side-btn[aria-label="새 대화"]').click();
  await page.waitForFunction(() => document.querySelector('.side-name-text').textContent === '새 대화');
  assert.equal((await said()).length, 0);
  assert.equal(await page.locator('#chat-quick').isVisible(), true);
  await page.locator('#chat-text').fill('원가 모르는 상품 있어?');
  await page.locator('#chat-send').click();
  await page.waitForFunction(() => document.querySelector('#chat-send').textContent === '보내기' && document.querySelectorAll('#chat-log > .msg').length === 2, null, { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('.side-name-text').textContent === '원가 모르는 상품 있어?');
  assert.match((await said())[1], /머플러/);
  await page.locator('.side-name').click();
  await page.waitForFunction(() => document.querySelectorAll('.side-list .side-item').length === 2);
  assert.deepEqual(await page.locator('.side-item-title').allInnerTexts(), ['원가 모르는 상품 있어?', '이번 주 뭐 팔렸어?']);
  assert.equal(await page.locator('.side-item[aria-selected="true"] .side-item-title').innerText(), '원가 모르는 상품 있어?');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'side-list.png') });

  // 목록에서 앞 대화를 고르면 그 대화만 보이고, 거기서 보낸 말은 그 대화에 이어진다(새 대화가 생기지 않는다)
  await page.locator('.side-item', { hasText: '이번 주 뭐 팔렸어?' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#chat-log > .msg').length === 4);
  assert.equal(await name(), '이번 주 뭐 팔렸어?');
  assert.equal(await page.locator('.side-list').isVisible(), false);
  await page.locator('#chat-text').fill('리오더 볼 거 있어?');
  await page.locator('#chat-text').press('Enter');
  await page.waitForFunction(() => document.querySelector('#chat-send').textContent === '보내기' && document.querySelectorAll('#chat-log > .msg').length === 6, null, { timeout: 30000 });
  assert.deepEqual((await page.evaluate(() => Chat.list())).map((x) => x.title), ['이번 주 뭐 팔렸어?', '원가 모르는 상품 있어?'], '대화는 여전히 둘이고, 방금 말한 대화가 맨 위로 온다');
  assert.equal(await name(), '이번 주 뭐 팔렸어?');

  // 새로 열면 마지막으로 말한 오늘 대화가 열린다
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#chat-log > .msg').length === 6 && document.querySelector('.side-name-text')?.textContent === '이번 주 뭐 팔렸어?');

  // 칸 머리의 단추로 접으면 구석 단추만 남고 본문이 넓어진다. 구석 단추로 다시 편다
  const wide = (await measure(page)).main.w;
  await page.locator('.side-btn[aria-label="대화 접기"]').click();
  await page.locator('.side-fab').waitFor();
  await sleep(300);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#chat')).visibility), 'hidden');
  assert.ok((await measure(page)).main.w > wide + 300, '본문이 대화 칸만큼 넓어진다');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'side-folded.png') });
  await page.locator('.side-fab').click();
  await page.locator('.side-fab').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#chat')).visibility), 'visible');
  assert.deepEqual(errors, []);
  await ctx.close();

  // 좁은 창: 구석 단추로 덮개를 열고, 칸 머리의 단추로 닫는다
  {
    const narrow = await open({ frame: 'under', look: 'na', skin: 'paper', dock: 'side' }, NARROW);
    await narrow.page.locator('.side-fab').click();
    await narrow.page.waitForFunction(() => document.body.classList.contains('chat-on'));
    await narrow.page.locator('.side-btn[aria-label="대화 접기"]').click();
    await narrow.page.locator('.side-fab').waitFor();
    assert.deepEqual(narrow.errors, [], 'narrow');
    await narrow.ctx.close();
  }
});
