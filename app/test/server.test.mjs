// 서버를 실제로 켜서 본다. Claude는 가짜를 쓴다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readShared, writeShared } from './shared-file.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('기다리다 지쳤다: ' + fn); await sleep(50); } }

function run(dir, extra = {}, args = []) {
  // 늘 쓰는 자리(47811)는 이 PC에 켜 둔 대시보드가 차지하고 있을 수 있다. 그러면 켤 때마다 3초를 기다린다
  const env = { ...process.env, SHOPKIT_PORT: '0', SHOPKIT_HOME: path.join(dir, 'home'), SHOP_DIR: path.join(dir, '매장'), SHOPKIT_NO_BROWSER: '1', SHOPKIT_CLAUDE: path.join(HERE, 'fake-claude.mjs'), FAKE_DIR: dir, ANTHROPIC_API_KEY: 'should-be-removed', CLAUDE_CODE_OAUTH_TOKEN: 'should-be-removed', ...extra };
  delete env.CLAUDE_CONFIG_DIR;
  const p = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs'), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.log = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (c) => { p.log += c; });
  p.done = new Promise((r) => p.on('exit', r));
  return p;
}
/* files: 켜기 전에 FAKE_DIR에 둘 것. 켤 때 한 번 하는 확인(Claude 로그인 같은)이 볼 것은 여기에 둔다. 켠 뒤에 두면 그 확인과 앞뒤를 다툰다 */
async function start(t, extra, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-server-'));
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); }
  const p = run(dir, extra);
  const file = path.join(dir, 'home/data/server.json');
  t.after(async () => { p.kill('SIGKILL'); await p.done; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const info = await until(() => { try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); return s.pid === p.pid && s; } catch { return null; } });
  const origin = `http://127.0.0.1:${info.port}`, cookie = `shopkit_${info.port}=${info.token}`;
  /* 머리글을 마음대로 넣어 부른다 */
  const raw = (method, url, headers = {}, body = null) => new Promise((ok, fail) => {
    const r = http.request({ host: '127.0.0.1', port: info.port, method, path: url, headers: { Host: `127.0.0.1:${info.port}`, ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (c) => { text += c; }).on('end', () => ok({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }));
    });
    r.on('error', fail).end(body);
  });
  const get = (url, h) => raw('GET', url, { Cookie: cookie, ...h });
  const post = (url, body = {}, h) => raw('POST', url, { Cookie: cookie, Origin: origin, 'X-Shopkit': '1', 'Content-Type': 'application/json', ...h }, JSON.stringify(body));
  const chat = async (text, session) => {
    const r = await post('/api/chat', { text, session });
    assert.equal(r.status, 200, r.text);
    const s = await get(`/api/chat/turn?id=${r.json().turn}`);
    return s.text.trim().split('\n').map((l) => JSON.parse(l));
  };
  const status = async () => (await get('/api/status')).json();
  return { dir, p, info, origin, cookie, raw, get, post, chat, status, file, put: (name, text) => fs.writeFileSync(path.join(dir, name), text) };
}

test('token·Host·Origin이 맞아야 열린다', async (t) => {
  const s = await start(t);
  const { port, token } = s.info;
  // token 없이
  for (const url of ['/', '/app.js', '/api/state', '/api/status', '/api/live']) assert.equal((await s.raw('GET', url)).status, 401, url);
  assert.match((await s.raw('GET', '/')).text, /바탕화면/);
  assert.equal((await s.raw('GET', '/', { Cookie: `shopkit_${port}=${'0'.repeat(64)}` })).status, 401);
  assert.equal((await s.raw('GET', '/?token=x')).status, 401);
  // 첫 열기: token을 주면 주소에서 지우고 들여보낸다
  const first = await s.raw('GET', `/?token=${token}`);
  assert.equal(first.status, 303);
  assert.equal(first.headers.location, '/');
  assert.match(first.headers['set-cookie'][0], /HttpOnly; SameSite=Strict$/);
  const page = await s.get('/');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-security-policy'], /default-src 'none'; script-src 'self'/);
  assert.equal(page.headers['access-control-allow-origin'], undefined);
  // 다른 이름으로 들어오면(DNS 되묶기) token이 있어도 막는다
  for (const host of ['evil.example', `localhost:${port}`, `127.0.0.1:${port + 1}`, 'evil.example:' + port]) {
    assert.equal((await s.get('/api/state', { Host: host })).status, 403, host);
    assert.equal((await s.raw('GET', '/api/health', { Host: host })).status, 403, host);
  }
  // 다른 사이트가 부르면 막는다
  for (const h of [{ Origin: 'https://evil.example' }, { Origin: 'null' }, { Origin: `http://127.0.0.1:${port + 1}` }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }]) {
    assert.equal((await s.get('/api/state', h)).status, 403, JSON.stringify(h));
    assert.equal((await s.post('/api/stock/fetch', {}, h)).status, 403, JSON.stringify(h));
  }
  // 바꾸는 요청은 우리 화면이라는 표시까지 있어야 한다
  assert.equal((await s.raw('POST', '/api/quit', { Cookie: s.cookie })).status, 403);
  assert.equal((await s.raw('POST', '/api/quit', { Cookie: s.cookie, Origin: s.origin })).status, 403);
  assert.equal((await s.raw('POST', '/api/quit', { Origin: s.origin, 'X-Shopkit': '1' })).status, 401);
  assert.equal((await s.raw('OPTIONS', '/api/quit', { Origin: 'https://evil.example' })).status, 403);
  // 열려 있는 것은 health 하나
  assert.deepEqual((await s.raw('GET', '/api/health')).json(), { ok: true, version: s.info.version });
  // 화면 폴더 밖의 파일은 주지 않는다
  for (const url of ['/../server.mjs', '/..%2fserver.mjs', '/%2e%2e/package.json', '/lib/env.mjs', '/..%5cserver.mjs', '/%00.js']) assert.ok([400, 404].includes((await s.get(url)).status), url);
  // 없는 기능, 이상한 글
  assert.equal((await s.post('/api/none')).status, 404);
  assert.equal((await s.post('/api/chat', [])).status, 400);
  assert.equal((await s.raw('POST', '/api/chat', { Cookie: s.cookie, Origin: s.origin, 'X-Shopkit': '1' }, '{')).status, 400);
});

test('127.0.0.1 밖에서는 닿지 않는다', async (t) => {
  const s = await start(t);
  const outer = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
  if (!outer) return t.skip('다른 주소가 없음');
  const open = await new Promise((r) => { const c = net.connect({ host: outer, port: s.info.port, timeout: 1500 }, () => r(true)); c.on('error', () => r(false)); c.on('timeout', () => { c.destroy(); r(false); }); });
  assert.equal(open, false);
});

test('두 번 켜면 새로 켜지 않는다', async (t) => {
  const s = await start(t);
  const before = fs.readFileSync(s.file, 'utf8');
  const p = run(s.dir, {}, ['--open']);
  assert.equal(await p.done, 0);
  assert.equal(fs.readFileSync(s.file, 'utf8'), before);
  assert.ok(!p.log.includes(s.info.token)); // token을 화면 기록에 남기지 않는다
  if (process.platform !== 'win32') assert.equal(fs.statSync(s.file).mode & 0o777, 0o600);
});

test('끄기 단추', async (t) => {
  const s = await start(t);
  assert.equal((await s.post('/api/quit')).status, 200);
  assert.equal(await s.p.done, 0);
  assert.ok(!fs.existsSync(s.file));
});

test('열린 화면이 없으면 스스로 꺼진다', async (t) => {
  const s = await start(t, { SHOPKIT_IDLE_MS: '1200' });
  const live = http.get({ host: '127.0.0.1', port: s.info.port, path: '/api/live', headers: { Cookie: s.cookie } }, (res) => res.resume());
  live.on('error', () => {});
  await sleep(2500);
  assert.equal(s.p.exitCode, null); // 화면이 열려 있으면 켜져 있다
  live.destroy();
  assert.equal(await Promise.race([s.p.done, sleep(6000).then(() => 'alive')]), 0);
});

test('Claude 연결: 로그인하면 알아서 바뀐다', async (t) => {
  const s = await start(t);
  await until(async () => (await s.status()).claude === 'out');
  assert.equal((await s.post('/api/claude/login')).json().claude, 'signing');
  await until(async () => (await s.status()).claude === 'in');
  const calls = fs.readFileSync(path.join(s.dir, 'calls.txt'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(calls.some((c) => c.args.join(' ') === 'auth login --claudeai'));
  assert.ok(!calls.some((c) => c.args[1] === 'logout'));
  assert.ok(calls.every((c) => !c.env.includes('ANTHROPIC_API_KEY') && !c.env.includes('CLAUDE_CODE_OAUTH_TOKEN'))); // 다른 열쇠를 넘기지 않는다
  assert.ok(!s.p.log.includes('SECRET'));
  // 구독이 아닌 개발자용 열쇠는 연결된 것으로 치지 않는다
  s.put('login', JSON.stringify({ loggedIn: true, authMethod: 'console' }));
  assert.equal((await s.post('/api/claude/check')).json().claude, 'out');
});

test('채팅: 답을 받고, 안 되는 까닭을 쉬운 말로 알린다', async (t) => {
  const s = await start(t);
  const ok = await s.chat('@/etc/hosts /help 안녕');
  assert.equal(ok.filter((e) => e.t === 'text').map((e) => e.s).join(''), '안녕하세요');
  assert.deepEqual([ok[0].t, ok.at(-1).t], ['session', 'end']);
  const sent = JSON.parse(fs.readFileSync(path.join(s.dir, 'prompts.txt'), 'utf8').trim().split('\n')[0]);
  assert.equal(sent.message.content, '@/etc/hosts /help 안녕');
  assert.equal(sent.client_composed, true); // '@파일'을 따라 들여보내지 않는다
  for (const [mode, kind, words] of [['limit', 'limit', /다 썼어요\. .*(오전|오후).*부터/], ['login', 'login', /다시 연결/], ['offline', 'offline', /인터넷/], ['crash', 'unknown', /다시 보내/]]) {
    s.put('mode', mode);
    const e = (await s.chat('안녕')).find((x) => x.t === 'error');
    assert.equal(e?.kind, kind, mode);
    assert.match(e.s, words);
    assert.doesNotMatch(e.s.replaceAll('Claude', ''), /[A-Za-z]{3,}/); // 영어 오류 글을 보이지 않는다
  }
});

test('채팅: 멈춤, 겹쳐 보내기', async (t) => {
  const s = await start(t);
  s.put('mode', 'slow');
  const { turn } = (await s.post('/api/chat', { text: '안녕' })).json();
  assert.equal((await s.post('/api/chat', { text: '또' })).status, 409);
  assert.equal((await s.get('/api/chat/now')).json().turn, turn);
  const reading = s.get(`/api/chat/turn?id=${turn}`);
  await sleep(500);
  await s.post('/api/chat/stop');
  const events = (await reading).text.trim().split('\n').map((l) => JSON.parse(l).t);
  assert.ok(events.includes('stopped'));
  assert.equal(events.at(-1), 'end');
  assert.ok(!events.includes('error'));
});

test('평소 크롬 탭으로 읽기는 고른 때만: 알려 주지 않는 Claude Code면 쓰지 않고, 고른 것은 남는다', async (t) => {
  const s = await start(t);
  assert.deepEqual((await s.status()).chrome, { state: 'unknown', use: false, had: false, browser: null });
  assert.equal((await s.post('/api/chrome/check')).json().chrome.state, 'off'); // 가짜 Claude Code는 크롬 상태를 모른다
  assert.equal((await s.post('/api/chrome/use', { on: true })).json().chrome.use, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.dir, 'home/data/chrome.json'), 'utf8')).use, true);
  assert.equal((await s.post('/api/chrome/use', { on: false })).json().chrome.use, false);
});

test('크롬과 이어져 있어도 기본은 보통 창의 길이다. 크롬 길을 고르면 새 탭으로 가서 재고까지 가져오고, 되돌리면 다시 쓰지 않는다', async (t) => {
  // 보통 창의 길은 브라우저를 띄우다 그대로 실패하게 둔다. 크롬 길을 탔는지만 본다
  const s = await start(t, { SHOPKIT_BROWSER: path.join(os.tmpdir(), '없는-브라우저.exe') }, {
    login: JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }),
    'chrome.json': JSON.stringify({ dialog: { allowed: true, subscriber: true, wsl: false, installed: true, connected: true }, linked: true, loginAfter: 3, mall: 'testmall' }),
  });
  await until(async () => (await s.status()).claude === 'in');
  const tabs = () => readShared(path.join(s.dir, 'chrome-state.json'))?.tools ?? [];
  const opened = () => tabs().filter((n) => n === 'tabs_context_mcp' || n.startsWith('navigate')).length;
  const st = (await s.post('/api/chrome/check')).json();
  assert.deepEqual([st.chrome.state, st.chrome.use, st.cafe24], ['ready', false, 'none']);
  for (const url of ['/api/cafe24/connect', '/api/stock/fetch']) {
    assert.equal((await s.post(url)).status, 200);
    await until(async () => !(await s.status()).job, 40000);
    assert.equal(opened(), 0, url); // 크롬 탭을 열지 않았다
  }

  assert.equal((await s.post('/api/chrome/use', { on: true })).json().chrome.use, true);
  assert.equal((await s.post('/api/cafe24/connect')).status, 200);
  await until(async () => (await s.status()).job?.phase === 'tab', 20000); // 로그인돼 있지 않아 열린 탭에서 로그인하라고 한다
  await until(async () => { const x = await s.status(); return !x.job && x.cafe24 === 'in' && x.last && x; }, 30000); // 연결되면 재고까지 저절로
  assert.ok(tabs().includes('navigate https://eclogin.cafe24.com/Shop/'), tabs().join());
  assert.ok(!fs.existsSync(path.join(s.dir, 'home/data/cafe24.json'))); // 보통 창의 길은 쓰지 않았다
  assert.ok(tabs().includes('navigate https://testmall.cafe24.com/disp/admin/shop1/product/ManageStockManage'), tabs().join()); // N개씩보기를 바꾸지 않게 첫 쪽은 아무것도 붙이지 않는다
  assert.ok(!tabs().some((x) => /limit=/.test(x)), tabs().join());
  assert.match(fs.readdirSync(path.join(s.dir, '매장/받은파일')).join(), /재고/);
  // Claude 연결, 카페24 로그인, 재고 한 번 가져오기가 모두 됐으니 처음 준비를 끝낸 것으로 적는다
  assert.equal((await s.status()).onboarded, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.dir, 'home/data/onboard.json'), 'utf8')).done, true);
  // 대화 칸 맨 위의 첫 말에 쓸 것. 쪽지가 생기면 주인이 따로 한 말도
  assert.deepEqual((await s.get('/api/chats/welcome')).json(), { onboarded: true, items: 2, said: null });
  fs.writeFileSync(path.join(s.dir, 'home/data/install-note.md'), '## 주인이 한 말\n- 리오더는 3주 걸려\n');
  assert.equal((await s.get('/api/chats/welcome')).json().said, '리오더는 3주 걸려');

  // 되돌리면 위쪽은 보통 창의 길 기준으로 돌아오고, 가져오기도 크롬 탭을 열지 않는다
  const back = (await s.post('/api/chrome/use', { on: false })).json();
  assert.deepEqual([back.chrome.use, back.chrome.had, back.cafe24], [false, true, 'none']);
  const before = opened();
  assert.equal((await s.post('/api/stock/fetch')).status, 200);
  await until(async () => !(await s.status()).job, 40000);
  assert.equal(opened(), before);
});

test('크롬 길을 골라 둔 PC를 켤 때: 확장이 이어지면 아무것도 누르지 않아도 카페24 연결과 재고 가져오기까지 간다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-server-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  fs.mkdirSync(path.join(dir, 'home/data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'home/data/chrome.json'), JSON.stringify({ use: true }));
  fs.writeFileSync(path.join(dir, 'login'), JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }));
  fs.writeFileSync(path.join(dir, 'chrome.json'), JSON.stringify({ dialog: { allowed: true, subscriber: true, wsl: false, installed: true, connected: true }, linked: true, mall: 'testmall' }));
  const p = run(dir, {}, ['--open']); // 아이콘으로 켠 것처럼. 이미 카페24에 로그인된 크롬이다
  t.after(async () => { p.kill('SIGKILL'); await p.done; });
  const file = path.join(dir, 'home/data/server.json');
  await until(() => fs.existsSync(file));
  const info = JSON.parse(fs.readFileSync(file, 'utf8'));
  const status = () => new Promise((ok) => http.get({ host: '127.0.0.1', port: info.port, path: '/api/status', headers: { Host: `127.0.0.1:${info.port}`, Cookie: `shopkit_${info.port}=${info.token}` } }, (res) => { let b = ''; res.on('data', (c) => { b += c; }).on('end', () => ok(JSON.parse(b))); }));
  const done = await until(async () => { const x = await status(); return x.claude === 'in' && x.cafe24 === 'in' && x.last && !x.job && x; }, 40000);
  assert.equal(done.chrome.state, 'ready');
  assert.ok(fs.readdirSync(path.join(dir, '매장/받은파일')).some((n) => n.endsWith('.csv')));
});

test('저절로 가져오기: 대시보드를 열면 창 없이 한 번 해 보고, 안 되면 알림 없이 위쪽에만 남긴다. 끄고 켠 것은 남는다', async (t) => {
  // 카페24 로그인이 살아 있다고 적혀 있지만 브라우저를 띄울 수 없는 PC. 읽기는 실패한다
  const s = await start(t, { SHOPKIT_BROWSER: path.join(os.tmpdir(), '없는-브라우저.exe') }, {
    'home/data/onboard.json': JSON.stringify({ done: true }),
    'home/data/cafe24.json': JSON.stringify({ mall: 'testmall', out: false }),
  });
  // 열린 화면이 없으면 하지 않는다(설치가 켜지는지만 볼 때처럼)
  await sleep(1000);
  assert.deepEqual((await s.status()).auto, { on: true, why: 'closed', running: null, joined: false, fails: 0, next: null, lost: null });
  const events = [];
  let buf = '';
  const live = http.get({ host: '127.0.0.1', port: s.info.port, path: '/api/live', headers: { Cookie: s.cookie } }, (res) => res.setEncoding('utf8').on('data', (c) => {
    const parts = (buf + c).split('\n\n');
    buf = parts.pop();
    for (const part of parts) { const m = /^event: (\w+)\ndata: (.*)$/m.exec(part); if (m) events.push([m[1], JSON.parse(m[2])]); }
  }));
  live.on('error', () => {});
  t.after(() => live.destroy());
  const done = await until(async () => { const x = await s.status(); return x.auto.fails === 1 && !x.job && x; }, 20000);
  assert.ok(events.some(([e, d]) => e === 'status' && d.job?.quiet === true)); // 읽는 동안 화면은 안내를 띄우지 않는다
  assert.ok(!events.some(([e]) => e === 'notice')); // 끝나도 알림 글을 띄우지 않는다
  assert.ok(Math.abs(done.auto.next - Date.now() - 30 * 60 * 1000) < 60 * 1000, String(done.auto.next - Date.now())); // 30분 뒤에 다시
  assert.equal(done.cafe24, 'in');
  assert.deepEqual(fs.readdirSync(path.join(s.dir, '매장/받은파일')), []);
  // 끄면 이 PC에 남는다
  assert.equal((await s.post('/api/auto', { on: false })).json().auto.on, false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.dir, 'home/data/auto.json'), 'utf8')).on, false);
  assert.equal((await s.status()).auto.next, null);
  assert.equal((await s.post('/api/auto', { on: true })).json().auto.on, true);
});

/* 하루 한 번 작업이 켜는 것과 같이(server.mjs --daily). files: 켜기 전에 둘 것 */
async function daily(t, files, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-daily-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); }
  const p = run(dir, { SHOPKIT_BROWSER: path.join(os.tmpdir(), '없는-브라우저.exe'), ...extra }, ['--daily']);
  t.after(async () => { p.kill('SIGKILL'); await p.done; });
  const code = await Promise.race([p.done, sleep(30000).then(() => 'still running')]);
  const saved = (name) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'home/data', name), 'utf8')); } catch { return null; } };
  return { dir, p, code, saved };
}
const READY = { 'home/data/onboard.json': JSON.stringify({ done: true }), 'home/data/cafe24.json': JSON.stringify({ mall: 'testmall', out: false }) };

test('하루 한 번(--daily): 대시보드가 꺼져 있으면 브라우저를 열지 않고 창 없이 한 번 해 보고 스스로 끝난다', async (t) => {
  const d = await daily(t, READY);
  assert.equal(d.code, 0, d.p.log);
  assert.match(d.p.log, /하루 한 번: started/);
  assert.match(d.p.log, /하루 한 번: 끝 \(이어진 실패 1\)/); // 이 PC에는 브라우저가 없어 읽지 못했다
  assert.ok(!d.p.log.includes('열 주소')); // 대시보드 화면을 열지 않았다
  assert.ok(d.saved('auto.json').tried > 0);
  assert.ok(!fs.existsSync(path.join(d.dir, 'home/data/server.json')));
  assert.deepEqual(fs.readdirSync(path.join(d.dir, '매장/받은파일')), []);
});

test('하루 한 번(--daily): 스위치가 꺼져 있거나 카페24 로그인이 풀려 있으면 아무것도 하지 않고 끝난다', async (t) => {
  const off = await daily(t, { ...READY, 'home/data/auto.json': JSON.stringify({ on: false }) });
  assert.equal(off.code, 0, off.p.log);
  assert.match(off.p.log, /하루 한 번: off/);
  assert.equal(off.saved('auto.json').tried, undefined);
  const out = await daily(t, { ...READY, 'home/data/cafe24.json': JSON.stringify({ mall: 'testmall', out: true }) });
  assert.equal(out.code, 0, out.p.log);
  assert.match(out.p.log, /하루 한 번: out/);
  assert.equal(out.saved('auto.json')?.tried, undefined);
});

test('하루 한 번(--daily): 대시보드가 켜져 있으면 그쪽에 맡기고 바로 끝난다. 켜져 있는 대시보드는 그대로다', async (t) => {
  const s = await start(t, { SHOPKIT_BROWSER: path.join(os.tmpdir(), '없는-브라우저.exe') }, READY);
  const before = fs.readFileSync(s.file, 'utf8');
  const p = run(s.dir, {}, ['--daily']);
  const code = await Promise.race([p.done, sleep(15000).then(() => 'still running')]);
  assert.equal(code, 0, p.log);
  assert.match(p.log, /켜져 있는 대시보드에 맡김 \(started\)/);
  const done = await until(async () => { const x = await s.status(); return x.auto.fails === 1 && !x.job && x; }, 20000); // 켜져 있는 쪽이 해 봤다
  assert.equal(done.auto.lost, null);
  assert.equal(fs.readFileSync(s.file, 'utf8'), before);
  assert.equal(s.p.exitCode, null);
  // 오늘 이미 해 봤으니 또 맡겨도 하지 않는다(30분 안)
  const again = run(s.dir, {}, ['--daily']);
  assert.equal(await again.done, 0);
  assert.match(again.log, /맡김 \((gap|today)\)/);
});

test('Claude Code가 없을 때', async (t) => {
  const s = await start(t, { SHOPKIT_CLAUDE: '/없는/claude' });
  await until(async () => (await s.status()).claude === 'missing');
  assert.equal((await s.chat('안녕')).find((e) => e.t === 'error').kind, 'missing');
});

const H = '몰아이디,품목코드,상품코드,상품명,품목명,재고관리사용,수량체크기준,재고수량,안전재고,총누적판매량\n';
const stock = (s, name, rows) => fs.writeFileSync(path.join(s.dir, '매장/받은파일', name), '\ufeff' + H + rows);
const book = (s) => fs.readFileSync(path.join(s.dir, '매장/장부/기록.csv'), 'utf8');

test('예시 → 시작점 → 견주기 → 카드 → 장부', async (t) => {
  const s = await start(t);
  const state = async () => (await s.get('/api/state')).json();
  assert.equal((await state()).example, true);
  assert.ok((await s.post('/api/answer', {})).json().error);
  stock(s, '2026-03-02_재고.csv', 'mall,P1A,P1,코트,검정/M,사용함,결제기준,10,0,40\n');
  const one = await state();
  assert.deepEqual([one.example, one.start, one.cards], [false, '2026-03-02', []]);
  stock(s, '2026-03-09_재고.csv', 'mall,P1A,P1,코트,검정/M (새 이름),사용함,결제기준,38,0,42\n');
  const [card] = (await state()).cards;
  assert.deepEqual([card.code, card.label, card.qty], ['P1A', '코트 검정 M (새 이름)', 30]);
  assert.equal((await s.post('/api/answer', { ...card, kind: '폐기' })).status, 400);
  assert.equal((await s.post('/api/answer', { ...card, kind: '지인 판매' })).status, 400); // 늘었는데 줄이는 종류
  const { added } = (await s.post('/api/answer', { ...card, kind: '리오더' })).json();
  assert.deepEqual([added.수량, added.품목코드, added.몰아이디], ['30', 'P1A', 'mall']);
  assert.deepEqual((await state()).cards, []);
  assert.equal((await s.post('/api/answer', { ...card, kind: '리오더' })).status, 409); // 두 번 적지 않는다
  assert.equal((await s.post('/api/records/delete', { row: added })).status, 200);
  assert.equal((await state()).cards.length, 1);
  assert.equal((await s.post('/api/records/restore', { row: added })).status, 200);
  assert.deepEqual((await state()).cards, []);
  assert.equal((await s.post('/api/records', { code: 'P1A', kind: '지인 판매', qty: 1, date: '2026-03-10', memo: '' })).status, 200);
  for (const bad of [{ qty: 0 }, { qty: -1 }, { qty: '1' }, { kind: '판매' }, { code: 'P9' }, { date: '어제' }]) assert.equal((await s.post('/api/records', { code: 'P1A', kind: '씨딩', qty: 1, date: '2026-03-10', ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await s.post('/api/count', { code: 'P1A', qty: 37, date: '2026-03-10' })).status, 200);
  assert.equal((await state()).options[0].counted, 37);
  // 어느 쇼핑몰의 어떤 품목인지 모르는 파일은 빼고, 있다는 것을 알린다
  fs.writeFileSync(path.join(s.dir, '매장/받은파일/2026-03-16_재고.csv'), '상품코드,상품명,품목명,재고관리사용,수량체크기준,재고수량,안전재고,총누적판매량\nP1,코트,검정/M,사용함,결제기준,1,0,99\n');
  fs.writeFileSync(path.join(s.dir, '매장/받은파일/내가 받은 것.csv'), '다른 파일');
  const last = await state();
  assert.deepEqual([last.uncounted, last.last.date, last.options.length], [['2026-03-16_재고', '내가 받은 것'], '2026-03-09', 1]);
});

test('쇼핑몰을 바꾸면 그 쇼핑몰의 파일과 장부만 셈한다', async (t) => {
  const s = await start(t);
  stock(s, '2026-03-02_재고.csv', 'old,P1A,P1,코트,M,사용함,결제기준,10,0,40\n');
  stock(s, '2026-03-09_재고.csv', 'old,P1A,P1,코트,M,사용함,결제기준,8,0,42\n');
  assert.equal((await s.post('/api/records', { code: 'P1A', kind: '씨딩', qty: 1, date: '2026-03-10' })).status, 200);
  stock(s, '2026-03-16_재고.csv', 'new,P1A,P1,원피스,FREE,사용함,결제기준,300,0,700\n');
  // 연결한 적이 없으면 가장 최근 파일의 쇼핑몰
  const now = (await s.get('/api/state')).json();
  assert.deepEqual([now.options.map((o) => o.item), now.cards, now.lastSold, now.start], [['원피스'], [], null, '2026-03-16']);
  assert.deepEqual(now.records.filter((r) => r.src === 'book'), []);
});

/* 채팅에서 Claude가 도구를 쓰려 할 때. 화면에 뜬 물음에 yes로 답하고, 물음과 도구의 결과를 돌려준다 */
async function useTool(s, yes, tool) {
  s.put('mode', 'tool');
  s.put('tool.json', JSON.stringify(tool));
  const { turn } = (await s.post('/api/chat', { text: '해 줘' })).json();
  const events = [];
  await new Promise((ok, fail) => http.get({ host: '127.0.0.1', port: s.info.port, path: `/api/chat/turn?id=${turn}`, headers: { Cookie: s.cookie } }, (res) => {
    let buf = '';
    res.setEncoding('utf8').on('data', (c) => {
      const lines = (buf + c).split('\n');
      buf = lines.pop();
      for (const l of lines) { const e = JSON.parse(l); events.push(e); if (e.t === 'ask') s.post('/api/chat/answer', { id: e.id, yes }).catch(fail); }
    }).on('end', ok);
  }).on('error', fail));
  return { ask: events.find((e) => e.t === 'ask'), out: events.filter((e) => e.t === 'text').map((e) => e.s).join('') };
}

test('채팅: 장부에 적기. 칸의 순서가 달라도 [네]를 누른 대로 적힌다', async (t) => {
  const s = await start(t);
  stock(s, '2026-03-02_재고.csv', 'mall,P1A,P1,코트,검정/M,사용함,결제기준,10,0,40\n');
  const input = { item_code: 'P1A', kind: '리오더', quantity: 30 };
  const name = 'mcp__shop__write_record';
  const yes = await useTool(s, true, { name, input, call: { quantity: 30, kind: '리오더', item_code: 'P1A' } });
  assert.equal(yes.ask.q, '코트 검정 M 30장, 리오더로 적을까요?');
  assert.match(yes.out, /리오더로 적었다/);
  assert.match(book(s), /P1,코트,검정\/M,리오더,30,,P1A,mall/);
  // 물어본 것과 다른 것을 적으려 하면 막는다
  const sly = await useTool(s, true, { name, input, call: { ...input, quantity: 300 } });
  assert.match(sly.out, /확인하지 않았다/);
  assert.match((await useTool(s, false, { name, input })).out, /아니요/);
  assert.match((await useTool(s, true, { name, input: { ...input, item_code: 'P9' } })).out, /재고에 없어요/);
  assert.equal(book(s).trim().split('\r\n').length, 2);
});

test('채팅: 판매가·원가·분류. 받은 상품 목록과 함께 보여 주고, [네]를 누른 대로 상품정보에 적으면 화면 자료에 들어간다', async (t) => {
  const s = await start(t);
  stock(s, '2026-03-02_재고.csv', 'mall,P1A,P1,울 코트,검정/M,사용함,결제기준,10,0,40\nmall,P2A,P2,비니,검정,사용함,결제기준,5,0,7\n');
  fs.writeFileSync(path.join(s.dir, '매장/받은파일/2026-03-02_상품.csv'), '\ufeff몰아이디,상품코드,상품명,판매가,공급가,분류\r\nmall,P1,울 코트,189000,74000,아우터\r\nmall,P2,비니,32000,32000,\r\n');
  const list = await useTool(s, true, { name: 'mcp__shop__list_goods', input: {} });
  assert.equal(list.ask, undefined, '읽기는 묻지 않는다');
  const shown = JSON.parse(JSON.parse(list.out).content[0].text);
  assert.deepEqual([shown.원가모름, shown.상품.map((x) => [x.상품, x.판매가, x.원가, x.분류, x.원가출처 ?? ''])], [1, [['울 코트', 189000, 74000, '아우터', '카페24'], ['비니', 32000, '모름', '없음', '']]]);
  const name = 'mcp__shop__write_goods';
  const input = { items: [{ product: '비니', cost: 9000, category: '잡화' }] };
  const yes = await useTool(s, true, { name, input, call: { items: [{ category: '잡화', cost: 9000, product: '비니' }] } });
  assert.deepEqual([yes.ask.q, yes.ask.added, yes.ask.addedTitle], ['상품 1개의 원가·분류를 이렇게 적을까요?', '비니: 원가 9,000원, 분류 잡화', '적을 것']);
  assert.match(yes.out, /적었다/);
  assert.match(fs.readFileSync(path.join(s.dir, '매장/장부/상품정보.csv'), 'utf8'), /,P2,비니,,9000,잡화,mall/);
  const st = (await s.get('/api/state')).json();
  assert.deepEqual(st.options.map((o) => [o.item, o.price, o.cost, o.category]), [['울 코트', 189000, 74000, '아우터'], ['비니', 32000, 9000, '잡화']]);
  // 물어본 것과 다른 값을 적으려 하면 막는다. [아니요]면 적지 않는다
  assert.match((await useTool(s, true, { name, input, call: { items: [{ product: '비니', cost: 1 }] } })).out, /확인하지 않았다/);
  assert.match((await useTool(s, false, { name, input })).out, /아니요/);
  assert.match((await useTool(s, true, { name, input: { items: [{ product: '셔츠', cost: 1 }] } })).out, /지금 재고에 없다/);
  assert.equal(fs.readFileSync(path.join(s.dir, '매장/장부/상품정보.csv'), 'utf8').trim().split('\r\n').length, 2);
  // 장부 파일은 파일 도구로 고치지 못한다
  const w = await useTool(s, true, { name: 'Write', input: { file_path: path.join(s.dir, '매장/장부/상품정보.csv'), content: 'x' } });
  assert.match(w.out, /write_goods/);
});

test('채팅: 있던 글을 바꾸려 하면 없어지는 글을 보여 주고, [네]를 눌러야 복사본을 두고 고친다', async (t) => {
  const s = await start(t);
  const file = path.join(s.dir, '매장/거래처.csv'), old = path.join(s.dir, '매장/장부/지난판');
  fs.writeFileSync(file, '가나,1\n다라,2\n');
  const tool = { name: 'Write', input: { file_path: file, content: '새 글\n' } };
  const no = await useTool(s, false, tool);
  assert.deepEqual([no.ask.q, no.ask.removed, no.ask.added], ['‘거래처’에 있던 글을 바꿀까요?', '가나,1\n다라,2', '새 글']);
  assert.match(no.out, /"behavior":"deny"/);
  assert.deepEqual(fs.readdirSync(old), []);
  const yes = await useTool(s, true, tool);
  assert.match(yes.out, /"behavior":"allow"/);
  assert.equal(fs.readFileSync(path.join(old, fs.readdirSync(old)[0]), 'utf8'), '가나,1\n다라,2\n');
  // 막힌 자리는 묻지도 않는다
  for (const f of ['장부./기록.csv', '장부/기록.csv', '../밖.md']) { const r = await useTool(s, true, { name: 'Write', input: { file_path: f, content: 'x' } }); assert.equal(r.ask, undefined, f); assert.match(r.out, /"deny"/, f); }
});

test('채팅: 구글 시트 칸 고치기. 상자는 서버가 읽은 값으로, [네]면 그 칸만 적고 [아니요]면 아무것도 적지 않는다', async (t) => {
  const { FakeGoogle, cur, newId, orderBook, urlFor } = await import('./fake-google.mjs');
  const s = await start(t);
  const id = newId();
  writeShared(path.join(s.dir, 'google.json'), { sheets: 'connected', drive: 'connected', files: { [id]: orderBook(10, 'shopkit 시험 주문표') } });
  const g = () => readShared(path.join(s.dir, 'google.json'));
  const name = 'mcp__shop__change_sheet';
  const input = { sheet: urlFor(id), tab: '주문', cells: [{ cell: 'F3', value: 99000 }] };
  const no = await useTool(s, false, { name, input });
  assert.equal(no.ask.q, '‘shopkit 시험 주문표’의 ‘주문’ 탭에서 칸 1개를 바꿀까요?');
  assert.equal(no.ask.added, 'F3 (T-1002 · 금액): ₩30,000 → ₩99,000');
  assert.equal(no.ask.addedTitle, '바뀌는 칸 (지금 → 새 값)');
  assert.match(no.out, /아니요/);
  assert.deepEqual(g().files[id].tabs[0].rows[2][5], cur(30000));
  const yes = await useTool(s, true, { name, input });
  assert.match(yes.out, /적고 다시 읽어 확인했다/);
  assert.deepEqual(g().files[id].tabs[0].rows[2][5], cur(99000));
  // 물어본 것과 다른 칸을 적으려 하면 막는다
  const sly = await useTool(s, true, { name, input, call: { ...input, cells: [{ cell: 'F4', value: 1 }] } });
  assert.match(sly.out, /확인하지 않았다/);
  assert.deepEqual(g().files[id].tabs[0].rows[3][5], cur(54000));
  // 모델이 커넥터 도구를 바로 부르려 하면 묻지도 않고 막는다
  for (const bad of ['mcp__claude_ai_Google_Drive__trash_file', 'mcp__claude_ai_Google_Sheets__batch_clear_values', 'mcp__claude_ai_Google_Drive__search_files']) {
    const r = await useTool(s, true, { name: bad, input: { fileId: id } });
    assert.equal(r.ask, undefined, bad);
    assert.match(r.out, /"deny"/, bad);
  }
  assert.ok(g().calls.every((c) => ['get_spreadsheet', 'get_values', 'update_spreadsheet'].includes(c)), g().calls.join());
  assert.ok(FakeGoogle);
});

test('채팅: 구글이 안 이어져 있으면 상자를 띄우지 않고 어디서 켜는지 알려 준다', async (t) => {
  const s = await start(t);
  writeShared(path.join(s.dir, 'google.json'), { sheets: null, drive: null, files: {} });
  const r = await useTool(s, true, { name: 'mcp__shop__change_sheet', input: { sheet: 'https://docs.google.com/spreadsheets/d/aaaaaaaaaaaaaaaaaaaaaaaa/edit', cells: [{ cell: 'A2', value: 1 }] } });
  assert.equal(r.ask, undefined);
  assert.match(r.out, /구글 시트가 이어져 있지 않다.*Google Sheets를 켜야/);
  const find = await useTool(s, true, { name: 'mcp__shop__find_sheet', input: { name: '재고' } });
  assert.match(find.out, /\[Claude에서 구글 시트 켜기\]/);
});

test('채팅: 매장 폴더에 든 설정 파일을 쓰지 않는다', async (t) => {
  const s = await start(t);
  await s.chat('안녕');
  const { args } = fs.readFileSync(path.join(s.dir, 'calls.txt'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((c) => c.args[0] !== 'auth');
  const value = (flag) => { const i = args.findIndex((a) => a === flag || a.startsWith(flag + '=')); return i < 0 ? undefined : args[i].includes('=') ? args[i].slice(flag.length + 1) : args[i + 1]; };
  assert.equal(value('--setting-sources'), '');
  assert.equal(JSON.parse(value('--settings')).cleanupPeriodDays, 3650);
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(!fs.existsSync(path.join(s.dir, '매장/.claude')));
});

test('아이콘을 두 번 눌러 거의 같이 켜져도 하나만 남는다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-twice-'));
  // 늘 쓰는 자리 대신 지금 비어 있는 자리 하나를 둘이 함께 쓰게 한다
  const free = await new Promise((ok) => { const x = net.createServer().listen(0, '127.0.0.1', () => { const { port } = x.address(); x.close(() => ok(port)); }); });
  const two = [run(dir, { SHOPKIT_PORT: String(free) }), run(dir, { SHOPKIT_PORT: String(free) })];
  t.after(async () => { for (const p of two) { p.kill('SIGKILL'); await p.done; } fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const s = await until(() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'home/data/server.json'), 'utf8')); } catch { return null; } });
  assert.equal(s.port, free);
  await until(() => two.filter((p) => p.exitCode === null).length === 1);
  assert.equal(two.find((p) => p.exitCode !== null).exitCode, 0);
});
