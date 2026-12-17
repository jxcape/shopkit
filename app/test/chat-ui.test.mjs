// 대화 칸: 창은 그대로이고 칸마다 움직인다, 칸 머리의 단추로 접고 구석 단추로 편다, 접힌 동안의 새 답과 확인, 대화를 나눠 목록에서 고르기와 새 대화.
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
  // 오늘 대화는 방금 전까지 나눈 것으로 둔다(정오로 두면 오전에 돌릴 때 서버가 켜진 뒤의 것이 되어, 대시보드가 연 대화로 치지 않는다)
  const midnight = new Date().setHours(0, 0, 0, 0);
  const base = daysAgo === 0 ? Math.max(midnight, Date.now() - (said.length + 1) * 60000) : noon(daysAgo);
  const lines = said.map(([who, text], i) => {
    const uuid = randomUUID();
    const e = { type: who === 'me' ? 'user' : 'assistant', uuid, parentUuid: parent, sessionId: id, timestamp: new Date(base + i * 60000).toISOString(), cwd: shop, isSidechain: false, userType: 'external', version: '2.1.330',
      message: who === 'me' ? { role: 'user', content: text } : { id: `m${i}`, role: 'assistant', model: 'fake', content: [{ type: 'text', text }] } };
    parent = uuid;
    return JSON.stringify(e);
  });
  const file = path.join(projects, `${id}.jsonl`);
  fs.writeFileSync(file, lines.join('\n') + '\n');
  // 마지막으로 말한 때가 그날이 되게(대화 목록은 마지막으로 바뀐 때를 본다)
  const last = (base + (said.length - 1) * 60000) / 1000;
  fs.utimesSync(file, last, last);
  return id;
}
const talk = (n, tag) => Array.from({ length: n }, (_, i) => (i % 2 ? ['claude', `${tag} 답 ${i}. 비니 검정은 이제 ${i}장 남았어요.`] : ['me', `${tag} 물음 ${i}`]));

/* 서버를 켜고 화면을 연다. past: 미리 둘 세션 [며칠 전, 말 목록]. install: 설치할 때 Claude 앱에서 나눈 대화(다른 폴더의 세션)의 말 목록 */
async function open(t, { viewport = WIDE, past = [], install = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-chatui-'));
  const home = path.join(dir, 'user'), shopDir = path.join(dir, '매장');
  fs.mkdirSync(home);
  fs.mkdirSync(shopDir);
  const shop = fs.realpathSync.native(shopDir);
  const projects = path.join(home, '.claude', 'projects', shop.replace(/[^a-zA-Z0-9]/g, '-'));
  for (const [daysAgo, said] of past) seed(projects, shop, daysAgo, said);
  const installDir = path.join(dir, '설치');
  fs.mkdirSync(installDir);
  const from = fs.realpathSync.native(installDir);
  if (install) seed(path.join(home, '.claude', 'projects', from.replace(/[^a-zA-Z0-9]/g, '-')), from, 3, install);
  fs.writeFileSync(path.join(dir, 'login'), JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
  // 처음 준비를 끝낸 PC로 연다(끝내기 전의 팝업은 닫히지 않는다)
  fs.mkdirSync(path.join(dir, 'home/data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'home/data/onboard.json'), JSON.stringify({ done: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, SHOPKIT_PORT: '0', SHOPKIT_HOME: path.join(dir, 'home'), SHOP_DIR: shopDir, SHOPKIT_NO_BROWSER: '1', SHOPKIT_CLAUDE: path.join(HERE, 'fake-claude.mjs'), FAKE_DIR: dir, SHOPKIT_INSTALL_DIR: installDir };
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
    await page.evaluate(() => { document.querySelector('#steps').style.setProperty('display', 'none', 'important'); });
  };
  await page.goto(`http://127.0.0.1:${info.port}/?token=${info.token}`);
  await ready();
  const put = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  return { page, errors, dir, shop, put, ready, reload: async () => { await page.reload(); await ready(); } };
}

/* 창, 본문, 대화, 단추의 자리. 좁은 창의 덮개가 미끄러져 들고 나는 동안(0.18초)은 기다린다. fab: 접었을 때 구석에 남는 단추(안 보이면 null) */
const measure = async (page) => { await sleep(300); return page.evaluate(() => {
  window.scrollTo(0, 1000);
  const box = (s) => { const n = document.querySelector(s); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }; };
  const main = document.querySelector('main');
  main.scrollTop = 300;
  return {
    windowMoves: document.documentElement.scrollHeight - window.innerHeight, windowY: window.scrollY, mainMoved: main.scrollTop > 0,
    main: box('main'), chat: box('#chat'), foot: box('.chat-foot'), fab: box('#chat-open'),
    shown: getComputedStyle(document.querySelector('#chat')).visibility === 'visible', folded: document.body.classList.contains('chat-folded'),
    w: window.innerWidth, h: window.innerHeight,
  };
}); };
const corner = (m) => Boolean(m.fab) && m.fab.right < m.w && m.fab.bottom < m.h && m.fab.left > m.w - 100 && m.fab.top > m.h - 100;

test('넓은 창: 창은 움직이지 않고, 대화는 오른쪽 칸에 펴져 있다. 칸 머리의 단추로 접으면 구석 단추만 남고 그 단추로 편다. 접은 것은 새로 열어도 남는다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors, reload } = await open(t);
  const a = await measure(page);
  assert.deepEqual([a.windowMoves, a.windowY, a.mainMoved, a.shown, a.fab], [0, 0, true, true, null]);
  assert.equal(a.foot.bottom, a.h, '입력칸이 창 바닥에 붙는다');
  assert.ok(a.main.right <= a.chat.left && a.chat.right === a.w, `본문 | 대화 ${JSON.stringify(a)}`);
  await page.locator('#chat-fold').click();
  const b = await measure(page);
  assert.deepEqual([b.windowMoves, b.windowY, b.shown, b.folded], [0, 0, false, true]);
  assert.equal(b.main.right, b.w, '접으면 본문이 창 끝까지 넓어진다');
  assert.ok(corner(b), `오른쪽 아래 구석의 단추 ${JSON.stringify(b.fab)}`);
  await reload();
  assert.equal((await measure(page)).folded, true, '접은 것을 기억한다');
  await page.locator('#chat-open').click();
  await reload();
  const c = await measure(page);
  assert.deepEqual([c.folded, c.shown, c.fab], [false, true, null]);
  assert.deepEqual(errors, []);
});

test('좁은 창: 구석 단추로 덮개를 열고 칸 머리의 단추로 닫는다. 창은 움직이지 않고 입력칸은 바닥에 붙는다', { skip, timeout: 90000 }, async (t) => {
  const { page, errors } = await open(t, { viewport: NARROW });
  const a = await measure(page);
  assert.deepEqual([a.windowMoves, a.windowY, a.mainMoved, a.shown], [0, 0, true, false]);
  assert.ok(a.main.right === a.w && corner(a), JSON.stringify(a));
  await page.locator('#chat-open').click();
  const b = await measure(page);
  assert.deepEqual([b.windowMoves, b.shown, b.fab], [0, true, null]);
  assert.equal(b.foot.bottom, b.h);
  await page.locator('#chat-fold').click();
  assert.equal((await measure(page)).shown, false);
  await page.locator('#chat-open').click();
  await page.keyboard.press('Escape');
  assert.equal((await measure(page)).shown, false, 'Esc로도 닫힌다');
  assert.deepEqual(errors, []);
});

test('접힌 동안 새 답이 오면 구석 단추에 수가 붙고, [네] [아니요]를 받아야 하면 저절로 펴진다', { skip, timeout: 120000 }, async (t) => {
  const { page, errors, put, shop, reload } = await open(t);
  put('delay', '1500');
  await page.locator('#chat-text').fill('이번 주 뭐 팔렸어?');
  await page.locator('#chat-text').press('Enter');
  await page.locator('#chat-fold').click(); // 답을 기다리는 동안 접었다
  await page.locator('#chat-new-mark').getByText('1').waitFor();
  assert.match(await page.locator('#chat-open').getAttribute('aria-label'), /새 답 1개/);
  await page.locator('#chat-open').click();
  await page.locator('#chat-new-mark').waitFor({ state: 'hidden' });
  assert.match(await page.locator('#chat-log').innerText(), /안녕하세요/);
  // 답이 다 끝난 뒤에 다음 말을 보낸다(글이 보여도 끝나기 전에는 Enter가 [멈춤]이다)
  await page.waitForFunction(() => document.querySelector('#chat-send').textContent === '보내기');

  // 확인이 필요한 일: 접혀 있어도 저절로 펴서 [네] [아니요]를 보인다
  fs.writeFileSync(path.join(shop, '거래처.csv'), '가나,1\n');
  put('mode', 'tool');
  put('tool.json', JSON.stringify({ name: 'Write', input: { file_path: path.join(shop, '거래처.csv'), content: '다라,2\n' } }));
  await page.locator('#chat-text').fill('거래처 고쳐 줘');
  await page.locator('#chat-text').press('Enter');
  await page.locator('#chat-fold').click();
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
  await page.locator('#chat-open').click();
  await page.locator('#chat-text').fill('거래처 고쳐 줘');
  await page.locator('#chat-text').press('Enter');
  await page.locator('#chat-fold').click();
  assert.equal((await measure(page)).shown, false);
  await page.locator('.chat-ask').getByRole('button', { name: '네' }).waitFor();
  assert.equal((await measure(page)).shown, true);
  await page.locator('.chat-ask').getByRole('button', { name: '아니요' }).click();
  assert.deepEqual(errors, []);
});

test('대화를 읽어 오는 사이에 말을 보내도, 보낸 말과 받는 답이 지워지지 않고 그 대화의 앞부분은 그 앞에 붙는다', { skip, timeout: 120000 }, async (t) => {
  // 화면을 열자마자(또는 끊겼다 다시 이어진 직후) 말을 보내는 때다. 서버의 대답이 보낸 뒤에 도착한다(느린 PC).
  // 지난 대화가 없는 PC에서는 대화 목록의 대답이, 오늘 말한 대화가 있는 PC에서는 그 대화의 대답이 늦는다
  for (const [past, slow] of [[[], '**/api/chats/list'], [[[0, talk(6, '오늘')]], '**/api/chats/feed*']]) {
    const { page, errors, put, ready } = await open(t, { past });
    put('delay', '800');
    let release = null;
    await page.route(slow, async (route) => {
      if (!release) await new Promise((r) => { release = r; });
      await route.continue();
    });
    const asked = page.waitForRequest(slow);
    await page.reload();
    await asked;
    await ready();
    if (!past.length) assert.equal(await page.locator('#chat-new').isDisabled(), true, '대화 목록을 읽어 오기 전의 빈 화면에서도 새 대화는 꺼져 있다');
    await page.locator('#chat-text').fill('이번 주 뭐 팔렸어?');
    await page.locator('#chat-text').press('Enter');
    await page.locator('#chat-log > .msg.me').getByText('이번 주 뭐 팔렸어?').waitFor();
    await page.locator('#chat-log > .doing').waitFor();
    release();
    await page.waitForFunction(() => document.querySelector('#chat-send').textContent === '보내기');
    const kind = past.length ? '오늘 말한 대화가 있을 때' : '첫 대화일 때';
    await page.waitForFunction((n) => document.querySelectorAll('#chat-log > .msg').length === n, past.length ? 8 : 2).catch(() => {});
    const said = await page.locator('#chat-log > .msg').allInnerTexts();
    assert.deepEqual(said.slice(-2), ['이번 주 뭐 팔렸어?', '안녕하세요'], `${kind}: 보낸 말과 답이 끝에 있다`);
    assert.equal(said.filter((s) => s === '이번 주 뭐 팔렸어?').length, 1, `${kind}: 보낸 말은 한 번만 보인다`);
    assert.deepEqual(said.slice(0, -2), past.length ? talk(6, '오늘').map(([, text]) => text) : [], `${kind}: 그 대화의 앞부분이 그 앞에 차례대로 있다`);
    assert.deepEqual(errors, [], kind);
  }
});

test('대화는 하나씩 나뉜다: 마지막으로 말한 것이 어제면 빈 새 대화로 열리고, 칸 머리의 이름을 눌러 지난 대화를 골라 이어 말한다. 새 대화 단추로 새로 시작한다', { skip, timeout: 120000 }, async (t) => {
  const { page, errors } = await open(t, { past: [[6, talk(4, '엿새 전')], [1, talk(6, '어제')]] });
  const label = (daysAgo) => { const d = new Date(noon(daysAgo)); return `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}년 `}${d.getMonth() + 1}월 ${d.getDate()}일`; };
  const days = () => page.locator('.day-line').allInnerTexts();
  const name = () => page.locator('#chat-name-text').innerText();
  const said = () => page.locator('#chat-log > .msg').count();
  const done = () => page.waitForFunction(() => document.querySelector('#chat-send').textContent === '보내기' && document.querySelector('#chat-log > .msg:last-child')?.classList.contains('claude'));
  // 어제 대화를 모르고 이어 쓰지 않게, 빈 새 대화로 연다. 해 볼 말이 보이고, 빈 화면에서는 새 대화를 누를 일이 없다
  await page.locator('#chat-log .chat-hello').waitFor();
  assert.deepEqual([await name(), await said()], ['새 대화', 0]);
  assert.equal(await page.locator('#chat-quick').isVisible(), true);
  assert.equal(await page.locator('#chat-new').isDisabled(), true);
  assert.equal(await page.locator('#chat-log .welcome').count(), 0, '지난 대화가 있는 PC에는 처음 준비의 첫 말을 다시 보이지 않는다');
  // 목록: 마지막으로 말한 것부터. 이름은 그 대화의 첫 물음
  await page.locator('#chat-name').click();
  await page.waitForFunction(() => document.querySelectorAll('#chat-list .chat-item').length === 2);
  assert.deepEqual(await page.locator('.chat-item-title').allInnerTexts(), ['어제 물음 0', '엿새 전 물음 0']);
  assert.deepEqual(await page.locator('.chat-item-day').allInnerTexts(), ['어제', label(6)]);
  // 고르면 그 대화만 보이고 목록이 닫힌다. 말이 있는 대화에서는 해 볼 말을 보이지 않는다
  await page.locator('.chat-item', { hasText: '엿새 전 물음 0' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#chat-log > .msg').length === 4);
  assert.equal(await name(), '엿새 전 물음 0');
  assert.deepEqual(await days(), [label(6)]);
  assert.equal(await page.locator('#chat-list').isVisible(), false);
  assert.equal(await page.locator('#chat-quick').isVisible(), false);
  // 거기서 말하면 날이 달라도 그 대화에 이어지고 '오늘' 줄이 붙는다
  await page.locator('#chat-text').fill('오늘 이어 말하기');
  await page.locator('#chat-text').press('Enter');
  await done();
  assert.deepEqual([await said(), await days(), await name()], [6, [label(6), '오늘'], '엿새 전 물음 0']);
  // 새 대화: 화면이 비고, 보내면 그 물음이 이름이 된다
  await page.locator('#chat-new').click();
  assert.deepEqual([await name(), await said()], ['새 대화', 0]);
  await page.locator('#chat-text').fill('새로 묻는 말');
  await page.locator('#chat-text').press('Enter');
  await done();
  await page.waitForFunction(() => document.querySelector('#chat-name-text').textContent === '새로 묻는 말');
  assert.equal(await said(), 2);
  // 새로 열면 마지막으로 말한 오늘 대화가 열리고, 목록은 방금 말한 차례다
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#chat-name-text')?.textContent === '새로 묻는 말' && document.querySelectorAll('#chat-log > .msg').length === 2);
  await page.locator('#first-use').getByRole('button', { name: '나중에 하기' }).click();
  await page.locator('#chat-name').click();
  await page.waitForFunction(() => document.querySelectorAll('#chat-list .chat-item').length === 3);
  assert.deepEqual(await page.locator('.chat-item-title').allInnerTexts(), ['새로 묻는 말', '엿새 전 물음 0', '어제 물음 0']);
  assert.equal(await page.locator('.chat-item[aria-selected="true"] .chat-item-title').innerText(), '새로 묻는 말');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#chat-list').isVisible(), false, 'Esc로 목록이 닫힌다');
  assert.deepEqual(errors, []);
});

test('설치할 때 나눈 대화: 첫 화면에서 열어 읽고, 목록의 맨 끝에 있고, 거기서 말하면 그 끝부분을 붙인 새 대화로 이어진다', { skip, timeout: 120000 }, async (t) => {
  const install = [['me', '매장 대시보드를 이 PC에 설치해줘. PowerShell 명령은 irm https://raw.githubusercontent.com/jxcape/shopkit/main/install.ps1 | iex 이야.'],
    ['claude', '설치 스크립트를 먼저 읽어 봤어요. 이상이 없어서 바로 실행할게요.'], ['me', '참고로 리오더는 보통 3주 걸려.'], ['claude', '대시보드가 열렸어요. 이제부터는 대시보드에서 차례로 안내해 드릴게요.']];
  const { page, errors, dir } = await open(t, { install });
  const name = () => page.locator('#chat-name-text').innerText();
  // 대시보드에서 나눈 대화가 없는 첫 화면: 첫 말 위에 설치 대화로 가는 줄. 설치 대화를 저절로 열지는 않는다
  await page.locator('#chat-log .welcome .install-see').waitFor();
  assert.deepEqual([await name(), await page.locator('#chat-log > .msg').count()], ['새 대화', 0]);
  assert.match(await page.locator('#chat-log .welcome').innerText(), /설치할 때 나눈 대화 보기[\s\S]*설치와 연결이 끝났어요/);
  await page.locator('#chat-log .install-see').click();
  await page.waitForFunction(() => document.querySelectorAll('#chat-log > .msg').length === 4);
  assert.equal(await name(), '설치할 때 나눈 대화');
  assert.match(await page.locator('#chat-log > .msg.me').nth(1).innerText(), /리오더는 보통 3주/);
  await page.locator('#chat-name').click();
  await page.waitForFunction(() => document.querySelectorAll('#chat-list .chat-item').length === 1);
  assert.deepEqual(await page.locator('.chat-item-title').allInnerTexts(), ['설치할 때 나눈 대화']);
  await page.keyboard.press('Escape');
  // 거기서 말하면: 설치 대화를 이어 쓰지 않고 새 대화가 열리며, Claude는 설치 대화의 끝부분을 받는다
  await page.locator('#chat-text').fill('리오더 며칠 걸린다고 했지?');
  await page.locator('#chat-text').press('Enter');
  await page.waitForFunction(() => document.querySelector('#chat-send').textContent === '보내기' && document.querySelector('#chat-name-text').textContent === '리오더 며칠 걸린다고 했지?');
  const calls = fs.readFileSync(path.join(dir, 'calls.txt'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => !c.args.includes('auth'));
  assert.equal(calls.some((c) => c.args.some((a) => String(a).startsWith('--resume'))), false, '설치 대화를 이어 쓰지 않는다');
  assert.match(fs.readFileSync(path.join(dir, 'system.txt'), 'utf8'), /<지난대화>[\s\S]*리오더는 보통 3주 걸려[\s\S]*<\/지난대화>/);
  await page.locator('#chat-name').click();
  await page.waitForFunction(() => document.querySelectorAll('#chat-list .chat-item').length === 2);
  assert.deepEqual(await page.locator('.chat-item-title').allInnerTexts(), ['리오더 며칠 걸린다고 했지?', '설치할 때 나눈 대화']);
  assert.deepEqual(errors, []);
});
