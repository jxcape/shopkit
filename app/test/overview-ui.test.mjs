// 메인 화면(개요)을 실제로 띄워 본다: 네 덩어리의 순서, 판매 흐름의 점 숨김과 올렸을 때·눌렀을 때의 표시, 범례로 선 끄기와 기억,
// 상품이 많을 때의 '그 밖', 알림에서 품목 줄로 가기와 채팅 입력칸 채우기, 자료를 받기 전의 창 크기 바뀜, 설명 ⓘ와 말풍선. Claude Code는 가짜(fake-claude.mjs)다.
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
import { goodsList, writeGoods, writeStock } from './fake-shop.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WIDE = { width: 1366, height: 900 }, NARROW = { width: 400, height: 860 };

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
async function open(t, { viewport = WIDE, fill = null, touch = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-overview-'));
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
  const ready = async () => {
    await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW !== null && STATUS_NOW.claude === 'in');
    const later = page.locator('#first-use').getByRole('button', { name: '나중에 하기' });
    await later.click();
    await page.locator('#first-use').waitFor({ state: 'hidden' });
    await page.evaluate(() => { document.querySelector('#steps').style.setProperty('display', 'none', 'important'); });
    await page.locator('#alerts li').first().waitFor();
  };
  await page.goto(`http://127.0.0.1:${info.port}/?token=${info.token}`);
  await ready();
  return { page, errors, shop, ready, reload: async () => { await page.reload(); await ready(); } };
}
const flow = (page) => page.evaluate(() => {
  const g = document.querySelector('#big-chart svg.chart:not(.bars)');
  return { lines: g.querySelectorAll('path.line').length, dots: g.querySelectorAll('.dots circle, circle.halo').length, marks: [...g.querySelectorAll('.marks circle')].length, marksShown: g.querySelector('.marks')?.getAttribute('visibility'), tip: !document.querySelector('#big-chart .tip').hidden };
});

test('네 덩어리가 알림 → 수익 → 판매 흐름 → 품목별 추이 순서로 있고, 작은 숫자 넷은 수익 그래프 아래, 소진율 카드는 재고 탭에 있다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t);
  const order = await page.evaluate(() => [...document.querySelectorAll('#view-overview > section.card, #view-overview > .tiles')].map((n) => n.id));
  assert.deepEqual(order, ['alerts-card', 'profit-card', 'tiles', 'flow-card', 'trend-card']);
  assert.equal(await page.locator('#view-stock #burn-card').count(), 1);
  // 머리: 큰 제목은 가게 이름, 그 아래 회색 줄에 확인한 때와 품목 수(예시 숫자일 때는 '예시 숫자'). 맨 위 줄은 없다
  assert.equal(await page.locator('.top').count(), 0);
  assert.equal(await page.locator('#subtitle').innerText(), '매장');
  assert.equal(await page.title(), '매장');
  assert.equal(await page.locator('#page-count').textContent(), ' · 예시 숫자');
  assert.match(await page.locator('#alerts').innerText(), /비니 밤색 품절/);
  assert.match(await page.locator('#profit-card').innerText(), /판매가 기준 추정[\s\S]*진행 중/);
  // 예시는 일곱 달이다. 그달 1일부터 판매를 다 센 달은 판매가 기준 추정, 그 앞 달들은 카페24 월별 매출(회색 막대).
  // 예시 판매는 77일 전에 가져온 재고의 다음 날부터 세므로, 몇 달이 추정인지는 오늘 날짜에 따라 둘이나 셋이다
  const now = new Date(), first = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 77 + 1);
  const own = (now.getFullYear() - first.getFullYear()) * 12 + now.getMonth() - first.getMonth() + (first.getDate() === 1 ? 1 : 0);
  assert.ok(own === 2 || own === 3, `추정인 달 ${own}`);
  assert.equal(await page.locator('#profit-chart rect.p-rev.ext').count(), 7 - own);
  assert.equal(await page.locator('#profit-chart rect.p-rev:not(.ext)').count(), own);
  assert.match(await page.locator('#profit-legend').innerText(), /카페24 집계\(순매출\)/);
  // 회색 막대의 풀이는 아래 글 대신 범례에 올리면 보인다
  assert.match(await page.locator('#profit-legend span', { hasText: '카페24 집계(순매출)' }).getAttribute('title'), /결제합계 − 환불합계/);
  assert.ok(await page.locator('#trend-list .trow').count() >= 6);
  assert.deepEqual(errors, []);
});

test('판매 흐름: 점은 평소에 숨기고, 올린 날짜에서만 모든 선의 그날 점과 값이 보인다. 범례로 끈 선은 이 PC에서 기억한다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors, reload } = await open(t);
  const a = await flow(page);
  assert.deepEqual([a.lines, a.dots, a.marksShown, a.tip], [3, 0, 'hidden', false], '선 셋(분류별), 점 없음');
  await page.locator('#big-chart').scrollIntoViewIfNeeded();
  const box = await page.locator('#big-chart rect.hit').boundingBox();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  const b = await flow(page);
  assert.deepEqual([b.marks, b.marksShown, b.tip], [3, 'visible', true], '그날의 점 셋과 말풍선');
  assert.match(await page.locator('#big-chart .tip').innerText(), /\d{4}-\d{2}-\d{2} 주 · 판매량\(장\)[\s\S]*아우터[\s\S]*상의[\s\S]*잡화/);
  await page.mouse.move(box.x + box.width * 0.6, box.y - 60);
  assert.equal((await flow(page)).tip, false, '벗어나면 닫힌다');
  // 상의를 끈다
  await page.locator('#big-legend .lchip', { hasText: '상의' }).click();
  assert.equal(await page.locator('#big-legend .lchip', { hasText: '상의' }).getAttribute('aria-pressed'), 'false');
  assert.equal((await flow(page)).lines, 2);
  await reload();
  assert.equal((await flow(page)).lines, 2, '새로 열어도 꺼져 있다');
  assert.equal(await page.locator('#big-legend .lchip', { hasText: '상의' }).getAttribute('aria-pressed'), 'false');
  await page.locator('#big-legend .lchip', { hasText: '상의' }).click();
  assert.equal((await flow(page)).lines, 3);
  assert.deepEqual(errors, []);
});

test('판매 흐름: 기본은 그래프이고, 머리에서 표를 고르면 표가 나온다. 오른쪽 고르기가 표에도 먹고, 다시 그려도 표 그대로이며, 접는 \'표로 보기\'는 없다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t);
  const tab = (name) => page.locator('#flow-view button', { hasText: name });
  assert.equal(await page.locator('#flow-card details.twin, #flow-card summary').count(), 0);
  assert.equal(await tab('그래프').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#big-chart').isVisible(), true);
  assert.equal(await page.locator('#big-table').isVisible(), false);
  await tab('표').click();
  assert.equal(await tab('표').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#big-table table').isVisible(), true);
  assert.equal(await page.locator('#big-chart').isVisible(), false);
  assert.equal(await page.locator('#big-legend').isVisible(), false);
  const sales = await page.locator('#big-table').innerText();
  await page.locator('#chart-controls .seg button', { hasText: '매출' }).click();
  const revenue = await page.locator('#big-table').innerText();
  assert.notEqual(revenue, sales, '매출로 바꾸면 표도 바뀐다');
  await page.evaluate(() => reload());
  assert.equal(await page.locator('#big-table table').isVisible(), true, '다시 그려도 표 그대로');
  assert.equal(await page.locator('#big-chart').isVisible(), false);
  await tab('그래프').click();
  assert.equal(await page.locator('#big-chart svg.chart').isVisible(), true);
  assert.equal(await page.locator('#big-table').isVisible(), false);
  assert.deepEqual(errors, []);
});

test('판매 흐름(좁은 창, 터치): 누른 날짜에서 점과 값이 보이고 다른 곳을 누르면 닫힌다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t, { viewport: NARROW, touch: true });
  await page.locator('#big-chart').scrollIntoViewIfNeeded();
  assert.equal((await flow(page)).dots, 0);
  const box = await page.locator('#big-chart rect.hit').boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  const a = await flow(page);
  assert.deepEqual([a.marks, a.tip], [3, true]);
  await page.touchscreen.tap(20, (await page.locator('#flow-card h2').boundingBox()).y + 4);
  assert.equal((await flow(page)).tip, false);
  assert.deepEqual(errors, []);
});

/* 미리 보기 서버(지어낸 자료)로 개요를 연다. scene: app/preview/data.mjs의 자료 이름 */
async function openPreview(t, scene, viewport) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-ovpv-'));
  prepare(root, scene);
  const p = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs')], { env: previewEnv(root, 0), stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (c) => { log += c; });
  const done = new Promise((r) => p.on('exit', r));
  let info = null;
  for (let i = 0; i < 200 && !info; i++) { await sleep(50); try { const s = JSON.parse(fs.readFileSync(path.join(root, 'home/data/server.json'), 'utf8')); if (s.pid === p.pid) info = s; } catch { /* 아직 */ } }
  assert.ok(info, log);
  const b = await chromium.launch({ executablePath: exe, headless: true });
  t.after(async () => { await b.close(); p.kill('SIGKILL'); await done; fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const ctx = await b.newContext({ viewport, hasTouch: viewport.width < 600 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${info.port}/`);
  await page.locator('#profit-chart svg.bars').first().waitFor();
  return { page, errors };
}

test('수익 변화: 막대가 좁으면(휴대폰 폭의 1년치) 막대 위의 값과 아래의 증감을 그리지 않아 글자가 겹치지 않고, 마우스를 올리면 말풍선에 나온다', { skip, timeout: 90000 }, async (t) => {
  // 같은 줄의 글자(달 이름끼리, 증감끼리, 값끼리)가 옆 것과 포개진 것
  const overlaps = (page) => page.evaluate(() => {
    const out = [];
    for (const cls of ['bar-label', 'bar-sub', 'bar-val']) {
      const boxes = [...document.querySelectorAll(`#profit-chart svg.bars text.${cls}`)].map((n) => n.getBoundingClientRect()).sort((a, b) => a.left - b.left);
      boxes.forEach((r, i) => { if (i && r.left < boxes[i - 1].right - 0.5) out.push(cls); });
    }
    return [...new Set(out)];
  });
  const count = (page, cls) => page.locator(`#profit-chart svg.bars text.${cls}`).count();
  const wide = await openPreview(t, 'year', { width: 1366, height: 900 });
  assert.deepEqual([await count(wide.page, 'bar-label'), await count(wide.page, 'bar-val')], [12, 12]);
  assert.ok(await count(wide.page, 'bar-sub') >= 11, '넓은 창에서는 막대 아래에 증감이 있다');
  assert.deepEqual(await overlaps(wide.page), []);
  assert.deepEqual(wide.errors, []);
  const { page, errors } = await openPreview(t, 'year', NARROW);
  await page.locator('#profit-chart').scrollIntoViewIfNeeded();
  assert.deepEqual([await count(page, 'bar-label'), await count(page, 'bar-sub'), await count(page, 'bar-val')], [12, 0, 0], '달 이름만 남는다');
  assert.deepEqual(await overlaps(page), []);
  // 좁힌 PC 창에서는 올리면 말풍선에 나온다(터치는 누르면 그 달의 일별로 바뀐다)
  const hit = await page.locator('#profit-chart svg.bars rect.hit').nth(5).boundingBox();
  await page.mouse.move(hit.x + hit.width / 2, hit.y + hit.height / 2);
  await page.locator('#profit-chart .tip:not([hidden])').waitFor();
  assert.match(await page.locator('#profit-chart .tip').innerText(), /[+-]?\d+%\s*지난달보다/);
  assert.deepEqual(errors, []);
});

// 휴대폰 크기 창은 페이지를 여는 중에 resize를 한 번 낸다. 그 뒤 150ms 안에 자료가 오지 않으면(느린 PC)
// 예전에는 다시 그리기가 자료 없이 돌아 'Cannot read properties of null (reading 'start')'가 났다
test('자료를 받기 전에 창 크기가 바뀌고, 탭을 옮기고, 다시 받기가 겹쳐도 화면 오류가 없고, 자료가 오면 그대로 그린다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors, ready } = await open(t, { viewport: NARROW, touch: true });
  const held = [];
  let hold = true;
  await page.route((url) => url.pathname === '/api/state', (route) => (hold ? held.push(route) : route.continue()));
  await page.reload();
  await page.waitForFunction(() => typeof reload === 'function');
  for (let i = 0; i < 100 && !held.length; i++) await sleep(20);
  assert.equal(held.length, 1, '자료를 붙잡아 두었다');
  await page.setViewportSize({ width: 380, height: NARROW.height });
  await page.evaluate(() => { location.hash = '#stock'; });
  await page.setViewportSize({ width: 360, height: NARROW.height });
  await page.evaluate(() => { location.hash = '#overview'; });
  await page.setViewportSize(NARROW);
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); // 다시 받기(저절로 가져오기 알림과 같은 reload)
  await sleep(500); // 크기 바뀜 뒤의 다시 그리기(150ms)가 자료 없이 돈다
  assert.equal(await page.evaluate(() => S), null, '아직 자료가 없다');
  assert.deepEqual(errors, []);
  assert.ok(held.length >= 2, '여는 것과 다시 받기가 둘 다 기다리는 중');
  hold = false;
  for (const r of held) await r.continue();
  await ready();
  assert.equal((await flow(page)).lines, 3);
  assert.ok(await page.locator('#profit-chart rect.p-rev').count());
  assert.deepEqual(errors, []);
});

test('상품이 많으면 많이 팔린 여섯과 그 밖 하나만 그리고, 나머지는 범례에서 하나씩 켠다', { skip, timeout: 90000 }, async (t) => {
  const goods = goodsList(10);
  const { page, errors, reload } = await open(t, { fill: (shop) => writeStock(shop, { goods, weeks: 3 }) });
  // 분류가 없으니 상품별
  assert.equal(await page.locator('#chart-controls select').inputValue(), '');
  const chips = () => page.locator('#big-legend .lchip').evaluateAll((l) => l.map((c) => [c.textContent, c.getAttribute('aria-pressed')]));
  const a = await chips();
  assert.equal(a.filter(([, on]) => on === 'true').length, 7, JSON.stringify(a));
  assert.deepEqual(a.find(([n]) => /그 밖/.test(n)), ['그 밖 4개', 'true']);
  assert.equal((await flow(page)).lines, 7);
  await page.locator('#big-legend details summary').click();
  const last = goods.at(-1).name;
  await page.locator('#big-legend details .lchip', { hasText: last }).click();
  assert.equal((await flow(page)).lines, 8);
  assert.ok((await chips()).some(([n]) => n === '그 밖 3개'));
  await reload();
  assert.equal((await flow(page)).lines, 8, '켠 것도 기억한다');
  assert.deepEqual(errors, []);
});

test('알림: 급한 줄을 누르면 그 품목 줄을 열어 큰 그래프를 보이고, 그 밖의 것은 종류를 펼쳐 누르면 입력칸을 채운다. 없으면 한 줄', { skip, timeout: 90000 }, async (t) => {
  const goods = goodsList(3).map((g, i) => ({ ...g, first: i === 0 ? 8 : 200, speed: 5 }));
  const { page, errors } = await open(t, { fill: (shop) => { writeStock(shop, { goods, weeks: 2 }); writeGoods(shop, goods.map((g, i) => ({ ...g, price: i < 2 ? 50000 : null }))); } });
  const rows = page.locator('#alerts .alert-row');
  assert.match(await rows.first().innerText(), /울 코트 2개 품절/);
  assert.equal(await page.locator('#alerts .alert-row button').count(), 0, '줄마다 단추를 두지 않는다');
  await rows.first().click();
  const card = page.locator('#item-card');
  await card.waitFor();
  assert.equal(await page.evaluate(() => document.querySelector('#item-card').previousElementSibling.dataset.item), '울 코트');
  assert.match(await page.locator('#item-title').innerText(), /울 코트 · 입고·판매 추이/);
  assert.ok(await page.locator('#item-chart svg').count());
  await page.locator('#trend-list .trow[data-item="울 코트"]').click();
  await card.waitFor({ state: 'hidden' });
  // 급하지 않은 것은 '기타' 한 줄에 종류의 이름과 수만 있다. 이름을 누르면 그 종류의 줄이 펼쳐진다
  const ask = page.locator('#alerts .alert-row', { hasText: '판매가 미등록 상품 1개' });
  assert.equal(await ask.count(), 0);
  assert.match(await page.locator('#alerts .todo-line').innerText(), /기타[\s\S]*판매가 미등록\s*1/);
  await page.locator('#alerts .todo[data-kind="noprice"]').click();
  await ask.click();
  assert.equal(await page.locator('#chat-text').inputValue(), '판매가를 모르는 상품 알려 줘');
  assert.deepEqual(errors, []);
  const quiet = await open(t, { fill: (shop) => writeStock(shop, { goods: goodsList(2), weeks: 0 }) });
  assert.equal(await quiet.page.locator('#alerts').innerText(), '확인할 알림 없음');
  assert.match(await quiet.page.locator('#profit-head').innerText(), /재고를 한 번 더 가져오면 표시/);
  // 처음 가져온 날: 자료 부족 딱지도 탭도 없고, 탭 줄에는 '전체 N'만 남는다
  assert.deepEqual(await quiet.page.locator('#trend-list .tbadge').allInnerTexts(), []);
  assert.deepEqual(await quiet.page.locator('#trend-filter .chip').allInnerTexts(), ['전체 2']);
  assert.doesNotMatch(await quiet.page.locator('#trend-card').innerText(), /자료 부족/);
  assert.deepEqual(quiet.errors, []);
});

test('알림: 사유 미확인 재고는 그 줄을 눌러 사유 단추를 펴고, 고르면 장부에 적고 알림이 사라진다', { skip, timeout: 90000 }, async (t) => {
  const goods = goodsList(1);
  const { page, errors, shop } = await open(t, { fill: (s) => {
    writeStock(s, { goods, weeks: 1 });
    // 마지막으로 가져온 파일에서 M의 재고를 30 늘린다(리오더를 적지 않은 것)
    const dir = path.join(s, '받은파일'), last = fs.readdirSync(dir).sort().at(-1);
    const text = fs.readFileSync(path.join(dir, last), 'utf8').replace(/(P0000010000A,P0000010,울 코트,검정\/M,사용함,결제기준,)(\d+)/, (_, a, n) => a + (Number(n) + 30));
    fs.writeFileSync(path.join(dir, last), text);
  } });
  const row = page.locator('#alerts .alert-row[data-kind="unexplained"]');
  if (!(await row.count())) await page.locator('#alerts .todo[data-kind="unexplained"]').click(); // 급한 정도가 낮으면 '그 밖에'에 접혀 있다
  assert.equal(await row.locator('.alert-text').innerText(), '울 코트 검정 M 재고 30장 증가 · 사유 미확인');
  await row.locator('.alert-text').click();
  assert.match(await row.locator('.ask-hint').innerText(), /^증가 사유 \(\d+월 \d+일(~\d+월 \d+일)?\)/);
  assert.doesNotMatch(await row.locator('.ask-hint').innerText(), /(\d+월 \d+일)~\1/, '같은 날이면 한 번만 쓴다');
  assert.deepEqual(await row.locator('.ask-btns button').allInnerTexts(), ['리오더', '반품', '미확인']);
  await row.getByRole('button', { name: '리오더' }).click();
  await page.locator('#alerts .alert-row[data-kind="unexplained"]').waitFor({ state: 'detached' });
  assert.match(fs.readFileSync(path.join(shop, '장부', '기록.csv'), 'utf8'), /울 코트,검정\/M,리오더,30,/);
  assert.deepEqual(errors, []);
});

test('설명 ⓘ: 재고 표 머리 넷, 소진율 덩어리, 기록 목록 제목에 있고, 올리면 ⓘ 아래에 작은 말풍선이 뜬다. 누르면 정렬이 바뀌지 않고, Esc와 벗어남으로 닫힌다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t);
  await page.locator('.tabs a[data-tab="stock"]').click();
  await page.locator('#view-stock th .help').first().waitFor();
  assert.equal(await page.locator('details.hint, #view-records p.hint').count(), 0, "'숫자 읽는 법'과 기록 탭 안내 줄은 없다");
  assert.equal(await page.locator('#view-stock th .help').count(), 4);
  assert.equal(await page.locator('#burn-card .help').count(), 1);
  assert.equal(await page.locator('#help-tip').getAttribute('role'), 'tooltip');
  const tip = page.locator('#help-tip');
  const box = (loc) => loc.evaluate((n) => { const r = n.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width }; });
  const heads = page.locator('#view-stock th:has(.help)');
  const texts = [/^품절 임박 리오더 입고 전 소진 예상\s*판매 부진 최근 4주 판매 없음 또는 소진까지 12주 초과$/s, /^최근 4주 동안의 주당 판매량/, /^지금 판매 속도로 재고가 모두 팔리기까지 걸리는 주 수$/, /^입고 수량 가운데 판매된 비율$/];
  for (let i = 0; i < 4; i++) {
    const icon = heads.nth(i).locator('.help');
    assert.equal(await icon.getAttribute('aria-label'), '설명');
    assert.equal(await icon.getAttribute('aria-describedby'), 'help-tip');
    await icon.hover();
    await tip.waitFor();
    assert.match(await tip.innerText(), texts[i]);
    const a = await box(icon), b = await box(tip);
    assert.ok(b.width <= 220 && b.right <= WIDE.width, `말풍선은 최대 220px이고 창 안에 있다 ${JSON.stringify(b)}`);
    assert.ok(Math.abs(b.top - (a.bottom + 6)) <= 1 && Math.abs(b.left - a.left) <= 1, `ⓘ 아래 6px, 왼쪽 끝을 맞춘다 ${JSON.stringify([a, b])}`);
    await page.mouse.move(2, 2);
    assert.equal(await tip.isHidden(), true, '내리면 사라진다');
  }
  assert.equal(await page.locator('#help-tip b').count(), 0);
  await heads.nth(0).locator('.help').hover();
  assert.deepEqual(await tip.locator('b').allInnerTexts(), ['품절 임박', '판매 부진'], '굵게는 <b>');
  // Esc로 닫힌다
  await page.keyboard.press('Escape');
  assert.equal(await tip.isHidden(), true);
  // 표 머리의 ⓘ를 눌러도 그 칸 정렬이 바뀌지 않는다
  const sortBefore = await page.evaluate(() => JSON.stringify(UI.stock.sort));
  await heads.nth(2).locator('.help').click();
  assert.equal(await page.evaluate(() => JSON.stringify(UI.stock.sort)), sortBefore);
  await page.mouse.move(2, 2);
  // 키보드로 가면 뜨고 벗어나면 사라진다
  await page.locator('#view-stock th:has(.help) .help').first().evaluate((n) => n.blur());
  await page.keyboard.press('Tab');
  while (await page.evaluate(() => !document.activeElement.classList.contains('help'))) await page.keyboard.press('Tab');
  await tip.waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.querySelector('#help-tip').hidden !== document.activeElement.classList.contains('help')), true, '다른 ⓘ로 가면 그 말풍선, 아니면 닫힌다');
  await page.evaluate(() => document.activeElement.blur());
  assert.equal(await tip.isHidden(), true);

  // 소진율 덩어리 제목 옆, 기록 목록 제목 옆
  await page.locator('#burn-card .help').hover();
  assert.equal(await tip.innerText(), '입고 수량 가운데 판매된 비율');
  await page.locator('.tabs a[data-tab="records"]').click();
  await page.locator('#view-records:not([hidden])').waitFor();
  await page.locator('#view-records .card-top h2 .help').hover();
  assert.equal(await tip.innerText(), '판매와 환불은 재고를 가져올 때 자동으로 기록됩니다');
  await page.mouse.move(2, 2);

  // 창 아래에 자리가 없으면 위로 뜬다. 오른쪽 끝에 닿으면 왼쪽으로 밀려 창 안에 있다
  await page.locator('.tabs a[data-tab="stock"]').click();
  await page.setViewportSize({ width: 1100, height: 380 });
  await sleep(500); // 창이 바뀌면 표를 다시 그린다
  const last = page.locator('#view-stock th:has(.help)').last().locator('.help');
  await last.scrollIntoViewIfNeeded();
  await last.hover();
  const a = await box(last), b = await box(tip);
  assert.ok(b.right <= 1100 - 8 + 1 && b.left >= 0, `오른쪽 끝에서 창 안으로 민다 ${JSON.stringify(b)}`);
  assert.ok(b.top >= 0 && b.bottom <= 380 && (b.top >= a.bottom || b.bottom <= a.top), `아래든 위든 창 안에 있고 ⓘ를 가리지 않는다 ${JSON.stringify([a, b])}`);
  await page.setViewportSize(WIDE);

  // 터치: 누르면 뜨고, 다른 곳을 누르면 사라진다
  const touch = await page.context().browser().newContext({ viewport: WIDE, hasTouch: true });
  await touch.addCookies(await page.context().cookies());
  const tp = await touch.newPage();
  await tp.goto(page.url().split('#')[0]);
  await tp.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW !== null && STATUS_NOW.claude === 'in');
  await tp.locator('#first-use').getByRole('button', { name: '나중에 하기' }).click();
  await tp.locator('#first-use').waitFor({ state: 'hidden' });
  await tp.evaluate(() => { document.querySelector('#steps').style.setProperty('display', 'none', 'important'); });
  await tp.locator('.tabs a[data-tab="stock"]').tap();
  await tp.locator('#view-stock th .help').first().waitFor();
  await tp.locator('#view-stock th .help').nth(1).tap();
  await tp.locator('#help-tip').waitFor();
  assert.match(await tp.locator('#help-tip').innerText(), /^최근 4주 동안의 주당 판매량/);
  await tp.touchscreen.tap(8, 8);
  assert.equal(await tp.locator('#help-tip').isHidden(), true);
  await touch.close();
  assert.deepEqual(errors, []);
});

test('재고 탭: 품목 상세에 null이 없고, 판단 보류는 딱지가 아니라 –이며, 분류 없는 상품은 소진율에서 분류 없음 하나로 모인다', { skip, timeout: 90000 }, async (t) => {
  const goods = goodsList(4);
  const { page, errors } = await open(t, { fill: (shop) => {
    writeStock(shop, { goods, weeks: 0 });
    writeGoods(shop, goods.map((g, i) => ({ code: g.code ?? `P${i + 1}`, name: g.name, price: g.price, supply: g.supply, category: i < 2 ? '상의' : '' })));
  } });
  await page.locator('.tabs a[data-tab="stock"]').click();
  await page.locator('#view-stock tbody tr').first().waitFor();
  const stock = await page.locator('#view-stock').innerText();
  assert.ok(await page.evaluate(() => S.computed.options.some((o) => o.status === 'unknown')), '첫날이라 상태를 정하지 못한 품목이 있다');
  assert.doesNotMatch(stock, /판단 보류/);
  assert.equal(await page.locator('#view-stock .pill.unknown').count(), 0, '상태를 정하지 못한 품목은 딱지가 없다');
  // 소진율 덩어리: 분류가 있는 둘은 '상의' 하나로, 없는 둘은 맨 아래 '분류 없음'으로
  assert.deepEqual(await page.locator('#burn .brow2 .name').allInnerTexts(), ['상의', '분류 없음']);
  // 실재고를 적지 않은 품목의 상세 팝업
  await page.locator('#view-stock tbody tr').first().click();
  const sheet = page.locator('#sheet');
  await sheet.waitFor();
  const text = await sheet.innerText();
  assert.doesNotMatch(text, /null|있었던 일/);
  assert.match(text, /기록 \d+건/);
  assert.equal(await sheet.getByRole('button', { name: '기록 적기' }).count(), 1);
  assert.equal(await sheet.locator('.count-line').innerText(), '확인일', '줄 안에 실재고 글자가 없다(제목에만)');
  assert.match(await sheet.locator('.count-line input[type="date"]').getAttribute('aria-label'), / 확인일$/);
  assert.deepEqual(errors, []);
});

test('작은 선 그래프: 점이 하나면 날짜 글자도 하나, 둘 이상이면 처음과 끝', { skip, timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t);
  const labels = (values, names) => page.evaluate(([v, n]) => {
    const wrap = document.createElement('div');
    document.body.append(wrap);
    drawSpark(wrap, v, n);
    const out = [...wrap.querySelectorAll('text:not(.end-label)')].map((x) => x.textContent);
    wrap.remove();
    return out;
  }, [values, names]);
  assert.deepEqual(await labels([3], ['12/14']), ['12/14']);
  assert.deepEqual(await labels([3, 5], ['12/14', '12/21']), ['12/14', '12/21']);
  assert.deepEqual(errors, []);
});
