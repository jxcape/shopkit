// 매장 대시보드. 켜기: node server.mjs --open
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { format } from 'node:util';
import path from 'node:path';
import { APP_DIR, VERSION, paths, readJson, scrubEnv, writeFileSafe } from './lib/env.mjs';
import { Say, createServer, stream } from './lib/http.mjs';

scrubEnv();
const P = paths();
const PORT = Number(process.env.SHOPKIT_PORT || 47811); // 시험은 0(빈 자리 아무 데나)을 준다. 켜져 있는 대시보드와 자리를 다투지 않게
// 열린 화면이 하나도 없으면 10분 뒤에 스스로 꺼진다
const IDLE_MS = Number(process.env.SHOPKIT_IDLE_MS) || 10 * 60 * 1000;

/* 창 없이 돌므로 무슨 일이 있었는지 파일에 남긴다. 비밀번호, 쿠키, token은 적지 않는다 */
function keepLog() {
  const file = path.join(P.data, 'log.txt');
  try { if (fs.statSync(file).size > 500000) fs.renameSync(file, `${file}.old`); } catch { /* 아직 없다 */ }
  for (const name of ['log', 'error']) {
    const show = console[name].bind(console);
    console[name] = (...a) => { try { fs.appendFileSync(file, `${new Date().toISOString()} ${format(...a)}\n`); } catch { /* 못 적어도 돈다 */ } show(...a); };
  }
  for (const s of [process.stdout, process.stderr]) s.on('error', () => {});
  process.on('unhandledRejection', (e) => console.error('놓친 오류:', e?.stack || e));
  process.on('uncaughtException', (e) => {
    console.error('놓친 오류:', e?.stack || e);
    if (!['EPIPE', 'ECONNRESET', 'ERR_STREAM_DESTROYED'].includes(e?.code)) process.exit(1);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pageUrl = (s) => `http://127.0.0.1:${s.port}/?token=${s.token}`;
function openPage(s) {
  if (process.env.SHOPKIT_NO_BROWSER) { console.log(`열 주소: http://127.0.0.1:${s.port}/`); return; }
  const [cmd, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', pageUrl(s)]]
    : process.platform === 'darwin' ? ['open', [pageUrl(s)]] : ['xdg-open', [pageUrl(s)]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => console.error('브라우저를 열지 못했습니다'));
  child.unref();
}

/* 켜져 있는 서버가 있으면 그 정보를 준다 */
async function running() {
  const s = readJson(P.serverFile);
  if (!s || !Number.isInteger(s.port) || typeof s.token !== 'string') return null;
  try {
    const r = await fetch(`http://127.0.0.1:${s.port}/api/health`, { signal: AbortSignal.timeout(2000) });
    const h = await r.json();
    return h.ok === true ? { ...s, version: h.version } : null;
  } catch { return null; }
}
async function askQuit(s) {
  const origin = `http://127.0.0.1:${s.port}`;
  try {
    await fetch(`${origin}/api/quit`, { method: 'POST', headers: { Origin: origin, 'X-Shopkit': '1', Cookie: `shopkit_${s.port}=${s.token}` }, signal: AbortSignal.timeout(3000) });
  } catch { /* 이미 꺼졌을 수 있다 */ }
  for (let i = 0; i < 40; i++) { if (!(await running())) return; await sleep(200); }
}

async function main() {
  const wantOpen = process.argv.includes('--open');
  const old = await running();
  if (old && old.version === VERSION) { if (wantOpen) openPage(old); return; }
  if (old) await askQuit(old); // 새 판을 깔았으면 옛 판을 끄고 새로 켠다

  const { ensureShop, signature } = await import('./lib/shop.mjs');
  const { ClaudeLink } = await import('./lib/claude.mjs');
  const { Cafe24, SITE } = await import('./lib/cafe24.mjs');
  const { ChromeLink } = await import('./lib/chrome.mjs');
  const { Office } = await import('./lib/office.mjs');
  const { Chat } = await import('./lib/chat.mjs');
  const { Icon } = await import('./lib/icon.mjs');
  const { Sheets } = await import('./lib/sheets.mjs');
  fs.mkdirSync(P.data, { recursive: true });
  keepLog();
  ensureShop(P.shop);
  const shop = fs.realpathSync.native(P.shop);

  // ── 열린 화면들에 알리기
  const live = new Set();
  const tell = (event, data = {}) => { for (const res of live) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const tellStatus = () => tell('status', status());
  const tellData = () => { sig = signature(shop); tell('data'); tellStatus(); };

  // 크롬 확장 확인은 크롬 길을 고른 사람만, Claude에 연결된 뒤에. 시험처럼 --open 없이 켤 때는 저절로 하지 않는다
  const claude = new ClaudeLink({ onChange: () => { tellStatus(); if (wantOpen && chrome.use && claude.state === 'in' && ['unknown', 'off'].includes(chrome.state)) chrome.check(); } });
  // 기본은 따로 띄우는 보통 창에서 한 번 로그인하고, 그 뒤에는 보이지 않게 읽는다. 크롬 길(평소 크롬의 새 탭)은 사람이 고르고 이어져 있을 때만
  const viaChrome = () => chrome.use && chrome.state === 'ready';
  const mallNow = () => (viaChrome() && chrome.mall) || cafe24.mall;
  let mall = null;
  const mallChanged = () => { if (mallNow() === mall) tellStatus(); else { mall = mallNow(); tellData(); } }; // 쇼핑몰이 바뀌면 화면의 숫자도 바뀐다
  const cafe24Shown = () => (viaChrome() && chrome.mall ? 'in' : cafe24.state);
  let wasReady = false;
  const chromeChanged = () => {
    mallChanged();
    // 고른 크롬 확장이 막 이어졌고 카페24는 아직이면, 카페24 연결과 재고 가져오기까지 저절로 한다
    if (viaChrome() && !wasReady && wantOpen && claude.state === 'in' && cafe24Shown() !== 'in' && !working()) setTimeout(startConnect, 0);
    wasReady = viaChrome();
  };
  const chrome = new ChromeLink({ dir: P.data, site: SITE, onChange: chromeChanged });
  const cafe24 = new Cafe24({ dir: P.data, linkFile: P.linkFile, lastMall: () => office.lastMall(), onChange: mallChanged });
  mall = mallNow();
  const icon = new Icon({ root: P.root, data: P.data, onChange: tellStatus });
  const reader = { get mall() { return mallNow(); }, fetchStock: async () => (chrome.use ? await chrome.fetchStock(mallNow() ?? office.lastMall()) : null) ?? cafe24.fetchStock() };
  const office = new Office({ shop, cafe24: reader, onChange: () => tellData() });
  // 구글 시트: Claude 계정의 구글 커넥터를 모델 없이 부른다. 가져온 사본은 data/sheets에
  const sheets = new Sheets({ dir: P.data, onChange: () => tellStatus(), onData: (d) => tell('sheets', d) });
  /* 시트를 가져오거나 저장하는 일: 곧바로 끝나지 않으면(주소가 틀렸거나 다른 일을 하는 중이 아니면) 바로 대답하고, 끝나면 시트 화면과 알림에 알린다 */
  const sheetJob = async (promise, done) => {
    const quick = await Promise.race([promise, new Promise((r) => setTimeout(() => r(null), 50))]);
    if (quick?.already) return quick;
    promise.then((v) => { tell('sheets', { key: v.key, ...(v.url ? { saved: { url: v.url, title: v.title, count: v.count, other: v.other } } : {}) }); tell('notice', { s: done(v) }); }, (e) => {
      if (!(e instanceof Say)) console.error('시트 오류:', e?.stack || e);
      tell('sheets', {});
      tell('notice', { s: e instanceof Say ? e.message : '잠시 문제가 생겼어요. 다시 해 주세요.', bad: true });
    });
    return { started: true };
  };
  const working = () => cafe24.job ?? chrome.job;
  /* 카페24 연결: 보통 창으로(크롬 길을 골랐으면 평소 크롬의 새 탭으로, 안 되면 보통 창으로). 창을 닫아 연결되면 재고까지 한 번 가져온다 */
  const startConnect = () => {
    if (working()) return;
    background((async () => {
      if (!chrome.use || (await chrome.connect(mallNow() ?? office.lastMall())) === null) await cafe24.connect();
      return office.fetchStock();
    })(), (n) => `카페24에 연결하고 재고를 가져왔어요. 품목 ${n}개예요.`);
  };
  const chat = new Chat({
    shop,
    work: { fetchStock: () => office.fetchStockForChat(), compareStock: (since) => office.compareForChat(since), planRecord: (a) => office.plan(a), saveRecord: (a) => office.record(a), readSheet: (a) => sheets.forChat(a) },
    onAuthError: () => claude.check(),
    onTurnEnd: () => { checkFiles(); tellStatus(); },
  });

  function status() {
    return { claude: claude.state, cafe24: cafe24Shown(), job: working() && { phase: working().phase, page: working().page, from: working().from, to: working().to, browser: working().browser, via: working().via, notYet: working().notYet === true }, last: office.last(), busy: Boolean(chat.turn && !chat.turn.done), icon: icon.hint, chrome: chrome.view, sheets: claude.state === 'in' ? sheets.view : { ...sheets.view, state: 'off' } };
  }
  let sig = signature(shop);
  function checkFiles() { const now = signature(shop); if (now !== sig) { sig = now; tell('data'); tellStatus(); } }
  setInterval(() => { if (live.size) checkFiles(); }, 4000).unref();
  setInterval(() => { for (const res of live) res.write(': .\n\n'); }, 25000).unref();

  // ── 끄기
  let quitting = false;
  async function quit() {
    if (quitting) return;
    quitting = true;
    tell('bye');
    const s = readJson(P.serverFile);
    if (s && s.pid === process.pid) fs.rmSync(P.serverFile, { force: true });
    cafe24.cancel(); chrome.cancel(); claude.cancelLogin(); chat.stop();
    app.server.close();
    for (let i = 0; i < 25 && (working() || (chat.turn && !chat.turn.done)); i++) await sleep(200);
    process.exit(0);
  }
  let idleSince = Date.now();
  setInterval(() => {
    if (live.size || working() || sheets.job || claude.state === 'signing' || (chat.turn && !chat.turn.done)) idleSince = Date.now();
    else if (Date.now() - idleSince > IDLE_MS) quit();
  }, Math.min(5000, IDLE_MS / 2));

  /* 오래 걸리는 일: 바로 대답하고, 끝나면 화면에 알린다 */
  function background(promise, done) {
    promise.then((v) => tell('notice', { s: done(v) }), (e) => {
      if (!(e instanceof Say)) console.error('오류:', e?.stack || e);
      tell('notice', { s: e instanceof Say ? e.message : '잠시 문제가 생겼어요. 다시 해 주세요.', bad: true });
    });
  }
  const changed = (out) => { tellData(); return out; };

  const routes = {
    'GET /api/state': () => office.state(),
    'GET /api/status': () => status(),
    'GET /api/live': ({ req, res }) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      live.add(res);
      res.write(`event: status\ndata: ${JSON.stringify(status())}\n\n`);
      res.on('close', () => { live.delete(res); idleSince = Date.now(); });
      claude.check();
      checkFiles();
      if (wantOpen && chrome.use && claude.state === 'in') chrome.check(); // 그사이 크롬 확장을 끄거나 켰을 수 있다
    },
    'POST /api/quit': () => { setTimeout(quit, 50); return { ok: true }; },

    'POST /api/claude/login': () => { claude.login(); return status(); },
    'POST /api/claude/cancel': () => { claude.cancelLogin(); return status(); },
    'POST /api/claude/check': async () => { await claude.check(); return status(); },

    'POST /api/cafe24/connect': () => { if (working()) throw new Say('지금 카페24를 보는 중이에요.', 409); startConnect(); },
    'POST /api/stock/fetch': () => { if (working()) throw new Say('지금 카페24를 보는 중이에요.', 409); background(office.fetchStock(), (n) => `재고를 가져왔어요. 품목 ${n}개예요.`); },
    'POST /api/cafe24/cancel': () => { cafe24.cancel(); chrome.cancel(); },
    'POST /api/cafe24/front': async () => { await cafe24.front(); },
    'POST /api/cafe24/reopen': () => { cafe24.reopen(); },
    'POST /api/chrome/check': async () => { await chrome.check(); return status(); },
    'POST /api/chrome/store': () => chrome.openStore(),
    'POST /api/chrome/signin': () => chrome.openSignIn(),
    'POST /api/chrome/use': ({ body }) => { chrome.choose(body.on === true); return status(); },
    'POST /api/cafe24/done': () => { cafe24.loginDone(); },
    'POST /api/cafe24/mall': ({ body }) => { cafe24.answerMall(body.yes); },

    'POST /api/answer': ({ body }) => changed(office.answer(body)),
    'POST /api/records': ({ body }) => changed(office.add(body)),
    'POST /api/records/delete': ({ body }) => changed(office.remove(body)),
    'POST /api/records/restore': ({ body }) => changed(office.restore(body)),
    'POST /api/count': ({ body }) => changed(office.count(body)),

    'GET /api/sheets': () => sheets.list(),
    'GET /api/sheets/tab': ({ url }) => sheets.tab(url.searchParams.get('key') ?? '', url.searchParams.get('tab')),
    'POST /api/sheets/check': async () => { if (claude.state === 'in') await sheets.check(); return status(); },
    'POST /api/sheets/connect': () => { if (claude.state !== 'in') throw new Say('먼저 Claude에 연결해 주세요. 구글 연결은 Claude 계정에 붙어요.', 409); return sheets.openConnectors(); },
    'POST /api/sheets/later': ({ body }) => { sheets.later(body.on !== false); return status(); },
    'POST /api/sheets/open': ({ body }) => {
      if (claude.state !== 'in') throw new Say('먼저 Claude에 연결해 주세요.', 409);
      // 이미 연 시트면 바로 고른다
      return sheetJob(sheets.open(String(body.url ?? '')), (v) => `‘${v.title}’ 시트를 가져왔어요.`);
    },
    'POST /api/sheets/reload': ({ body }) => sheetJob(sheets.reload(String(body.key ?? ''), body.keep), (v) => `‘${v.title}’ 시트를 새로 받았어요.${v.dropped ? ` 구글에서 바뀐 줄의 고친 칸 ${v.dropped}개는 뺐어요.` : ''}`),
    'POST /api/sheets/current': ({ body }) => sheets.pick(String(body.key ?? '')),
    'POST /api/sheets/edit': ({ body }) => sheets.edit({ key: String(body.key ?? ''), tab: Number(body.tab), r: Number(body.r), c: Number(body.c), to: body.to ?? null }),
    'POST /api/sheets/revert': ({ body }) => sheets.revert(String(body.key ?? '')),
    'POST /api/sheets/save': ({ body }) => sheetJob(sheets.save(String(body.key ?? '')), (v) => `구글에 새 시트로 저장했어요. 고친 칸 ${v.count}개를 적었어요.`),
    'POST /api/sheets/close': ({ body }) => sheets.close(String(body.key ?? ''), body.force === true),

    'POST /api/icon/again': () => icon.again(),
    'POST /api/icon/seen': () => { icon.seen(); return status(); },

    'GET /api/chats': async () => ({ chats: await chat.list() }),
    'GET /api/chats/one': async ({ url }) => ({ messages: await chat.history(url.searchParams.get('id') ?? '') }),
    'POST /api/chat': ({ body }) => { const t = chat.send(body.text, body.session ?? null); tellStatus(); return { turn: t.id }; },
    'GET /api/chat/now': () => (chat.turn && !chat.turn.done ? { turn: chat.turn.id, session: chat.turn.sessionId, text: chat.turn.text } : { turn: null }),
    'GET /api/chat/turn': async ({ req, res, url }) => {
      if (!chat.turn || chat.turn.id !== url.searchParams.get('id')) throw new Say('끝난 대화예요.', 404);
      const out = stream(res);
      let gone = false;
      res.on('close', () => { gone = true; });
      for await (const e of chat.turn.read(Number(url.searchParams.get('from')) || 0)) { if (gone) return; out.write(e); }
      out.end();
    },
    'POST /api/chat/stop': async () => { await chat.stop(); },
    'POST /api/chat/answer': ({ body }) => { chat.answer(String(body.id), body.yes === true); },
  };

  const token = crypto.randomBytes(32).toString('hex');
  const app = createServer({ token, webDir: path.join(APP_DIR, 'web'), version: VERSION, routes });
  // 아이콘을 두 번 눌러 거의 같이 켜졌으면 먼저 켜진 쪽을 연다
  const port = await app.listen(PORT, async () => {
    for (let i = 0; i < 10; i++) {
      const s = await running();
      if (s) { if (wantOpen) openPage(s); return true; }
      await sleep(300);
    }
    return false;
  });
  if (port === null) process.exit(0);
  const me = { port, token, pid: process.pid, version: VERSION };
  writeFileSafe(P.serverFile, JSON.stringify(me), 0o600);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, quit);
  claude.check();
  console.log(`켜졌습니다: http://127.0.0.1:${port}/`);
  if (wantOpen) { openPage(me); icon.start(); } // 설치가 켜지는지만 볼 때(--open 없음)는 Claude 앱 안이라 만들지 않는다
}

main().catch((e) => { console.error('켜지 못했습니다:', e?.stack || e); process.exit(1); });
