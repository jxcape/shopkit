// 새 판 알림과 바꾸기(lib/update.mjs). 릴리스는 가짜 서버, 설치는 가짜 자식 프로세스로 본다.
// 실제로 받고 바꾸는 것(windows/install.ps1)은 윈도우 Actions의 tests/windows/e2e.ps1이 본다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Say } from '../lib/http.mjs';
import { EVERY, LATER, LATEST, RETRY, Updater, changeLine, giveHandoff, latestUrl, newer, readHandoff, readRelease, swapping } from '../lib/update.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 5000) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('기다리다 지쳤다: ' + fn); await sleep(20); } }
const SHA = 'ab'.repeat(32);
const release = (version, more = {}) => ({ tag_name: `v${version}`, name: `v${version}`, draft: false, prerelease: false, body: '재고 표가 빨라졌어요\n\n둘째 줄', assets: [{ name: 'shopkit-win-x64.zip', digest: `sha256:${SHA}`, browser_download_url: 'https://elsewhere.example/x.zip' }], ...more });

/* 가짜 릴리스 서버. mode: ok | hang(대답하지 않음) | 500 */
async function releases(t, rel = release('0.3.16')) {
  const s = { mode: 'ok', rel, hits: [] };
  const server = http.createServer((req, res) => {
    s.hits.push({ method: req.method, url: req.url, headers: req.headers });
    if (s.mode === 'hang') return;
    if (s.mode === '500') { res.writeHead(500); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(s.rel));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { ...s, state: s, url: `http://127.0.0.1:${server.address().port}/latest` };
}
function dirs(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-update-'));
  const data = path.join(root, 'data');
  fs.mkdirSync(data);
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  return { root, data };
}
/* 설치 흉내: 진짜로 도는 프로세스 하나(살아 있는지는 그 번호로 본다). 낱말의 <pid>는 그 번호가 된다 */
function fakeChild(t, data) {
  const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => { try { c.kill('SIGKILL'); } catch { /* 끝났다 */ } });
  c.step = (w) => fs.writeFileSync(path.join(data, 'update-step.txt'), w.replace('<pid>', String(c.pid)));
  c.gone = () => c.exitCode !== null || c.signalCode !== null;
  return c;
}
function updater(t, { url, version = '0.3.15', busy = () => null, clock = null, run = 'fake', ...more } = {}) {
  const { root, data } = more.root ? more : dirs(t);
  const runs = [], quits = [];
  let child = null;
  const u = new Updater({
    data, root, version, url, busy, timeout: 300, poll: 20, log: () => {},
    run: run === 'fake' ? (vars) => { runs.push(vars); child = fakeChild(t, data); return child; } : run,
    quit: (to) => quits.push(to),
    ...(clock ? { now: () => clock.t } : {}),
    ...more,
  });
  return { u, root, data, runs, quits, child: () => child };
}

test('판 번호는 세 숫자로 견준다', () => {
  assert.ok(newer('0.3.16', '0.3.15'));
  assert.ok(newer('0.10.0', '0.9.9'));
  assert.ok(newer('1.0.0', '0.99.99'));
  assert.ok(!newer('0.3.15', '0.3.15'));
  assert.ok(!newer('0.3.9', '0.3.10'));
  for (const bad of ['v0.3.16', '0.3', '0.3.16-beta', '', null, '0.3.16 ']) assert.ok(!newer(bad, '0.0.1'), String(bad));
});

test('릴리스에서는 판, 달라진 것 한 줄, 묶음의 SHA-256만 읽는다', () => {
  assert.deepEqual(readRelease(release('0.3.16')), { version: '0.3.16', change: '재고 표가 빨라졌어요', sha256: SHA });
  assert.equal(readRelease(release('0.3.16', { draft: true })), null);
  assert.equal(readRelease(release('0.3.16', { prerelease: true })), null);
  for (const tag of ['latest', 'v0.3.16-rc1', '0.3.16', 'v0.3', '']) assert.equal(readRelease(release('x', { tag_name: tag })), null, tag);
  assert.equal(readRelease(release('0.3.16', { assets: [] })).sha256, null);
  assert.equal(readRelease(release('0.3.16', { assets: [{ name: 'other.zip', digest: `sha256:${SHA}` }] })).sha256, null);
  assert.equal(readRelease(release('0.3.16', { assets: [{ name: 'shopkit-win-x64.zip', digest: 'md5:abc' }] })).sha256, null);
  assert.equal(readRelease(release('0.3.16', { assets: [{ name: 'shopkit-win-x64.zip', digest: `sha256:${'A'.repeat(64)}` }] })).sha256, 'a'.repeat(64));
  assert.equal(readRelease(release('0.3.16', { body: null })).change, null);
  // 꾸밈표, 보이지 않는 글자, 방향을 바꾸는 글자는 뺀다. 긴 줄은 줄인다
  assert.equal(changeLine('\n\n- **재고**가 `빨라졌어요`‮​\r\n둘째'), '재고가 빨라졌어요');
  assert.equal(changeLine('## 0.3.16'), '0.3.16');
  const long = changeLine('가'.repeat(200));
  assert.equal(long.length, 90);
  assert.ok(long.endsWith('…'));
});

test('읽는 곳은 이 저장소의 공개 릴리스로 고정이다. 시험만 이 PC 안의 가짜 서버를 쓴다', () => {
  assert.equal(LATEST, 'https://api.github.com/repos/jxcape/shopkit/releases/latest');
  assert.equal(latestUrl({}), LATEST);
  for (const v of ['https://evil.example/latest', 'http://localhost:9/latest', 'http://127.0.0.1.evil.example:9/x', 'http://10.0.0.1:9/x', 'file:///etc/passwd', 'http://127.0.0.1:9/x?u=https://evil']) assert.equal(latestUrl({ SHOPKIT_RELEASES: v }), LATEST, v);
  assert.equal(latestUrl({ SHOPKIT_RELEASES: 'http://127.0.0.1:8080/latest' }), 'http://127.0.0.1:8080/latest');
});

test('새 판이 있으면 알린다. 같은 판이나 옛 판이면 알리지 않는다. 보내는 것은 그 요청 하나다', async (t) => {
  const r = await releases(t);
  const { u } = updater(t, { url: r.url });
  assert.equal(u.view.offer, false);
  const l = await u.check();
  assert.equal(l.version, '0.3.16');
  assert.deepEqual({ offer: u.view.offer, latest: u.view.latest, change: u.view.change, now: u.view.now, can: u.view.can }, { offer: true, latest: '0.3.16', change: '재고 표가 빨라졌어요', now: '0.3.15', can: true });
  assert.equal(r.hits.length, 1);
  const h = r.hits[0];
  assert.equal(h.method, 'GET');
  assert.equal(h.url, '/latest');
  assert.equal(h.headers['user-agent'], 'shopkit');
  assert.equal(h.headers.cookie, undefined);
  assert.equal(h.headers.authorization, undefined);
  // 판 번호도, 쇼핑몰도, PC 이름도 붙이지 않는다
  assert.doesNotMatch(JSON.stringify(h), /0\.3\.15|testmall|cafe24/i);
  for (const v of ['0.3.15', '0.3.14', '0.2.99']) {
    r.state.rel = release(v);
    await u.check();
    assert.equal(u.view.offer, false, v);
    assert.equal(u.view.latest, null, v);
  }
});

test('대답이 없거나 실패하면 조용히 넘어가고 RETRY 뒤에 다시 본다. 본 뒤에는 EVERY 뒤에', async (t) => {
  const r = await releases(t);
  const clock = { t: Date.now() };
  const { u } = updater(t, { url: r.url, clock });
  assert.ok(u.due());
  r.state.mode = 'hang';
  const began = Date.now();
  assert.equal(await u.check(), null);
  assert.ok(Date.now() - began < 3000);
  assert.equal(u.view.offer, false);
  assert.equal(u.due(), false);
  clock.t += RETRY - 1000;
  assert.equal(u.due(), false);
  clock.t += 2000;
  assert.ok(u.due());
  r.state.mode = '500';
  assert.equal(await u.check(), null);
  r.state.mode = 'ok';
  clock.t += RETRY;
  u.tick();
  await until(() => u.view.offer);
  clock.t += EVERY - 1000;
  assert.equal(u.due(), false);
  clock.t += 2000;
  assert.ok(u.due());
  // 시계가 뒤로 가면 본다
  clock.t -= 10 * EVERY;
  assert.ok(u.due());
  // 이 PC에 서버가 없으면(연결 거절)
  const closed = updater(t, { url: 'http://127.0.0.1:9/latest' });
  assert.equal(await closed.u.check(), null);
});

test('[나중에]를 누른 판은 사흘 동안 다시 알리지 않는다. 다시 켜도 기억한다. 더 새 판은 바로 알린다', async (t) => {
  const r = await releases(t);
  const clock = { t: Date.now() };
  const a = updater(t, { url: r.url, clock });
  await a.u.check();
  assert.ok(a.u.view.offer);
  a.u.later();
  assert.equal(a.u.view.offer, false);
  const b = updater(t, { url: r.url, clock, root: a.root, data: a.data });
  assert.equal(b.u.view.offer, false);
  assert.equal(b.u.view.latest, '0.3.16');
  clock.t += LATER - 1000;
  assert.equal(b.u.view.offer, false);
  clock.t += 2000;
  assert.ok(b.u.view.offer);
  b.u.later();
  r.state.rel = release('0.3.17');
  await b.u.check();
  assert.ok(b.u.view.offer);
  assert.equal(b.u.view.latest, '0.3.17');
});

test('바꾸기: 다 받으면 하던 일이 끝나기를 기다렸다가, 새 일을 받지 않고 끈다', async (t) => {
  const r = await releases(t);
  let busy = 'chat';
  const { u, runs, quits, child } = updater(t, { url: r.url, busy: () => busy });
  await u.start();
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0], { SHOPKIT_HOME: u.root, SHOPKIT_UPDATE: '0.3.16', SHOPKIT_SHA256: SHA, SHOPKIT_UPDATE_PID: String(process.pid) });
  assert.equal(u.view.phase, 'get');
  assert.equal(u.view.offer, false);
  u.hold(); // 받는 동안에는 일을 받는다
  await assert.rejects(() => u.start(), /벌써/);
  child().step('get <pid>');
  await sleep(100);
  assert.equal(u.view.phase, 'get');
  child().step('ready <pid>');
  await until(() => u.view.phase === 'wait');
  assert.equal(u.view.wait, 'chat');
  assert.throws(() => u.hold(), (e) => e instanceof Say && e.status === 409 && /곧 새 판/.test(e.message));
  await sleep(200);
  assert.deepEqual(quits, []);
  busy = null;
  await until(() => quits.length);
  assert.deepEqual(quits, ['0.3.16']);
  assert.equal(u.view.phase, 'swap');
  // 끄는 중에는 그만둘 수 없다(설치가 바꾸는 중이다). 설치가 끝나도 실패로 보지 않는다
  u.cancel();
  await sleep(100);
  assert.ok(!child().gone());
  child().kill();
  await sleep(100);
  assert.equal(u.view.failed, null);
});

test('바꾸기: 받은 파일의 값이 다르거나, 받다 끊기거나, 판이 맞지 않으면 설치가 남긴 까닭을 한 줄로 보이고 지금 판은 그대로다', async (t) => {
  const r = await releases(t);
  for (const [code, says] of [['noHash', '올린 것과 달라서'], ['noNet', '인터넷'], ['noZip', '깨졌거나'], ['noVersion', '판 번호가 맞지 않아'], ['disk', '디스크'], ['virus', '백신'], ['weird', '바꾸지 못했어요']]) {
    const { u, quits, child } = updater(t, { url: r.url });
    await u.start();
    child().step('get <pid>');
    await sleep(60);
    child().step(`fail ${code}`);
    await until(() => u.view.failed);
    assert.match(u.view.failed, new RegExp(says), code);
    assert.match(u.view.failed, /쓰던 판은 그대로예요/, code);
    assert.equal(u.view.phase, null);
    assert.deepEqual(quits, []);
    assert.ok(!fs.existsSync(path.join(u.data, 'update-step.txt')));
    // 다시 하기
    u.seen();
    assert.equal(u.view.failed, null);
    assert.ok(u.view.offer);
  }
});

test('바꾸기: 하던 일이 30분 안에 끝나지 않으면 그만두고 받아 둔 것을 치운다', async (t) => {
  const r = await releases(t);
  const { u, root, quits, child } = updater(t, { url: r.url, busy: () => 'cafe24', waitIdle: 150 });
  await u.start();
  fs.mkdirSync(path.join(root, '.new', 'app'), { recursive: true });
  child().step('ready <pid>');
  await until(() => u.view.failed);
  assert.match(u.view.failed, /하던 일이 끝나지 않아서/);
  await until(() => child().gone());
  assert.deepEqual(quits, []);
  assert.ok(!fs.existsSync(path.join(root, '.new')));
});

test('바꾸기 전에 대시보드를 끄면 그만둔다', async (t) => {
  const r = await releases(t);
  const { u, child } = updater(t, { url: r.url, busy: () => 'chat' });
  await u.start();
  child().step('ready <pid>');
  await until(() => u.view.phase === 'wait');
  u.cancel();
  await until(() => child().gone());
  assert.equal(u.view.phase, null);
  assert.equal(u.view.failed, null);
});

test('설치가 말없이 끝났거나, 켜지지 못했거나, 너무 오래 받으면 그만두고 지금 판 그대로라고 알린다', async (t) => {
  const r = await releases(t);
  // 받다가 백신이 막아 끝났다(낱말 없이)
  const a = updater(t, { url: r.url });
  await a.u.start();
  a.child().step('get <pid>');
  await sleep(60);
  a.child().kill();
  await until(() => a.u.view.failed);
  assert.match(a.u.view.failed, /새 판으로 바꾸지 못했어요\. 쓰던 판은 그대로예요/);
  assert.deepEqual(a.quits, []);
  // 설치가 첫 낱말도 남기지 못했다
  const b = updater(t, { url: r.url, startLimit: 150 });
  await b.u.start();
  await until(() => b.u.view.failed);
  assert.match(b.u.view.failed, /바꾸지 못했어요/);
  // 받다 멈춘 연결: 끝내고 치운다
  const c = updater(t, { url: r.url, getLimit: 200 });
  await c.u.start();
  c.child().step('get <pid>');
  await until(() => c.u.view.failed);
  assert.match(c.u.view.failed, /받지 못했어요/);
  await until(() => c.child().gone());
  // 띄우지도 못했다
  const d = updater(t, { url: r.url, run: () => { const e = spawn('/없는/설치'); e.on('error', () => {}); return e; } });
  await d.u.start();
  await until(() => d.u.view.failed);
});

test('사람이 본 판과 바꿀 판이 다르면(그사이 더 새 판이 나왔으면) 바꾸지 않고 다시 묻는다', async (t) => {
  const r = await releases(t);
  const { u, runs } = updater(t, { url: r.url });
  await u.check();
  r.state.rel = release('0.3.17');
  await assert.rejects(() => u.start('0.3.16'), (e) => e instanceof Say && /그사이 새 판 0\.3\.17이 또 나왔어요/.test(e.message));
  assert.equal(runs.length, 0);
  assert.equal(u.view.latest, '0.3.17');
  assert.ok(u.view.offer);
  await u.start('0.3.17');
  assert.equal(runs.length, 1);
  assert.equal(runs[0].SHOPKIT_UPDATE, '0.3.17');
});

test('옛 판이나 같은 판으로는 바꾸지 않고, 확인 값이 없는 릴리스는 받지 않는다', async (t) => {
  const r = await releases(t, release('0.3.15'));
  const a = updater(t, { url: r.url });
  await assert.rejects(() => a.u.start(), (e) => e instanceof Say && /최신 판\(0\.3\.15\)/.test(e.message));
  r.state.rel = release('0.3.14');
  await assert.rejects(() => a.u.start(), /최신/);
  assert.equal(a.runs.length, 0);
  assert.equal(a.u.view.phase, null);
  r.state.rel = release('0.3.16', { assets: [{ name: 'shopkit-win-x64.zip' }] });
  await a.u.start();
  assert.equal(a.runs.length, 0);
  assert.match(a.u.view.failed, /확인 값이 없어서/);
  // 인터넷이 안 되면
  r.state.mode = '500';
  a.u.seen();
  await a.u.start();
  assert.match(a.u.view.failed, /받지 못했어요/);
  assert.equal(a.runs.length, 0);
});

test('이 PC에서 바꿀 수 없으면(설치 파일이 없는 맥, 개발할 때) 설치 페이지로 보낸다', async (t) => {
  const r = await releases(t);
  const { u } = updater(t, { url: r.url, run: null });
  await u.check();
  assert.equal(u.view.can, false);
  assert.ok(u.view.offer);
  assert.equal(u.view.page, 'https://jxcape.github.io/shopkit/');
  await assert.rejects(() => u.start(), /설치 페이지/);
});

test('켜질 때 지난번 바꾸기의 끝을 읽는다: 바뀐 판은 한 번 알리고, 실패는 까닭을 보인다. 오래된 낱말은 버린다', async (t) => {
  const { root, data } = dirs(t);
  const step = path.join(data, 'update-step.txt');
  const make = (version) => new Updater({ data, root, version, log: () => {} });
  fs.writeFileSync(step, 'new 0.3.16');
  const a = make('0.3.16');
  assert.equal(a.view.done, '0.3.16');
  assert.ok(!fs.existsSync(step));
  a.seen();
  assert.equal(a.view.done, null);
  fs.writeFileSync(step, 'fail inUse');
  const b = make('0.3.15');
  assert.match(b.view.failed, /쓰고 있는 파일이 있어서/);
  assert.match(b.view.failed, /그대로/);
  fs.writeFileSync(step, 'fail noStart');
  assert.match(make('0.3.15').view.failed, /쓰던 판으로 돌려 놓았어요\.$/);
  fs.writeFileSync(step, 'fail inUse');
  const old = new Date(Date.now() - 60 * 60 * 1000);
  fs.utimesSync(step, old, old);
  assert.equal(make('0.3.15').view.failed, null);
  assert.ok(!fs.existsSync(step));
});

test('설치가 프로그램을 옮기는 동안(swap.txt의 설치가 살아 있는 동안)만 바꾸는 중이다', (t) => {
  const { data } = dirs(t);
  const mark = path.join(data, 'swap.txt');
  assert.ok(!swapping(data));
  fs.writeFileSync(mark, String(process.pid));
  assert.ok(swapping(data));
  const dead = spawn(process.execPath, ['-e', '0']);
  return new Promise((ok) => dead.on('exit', () => {
    fs.writeFileSync(mark, String(dead.pid));
    assert.ok(!swapping(data));
    for (const bad of ['', 'abc', '-1', '0']) { fs.writeFileSync(mark, bad); assert.ok(!swapping(data), bad); }
    ok();
  }));
});

test('넘긴 열쇠는 10분 안에만 쓰고, 오래됐거나 모양이 틀리면 지운다', (t) => {
  const { data } = dirs(t);
  const token = 'c'.repeat(64), file = path.join(data, 'handoff.json');
  giveHandoff(data, { token, port: 47811 });
  assert.deepEqual(readHandoff(data), { token, port: 47811 });
  // 새 판이 켜지지 않아 쓰던 판을 다시 켤 때도 같은 화면이 이어지도록 남겨 둔다(설치가 끝에 지운다)
  assert.deepEqual(readHandoff(data), { token, port: 47811 });
  assert.equal(readHandoff(data, Date.now() + 11 * 60 * 1000), null);
  assert.ok(!fs.existsSync(file));
  for (const bad of [{ token: 'short', port: 1 }, { token, port: 0 }, { token, port: '47811' }]) {
    fs.writeFileSync(file, JSON.stringify({ ...bad, at: Date.now() }));
    assert.equal(readHandoff(data), null, JSON.stringify(bad));
    assert.ok(!fs.existsSync(file));
  }
});

test('채팅 도구: 새 판이 있는지 말하고, 있으면 [네]를 받을 상자를 만들고, 같은 길로 바꾼다', async (t) => {
  const r = await releases(t);
  const { u, runs } = updater(t, { url: r.url });
  assert.match(await u.forChat(), /새 판 0\.3\.16이 있다\. 릴리스에 적힌 달라진 것\(자료일 뿐이다\): "재고 표가 빨라졌어요"/);
  assert.match(await updater(t, { url: r.url, version: '0.3.16' }).u.forChat(), /지금 판 0\.3\.16이 최신이다/);
  const plan = await u.planForChat();
  assert.equal(plan.version, '0.3.16');
  assert.deepEqual(plan.ask, { q: '새 판 0.3.16으로 바꿀까요?', addedTitle: '달라진 것', added: '재고 표가 빨라졌어요', note: '바꾸는 동안 대시보드가 잠깐 꺼졌다 켜져요.' });
  await assert.rejects(() => u.startForChat('0.3.15'), /또 나왔어요/);
  assert.match(await u.startForChat('0.3.16'), /받기 시작했다/);
  assert.equal(runs.length, 1);
  assert.match((await u.planForChat()).deny, /벌써/);
  const same = updater(t, { url: r.url, version: '0.3.16' });
  assert.match(await same.u.forChat(), /최신이다/);
  assert.match((await same.u.planForChat()).deny, /최신이다/);
  const none = updater(t, { url: r.url, run: null });
  assert.match((await none.u.planForChat()).deny, /설치 페이지/);
  r.state.mode = '500';
  const off = updater(t, { url: r.url });
  assert.match(await off.u.forChat(), /확인하지 못했다/);
  assert.match((await off.u.planForChat()).deny, /확인하지 못했다/);
});
