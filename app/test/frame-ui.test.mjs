// 화면의 틀: 본문 머리(가게 이름, 그 아래 확인한 때와 품목 수), 탭 줄(탭 셋, 오른쪽 끝에 연결 상태와 자동 스위치와 [재고 가져오기]),
// 본문 맨 아래 한 줄(판 번호, 끄기), 본문의 좌우 여백. 맨 위 줄은 없다. 연결 상태는 모두 이어져 있으면 하나로 줄고, 할 일이 있으면 줄지 않는다.
// 미리 보기 서버(지어낸 자료, 가짜 카페24)로 본다. 대화 칸의 여닫기와 대화 목록은 chat-ui.test.mjs.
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

/* 미리 보기 서버를 켜고, 고른 화면 상태로 화면을 여는 것을 준다 */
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
  return async (state, viewport) => {
    const ctx = await b.newContext({ viewport });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${info.port}/`);
    await page.evaluate((s) => localStorage.setItem('shopkit.preview.v1', JSON.stringify({ state: s })), state);
    await page.reload();
    await page.locator('#profit-chart svg').first().waitFor();
    await page.locator('#status > *').first().waitFor();
    // 화면을 처음 열면 자동으로 한 번 확인한다(미리 보기에서는 흉내만). 그 일이 끝난 뒤의 화면을 본다
    await page.waitForFunction(() => STATUS_NOW && !STATUS_NOW.job && !STATUS_NOW.auto?.running);
    await sleep(500);
    return { ctx, page, errors };
  };
}

/* 화면의 틀을 잰다: 조각이 어느 자리에 있는지와 본문의 자리 */
const measure = (page) => page.evaluate(() => {
  const box = (q) => { const n = document.querySelector(q); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
  const texts = (q) => [...document.querySelectorAll(q)].filter((n) => n.getClientRects().length).map((n) => n.textContent.trim());
  return {
    main: box('main'), head: box('#page-head'), tabs: box('.tabs'), acts: box('#page-acts'), side: box('.page-side'), stat: box('#status'), foot: box('#page-foot'), bar: box('#pv-bar'), title: box('#subtitle'), sub: box('.page-sub'),
    status: texts('#status > *'), when: texts('#page-when > *'), count: document.querySelector('#page-count').textContent, acts2: texts('#page-acts > *'), footActs: texts('#page-foot-acts > *'),
    ver: document.querySelector('#page-ver').textContent, subtitle: document.querySelector('#subtitle').textContent, docTitle: document.title, tops: document.querySelectorAll('.top, .top-name, #title').length, overflow: document.documentElement.scrollWidth - innerWidth,
    icons: { tabs: document.querySelectorAll('.tabs a > .ic').length, blocks: document.querySelectorAll('#view-overview .card-top h2 > .ic').length },
    bg: getComputedStyle(document.body).backgroundColor,
  };
});

test('틀: 맨 위 줄은 없고 본문이 맨 위부터 시작한다. 큰 제목은 가게 이름, 연결 상태와 자주 누르는 것은 탭 줄 오른쪽에, 판 번호와 끄기는 맨 아래 한 줄에 있다', { skip, timeout: 180000 }, async (t) => {
  const open = await start(t);
  const { ctx, page, errors } = await open('now', WIDE);
  const m = await measure(page);
  assert.equal(m.tops, 0, '맨 위 줄(이름 줄)은 없다');
  assert.equal(m.main.y, m.bar.y + m.bar.h, `본문은 (미리 보기 줄 아래) 맨 위부터 ${JSON.stringify(m.main)}`);
  assert.deepEqual(m.status, ['연결됨'], '모두 이어져 있으면 하나로 줄인다');
  assert.equal(await page.locator('#status .st.all').getAttribute('title'), 'Claude 연결됨 · 카페24 연결됨 · 구글 연결됨', '올리면 하나씩 보인다');
  assert.equal(await page.locator('#status').evaluate((n) => Boolean(n.closest('.page-tabs')) && !n.closest('#page-acts')), true, '연결 상태는 탭 줄에 있고 #page-acts 안은 아니다');
  assert.equal(m.subtitle, m.docTitle, '큰 제목과 브라우저 탭 제목은 같은 가게 이름');
  assert.doesNotMatch(m.subtitle, /매장 대시보드|재고 · 품목/);
  assert.match(m.when.join(' '), /확인$/, '마지막으로 확인한 때');
  assert.match(m.count, /^ · 품목 \d+개$/, '그 뒤에 품목 수');
  assert.ok(m.sub.y >= m.title.y + m.title.h - 1 && m.head.y + m.head.h >= m.sub.y + m.sub.h - 1, '확인한 때와 품목 수는 큰 제목 아래 한 줄');
  assert.ok(m.tabs.y >= m.head.y + m.head.h - 1 && Math.abs(m.acts.y + m.acts.h / 2 - (m.tabs.y + m.tabs.h / 2)) <= 2 && m.acts.x > m.tabs.x + m.tabs.w, `탭은 본문 머리 아래, 자주 누르는 것은 그 줄의 오른쪽: ${JSON.stringify([m.head, m.tabs, m.acts])}`);
  assert.deepEqual(m.acts2, ['자동', '재고 가져오기']);
  assert.ok(Math.abs(m.stat.y + m.stat.h / 2 - (m.acts.y + m.acts.h / 2)) <= 2 && m.stat.x + m.stat.w <= m.acts.x, `연결 상태는 같은 줄, [자동] 앞 ${JSON.stringify([m.stat, m.acts])}`);
  assert.match(m.ver, /^매장 대시보드 \d+\.\d+\.\d+$/, '판 번호');
  assert.deepEqual(m.footActs, ['끄기']);
  // 본문의 좌우 여백: 넓은 창 96px. 본문이 880px보다 좁아지면 줄인다(이 창에서는 대화 칸 옆 본문 칸이 966px이라 43px)
  assert.equal(m.title.x - m.main.x, 43 + 2, `좌우 여백 ${m.title.x - m.main.x}px`);
  assert.deepEqual(m.icons, { tabs: 3, blocks: 4 }, '아이콘: 탭 셋, 개요의 덩어리 제목 넷');
  assert.equal(m.bg, 'rgb(255, 255, 255)');
  // 파랑으로 채운 단추는 개요의 본문에 하나다
  const blue = await page.evaluate(() => {
    const probe = document.createElement('i');
    probe.style.background = getComputedStyle(document.documentElement).getPropertyValue('--accent');
    document.body.append(probe);
    const accent = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return [...document.querySelectorAll('main button, main a')].filter((n) => n.getClientRects().length && getComputedStyle(n).backgroundColor === accent).map((n) => n.textContent.trim());
  });
  assert.deepEqual(blue, ['재고 가져오기']);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'frame-wide.png') });

  // 탭: 누르면 화면이 바뀌고 본문 머리는 그대로 있다
  await page.locator('.tabs a[data-tab="stock"]').click();
  await page.locator('#view-stock:not([hidden])').waitFor();
  assert.equal(await page.locator('#view-overview').isHidden(), true);
  assert.equal(await page.locator('#page-head').isVisible(), true);
  await page.locator('.tabs a[data-tab="overview"]').click();
  await page.locator('#view-overview:not([hidden])').waitFor();

  // 서버가 같은 상태를 다시 알려 와도 단추는 새로 만들지 않는다. 그래서 누르는 도중(누름과 뗌 사이)에 상태가 와도 누른 것이 사라지지 않는다
  assert.equal(await page.evaluate(() => {
    const was = ['#page-acts .auto-sw', '#page-acts .btn.fetch', '#status .st', '#page-foot-acts .btn.ghost'].map((q) => document.querySelector(q));
    setStatus(STATUS_NOW);
    return was.every((n) => n && n.isConnected);
  }), true);
  const sw = await page.locator('#page-acts .auto-sw').boundingBox();
  await page.mouse.move(sw.x + sw.width / 2, sw.y + sw.height / 2);
  await page.mouse.down();
  await page.evaluate(() => setStatus(STATUS_NOW));
  await page.mouse.up();
  // 자동 스위치: 끄면 같은 자리에 꺼진 채로 있다
  await page.locator('#page-acts .auto-sw[aria-checked="false"]').waitFor();
  await page.locator('#page-acts .auto-sw').click();
  await page.locator('#page-acts .auto-sw[aria-checked="true"]').waitFor();

  // [재고 가져오기]: 누르면 하는 일 안내가 창 맨 위에 뜨고(본문은 그 아래로 밀린다), 끝나면 사라진다
  await page.locator('#page-acts .btn.fetch').click();
  await page.locator('#job:not([hidden])').waitFor();
  const job = await page.evaluate(() => { const j = document.querySelector('#job'), r = j.getBoundingClientRect(), m = document.querySelector('main').getBoundingClientRect(); return { w: Math.round(r.width), above: r.bottom <= m.top }; });
  assert.ok(job.above && job.w > 400, JSON.stringify(job));
  await page.locator('#job').waitFor({ state: 'hidden', timeout: 20000 });
  assert.equal(await page.locator('#page-acts .btn.fetch').isEnabled(), true);
  assert.deepEqual(errors, []);
  await ctx.close();

  // 대화 칸을 접으면 본문이 넓어지고 좌우 여백이 96px가 된다
  {
    const wide = await open('now', { width: 1440, height: 900 });
    await wide.page.locator('#chat-fold').click();
    await sleep(300);
    const w = await measure(wide.page);
    assert.equal(w.title.x - w.main.x, 96 + 2, `접은 1440 창의 좌우 여백 ${w.title.x - w.main.x}px`);
    if (SHOTS) await wide.page.screenshot({ path: path.join(SHOTS, 'frame-folded.png') });
    assert.deepEqual(wide.errors, [], 'folded');
    await wide.ctx.close();
  }

  // 할 일이 있는 연결 상태는 줄이지 않는다: 카페24 로그인이 풀리면 [카페24 다시 연결]이 보이고 본문 머리에 까닭이 붙는다
  {
    const lost = await open('lostQuiet', WIDE);
    const s = await measure(lost.page);
    assert.deepEqual(s.status, ['Claude 연결됨', '카페24 다시 연결', '구글 연결됨']);
    assert.match(s.when.join(' '), /로그인 만료 · 자동 가져오기 중지/);
    assert.deepEqual(lost.errors, [], 'lost');
    await lost.ctx.close();
  }

  // 좁은 창: 본문 머리와 탭 줄이 맨 위부터, 연결 상태와 자동 스위치는 줄이 바뀌어도 본문 칸 안에 있고, 아래 한 줄은 본문 끝에 있다
  {
    const narrow = await open('now', NARROW);
    const n = await measure(narrow.page);
    assert.ok(n.tabs.y >= n.head.y + n.head.h - 1 && n.side.x >= n.main.x && n.side.x + n.side.w <= n.main.x + n.main.w && n.overflow <= 0, `좁은 창: ${JSON.stringify([n.head, n.tabs, n.side, n.main, n.overflow])}`);
    assert.equal(n.title.x - n.main.x, 20 + 2, '좁은 창의 좌우 여백 20px');
    assert.equal(await narrow.page.evaluate(() => document.querySelector('#page-foot').parentElement.tagName), 'MAIN');
    if (SHOTS) await narrow.page.screenshot({ path: path.join(SHOTS, 'frame-narrow.png') });
    assert.deepEqual(narrow.errors, [], 'narrow');
    await narrow.ctx.close();
  }
  {
    const narrow = await open('lostQuiet', NARROW);
    const n = await measure(narrow.page);
    assert.ok(n.side.x >= n.main.x && n.side.x + n.side.w <= n.main.x + n.main.w && n.overflow <= 0, `좁은 창에서 할 일이 있는 연결 상태: ${JSON.stringify([n.side, n.main, n.overflow])}`);
    assert.deepEqual(n.status, ['Claude 연결됨', '카페24 다시 연결', '구글 연결됨']);
    assert.deepEqual(narrow.errors, [], 'narrow lost');
    await narrow.ctx.close();
  }
});
