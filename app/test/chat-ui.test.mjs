// 대화 칸의 틀: 창은 그대로이고 칸마다 움직인다, 오른쪽 끝 단추로 접고 편다, 접힌 동안의 새 답과 확인, 위로 올려 지난 대화 읽기.
// 서버와 화면을 실제로 띄운다. Claude Code는 가짜(fake-claude.mjs)이고, 집 폴더를 시험 폴더 안으로 옮겨 가짜가 남긴 세션 기록을 SDK가 읽게 한다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { listBrowsers } from '../lib/browser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WIDE = { width: 1366, height: 800 }, NARROW = { width: 400, height: 800 };

async function testBrowser() {
  if (process.env.SHOPKIT_TEST_BROWSER) return process.env.SHOPKIT_TEST_BROWSER;
  if (process.platform === 'win32') return (await listBrowsers())[0]?.exe ?? null;
  const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(base)) return null;
  return fs.readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().map((n) => path.join(base, n, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).filter((p) => fs.existsSync(p)).at(-1) ?? null;
}
const exe = await testBrowser();
const skip = !exe && '브라우저가 없음';

const noon = (daysAgo) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - daysAgo); return d.getTime(); };
/* 진짜 Claude Code가 남기는 모양의 세션 기록 하나 */
function seed(projects, shop, daysAgo, said) {
  fs.mkdirSync(projects, { recursive: true });
  const id = randomUUID();
  let parent = null;
  const lines = said.map(([who, text], i) => {
    const uuid = randomUUID();
    const e = { type: who === 'me' ? 'user' : 'assistant', uuid, parentUuid: parent, sessionId: id, timestamp: new Date(noon(daysAgo) + i * 60000).toISOString(), cwd: shop, isSidechain: false, userType: 'external', version: '2.1.330',
      message: who === 'me' ? { role: 'user', content: text } : { id: `m${i}`, role: 'assistant', model: 'fake', content: [{ type: 'text', text }] } };
    parent = uuid;
    return JSON.stringify(e);
  });
  fs.writeFileSync(path.join(projects, `${id}.jsonl`), lines.join('\n') + '\n');
  return id;
}
const talk = (n, tag) => Array.from({ length: n }, (_, i) => (i % 2 ? ['claude', `${tag} 답 ${i}. 비니 검정은 이제 ${i}장 남았어요.`] : ['me', `${tag} 물음 ${i}`]));

/* 서버를 켜고 화면을 연다. past: 미리 둘 세션 [며칠 전, 말 목록] */
async function open(t, { viewport = WIDE, past = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-chatui-'));
  const home = path.join(dir, 'user'), shopDir = path.join(dir, '매장');
  fs.mkdirSync(home);
  fs.mkdirSync(shopDir);
  const shop = fs.realpathSync.native(shopDir);
  const projects = path.join(home, '.claude', 'projects', shop.replace(/[^a-zA-Z0-9]/g, '-'));
  for (const [daysAgo, said] of past) seed(projects, shop, daysAgo, said);
  fs.writeFileSync(path.join(dir, 'login'), JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
  // 처음 준비를 끝낸 PC로 연다(끝내기 전의 팝업은 닫히지 않는다)
  fs.mkdirSync(path.join(dir, 'home/data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'home/data/onboard.json'), JSON.stringify({ done: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, SHOPKIT_PORT: '0', SHOPKIT_HOME: path.join(dir, 'home'), SHOP_DIR: shopDir, SHOPKIT_NO_BROWSER: '1', SHOPKIT_CLAUDE: path.join(HERE, 'fake-claude.mjs'), FAKE_DIR: dir };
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
  const page = await b.newPage({ viewport });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const ready = async () => {
    await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW !== null && STATUS_NOW.claude === 'in');
    // 이 서버는 카페24에 이어지지 않아 처음 준비 팝업이 뜬다. 닫고 처음 할 일 띠도 치운다(준비를 끝낸 화면처럼)
    const later = page.locator('#first-use').getByRole('button', { name: '나중에 하기' });
    await later.click();
    await page.locator('#first-use').waitFor({ state: 'hidden' });
    await page.evaluate(() => { document.querySelector('#steps').hidden = true; });
  };
  await page.goto(`http://127.0.0.1:${info.port}/?token=${info.token}`);
  await ready();
  const put = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  return { page, errors, dir, shop, put, ready, reload: async () => { await page.reload(); await ready(); } };
}

/* 창, 본문, 대화, 단추의 자리. 좁은 창의 덮개가 미끄러져 들고 나는 동안(0.18초)은 기다린다 */
const measure = async (page) => { await sleep(300); return page.evaluate(() => {
  window.scrollTo(0, 1000);
  const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }; };
  const main = document.querySelector('main');
  main.scrollTop = 300;
  return {
    windowMoves: document.documentElement.scrollHeight - window.innerHeight, windowY: window.scrollY, mainMoved: main.scrollTop > 0,
    main: box('main'), chat: box('#chat'), foot: box('.chat-foot'), rail: box('#chat-rail'), toggle: box('#chat-toggle'),
    shown: getComputedStyle(document.querySelector('#chat')).visibility === 'visible', folded: document.body.classList.contains('chat-folded'),
    expanded: document.querySelector('#chat-toggle').getAttribute('aria-expanded'), w: window.innerWidth, h: window.innerHeight,
  };
}); };

test('넓은 창: 창은 움직이지 않고, 대화는 오른쪽 칸에 펴져 있고, 같은 자리의 단추로 접고 편다. 접은 것은 새로 열어도 남는다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors, reload } = await open(t);
  assert.equal(await page.locator('#chat-past, #chat-new, #chat-open').count(), 0, '지난 대화·새 대화·구석 단추는 없다');
  const a = await measure(page);
  assert.deepEqual([a.windowMoves, a.windowY, a.mainMoved, a.shown, a.expanded], [0, 0, true, true, 'true']);
  assert.equal(a.foot.bottom, a.h, '입력칸이 창 바닥에 붙는다');
  assert.ok(a.main.right <= a.chat.left && a.chat.right <= a.rail.left && a.rail.right === a.w, `본문 | 대화 | 띠 ${JSON.stringify(a)}`);
  await page.locator('#chat-toggle').click();
  const b = await measure(page);
  assert.deepEqual([b.windowMoves, b.windowY, b.shown, b.folded, b.expanded], [0, 0, false, true, 'false']);
  assert.equal(b.main.right, b.rail.left, '접으면 본문이 띠까지 넓어진다');
  assert.deepEqual(b.toggle, a.toggle, '단추는 같은 자리');
  await reload();
  assert.equal((await measure(page)).folded, true, '접은 것을 기억한다');
  await page.locator('#chat-toggle').click();
  await reload();
  const c = await measure(page);
  assert.deepEqual([c.folded, c.shown], [false, true]);
  assert.deepEqual(errors, []);
});

test('좁은 창: 같은 단추로 덮개를 열고 닫는다. 창은 움직이지 않고 입력칸은 바닥에 붙는다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t, { viewport: NARROW });
  const a = await measure(page);
  assert.deepEqual([a.windowMoves, a.windowY, a.mainMoved, a.shown], [0, 0, true, false]);
  assert.ok(a.main.right <= a.rail.left && a.rail.right === a.w, JSON.stringify(a));
  await page.locator('#chat-toggle').click();
  const b = await measure(page);
  assert.deepEqual([b.windowMoves, b.shown, b.expanded], [0, true, 'true']);
  assert.equal(b.foot.bottom, b.h);
  assert.deepEqual(b.toggle, a.toggle, '단추는 덮개 위 같은 자리');
  assert.ok(b.chat.right <= b.rail.left, '덮개가 단추를 가리지 않는다');
  await page.locator('#chat-toggle').click();
  assert.equal((await measure(page)).shown, false);
  await page.locator('#chat-toggle').click();
  await page.keyboard.press('Escape');
  assert.equal((await measure(page)).shown, false, 'Esc로도 닫힌다');
  assert.deepEqual(errors, []);
});

test('접힌 동안 새 답이 오면 단추에 표시가 붙고, [네] [아니요]를 받아야 하면 저절로 펴진다', { skip, timeout: 120000 }, async (t) => {
  const { page, errors, put, shop, reload } = await open(t);
  put('delay', '1500');
  await page.locator('#chat-text').fill('이번 주 뭐 팔렸어?');
  await page.locator('#chat-text').press('Enter');
  await page.locator('#chat-toggle').click(); // 답을 기다리는 동안 접었다
  await page.locator('#chat-new-mark').getByText('1').waitFor();
  assert.match(await page.locator('#chat-toggle').getAttribute('aria-label'), /새 답 1개/);
  assert.ok(await page.locator('#chat-rail').getByText('새 답').isVisible());
  await page.locator('#chat-toggle').click();
  await page.locator('#chat-new-mark').waitFor({ state: 'hidden' });
  assert.match(await page.locator('#chat-log').innerText(), /안녕하세요/);

  // 확인이 필요한 일: 접혀 있어도 저절로 펴서 [네] [아니요]를 보인다
  fs.writeFileSync(path.join(shop, '거래처.csv'), '가나,1\n');
  put('mode', 'tool');
  put('tool.json', JSON.stringify({ name: 'Write', input: { file_path: path.join(shop, '거래처.csv'), content: '다라,2\n' } }));
  await page.locator('#chat-text').fill('거래처 고쳐 줘');
  await page.locator('#chat-text').press('Enter');
  await page.locator('#chat-toggle').click();
  assert.equal((await measure(page)).folded, true);
  const ask = page.locator('.chat-ask').last();
  await ask.getByRole('button', { name: '아니요' }).waitFor();
  assert.equal((await measure(page)).shown, true, '확인 상자가 보이게 펴졌다');
  assert.ok(await ask.isVisible());
  await ask.getByRole('button', { name: '아니요' }).click();
  await page.waitForFunction(() => document.querySelector('#chat-send').textContent === '보내기');
  // 저절로 편 것은 기억하지 않는다
  await reload();
  assert.equal((await measure(page)).folded, true);
  assert.deepEqual(errors, []);
});

test('좁은 창: 덮개가 닫힌 동안 확인이 필요하면 덮개가 열린다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors, put, shop } = await open(t, { viewport: NARROW });
  fs.writeFileSync(path.join(shop, '거래처.csv'), '가나,1\n');
  put('delay', '1500');
  put('mode', 'tool');
  put('tool.json', JSON.stringify({ name: 'Write', input: { file_path: path.join(shop, '거래처.csv'), content: '다라,2\n' } }));
  await page.locator('#chat-toggle').click();
  await page.locator('#chat-text').fill('거래처 고쳐 줘');
  await page.locator('#chat-text').press('Enter');
  await page.locator('#chat-toggle').click();
  assert.equal((await measure(page)).shown, false);
  await page.locator('.chat-ask').getByRole('button', { name: '네' }).waitFor();
  assert.equal((await measure(page)).shown, true);
  await page.locator('.chat-ask').getByRole('button', { name: '아니요' }).click();
  assert.deepEqual(errors, []);
});

test('지난 대화를 읽어 오는 사이에 말을 보내도, 보낸 말과 받는 답이 지워지지 않고 지난 대화는 그 앞에 붙는다', { skip, timeout: 120000 }, async (t) => {
  // 화면을 열자마자(또는 끊겼다 다시 이어진 직후) 말을 보내는 때다. 지난 대화의 대답이 보낸 뒤에 도착한다(느린 PC)
  for (const past of [[], [[1, talk(6, '어제')]]]) {
    const { page, errors, put, ready } = await open(t, { past });
    put('delay', '800');
    let release = null;
    await page.route('**/api/chats/feed*', async (route) => {
      if (!release) await new Promise((r) => { release = r; });
      await route.continue();
    });
    const asked = page.waitForRequest('**/api/chats/feed*');
    await page.reload();
    await asked;
    await ready();
    await page.locator('#chat-text').fill('이번 주 뭐 팔렸어?');
    await page.locator('#chat-text').press('Enter');
    await page.locator('#chat-log > .msg.me').getByText('이번 주 뭐 팔렸어?').waitFor();
    await page.locator('#chat-log > .doing').waitFor();
    release();
    await page.waitForFunction(() => document.querySelector('#chat-send').textContent === '보내기');
    const kind = past.length ? '지난 대화가 있을 때' : '첫 대화일 때';
    const said = await page.locator('#chat-log > .msg').allInnerTexts();
    assert.deepEqual(said.slice(-2), ['이번 주 뭐 팔렸어?', '안녕하세요'], `${kind}: 보낸 말과 답이 끝에 있다`);
    assert.equal(said.filter((s) => s === '이번 주 뭐 팔렸어?').length, 1, `${kind}: 보낸 말은 한 번만 보인다`);
    if (past.length) {
      await page.waitForFunction(() => document.querySelectorAll('.day-line').length === 2);
      assert.deepEqual(await page.locator('.day-line').allInnerTexts(), ['어제', '오늘']);
      assert.deepEqual(said.slice(0, 6), talk(6, '어제').map(([, text]) => text), '지난 대화가 그 앞에 차례대로 있다');
    }
    await page.waitForSelector('#chat-log > .welcome:first-child');
    assert.deepEqual(errors, [], kind);
  }
});

test('대화는 한 줄로 이어지고, 위로 올리면 지난 세션이 날짜 줄과 함께 이어 붙는다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t, { past: [[6, talk(20, '엿새 전')], [3, talk(20, '사흘 전')], [1, talk(20, '어제')]] });
  const label = (daysAgo) => { const d = new Date(noon(daysAgo)); return `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}년 `}${d.getMonth() + 1}월 ${d.getDate()}일`; };
  const days = () => page.locator('.day-line').allInnerTexts();
  await page.locator('.day-line').first().waitFor();
  assert.deepEqual(await days(), ['어제'], '처음엔 가장 새 세션');
  assert.match(await page.locator('#chat-log .msg').last().innerText(), /어제 답 19/);
  // 위로 올린다
  const top = await page.locator('#chat-log .msg').first().innerText();
  await page.evaluate(() => { document.querySelector('#chat-log').scrollTop = 0; });
  await page.waitForFunction(() => document.querySelectorAll('.day-line').length === 2);
  assert.deepEqual(await days(), [label(3), '어제']);
  const kept = await page.evaluate((text) => {
    const log = document.querySelector('#chat-log'), m = [...log.querySelectorAll('.msg')].find((x) => x.innerText === text);
    return { top: log.scrollTop, seen: Math.round(m.getBoundingClientRect().top - log.getBoundingClientRect().top) };
  }, top);
  assert.ok(kept.top > 0 && kept.seen >= 0 && kept.seen < 120, `보던 자리가 그대로 ${JSON.stringify(kept)}`);
  await page.evaluate(() => { document.querySelector('#chat-log').scrollTop = 0; });
  await page.waitForFunction(() => document.querySelectorAll('.day-line').length === 3);
  assert.deepEqual(await days(), [label(6), label(3), '어제']);
  assert.match(await page.locator('#chat-log > .msg').first().innerText(), /엿새 전 물음 0/);
  // 더 앞이 없으면 맨 위에 처음 준비가 끝났다는 첫 말(정해진 글)이 있다
  await page.waitForSelector('#chat-log > .welcome:first-child');
  assert.match(await page.locator('#chat-log > .welcome').innerText(), /설치와 연결이 끝났어요/);
  // 오늘 말하면 '오늘' 줄이 붙고 같은 줄에 이어진다
  await page.locator('#chat-text').fill('오늘 첫 말');
  await page.locator('#chat-text').press('Enter');
  await page.waitForFunction(() => document.querySelector('#chat-send').textContent === '보내기' && document.querySelector('#chat-log').innerText.includes('안녕하세요'));
  assert.deepEqual(await days(), [label(6), label(3), '어제', '오늘']);
  // 새로 열어도 오늘 것부터, 위로 올리면 어제가 이어진다
  await page.reload();
  await page.locator('.day-line').first().waitFor();
  assert.ok((await days()).includes('오늘'));
  assert.deepEqual(errors, []);
});
