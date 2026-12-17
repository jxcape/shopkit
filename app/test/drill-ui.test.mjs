// 수익 변화: 달 막대에 마우스를 잠깐 올려 두면 그 달의 일별 막대로 바뀌고 [월별]로 돌아온다. 지나가기만 해서는 바뀌지 않는다.
// '누르면 바뀜'에서는 눌러야 바뀌고, 터치(좁은 창)는 누르면 바뀐다. 일별에서도 그날에 올리면 그날 값이 보이고, 이번 달은 오늘까지,
// 자료가 없는 날과 0원인 날을 다르게 그린다. 실제로 서버를 켜고 브라우저로 본다. Claude Code는 가짜(fake-claude.mjs)다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { listBrowsers } from '../lib/browser.mjs';
import { daysAgo, goodsList, writeGoods, writeStock } from './fake-shop.mjs';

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
const skip = !exe && '브라우저가 없음';

/* 서버를 켜고 개요를 연다. fill(shop): 켜기 전에 매장 폴더에 자료를 둔다(없으면 예시 숫자) */
async function open(t, { viewport = { width: 1366, height: 900 }, fill = null, touch = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-drill-'));
  const home = path.join(dir, 'user'), shop = path.join(dir, '매장');
  fs.mkdirSync(home);
  fs.mkdirSync(shop);
  fill?.(shop);
  fs.writeFileSync(path.join(dir, 'login'), JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
  fs.mkdirSync(path.join(dir, 'home/data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'home/data/onboard.json'), JSON.stringify({ done: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, SHOPKIT_PORT: '0', SHOPKIT_HOME: path.join(dir, 'home'), SHOP_DIR: shop, SHOPKIT_NO_BROWSER: '1', SHOPKIT_CLAUDE: path.join(HERE, 'fake-claude.mjs'), FAKE_DIR: dir };
  delete env.CLAUDE_CONFIG_DIR;
  const p = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (c) => { log += c; });
  const done = new Promise((r) => p.on('exit', r));
  let info = null;
  for (let i = 0; i < 200 && !info; i++) { await sleep(50); try { const s = JSON.parse(fs.readFileSync(path.join(dir, 'home/data/server.json'), 'utf8')); if (s.pid === p.pid) info = s; } catch { /* 아직 */ } }
  assert.ok(info, log);
  const b = await chromium.launch({ executablePath: exe, headless: true });
  t.after(async () => { await b.close(); p.kill('SIGKILL'); await done; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const ctx = await b.newContext({ viewport, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${info.port}/?token=${info.token}`);
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW !== null && STATUS_NOW.claude === 'in');
  const later = page.locator('#first-use').getByRole('button', { name: '나중에 하기' });
  if (await later.isVisible().catch(() => false)) { await later.click(); await page.locator('#first-use').waitFor({ state: 'hidden' }); }
  // 처음 할 일 띠는 이 시험 동안 자리를 차지하지 않게 한다. hidden으로만 숨기면 서버가 상태를 한 번 더 알려 올 때 띠가 다시 나타나
  // 그래프가 그만큼 아래로 밀리고, 그 전에 잰 자리로 옮긴 마우스가 막대 밖에 떨어졌다(느릴 때만 드물게)
  await page.evaluate(() => { document.querySelector('#steps').style.setProperty('display', 'none', 'important'); });
  await page.locator('#profit-chart svg').first().waitFor();
  await page.locator('#profit-card').scrollIntoViewIfNeeded();
  return { page, errors };
}
// 막대에 올려 둔 채 이만큼(밀리초) 지나면 일별로 바뀐다. 화면 파일에서 그대로 읽는다
const DWELL = Number(/const DWELL = (\d+);/.exec(fs.readFileSync(path.join(HERE, '..', 'web', 'overview.js'), 'utf8'))[1]);
const mode = (page) => page.evaluate(() => (document.querySelector('#profit-chart svg.days') ? 'days' : document.querySelector('#profit-chart svg.bars') ? 'months' : 'none'));
const hits = (page) => page.locator('#profit-chart svg.bars:not(.days) rect.hit');
/* 그 칸의 한가운데. 그래프가 화면 밖에 있으면 먼저 보이게 굴린다(마우스는 보이는 곳만 누른다).
   그래프는 자료를 다시 받으면 새로 그려지므로 칸이 아니라 그래프의 그릇을 굴리고, 칸의 자리는 그려질 때까지 다시 잰다 */
async function center(loc) {
  await loc.page().locator('#profit-chart').scrollIntoViewIfNeeded();
  for (let i = 0; i < 30; i++) {
    const r = await loc.boundingBox({ timeout: 2000 }).catch(() => null);
    if (r) return [r.x + r.width / 2, r.y + r.height / 2];
    await sleep(100);
  }
  throw new Error('그래프의 칸을 찾지 못했다');
}

test('달 막대에 잠깐 올려 두면 그 달의 일별로 바뀌고, 지나가기만 하면 그대로다. [월별]과 Esc로 돌아온다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t);
  const n = await hits(page).count();
  assert.ok(n >= 5, `달 막대 ${n}개`);
  assert.equal(await page.locator('#profit-chart rect.hit.drillable').count(), n, '예시는 모든 달에 일별 자료가 있다');
  assert.equal(await page.locator('#profit-chart rect.hit.drillable').first().evaluate((r) => getComputedStyle(r).cursor), 'pointer');
  // 막대들 위를 지나간다(한 막대에 0.1초씩). 자리는 미리 한 번에 재 둔다: 막대마다 재면서 가면 느린 PC에서는 재는 동안 한 막대에 머물게 되고,
  // 그것은 지나간 것이 아니라 올려 둔 것이라 일별로 바뀐다(그래서 다음 막대를 찾지 못해 떨어졌다).
  // 그래도 한 막대에 오래 머문 차례는 지나간 것으로 치지 않고 다시 지나간다
  await page.locator('#profit-chart').scrollIntoViewIfNeeded();
  let passed = false;
  for (let attempt = 0; attempt < 4 && !passed; attempt++) {
    if (await mode(page) === 'days') await page.keyboard.press('Escape');
    await page.mouse.move(5, 5);
    const spots = await hits(page).evaluateAll((rects) => rects.map((r) => { const b = r.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }));
    assert.equal(spots.length, n);
    let longest = 0, at = Date.now();
    for (const [x, y] of spots) { await page.mouse.move(x, y, { steps: 2 }); await sleep(100); longest = Math.max(longest, Date.now() - at); at = Date.now(); }
    await page.mouse.move(5, 5);
    passed = longest < DWELL / 2;
  }
  assert.ok(passed, '막대 위를 빠르게 지나가지 못했다(네 번 모두 한 막대에 오래 머묾)');
  await sleep(800);
  assert.equal(await mode(page), 'months', '지나가기만 해서는 바뀌지 않는다');
  // 마지막 달(이번 달)에 올려 둔다: 막대 아래 선이 차다가 바뀐다
  const [x, y] = await center(hits(page).nth(n - 1));
  await page.mouse.move(x, y);
  await sleep(250);
  assert.equal(await page.locator('#profit-chart line.arm').count(), 1, '바뀌기까지 선이 찬다');
  assert.equal(await mode(page), 'months');
  await page.waitForFunction(() => document.querySelector('#profit-chart svg.days'), null, { timeout: 3000 });
  const today = new Date().getDate();
  assert.equal(await page.locator('#profit-chart svg.days rect.hit').count(), today, '이번 달은 오늘까지');
  const m = new Date().getMonth() + 1;
  assert.match(await page.locator('#profit-chart .drill-title').innerText(), new RegExp(`${m}월`));
  // 그날에 올리면 그날 값
  const day = page.locator('#profit-chart svg.days rect.hit').nth(0);
  await page.mouse.move(...await center(day));
  await page.locator('#profit-chart .tip:not([hidden])').waitFor();
  assert.match(await page.locator('#profit-chart .tip').innerText(), new RegExp(`${m}월 1일 \\(.\\)[\\s\\S]*원`));
  // [월별]로 돌아온다. 돌아온 자리에서 그대로 올려 두어도 다시 바뀌지 않는다
  await page.locator('#profit-chart .drill-back').click();
  assert.equal(await mode(page), 'months');
  await page.mouse.move(...await center(hits(page).nth(n - 1)));
  await sleep(1100);
  assert.equal(await mode(page), 'months', '돌아온 뒤 그래프를 벗어나기 전에는 바뀌지 않는다');
  await page.mouse.move(5, 5);
  await page.mouse.move(...await center(hits(page).nth(n - 2)));
  await page.waitForFunction(() => document.querySelector('#profit-chart svg.days'), null, { timeout: 3000 });
  // 앞뒤 달로 옮기고, Esc로 돌아온다
  const title = await page.locator('#profit-chart .drill-title').innerText();
  await page.locator('#profit-chart .drill-nav').last().click();
  assert.notEqual(await page.locator('#profit-chart .drill-title').innerText(), title);
  await page.keyboard.press('Escape');
  assert.equal(await mode(page), 'months');
  assert.deepEqual(errors, []);
});

test('누르면 바뀜: 올려 두어도 그대로이고 눌러야 바뀐다. 터치는 누르면 바뀌고, 일별에서 누른 날의 값이 보인다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t);
  await page.evaluate(() => Overview.drillHow('click'));
  const n = await hits(page).count();
  await page.mouse.move(...await center(hits(page).nth(n - 1)));
  await sleep(1100);
  assert.equal(await mode(page), 'months');
  await page.mouse.click(...await center(hits(page).nth(n - 1)));
  assert.equal(await mode(page), 'days');
  assert.deepEqual(errors, []);

  const touch = await open(t, { viewport: { width: 400, height: 860 }, touch: true });
  const tn = await hits(touch.page).count();
  await hits(touch.page).nth(tn - 2).tap();
  assert.equal(await mode(touch.page), 'days');
  await touch.page.locator('#profit-chart svg.days rect.hit').nth(4).tap();
  await touch.page.locator('#profit-chart .tip:not([hidden])').waitFor();
  assert.match(await touch.page.locator('#profit-chart .tip').innerText(), /월 5일/);
  await touch.page.locator('#profit-chart .drill-back').tap();
  assert.equal(await mode(touch.page), 'months');
  assert.deepEqual(touch.errors, []);
});

test('일별: 마지막으로 가져온 뒤의 날은 자료 없음(점선), 팔린 것이 없던 날은 0원(얇은 막대)으로 다르게 그린다', { skip, timeout: 90000 }, async (t) => {
  // 사흘 전에 마지막으로 가져왔고, 마지막 7일에는 팔린 것이 없다
  const asOf = daysAgo(3);
  const goods = goodsList(3).map((g) => ({ ...g, price: 30000, supply: 12000, category: '상의' }));
  const { page, errors } = await open(t, { fill: (shop) => { writeStock(shop, { goods, weeks: 8, today: asOf, trend: (w) => (w === 8 ? 0 : 1) }); writeGoods(shop, goods, { today: asOf }); } });
  const n = await hits(page).count();
  await page.mouse.click(...await center(hits(page).nth(n - 1)));
  assert.equal(await mode(page), 'days');
  // 기대: 그 달의 날 가운데 asOf 뒤(오늘까지, 말일까지)는 자료 없음, asOf까지 7일은 0원
  const [y, m, d] = asOf.split('-').map(Number), end = new Date(y, m, 0).getDate();
  const now = new Date(), thisMonth = now.getFullYear() === y && now.getMonth() + 1 === m;
  const last = thisMonth ? now.getDate() : end;
  assert.equal(await page.locator('#profit-chart svg.days rect.hit').count(), last);
  assert.equal(await page.locator('#profit-chart svg.days line.d-none').count(), last - d, '마지막으로 가져온 뒤의 날');
  assert.equal(await page.locator('#profit-chart svg.days rect.zero').count(), Math.min(7, d), '팔린 것이 없던 날');
  if (last > d) {
    await page.mouse.move(...await center(page.locator('#profit-chart svg.days rect.hit').nth(last - 1)));
    await page.locator('#profit-chart .tip:not([hidden])').waitFor();
    assert.match(await page.locator('#profit-chart .tip').innerText(), /자료 없음/);
    assert.match(await page.locator('#profit-legend').innerText(), /자료 없음/);
  }
  await page.mouse.move(...await center(page.locator('#profit-chart svg.days rect.hit').nth(d - 1)));
  assert.match(await page.locator('#profit-chart .tip').innerText(), /0원\s*매출\(어림\)/);
  assert.deepEqual(errors, []);
});
