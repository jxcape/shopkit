// 매장 대시보드. 켜기: node server.mjs --open
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { format } from 'node:util';
import path from 'node:path';
import { APP_DIR, VERSION, paths, readJson, scrubEnv, writeFileSafe } from './lib/env.mjs';
import { Say, createServer, stream } from './lib/http.mjs';
import { Updater, giveHandoff, installerRun, readHandoff, swapping } from './lib/update.mjs';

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

/* 1시간마다 도는 예약 작업(windows/daily.js)이 켰는데 대시보드가 이미 켜져 있다. 그쪽에 맡긴다. 판이 달라도 끄지 않는다(사람이 쓰는 중일 수 있다) */
async function askDaily(s) {
  const origin = `http://127.0.0.1:${s.port}`;
  try {
    const r = await fetch(`${origin}/api/auto/daily`, { method: 'POST', headers: { Origin: origin, 'X-Shopkit': '1', Cookie: `shopkit_${s.port}=${s.token}` }, signal: AbortSignal.timeout(10000) });
    console.log(`예약 작업: 켜져 있는 대시보드에 맡김 (${(await r.json().catch(() => ({}))).said ?? r.status})`);
  } catch { console.log('예약 작업: 켜져 있는 대시보드가 대답하지 않음'); }
}

async function main() {
  // --open 아이콘으로 켬, --daily 1시간마다 도는 예약 작업이 켬(브라우저를 열지 않고 때가 됐으면 한 번 가져온 뒤 꺼진다. 이름은 하루 한 번이던 때 그대로),
  // 둘 다 없으면 설치가 켜지는지만 봄
  let wantOpen = process.argv.includes('--open');
  const daily = process.argv.includes('--daily');
  // 새 판으로 바꾸는 중(옛 판은 꺼졌고 새 판은 아직)이면 하루 한 번은 건너뛴다. 새 판이 켜지면 그쪽이 한다
  if (daily && swapping(P.data)) { console.log('예약 작업: 새 판으로 바꾸는 중이라 건너뜀'); return; }
  const old = await running();
  if (daily && old) { await askDaily(old); return; }
  if (old && old.version === VERSION) { if (wantOpen) openPage(old); return; }
  if (old) await askQuit(old); // 새 판을 깔았으면 옛 판을 끄고 새로 켠다

  const { ensureShop, signature } = await import('./lib/shop.mjs');
  const { ClaudeLink } = await import('./lib/claude.mjs');
  const { Cafe24, SITE } = await import('./lib/cafe24.mjs');
  const { ChromeLink } = await import('./lib/chrome.mjs');
  const { Office } = await import('./lib/office.mjs');
  const { Chat, SessionBook } = await import('./lib/chat.mjs');
  const { Onboard, noteForPrompt, readNote } = await import('./lib/onboard.mjs');
  const { Icon } = await import('./lib/icon.mjs');
  const { Sheets } = await import('./lib/sheets.mjs');
  const { AutoFetch } = await import('./lib/auto.mjs');
  const { DailyTask } = await import('./lib/daily.mjs');
  fs.mkdirSync(P.data, { recursive: true });
  keepLog();
  // 새 판으로 바꾸려고 막 꺼진 대시보드가 넘긴 열쇠와 자리. 열려 있던 화면이 그대로 이어진다
  const handoff = readHandoff(P.data);
  ensureShop(P.shop);
  const shop = fs.realpathSync.native(P.shop);
  // 미리 보기(npm run preview, app/preview)에서만 붙는다: 가짜 카페24, 미리 보기 줄, 자료 고르기. 쓰는 사람의 묶음에는 그 폴더가 없다
  const preview = process.env.SHOPKIT_PREVIEW === '1' ? await import('./preview/hook.mjs').then((m) => m.hook({ shop, data: P.data }), () => null) : null;

  // ── 열린 화면들에 알리기
  const live = new Set();
  const tell = (event, data = {}) => { for (const res of live) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  let auto = null; // 저절로 가져오기(아래). 상태가 바뀔 때마다 다음 때를 다시 잡는다
  let chat = null, port = null; // 채팅(아래), 이 서버의 자리
  const tellStatus = () => { const st = status(); if (auto) { auto.changed(); st.auto = auto.view; } tell('status', st); };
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
  const cafe24 = preview?.cafe24({ linkFile: P.linkFile, onChange: mallChanged }) ?? new Cafe24({ dir: P.data, linkFile: P.linkFile, lastMall: () => office.lastMall(), onChange: mallChanged });
  mall = mallNow();
  const icon = new Icon({ root: P.root, data: P.data, onChange: tellStatus });
  // 저절로 가져오기(quiet)는 크롬 탭을 열지 않고 늘 보이지 않는 창으로 읽는다
  const reader = { get mall() { return mallNow(); }, fetchStock: async (o = {}) => (chrome.use && !o.quiet ? await chrome.fetchStock(mallNow() ?? office.lastMall()) : null) ?? cafe24.fetchStock(o) };
  const office = new Office({ shop, cafe24: reader, onChange: () => tellData(), checkFile: path.join(P.data, 'checked.json') });
  // 구글 시트: 채팅이 Claude 계정의 구글 커넥터로 다룬다. 커넥터는 모델 없는 세션에서 정해진 도구만 부르고, 시트 내용은 PC에 두지 않는다
  const sheets = new Sheets({ dir: P.data, onChange: () => tellStatus() });
  /* 채팅 도구가 쓰는 것. 새 시트를 카페24 재고로 만들 때의 표는 대시보드가 만든다 */
  const sheetWork = { findSheet: (a) => sheets.findSheet(a), readSheet: (a) => sheets.readSheet(a), plan: (k, a) => sheets.plan(k, a, { stock: () => office.stockTable() }), apply: (p) => sheets.apply(p) };
  const working = () => cafe24.job ?? chrome.job;
  /* 새 판: 확인과 바꾸기(lib/update.mjs). 바꾸는 것은 설치(windows/install.ps1)가 하고, 다 받은 뒤 하던 일이 끝나면 여기를 끈다 */
  let leaving = null; // 새 판으로 바꾸려고 끄는 중이면 그 판
  const updater = new Updater({
    data: P.data, root: P.root, version: VERSION, run: installerRun({ root: P.root, data: P.data }),
    busy: () => (working() || auto?.run ? 'cafe24' : chat?.turn && !chat.turn.done ? 'chat' : claude.state === 'signing' ? 'claude' : null),
    onChange: () => tellStatus(),
    quit: (to) => { giveHandoff(P.data, { token, port }); leaving = to; quit(); },
  });
  const onboard = new Onboard({ dir: P.data });
  /* 저절로 가져오기. 처음 준비를 끝냈고, 기본 길(보이지 않는 창)이고, 카페24 로그인이 살아 있고, 대시보드가 열려 있을 때만.
     열린 화면이 없으면(설치가 켜지는지만 볼 때, 탭을 닫은 뒤 꺼지기 전 10분) 하지 않는다 */
  auto = new AutoFetch({
    file: path.join(P.data, 'auto.json'),
    why: () => (!onboard.done ? 'first' : updater.holding ? 'update' : chrome.use ? 'chrome' : cafe24.state !== 'in' ? 'out' : !live.size ? 'closed' : null),
    busy: () => Boolean(working()),
    last: () => office.last()?.at ?? null,
    fetch: (keep) => office.fetch({ quiet: true, keep }),
    onChange: () => tellStatus(),
  });
  const dailyTask = new DailyTask({ root: P.root, onChange: () => tellStatus() }); // 예약 작업이 이 PC에 있는지. 간격이 옛것이면 다시 등록한다
  /* 사람이 시킨 가져오기(단추, 채팅). 저절로 가져오는 중이면 그 일에 얹는다 */
  const fetchByHand = () => auto.manual(() => office.fetchStock());
  /* 카페24 연결: 보통 창으로(크롬 길을 골랐으면 평소 크롬의 새 탭으로, 안 되면 보통 창으로). 창을 닫아 연결되면 재고까지 한 번 가져온다 */
  const startConnect = () => {
    if (working()) return;
    background((async () => {
      if (!chrome.use || (await chrome.connect(mallNow() ?? office.lastMall())) === null) await cafe24.connect();
      return office.fetchStock();
    })(), (n) => `카페24에 연결하고 재고를 가져왔어요. 품목 ${n}개예요.`);
  };
  chat = new Chat({
    shop,
    book: new SessionBook(path.join(P.data, 'chat-sessions.json')), // 매장 폴더에서 따로 연 Claude Code 세션은 대화에 넣지 않는다
    firstNote: () => noteForPrompt(readNote(P.data)),
    // 설치 링크가 Claude 앱의 Code를 이 공용 폴더에서 열어, 설치할 때 나눈 대화는 매장 폴더가 아니라 그 폴더의 세션으로 남는다
    installDir: process.env.SHOPKIT_INSTALL_DIR || (process.platform === 'win32' ? 'C:\\Users\\Public' : null),
    work: { fetchStock: () => office.fetchStockForChat(fetchByHand), compareStock: (since) => office.compareForChat(since), planRecord: (a) => office.plan(a), saveRecord: (a) => office.record(a), listGoods: () => office.goodsForChat(), planGoods: (a) => office.planGoods(a), saveGoods: (a) => office.saveGoods(a), sheets: sheetWork,
      update: { check: () => updater.forChat(), plan: () => updater.planForChat(), start: (version) => updater.startForChat(version) } },
    onAuthError: () => claude.check(),
    onTurnEnd: () => { checkFiles(); tellStatus(); },
  });

  function status() {
    const last = office.last();
    onboard.see({ claude: claude.state, cafe24: cafe24Shown(), last });
    const a = auto?.view ?? null;
    return { onboarded: onboard.done, claude: claude.state, cafe24: cafe24Shown(), job: working() && { phase: working().phase, page: working().page, from: working().from, to: working().to, browser: working().browser, via: working().via, notYet: working().notYet === true, quiet: working().quiet === true && !a?.joined }, last, auto: a, daily: dailyTask.state, busy: Boolean(chat.turn && !chat.turn.done), update: updater.view, icon: icon.hint, chrome: chrome.view, sheets: claude.state === 'in' ? sheets.view : { ...sheets.view, state: 'off' } };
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
    tell('bye', leaving ? { update: leaving } : {});
    // 화면이 bye를 받기 전에 끊기면 꺼진 줄 모른다(새 판으로 바꿀 때는 다시 켜질 때까지 기다리게 하는 말이다)
    const said = Promise.all([...live].map((res) => new Promise((r) => res.end(r))));
    updater.cancel(); // 바꾸기 전이면 그만둔다(받던 것은 치운다)
    const s = readJson(P.serverFile);
    if (s && s.pid === process.pid) fs.rmSync(P.serverFile, { force: true });
    auto.stop(); cafe24.cancel(); chrome.cancel(); claude.cancelLogin(); chat.stop(); sheets.close();
    app.server.close();
    for (let i = 0; i < 25 && (working() || (chat.turn && !chat.turn.done)); i++) await sleep(200);
    await Promise.race([said, sleep(1000)]);
    process.exit(0);
  }
  let idleSince = Date.now();
  // 예약 작업이 켰으면 그 일이 끝나는 대로 꺼진다. 그사이 사람이 대시보드를 열면 여느 때처럼 돈다
  let dailyOnly = false;
  setInterval(() => {
    if (dailyOnly && !live.size && !auto.run && !working() && !dailyTask.pending) { // 예약 작업을 다시 등록하는 중이면 끝날 때까지 기다린다
      const v = auto.view;
      console.log(`예약 작업: 끝 (이어진 실패 ${v.fails}${v.lost ? ', 카페24 로그인 풀림' : ''})`);
      return quit();
    }
    if (live.size || working() || claude.state === 'signing' || (chat.turn && !chat.turn.done)) idleSince = Date.now();
    else if (Date.now() - idleSince > IDLE_MS) quit();
  }, Math.min(daily ? 1000 : 5000, IDLE_MS / 2));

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
      if (daily && !wantOpen) { wantOpen = true; dailyOnly = false; icon.start(); } // 예약 작업이 켠 것을 사람이 아이콘으로 열었다
      // 예약 작업이 있는지 본다(간격이 옛것이면 다시 등록한다). 없다고 봤어도 다시 본다: 처음 설치할 때는 대시보드가 켜진 뒤에 설치가 등록한다
      if (dailyTask.state !== 'on') dailyTask.check();
      res.write(`event: status\ndata: ${JSON.stringify(status())}\n\n`);
      res.on('close', () => { live.delete(res); idleSince = Date.now(); auto.changed(); });
      claude.check();
      if (claude.state === 'in' && sheets.state === 'unknown') sheets.check(); // 위쪽에 구글 연결 상태를 보이려고 한 번 본다
      checkFiles();
      if (wantOpen && chrome.use && claude.state === 'in') chrome.check(); // 그사이 크롬 확장을 끄거나 켰을 수 있다
      auto.opened(); // 마지막으로 확인한 지 오래됐으면 창 없이 한 번 가져온다
      updater.tick(); // 새 판을 본 지 오래됐으면 한 번 본다
    },
    'POST /api/quit': () => { setTimeout(quit, 50); return { ok: true }; },

    'POST /api/claude/login': () => { updater.hold(); claude.login(); return status(); },
    'POST /api/claude/cancel': () => { claude.cancelLogin(); return status(); },
    'POST /api/claude/check': async () => { await claude.check(); return status(); },

    'POST /api/cafe24/connect': () => { updater.hold(); if (working()) throw new Say('지금 카페24를 보는 중이에요.', 409); startConnect(); },
    // 저절로 가져오는 중에 누르면 그 일에 얹는다(같은 숫자여도 저장하고, 로그인이 풀렸으면 이어서 로그인 창을 띄운다)
    'POST /api/stock/fetch': () => { updater.hold(); if (working() && !working().quiet) throw new Say('지금 카페24를 보는 중이에요.', 409); background(fetchByHand(), (n) => `재고를 가져왔어요. 품목 ${n}개예요.`); },
    'POST /api/auto': ({ body }) => { auto.turn(body.on === true); return status(); },
    'POST /api/auto/daily': () => ({ said: auto.daily() }), // 예약 작업이 맡긴 것
    'POST /api/cafe24/cancel': () => { cafe24.cancel(); chrome.cancel(); },
    'POST /api/cafe24/front': async () => { await cafe24.front(); },
    'POST /api/cafe24/reopen': () => { cafe24.reopen(); },
    'POST /api/chrome/check': async () => { await chrome.check(); return status(); },
    'POST /api/chrome/store': () => chrome.openStore(),
    'POST /api/chrome/signin': () => chrome.openSignIn(),
    'POST /api/chrome/use': ({ body }) => { updater.hold(); chrome.choose(body.on === true); return status(); },
    'POST /api/cafe24/done': () => { cafe24.loginDone(); },
    'POST /api/cafe24/mall': ({ body }) => { cafe24.answerMall(body.yes); },

    'POST /api/answer': ({ body }) => changed(office.answer(body)),
    'POST /api/records': ({ body }) => changed(office.add(body)),
    'POST /api/records/delete': ({ body }) => changed(office.remove(body)),
    'POST /api/records/restore': ({ body }) => changed(office.restore(body)),
    'POST /api/count': ({ body }) => changed(office.count(body)),

    'POST /api/sheets/check': async () => { if (claude.state === 'in') await sheets.check(); return status(); },
    'POST /api/sheets/connect': ({ body }) => { if (claude.state !== 'in') throw new Say('먼저 Claude에 연결해 주세요. 구글 연결은 Claude 계정에 붙어요.', 409); return sheets.openConnectors(body.which ?? 'sheets'); },
    'POST /api/sheets/later': ({ body }) => { sheets.later(body.on !== false); return status(); },

    // 새 판: 지금 보기(시험과 채팅), 바꾸기, 이 판은 나중에, 끝났다는 말이나 실패를 봄
    'POST /api/update/check': async () => { await updater.check(); return status(); },
    'POST /api/update/start': async ({ body }) => { await updater.start(typeof body.version === 'string' ? body.version : null); return status(); },
    'POST /api/update/later': () => { updater.later(); return status(); },
    'POST /api/update/seen': () => { updater.seen(); return status(); },

    'POST /api/icon/again': () => icon.again(),
    'POST /api/icon/seen': () => { icon.seen(); return status(); },

    // 대화는 한 줄로 이어 보인다. before가 없으면 가장 새 세션, 있으면 그 앞 세션 하나
    'GET /api/chats/feed': async ({ url }) => chat.feed(url.searchParams.get('before') || null, url.searchParams.get('id') || null),
    // 대화 목록(마지막으로 말한 것부터). 화면이 여기서 대화를 고른다
    'GET /api/chats/list': () => chat.list(),
    // 대화 칸 맨 위의 첫 말(모델을 부르지 않는 정해진 글)에 쓸 것. said: 설치할 때 주인이 따로 한 말(쪽지에 있으면)
    'GET /api/chats/welcome': () => ({ onboarded: onboard.done, items: office.last()?.items ?? null, said: readNote(P.data)?.said ?? null }),
    // session: 'new'(새 대화)나 세션 번호를 주면 그 대화로 보낸다. 없거나 다른 값이면 어느 세션에 이을지 서버가 정한다
    'POST /api/chat': ({ body }) => { updater.hold(); const t = chat.send(body.text, { session: body.session === 'new' || (typeof body.session === 'string' && /^[0-9a-f-]{36}$/i.test(body.session)) ? body.session : undefined }); tellStatus(); return { turn: t.id }; },
    'GET /api/chat/now': () => (chat.turn && !chat.turn.done ? { turn: chat.turn.id, text: chat.turn.text } : { turn: null }),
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

  if (preview) Object.assign(routes, preview.routes({ tellData, office }));

  let token = handoff?.token ?? crypto.randomBytes(32).toString('hex');
  const app = createServer({ token, webDir: path.join(APP_DIR, 'web'), version: VERSION, routes, extra: preview?.web });
  // 아이콘을 두 번 눌러 거의 같이 켜졌으면 먼저 켜진 쪽을 연다
  port = await app.listen(handoff?.port ?? PORT, async () => {
    for (let i = 0; i < 10; i++) {
      const s = await running();
      if (s) { if (wantOpen) openPage(s); return true; }
      await sleep(300);
    }
    return false;
  });
  if (port === null) process.exit(0);
  // 넘겨받은 자리를 다른 프로그램이 먼저 잡았으면 그 열쇠는 쓰지 않는다(열려 있던 화면은 옛 자리를 보고 있어 어차피 이어지지 않는다)
  const resumed = Boolean(handoff) && port === handoff.port;
  if (handoff && !resumed) { token = crypto.randomBytes(32).toString('hex'); app.rekey(token); }
  const me = { port, token, pid: process.pid, version: VERSION };
  writeFileSafe(P.serverFile, JSON.stringify(me), 0o600);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, quit);
  if (!daily) claude.check();
  // 예약 작업이 켰으면 그 작업의 간격이 이 판과 다른지 보고 다르면 다시 등록한다(설치 없이 새 판으로 바뀐 PC). 아이콘으로 켠 것은 화면이 이어질 때 본다
  if (daily) dailyTask.check();
  auto.changed();
  console.log(`켜졌습니다: http://127.0.0.1:${port}/`);
  if (daily) { console.log(`예약 작업: ${auto.daily()}`); dailyOnly = true; }
  // 설치가 켜지는지만 볼 때(--open 없음)는 Claude 앱 안이라 만들지 않는다. 새 판으로 바뀌어 켜졌으면 열려 있던 화면이 스스로 다시 이어진다
  if (wantOpen) { if (!resumed) openPage(me); icon.start(); }
  setInterval(() => { if (live.size) updater.tick(); }, 10 * 60 * 1000).unref();
}

main().catch((e) => { console.error('켜지 못했습니다:', e?.stack || e); process.exit(1); });
