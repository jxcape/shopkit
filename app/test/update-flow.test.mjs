// 새 판으로 바꾸기를 처음부터 끝까지: 알림이 뜨는 자리, [나중에], [지금 업데이트] → 받는 중 → 바꾸는 중 → 다시 켜는 중 → 바뀜,
// 하던 일(채팅 답)이 끝나기를 기다림, 실패하면 지금 판 그대로, 채팅의 [네] 상자, 옛 판으로는 안 바꿈, 바꾸는 동안 하루 한 번은 건너뜀.
// 앱을 시험 폴더에 복사해 켜고, 가짜 릴리스 서버와 가짜 설치(fake-installer.mjs)로 실제로 껐다 켠다. 받고 바꾸는 진짜 길(install.ps1)은 윈도우 Actions가 본다.
// SHOPKIT_SHOTS에 폴더를 주면 그림을 남긴다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { listBrowsers } from '../lib/browser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(HERE, '..');
const NOW = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8')).version;
const NEXT = NOW.replace(/\d+$/, (n) => String(Number(n) + 1));
const RO = `${NEXT}${/[036]$/.test(NEXT) ? '으로' : '로'}`; // 0.3.16으로
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('기다리다 지쳤다: ' + fn); await sleep(100); } }
const WIDE = { width: 1366, height: 800 }, NARROW = { width: 420, height: 800 }, MIDDLE = { width: 900, height: 720 };
const SHOTS = process.env.SHOPKIT_SHOTS || null;

async function testBrowser() {
  if (process.env.SHOPKIT_TEST_BROWSER) return process.env.SHOPKIT_TEST_BROWSER;
  if (process.platform === 'win32') return (await listBrowsers())[0]?.exe ?? null;
  const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(base)) return null;
  return fs.readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().map((n) => path.join(base, n, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).filter((p) => fs.existsSync(p)).at(-1) ?? null;
}
const exe = await testBrowser();
const noBrowser = !exe && '브라우저가 없음';

/* 가짜 릴리스 서버: /latest(GitHub의 releases/latest 모양)와 /zip(묶음 대신 { version, marker }).
   mode: ok | badhash(릴리스의 값이 받은 것과 다름) | cut(받다 끊김) */
async function releases(t, { version = NEXT, marker = 'three' } = {}) {
  const s = { mode: 'ok', version, marker, hits: [] };
  const pack = () => Buffer.from(JSON.stringify({ version: s.version, marker: s.marker }));
  const server = http.createServer((req, res) => {
    s.hits.push(req.url);
    if (req.url === '/latest') {
      const digest = s.mode === 'badhash' ? 'f'.repeat(64) : crypto.createHash('sha256').update(pack()).digest('hex');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ tag_name: `v${s.version}`, draft: false, prerelease: false, body: '새 판이 나오면 대시보드가 알려 줘요', assets: [{ name: 'shopkit-win-x64.zip', digest: `sha256:${digest}` }] }));
    } else if (req.url === '/zip') {
      const body = pack();
      if (s.mode === 'cut') { res.writeHead(200, { 'Content-Length': body.length * 10 }); res.write(body.subarray(0, 5)); setTimeout(() => res.destroy(), 50); return; }
      res.writeHead(200);
      res.end(body);
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  s.url = `http://127.0.0.1:${server.address().port}`;
  return s;
}

/* 앱을 시험 폴더의 home/app에 깔고(node_modules는 이어 붙인다) 켠다 */
async function install(t, rel, { version = NOW, env: more = {}, fake = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-flow-'));
  const root = path.join(dir, 'home'), data = path.join(root, 'data'), shopDir = path.join(dir, '매장'), user = path.join(dir, 'user');
  for (const p of ['server.mjs', 'package.json', 'lib', 'web', 'shop-template']) fs.cpSync(path.join(APP, p), path.join(root, 'app', p), { recursive: true });
  fs.symlinkSync(path.join(APP, 'node_modules'), path.join(root, 'app', 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const pkg = path.join(root, 'app', 'package.json');
  fs.writeFileSync(pkg, JSON.stringify({ ...JSON.parse(fs.readFileSync(pkg, 'utf8')), version }, null, 2));
  for (const d of [data, shopDir, user]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(data, 'onboard.json'), JSON.stringify({ done: true }));
  fs.writeFileSync(path.join(data, 'keep.txt'), '지우면 안 되는 설정');
  fs.writeFileSync(path.join(shopDir, '재고.txt'), '지우면 안 되는 자료');
  fs.writeFileSync(path.join(dir, 'login'), JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
  for (const [name, text] of Object.entries(fake)) fs.writeFileSync(path.join(dir, name), text);
  const env = { ...process.env, HOME: user, USERPROFILE: user, SHOPKIT_PORT: '0', SHOPKIT_HOME: root, SHOP_DIR: shopDir, SHOPKIT_NO_BROWSER: '1', SHOPKIT_CLAUDE: path.join(HERE, 'fake-claude.mjs'), FAKE_DIR: dir,
    SHOPKIT_RELEASES: `${rel.url}/latest`, SHOPKIT_ZIP: `${rel.url}/zip`, SHOPKIT_INSTALLER: path.join(HERE, 'fake-installer.mjs'), ...more };
  delete env.CLAUDE_CONFIG_DIR;
  const p = spawn(process.execPath, [path.join(root, 'app', 'server.mjs'), '--open'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (c) => { log += c; });
  const serverFile = path.join(data, 'server.json');
  const info = () => { try { return JSON.parse(fs.readFileSync(serverFile, 'utf8')); } catch { return null; } };
  t.after(async () => {
    // 가짜 설치가 다시 켠 서버도 끈다
    for (const id of new Set([p.pid, info()?.pid].filter(Boolean))) { try { process.kill(id, 'SIGKILL'); } catch { /* 이미 꺼졌다 */ } }
    await sleep(200);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const first = await until(() => { const s = info(); return s?.pid === p.pid && s; });
  const origin = `http://127.0.0.1:${first.port}`;
  const call = async (method, url, body) => {
    const s = info() ?? first;
    const r = await fetch(origin + url, { method, headers: { Cookie: `shopkit_${s.port}=${s.token}`, Origin: origin, 'X-Shopkit': '1', 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    return { status: r.status, json: await r.json() };
  };
  const health = async () => { try { return await (await fetch(`${origin}/api/health`)).json(); } catch { return null; } };
  return { dir, root, data, shopDir, p, first, info, origin, call, health, log: () => log, marker: () => { try { return fs.readFileSync(path.join(root, 'app', 'ci-marker.txt'), 'utf8'); } catch { return ''; } } };
}

/* 화면을 연다. 처음 준비 팝업(카페24가 이어지지 않아 뜬다)은 알림이 그 뒤에 숨어 있는지 본 뒤 닫는다 */
async function openPage(t, s, viewport = WIDE) {
  const b = await chromium.launch({ executablePath: exe, headless: true });
  t.after(() => b.close());
  const page = await b.newPage({ viewport });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${s.origin}/?token=${s.first.token}`);
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW !== null && STATUS_NOW.claude === 'in');
  return { page, errors };
}
/* 화면을 다시 읽으면(새 판으로 바뀐 뒤) 이 시험의 카페24는 이어져 있지 않아 같은 팝업이 또 뜬다. 그동안 알림은 숨어 있다 */
/* 서버가 새 판으로 바뀌면 화면이 스스로 다시 읽힌다. 그 사이(스크립트가 돌기 전)에는 STATUS_NOW가 없고, '?.'는 선언되지 않은 이름을 막아 주지 않는다.
   그래서 이 파일에서 STATUS_NOW를 기다릴 때는 typeof로 먼저 본다(느린 PC에서 그 틈에 걸리면 ReferenceError로 떨어졌다) */
async function afterReload(page) {
  await page.waitForFunction(() => document.readyState === 'complete' && typeof STATUS_NOW !== 'undefined' && STATUS_NOW !== null);
  await page.locator('#first-use').getByRole('button', { name: '나중에 하기' }).waitFor();
  assert.ok(await page.locator('#update').isHidden(), '처음 준비 팝업이 떠 있는 동안 알림이 보임');
  await closeFirstUse(page);
}
async function closeFirstUse(page) {
  await page.locator('#first-use').getByRole('button', { name: '나중에 하기' }).click();
  await page.locator('#first-use').waitFor({ state: 'hidden' });
  await page.evaluate(() => { document.querySelector('#steps').style.setProperty('display', 'none', 'important'); });
}
const shot = async (page, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };
const box = (page, sel) => page.locator(sel).boundingBox();
const overlaps = (a, b) => Boolean(a && b) && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/* 알림이 입력칸, 보내기, 대화를 접는 단추와 구석의 펴는 단추를 가리지 않는다(보이는 것만 본다) */
async function clear(page) {
  const card = await box(page, '#update');
  assert.ok(card, '알림이 보이지 않음');
  for (const sel of ['#chat-text', '#chat-send', '#chat-fold', '#chat-open']) {
    const visible = await page.locator(sel).isVisible();
    if (visible) assert.ok(!overlaps(card, await box(page, sel)), `${sel}을 가림`);
  }
  const vp = page.viewportSize();
  assert.ok(card.x >= 0 && card.x + card.width <= vp.width && card.y + card.height <= vp.height, '창 밖으로 나감');
  return card;
}
/* 그 자리를 누르면 알림이 아니라 다른 것이 눌리나(덮개에 가렸나) */
const covered = (page) => page.evaluate(() => { const r = document.querySelector('#update').getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !document.querySelector('#update').contains(top); });

test('새 판 알림은 오른쪽 아래에 뜨고 대화 칸을 가리지 않는다. 처음 준비 팝업이 떠 있으면 숨는다. [나중에]는 기억한다', { skip: noBrowser }, async (t) => {
  const rel = await releases(t);
  const s = await install(t, rel);
  const { page, errors } = await openPage(t, s);
  // 화면이 열리면 새 판을 본다. 처음 준비 팝업이 떠 있는 동안에는 알림을 띄우지 않는다
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW?.update?.offer === true);
  assert.ok(await page.locator('#first-use').isVisible());
  assert.ok(await page.locator('#update').isHidden());
  assert.deepEqual(rel.hits.filter((u) => u === '/latest').length, 1);
  await closeFirstUse(page);
  const card = page.locator('#update');
  await card.waitFor();
  assert.equal(await card.locator('.update-title').textContent(), `새 판이 나왔어요 (${NEXT})`);
  assert.equal(await card.locator('.update-change').textContent(), '새 판이 나오면 대시보드가 알려 줘요');
  assert.deepEqual(await card.getByRole('button').allTextContents(), ['지금 업데이트', '나중에']);
  // 넓은 창, 대화 칸을 편 때: 대화 칸의 왼쪽
  let at = await clear(page);
  assert.ok(at.x + at.width <= (await box(page, '#chat')).x, '대화 칸에 겹침');
  await shot(page, '1-toast-wide-chat-open');
  // 접은 때: 구석의 둥근 단추 위
  await page.locator('#chat-fold').click();
  await page.waitForFunction(() => document.body.classList.contains('chat-folded'));
  at = await clear(page);
  assert.ok(at.y + at.height <= (await box(page, '#chat-open')).y, '구석 단추 위에 뜬다');
  await shot(page, '2-toast-wide-chat-folded');
  await page.locator('#chat-open').click();
  // 가운데 폭과 좁은 창(대화는 덮개)
  for (const [vp, name] of [[MIDDLE, '3-toast-middle'], [NARROW, '4-toast-narrow']]) {
    await page.setViewportSize(vp);
    await sleep(200);
    at = await clear(page);
    assert.ok(at.y + at.height <= (await box(page, '#chat-open')).y, name);
    await shot(page, name);
  }
  // 좁은 창에서 대화를 펴면 알림은 그 덮개 아래로 숨어 입력칸을 가리지 않는다
  await page.locator('#chat-open').click();
  await page.waitForFunction(() => document.body.classList.contains('chat-on'));
  await sleep(300);
  assert.ok(await covered(page));
  await page.locator('#chat-text').click();
  await shot(page, '5-toast-narrow-chat-open');
  await page.keyboard.press('Escape');
  await page.setViewportSize(WIDE);
  // [나중에]: 사라지고, 새로 열어도, 서버를 다시 켜도 그 판은 다시 뜨지 않는다
  await card.getByRole('button', { name: '나중에' }).click();
  await card.waitFor({ state: 'hidden' });
  const saved = JSON.parse(fs.readFileSync(path.join(s.data, 'update.json'), 'utf8'));
  assert.equal(saved.later.version, NEXT);
  await page.reload();
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW?.update?.latest);
  await sleep(500);
  assert.ok(await card.isHidden());
  assert.deepEqual(errors, []);
});

test('[지금 업데이트]: 받는 중 → (채팅 답이 끝나기를 기다림) → 바꾸는 중 → 다시 켜는 중 → 바뀜. 같은 화면이 이어지고 data, 매장 폴더, 오늘 대화가 그대로다', { skip: noBrowser }, async (t) => {
  const rel = await releases(t);
  const s = await install(t, rel);
  const { page, errors } = await openPage(t, s);
  await closeFirstUse(page);
  const card = page.locator('#update');
  await card.waitFor();
  // 오늘 나눈 말
  await page.locator('#chat-text').fill('안녕');
  await page.locator('#chat-send').click();
  await page.locator('.msg.claude', { hasText: '안녕하세요' }).waitFor();
  // 첫 답이 다 끝난 뒤에 다음 말을 보낸다. 답의 글이 보여도 답이 끝나기 전에는 같은 단추가 [멈춤]이라, 그때 누르면 다음 말은 가지 않고 첫 답만 멈춘다
  // (느린 PC에서 그렇게 되어, 답하는 중인 채팅 없이 바로 바뀌고 아래에서 기다리다 떨어졌다)
  const idle = () => page.waitForFunction(() => document.querySelector('#chat-send').textContent === '보내기' && typeof STATUS_NOW !== 'undefined' && STATUS_NOW?.busy === false);
  await idle();
  // 채팅이 답하는 중에 누른다: 다 받은 뒤 답이 끝나기를 기다린다. 답은 이 시험이 풀어 줄 때까지 붙잡아 둔다(시간으로 늦추면 받는 것이 더 느린 PC에서 답이 먼저 끝난다)
  const hold = path.join(s.dir, 'hold');
  fs.writeFileSync(hold, '');
  await page.locator('#chat-text').fill('이번 주 뭐 팔렸어?');
  await page.locator('#chat-send').click();
  await page.locator('#chat-log .msg.me', { hasText: '이번 주 뭐 팔렸어?' }).waitFor();
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW?.busy === true && document.querySelector('#chat-send').textContent === '멈춤');
  const before = s.info();
  await card.getByRole('button', { name: '지금 업데이트' }).click();
  // 떨어지면 화면이 본 것과 서버가 한 일을 같이 남긴다(누른 것이 안 먹었는지, 받다 멈췄는지 가릴 수 있게)
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW?.update?.phase === 'wait', null, { timeout: 60000 }).catch(async (e) => {
    const seen = await page.evaluate(() => JSON.stringify(typeof STATUS_NOW !== 'undefined' ? STATUS_NOW?.update : null)).catch(() => '(화면을 읽지 못함)');
    throw new Error(`${e.message}\n화면의 update: ${seen}\n서버: ${s.log().slice(-600)}`);
  });
  assert.equal(await card.locator('.update-title').textContent(), `새 판 ${NEXT}`); // 아래 줄이 어디까지 왔는지 말한다
  assert.equal(await card.locator('.update-steps').textContent(), '받는 중›바꾸는 중 (채팅 답이 끝나면)›다시 켜는 중');
  assert.equal(await card.locator('.update-steps .now').textContent(), '바꾸는 중 (채팅 답이 끝나면)');
  // 진행 막대는 기다리는 구간에 있고, 다시 그려져도(상태가 또 와도) 같은 막대라 처음부터 차지 않는다
  const barNow = await card.locator('.update-bar i').elementHandle();
  assert.equal(await card.locator('.update-bar i').getAttribute('class'), 'p-wait');
  await page.evaluate(() => setStatus(STATUS_NOW));
  assert.equal(await barNow.evaluate((n) => n.isConnected), true);
  await clear(page);
  await shot(page, '6-progress-waiting');
  await page.setViewportSize(NARROW);
  await sleep(200);
  await clear(page);
  await shot(page, '6b-progress-waiting-narrow');
  await page.setViewportSize(WIDE);
  // 기다리는 동안에는 새 일을 받지 않는다
  assert.equal((await s.call('POST', '/api/stock/fetch')).status, 409);
  // 답이 끝나면 꺼지고, 다시 켜지면 화면이 저절로 새로 읽힌다
  fs.rmSync(hold);
  await page.waitForFunction(() => document.querySelector('#update .update-steps .now')?.textContent === '다시 켜는 중', null, { timeout: 20000 });
  await shot(page, '7-progress-restarting');
  await page.waitForFunction((v) => typeof STATUS_NOW !== 'undefined' && STATUS_NOW?.update?.now === v, NEXT, { timeout: 30000 });
  assert.equal((await s.health()).version, NEXT);
  const after = s.info();
  assert.notEqual(after.pid, before.pid);
  assert.equal(after.token, before.token, '같은 화면이 이어지도록 열쇠를 넘김');
  assert.equal(after.port, before.port);
  await afterReload(page);
  assert.equal(await card.locator('.update-title').textContent(), `${RO} 바뀌었어요`);
  await shot(page, '8-done');
  // 바뀐 것은 프로그램뿐이다
  assert.equal(s.marker(), 'three');
  assert.equal(fs.readFileSync(path.join(s.data, 'keep.txt'), 'utf8'), '지우면 안 되는 설정');
  assert.equal(fs.readFileSync(path.join(s.shopDir, '재고.txt'), 'utf8'), '지우면 안 되는 자료');
  assert.ok(fs.existsSync(path.join(s.data, 'onboard.json')));
  for (const n of ['update-step.txt', 'handoff.json']) assert.ok(!fs.existsSync(path.join(s.data, n)), n);
  // 오늘 대화가 그대로 이어져 보인다
  for (const said of ['안녕', '안녕하세요', '이번 주 뭐 팔렸어?']) await page.locator('#chat-log .msg', { hasText: said }).first().waitFor();
  // 끝났다는 말은 한 번 보이고 사라진다. 새 판은 더 알리지 않는다
  await card.waitFor({ state: 'hidden', timeout: 15000 });
  assert.equal((await s.call('GET', '/api/status')).json.update.done, null);
  assert.equal((await s.call('GET', '/api/status')).json.update.offer, false);
  assert.deepEqual(errors, []);
});

test('실패하면 지금 판이 그대로 돌고 한 줄로 알린다: 받은 파일의 값이 다를 때, 받다 끊길 때, 바꾸다 막힐 때. [다시 하기]로 바뀐다', { skip: noBrowser }, async (t) => {
  const rel = await releases(t);
  const s = await install(t, rel);
  const { page, errors } = await openPage(t, s);
  await closeFirstUse(page);
  const card = page.locator('#update');
  await card.waitFor();
  const pid = s.info().pid;
  for (const [mode, says] of [['badhash', '받은 파일이 올린 것과 달라서 바꾸지 않았어요. 쓰던 판은 그대로예요.'], ['cut', '새 판을 받지 못했어요. 인터넷 연결을 확인해 주세요. 쓰던 판은 그대로예요.']]) {
    rel.mode = mode;
    await card.getByRole('button', { name: /지금 업데이트|다시 하기/ }).click();
    await page.waitForFunction((text) => typeof STATUS_NOW !== 'undefined' && STATUS_NOW?.update?.failed === text, says);
    assert.equal(await card.locator('.update-title').textContent(), says, mode);
    assert.deepEqual(await card.locator('button, a').allTextContents(), ['다시 하기', '설치 페이지', '닫기']);
    assert.equal(await card.locator('a').getAttribute('href'), 'https://jxcape.github.io/shopkit/');
    assert.equal(s.info().pid, pid, '지금 판이 그대로 돈다');
    assert.equal((await s.health()).version, NOW);
    assert.equal(s.marker(), '');
    assert.ok(!fs.existsSync(path.join(s.root, '.new')));
    if (mode === 'badhash') {
      await clear(page);
      await shot(page, '9-failed');
      await page.setViewportSize(NARROW);
      await sleep(200);
      await clear(page);
      await shot(page, '9b-failed-narrow');
      await page.setViewportSize(WIDE);
    }
  }
  // [다시 하기]
  rel.mode = 'ok';
  await card.getByRole('button', { name: '다시 하기' }).click();
  await page.waitForFunction((v) => typeof STATUS_NOW !== 'undefined' && STATUS_NOW?.update?.now === v, NEXT, { timeout: 30000 });
  assert.equal(s.marker(), 'three');
  assert.deepEqual(errors, []);
});

test('바꾸다 막히면(파일이 쓰이는 중) 설치가 쓰던 판을 다시 켜고, 다시 켜진 화면이 까닭을 보인다', { skip: noBrowser }, async (t) => {
  const rel = await releases(t);
  const s = await install(t, rel, { env: { FAKE_INSTALL_MODE: 'inUse' } });
  const { page, errors } = await openPage(t, s);
  await closeFirstUse(page);
  const card = page.locator('#update');
  await card.waitFor();
  const before = s.info();
  await card.getByRole('button', { name: '지금 업데이트' }).click();
  await page.waitForFunction(() => typeof STATUS_NOW !== 'undefined' && STATUS_NOW?.update?.failed, null, { timeout: 30000 });
  await afterReload(page);
  assert.equal(await card.locator('.update-title').textContent(), '쓰고 있는 파일이 있어서 바꾸지 못했어요. 쓰던 판은 그대로예요.');
  const after = s.info();
  assert.notEqual(after.pid, before.pid, '다시 켜졌다');
  assert.equal(after.token, before.token);
  assert.equal((await s.health()).version, NOW);
  assert.deepEqual(errors, []);
});

test('채팅: "업데이트해 줘"에 [네] 상자가 뜨고, [네]를 누르면 같은 길로 바뀐다. 다시 켜진 뒤에도 그 대화가 보인다', { skip: noBrowser }, async (t) => {
  const rel = await releases(t);
  const s = await install(t, rel, { fake: { mode: 'tool', 'tool.json': JSON.stringify({ name: 'mcp__shop__update_app', input: {} }) } });
  const { page, errors } = await openPage(t, s);
  await closeFirstUse(page);
  await page.locator('#update').waitFor();
  await page.locator('#chat-text').fill('업데이트해 줘');
  await page.locator('#chat-send').click();
  const ask = page.locator('.chat-ask');
  await ask.waitFor();
  assert.equal(await ask.locator('.ask-q').textContent(), `새 판 ${RO} 바꿀까요?`);
  assert.match(await ask.textContent(), /달라진 것새 판이 나오면 대시보드가 알려 줘요/);
  assert.match(await ask.textContent(), /바꾸는 동안 대시보드가 잠깐 꺼졌다 켜져요\./);
  await shot(page, '10-chat-ask');
  await ask.getByRole('button', { name: '네' }).click();
  await page.waitForFunction((v) => typeof STATUS_NOW !== 'undefined' && STATUS_NOW?.update?.now === v, NEXT, { timeout: 30000 });
  assert.equal(s.marker(), 'three');
  await page.locator('#chat-log .msg.me', { hasText: '업데이트해 줘' }).waitFor();
  assert.deepEqual(errors, []);
});

test('채팅: [아니요]를 누르면 바꾸지 않는다', { skip: noBrowser }, async (t) => {
  const rel = await releases(t);
  const s = await install(t, rel, { fake: { mode: 'tool', 'tool.json': JSON.stringify({ name: 'mcp__shop__update_app', input: {} }) } });
  const { page } = await openPage(t, s);
  await closeFirstUse(page);
  await page.locator('#chat-text').fill('업데이트해 줘');
  await page.locator('#chat-send').click();
  await page.locator('.chat-ask').getByRole('button', { name: '아니요' }).click();
  await page.locator('.msg.claude', { hasText: '바꾸지 않았다' }).waitFor();
  assert.equal((await s.call('GET', '/api/status')).json.update.phase, null);
  assert.ok(!rel.hits.includes('/zip'));
});

test('옛 판이나 같은 판은 알리지도 바꾸지도 않는다', async (t) => {
  const rel = await releases(t, { version: NOW });
  const s = await install(t, rel);
  assert.equal((await s.call('POST', '/api/update/check')).json.update.offer, false);
  const r = await s.call('POST', '/api/update/start');
  assert.equal(r.status, 409);
  assert.match(r.json.error, /최신 판/);
  rel.version = '0.0.1';
  assert.equal((await s.call('POST', '/api/update/check')).json.update.latest, null);
  assert.equal((await s.call('POST', '/api/update/start')).status, 409);
  assert.ok(!rel.hits.includes('/zip'));
});

test('설치가 프로그램을 옮기는 동안에는 하루 한 번 작업이 서버를 켜지 않는다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-flow-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  fs.mkdirSync(path.join(dir, 'home/data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'home/data/swap.txt'), String(process.pid)); // 이 시험이 그 설치인 셈이다
  const env = { ...process.env, SHOPKIT_PORT: '0', SHOPKIT_HOME: path.join(dir, 'home'), SHOP_DIR: path.join(dir, '매장'), SHOPKIT_NO_BROWSER: '1' };
  const p = spawn(process.execPath, [path.join(APP, 'server.mjs'), '--daily'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (c) => { out += c; });
  const code = await new Promise((r) => p.on('exit', r));
  assert.equal(code, 0);
  assert.match(out, /새 판으로 바꾸는 중이라 건너뜀/);
  assert.ok(!fs.existsSync(path.join(dir, 'home/data/server.json')));
});
