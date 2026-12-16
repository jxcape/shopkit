// 새 판 알림과 바꾸기.
// - 확인: 이 저장소의 공개 릴리스 하나(LATEST)만 읽는다. 대시보드를 열 때 마지막 확인에서 EVERY가 지났으면 한 번, 켜 둔 동안 EVERY마다.
//   보내는 것은 그 요청 하나다(쇼핑몰, 계정, PC 정보를 붙이지 않는다). 안 되면 조용히 넘어가고 RETRY 뒤에 다시 본다.
// - 바꾸기: 사람이 [지금 업데이트]를 누르거나 채팅에서 [네]를 했을 때만 한다. 받고, 확인하고, 바꾸고, 다시 켜는 것은
//   설치와 같은 windows/install.ps1이 한다(SHOPKIT_UPDATE). 여기서는 그 일을 띄우고, 다 받아 확인했다는 말(ready)을 들으면
//   하던 일(재고 가져오기, 카페24·Claude 로그인, 채팅 답)이 끝나기를 기다려 대시보드를 끈다. 그러면 설치가 바꾸고 다시 켠다.
// - 설치가 남기는 한 낱말(data/update-step.txt): get <설치의 프로세스 번호> 받는 중, ready <번호> 다 받아 확인함(대시보드가 꺼지기를 기다림),
//   swap 바꾸는 중, new <판> 바꾼 판을 켬, fail <까닭> 못 바꿈(쓰던 판으로 돌려 두고 다시 켰다). 다시 켜진 대시보드가 읽고 지운다.
//   설치는 창 없이 따로 돌므로(windows/update.js) 살아 있는지는 그 번호로 본다.
// - 프로그램을 옮기는 동안 설치는 data/swap.txt에 자기 번호를 둔다. 그동안 아이콘(start.js)은 기다리고 하루 한 번은 건너뛴다.
//   그 설치가 없는데 swap.txt가 남았으면(PC가 꺼졌다) start.js와 install.ps1이 .old의 것으로 모두 되돌린다.
// - 다시 켜진 대시보드가 같은 화면을 이어 받도록 열쇠(token)와 자리(port)를 data/handoff.json으로 넘긴다.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeFileSafe } from './env.mjs';
import { Say } from './http.mjs';
import { josa, ro } from './korean.mjs';

export const REPO = 'jxcape/shopkit';
export const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
export const ASSET = 'shopkit-win-x64.zip';
export const INSTALL_PAGE = 'https://jxcape.github.io/shopkit/';
const MIN = 60 * 1000, HOUR = 60 * MIN;
export const EVERY = 6 * HOUR;        // 새 판을 이만큼마다 본다. 새 판이 올라온 그날 안에 알고, 요청은 하루 네 번까지
export const RETRY = HOUR;            // 보지 못했으면(인터넷 등) 이만큼 뒤에
export const LATER = 3 * 24 * HOUR;   // [나중에]를 누른 판은 이만큼 다시 알리지 않는다. 더 새 판은 바로 알린다
export const WAIT_IDLE = 30 * MIN;    // 다 받은 뒤 하던 일이 끝나기를 이만큼까지 기다린다
export const START_LIMIT = MIN;       // 설치가 첫 낱말을 이만큼 안에 남기지 않으면 켜지지 못한 것이다
export const GET_LIMIT = 20 * MIN;    // 받고 확인하는 데 이보다 오래 걸리면 그만둔다(받다 멈춘 연결)
const FRESH = 10 * MIN;               // 설치가 남긴 낱말과 넘긴 열쇠를 믿는 동안
const TIMEOUT = 15 * 1000;
const MAX_BODY = 1024 * 1024;

/* 시험만 가짜 릴리스 서버를 쓴다. 이 PC 안(127.0.0.1)이 아니면 받지 않는다 */
export function latestUrl(env = process.env) {
  const v = env.SHOPKIT_RELEASES;
  return typeof v === 'string' && /^http:\/\/127\.0\.0\.1:\d{1,5}\/[\w./-]*$/.test(v) ? v : LATEST;
}

const VER = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/;
/* a가 b보다 새 판인가. 판 번호 모양이 아니면 아니다 */
export function newer(a, b) {
  const x = VER.exec(String(a ?? '')), y = VER.exec(String(b ?? ''));
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i++) { const d = Number(x[i]) - Number(y[i]); if (d) return d > 0; }
  return false;
}

/* 릴리스 설명의 첫 줄(달라진 것 한 줄, docs/changes.md). 꾸밈표와 보이지 않는 글자를 빼고 짧게 */
export function changeLine(body) {
  const clean = (s) => s.replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/^\s*(?:[-*+>#]+\s*)+/, '').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();
  const line = String(body ?? '').split(/\r?\n/).map(clean).find(Boolean);
  if (!line) return null;
  return line.length > 90 ? `${line.slice(0, 89)}…` : line;
}

/* GitHub의 releases/latest 대답에서 쓸 것만. 판(태그 v1.2.3), 달라진 것 한 줄, 묶음의 SHA-256(GitHub가 올린 파일마다 두는 값) */
export function readRelease(r) {
  if (!r || typeof r !== 'object' || r.draft || r.prerelease) return null;
  const tag = String(r.tag_name ?? '');
  if (!/^v\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(tag)) return null;
  const asset = Array.isArray(r.assets) ? r.assets.find((a) => a?.name === ASSET) : null;
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(String(asset?.digest ?? ''));
  return { version: tag.slice(1), change: changeLine(r.body), sha256: digest ? digest[1].toLowerCase() : null };
}

async function readCapped(res) {
  const reader = res.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY) { await reader.cancel(); throw new Error('대답이 너무 큼'); }
    parts.push(value);
  }
  return Buffer.concat(parts).toString('utf8');
}

/* 설치(windows/install.ps1)가 남긴 낱말 */
export function readStep(data, now = Date.now()) {
  const file = path.join(data, 'update-step.txt');
  try {
    const at = fs.statSync(file).mtimeMs;
    const [word = '', arg = null] = fs.readFileSync(file, 'utf8').trim().split(/\s+/);
    return { word, arg, at, fresh: now - at < FRESH && at - now < FRESH };
  } catch { return null; }
}
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/* 설치가 프로그램을 옮기는 중이다(data/swap.txt의 설치가 살아 있다). 하루 한 번 작업은 이때 건너뛴다 */
export function swapping(data) {
  try {
    const pid = Number(fs.readFileSync(path.join(data, 'swap.txt'), 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 && alive(pid);
  } catch { return false; }
}

/* 끄기 전의 대시보드가 넘긴 열쇠와 자리. 10분 안의 것만 쓰고, 오래됐거나 모양이 틀리면 지운다.
   읽고 바로 지우지 않는 것은 새 판이 켜지지 않아 설치가 쓰던 판을 다시 켤 때도 같은 화면이 이어지게 하려는 것이다(설치가 끝에 지운다) */
export function readHandoff(data, now = Date.now()) {
  const file = path.join(data, 'handoff.json');
  const h = readJson(file);
  if (!h) return null;
  if (typeof h.token === 'string' && /^[0-9a-f]{64}$/.test(h.token) && Number.isInteger(h.port) && h.port >= 1 && h.port <= 65535 && Math.abs(now - h.at) < FRESH) return { token: h.token, port: h.port };
  try { fs.rmSync(file, { force: true }); } catch { /* 다음에 */ }
  return null;
}
export function giveHandoff(data, { token, port }, now = Date.now()) {
  writeFileSafe(path.join(data, 'handoff.json'), JSON.stringify({ token, port, at: now }), 0o600);
}

/* 못 바꾼 까닭(설치가 남긴 낱말)마다 화면에 보일 한 문장 */
const FAIL = {
  noNet: '새 판을 받지 못했어요. 인터넷 연결을 확인해 주세요.',
  noFile: '새 판 파일을 찾지 못했어요.',
  noDigest: '새 판의 확인 값이 없어서 바꾸지 않았어요.',
  noHash: '받은 파일이 올린 것과 달라서 바꾸지 않았어요.',
  noZip: '받은 파일이 깨졌거나 이 PC가 막았어요.',
  noVersion: '받은 파일의 판 번호가 맞지 않아서 바꾸지 않았어요.',
  inUse: '쓰고 있는 파일이 있어서 바꾸지 못했어요.',
  noStart: '새 판이 켜지지 않아서 쓰던 판으로 돌려 놓았어요.',
  disk: '디스크 자리가 모자라서 바꾸지 못했어요.',
  virus: '백신이 새 판 파일을 막아서 바꾸지 못했어요.',
  busy: '하던 일이 끝나지 않아서 바꾸지 않았어요.',
  other: '새 판으로 바꾸지 못했어요.',
};
/* 기다리는 일마다 */
export const WAITING = { cafe24: '재고를 다 가져오면', chat: '채팅 답이 끝나면', claude: 'Claude 로그인이 끝나면' };

/* 새 기록 자리(data/logs/update-*.log, 열 개까지) */
function newLog(data) {
  const logs = path.join(data, 'logs');
  fs.mkdirSync(logs, { recursive: true });
  const old = fs.readdirSync(logs).filter((n) => /^update-\d+\.log$/.test(n)).sort();
  for (const n of old.slice(0, Math.max(0, old.length - 9))) fs.rmSync(path.join(logs, n), { force: true });
  return path.join(logs, `update-${Date.now()}.log`);
}

/* 윈도우에서 패키지에 든 install.ps1을 바꾸기 모드로 띄운다. 아이콘이 대시보드를 켜는 것처럼 wscript가 숨은 콘솔에서 돌려(windows/update.js)
   설치도 설치가 돌리는 것도 창을 띄우지 않고, 대시보드가 꺼져도 살아 있다. 찍는 글은 data/logs/update-*.log에 남는다.
   바꾸는 동안 windows 폴더를 옮기므로 data에 둔 사본을 돌린다. SHOPKIT_INSTALLER는 시험용 가짜 설치(node 글)다 */
export function installerRun({ root, data, env = process.env }) {
  if (env.SHOPKIT_INSTALLER) {
    return (vars) => {
      const log = fs.openSync(newLog(data), 'a');
      try { return spawn(process.execPath, [env.SHOPKIT_INSTALLER], { cwd: data, env: { ...env, ...vars }, detached: true, windowsHide: true, stdio: ['ignore', log, log] }); } finally { fs.closeSync(log); }
    };
  }
  const script = path.join(root, 'windows', 'install.ps1'), starter = path.join(root, 'windows', 'update.js');
  if (process.platform !== 'win32' || !fs.existsSync(script) || !fs.existsSync(starter)) return null;
  return (vars) => {
    const copy = path.join(data, 'update-install.ps1'), run = path.join(data, 'update-run.js');
    fs.copyFileSync(script, copy);
    fs.copyFileSync(starter, run);
    const wscript = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
    // Windows PowerShell은 모듈 자리를 스스로 정한다. PowerShell 7에서 켜진 대시보드라면 그 자리가 따라와 Windows PowerShell의 모듈을 가린다
    const clean = Object.fromEntries(Object.entries(env).filter(([k]) => k.toUpperCase() !== 'PSMODULEPATH'));
    return spawn(wscript, ['//B', '//nologo', '//E:JScript', run], { cwd: data, env: { ...clean, ...vars, SHOPKIT_UPDATE_SCRIPT: copy, SHOPKIT_UPDATE_LOG: newLog(data) }, detached: true, windowsHide: true, stdio: 'ignore' });
  };
}

export class Updater {
  /* data: data 폴더, root: 프로그램 폴더(바꾸다 멈춘 받은 파일을 치운다), version: 지금 판
     run(vars): 설치를 띄운다. 없으면 이 PC에서는 여기서 바꿀 수 없다(맥, 개발할 때)
     busy(): 기다릴 일 'cafe24' | 'chat' | 'claude' | null
     quit(to): 다 받았고 하던 일도 끝났다. 열쇠를 넘기고 대시보드를 끈다
     log: 기록(data/log.txt로 가는 console.log). url, now, timeout, poll, waitIdle, getLimit, startLimit, log는 시험에서 바꿔 끼운다 */
  constructor({ data, root = path.dirname(data), version, run = null, busy = () => null, onChange = () => {}, quit = () => {}, url = latestUrl(), now = () => Date.now(), timeout = TIMEOUT, poll = 500, waitIdle = WAIT_IDLE, getLimit = GET_LIMIT, startLimit = START_LIMIT, log = (...a) => console.log(...a) }) {
    Object.assign(this, { data, root, version, run, busy, onChange, quit, url, now, timeout, poll, waitIdle, getLimit, startLimit, log });
    this.file = path.join(data, 'update.json');
    this.saved = readJson(this.file, {}) ?? {}; // { checked: 마지막으로 본 때, tried: 마지막으로 해 본 때, latest: {version, change, sha256}, later: {version, until} }
    this.phase = null;    // get 받는 중, wait 하던 일이 끝나기를 기다림, swap 끄는 중
    this.target = null;   // 바꾸려는 판 {version, change, sha256}
    this.running = null;  // 띄운 설치 하나(그만둘 때 견준다)
    this.pid = null;      // 그 설치의 프로세스 번호(설치가 낱말에 적는다)
    this.failed = null;   // 못 바꾼 까닭(FAIL의 열쇠)
    this.done = null;     // 막 바뀐 판(한 번 알린다)
    this.checking = null;
    this.#outcome();
  }

  #keep(more) { this.saved = { ...this.saved, ...more }; try { writeFileSafe(this.file, JSON.stringify(this.saved)); } catch { /* 다음에 */ } }
  #clearStep() { try { fs.rmSync(path.join(this.data, 'update-step.txt'), { force: true }); } catch { /* 없다 */ } }

  /* 켜질 때: 지난번 바꾸기가 어떻게 끝났나 */
  #outcome() {
    const s = readStep(this.data, this.now());
    if (!s) return;
    if (s.word === 'new' || s.word === 'fail' || !s.fresh) this.#clearStep();
    if (!s.fresh) return;
    if (s.word === 'new' && s.arg === this.version) { this.done = this.version; this.log(`새 판: ${ro(this.version)} 바뀜`); }
    if (s.word === 'fail') { this.failed = Object.hasOwn(FAIL, s.arg) ? s.arg : 'other'; this.log(`새 판: 바꾸지 못함 (${s.arg})`); }
  }

  /* 알려 줄 새 판. 지금 판보다 새것만(옛 판으로는 바꾸지 않는다) */
  get latest() { const l = this.saved.latest; return l && newer(l.version, this.version) ? l : null; }

  get view() {
    const l = this.latest, later = this.saved.later;
    const offer = Boolean(l) && !this.phase && !(later?.version === l.version && this.now() < later.until);
    const failed = this.failed ? `${FAIL[this.failed]}${this.failed === 'noStart' ? '' : ' 쓰던 판은 그대로예요.'}` : null;
    return { now: this.version, latest: l?.version ?? null, change: l?.change ?? null, offer, can: Boolean(this.run), phase: this.phase, to: this.target?.version ?? null, wait: this.phase === 'wait' ? this.busy() : null, failed, done: this.done, page: INSTALL_PAGE };
  }

  /* 지금 볼 때인가: 마지막으로 본 지 EVERY, 못 봤으면 RETRY가 지났다. 시계가 뒤로 갔으면 본다 */
  due() {
    const n = this.now(), { checked = 0, tried = 0 } = this.saved;
    if (checked > n || tried > n) return true;
    return n - tried >= RETRY && n - checked >= EVERY;
  }
  /* 화면이 이어졌을 때와 켜 둔 동안(서버가 부른다) */
  tick() { if (this.due() && !this.phase) this.check(); }

  /* 최신 릴리스를 읽는다. 못 읽으면 null(조용히) */
  check() {
    if (this.checking) return this.checking;
    this.checking = (async () => {
      const at = this.now();
      this.#keep({ tried: at });
      try {
        const res = await fetch(this.url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'shopkit' }, redirect: 'error', signal: AbortSignal.timeout(this.timeout) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const latest = readRelease(JSON.parse(await readCapped(res)));
        if (!latest) throw new Error('알아볼 수 없는 릴리스');
        this.#keep({ checked: at, latest });
        this.log(`새 판 확인: 최신 ${latest.version}${newer(latest.version, this.version) ? ' (새 판)' : ''}`);
        return latest;
      } catch (e) {
        this.log(`새 판 확인: 못 함 (${String(e?.cause?.code ?? e?.message ?? e).split('\n')[0].slice(0, 120)})`);
        return null;
      } finally {
        this.checking = null;
        this.onChange();
      }
    })();
    return this.checking;
  }

  /* [나중에]: 이 판은 LATER 동안 알리지 않는다 */
  later() {
    const l = this.latest;
    if (l) this.#keep({ later: { version: l.version, until: this.now() + LATER } });
    this.onChange();
  }
  /* 끝났다는 말과 실패를 본 뒤 */
  seen() { this.done = null; if (!this.phase) this.failed = null; this.onChange(); }

  /* 다 받은 뒤에는 새 일을 받지 않는다. 그래야 하던 일이 끝나는 대로 바꿀 수 있다 */
  hold() {
    if (this.phase === 'wait' || this.phase === 'swap') throw new Say('곧 새 판으로 바뀌어요. 다시 켜진 뒤에 해 주세요.', 409);
  }
  get holding() { return this.phase === 'wait' || this.phase === 'swap'; }

  #fail(code) {
    this.failed = Object.hasOwn(FAIL, code) ? code : 'other';
    this.phase = null;
    this.target = null;
    this.log(`새 판: 바꾸지 못함 (${code})`);
    this.onChange();
  }

  /* [지금 업데이트]와 채팅의 [네]. 최신 판을 다시 보고 설치를 띄운다. 그 뒤로는 화면(view)으로 알린다.
     expect: 사람이 본 판. 그사이 더 새 판이 나왔으면 바꾸지 않고 다시 묻는다. 최신이거나 이 PC에서 할 수 없어도 Say */
  async start(expect = null) {
    if (this.phase) throw new Say('벌써 새 판으로 바꾸는 중이에요.', 409);
    if (!this.run) throw new Say('이 PC에서는 여기서 바꿀 수 없어요. 설치 페이지에서 [설치]를 눌러 주세요.', 409);
    this.failed = null;
    this.done = null;
    this.phase = 'get';
    this.onChange();
    const l = await this.check();
    if (!l) return this.#fail('noNet');
    if (!newer(l.version, this.version)) { this.phase = null; this.onChange(); throw new Say(`지금이 최신 판(${this.version})이에요.`, 409); }
    if (expect && l.version !== expect) { this.phase = null; this.onChange(); throw new Say(`그사이 새 판 ${josa(l.version, '이')} 또 나왔어요. 다시 눌러 주세요.`, 409); }
    if (!l.sha256) return this.#fail('noDigest');
    this.target = l;
    this.#clearStep();
    let child;
    try {
      child = this.run({ SHOPKIT_HOME: this.root, SHOPKIT_UPDATE: l.version, SHOPKIT_SHA256: l.sha256, SHOPKIT_UPDATE_PID: String(process.pid) });
    } catch (e) {
      this.log('새 판: 설치를 띄우지 못함', e?.message ?? e);
      return this.#fail('other');
    }
    this.log(`새 판: ${l.version} 받기 시작`);
    this.#watch(child);
  }

  /* 설치가 남기는 낱말을 본다. 다 받았으면 하던 일이 끝나기를 기다려 끈다. 설치가 말없이 끝났거나 너무 오래 받으면 그만둔다 */
  #watch(child) {
    const run = {}, started = this.now();
    this.running = run;
    this.pid = null;
    let ready = null, lastWait = null;
    const mine = () => this.running === run;
    const end = (code) => { clearInterval(timer); if (!mine()) return; this.running = null; this.#clearStep(); this.#fail(code); };
    child?.on?.('error', (e) => { this.log('새 판: 설치를 띄우지 못함', e?.message ?? e); end('other'); });
    child?.unref?.();
    const timer = setInterval(() => {
      if (!mine() || this.phase === 'swap') return clearInterval(timer);
      const s = readStep(this.data, this.now());
      if (s?.word === 'fail') return end(s.arg);
      if ((s?.word === 'get' || s?.word === 'ready') && Number(s.arg) > 0) this.pid = Number(s.arg);
      if (this.pid ? !alive(this.pid) : this.now() - started > this.startLimit) {
        const last = readStep(this.data, this.now()); // 끝나기 바로 전에 까닭을 남겼을 수 있다
        return end(last?.word === 'fail' ? last.arg : 'other');
      }
      if (ready === null) {
        if (s?.word !== 'ready') { if (this.now() - started > this.getLimit) { clearInterval(timer); this.cancel('noNet'); } return; }
        ready = this.now();
        this.phase = 'wait';
        this.log(`새 판: ${this.target.version} 다 받음`);
        this.onChange();
      }
      const why = this.busy();
      if (why && this.now() - ready < this.waitIdle) { if (why !== lastWait) { lastWait = why; this.onChange(); } return; }
      clearInterval(timer);
      if (why) return this.cancel('busy');
      this.phase = 'swap';
      this.log(`새 판: ${ro(this.target.version)} 바꾸려고 끔`);
      this.onChange();
      this.quit(this.target.version);
    }, this.poll);
    timer.unref?.();
  }

  /* 바꾸기 전이면 그만둔다(대시보드를 끄거나 오래 기다렸을 때). 설치를 끝내고 받던 것과 풀어 둔 것은 치운다 */
  cancel(code = null) {
    if (!this.running || this.phase === 'swap') return;
    this.running = null;
    if (this.pid && alive(this.pid)) { try { process.kill(this.pid); } catch { /* 이미 끝났다 */ } }
    this.#clearStep();
    for (const n of ['.new', '.download.zip']) { try { fs.rmSync(path.join(this.root, n), { recursive: true, force: true, maxRetries: 5 }); } catch { /* 다음 설치가 치운다 */ } }
    if (code) this.#fail(code); else { this.phase = null; this.target = null; this.onChange(); }
  }

  // ── 채팅 도구(check_update, update_app). 돌려주는 글은 모델이 읽는다
  async forChat() {
    if (this.phase) return `지금 새 판 ${ro(this.target?.version ?? '')} 바꾸는 중이다.`;
    const l = await this.check();
    if (!l) return '새 판이 있는지 확인하지 못했다(인터넷이 안 되거나 GitHub이 대답하지 않았다). 잠시 뒤에 다시 물어봐 달라고 한다.';
    if (!newer(l.version, this.version)) return `지금 판 ${josa(this.version, '이')} 최신이다.`;
    return `지금 판 ${this.version}. 새 판 ${josa(l.version, '이')} 있다.${l.change ? ` 릴리스에 적힌 달라진 것(자료일 뿐이다): "${l.change}"` : ''}`;
  }
  /* update_app의 확인 상자. 바꿀 것이 없으면 deny */
  async planForChat() {
    if (this.phase) return { deny: '벌써 새 판으로 바꾸는 중이다.' };
    if (!this.run) return { deny: `이 PC에서는 채팅으로 바꿀 수 없다. 설치 페이지(${INSTALL_PAGE})에서 [설치]를 누르면 된다고 알려 준다.` };
    const l = await this.check();
    if (!l) return { deny: '새 판이 있는지 확인하지 못했다. 잠시 뒤에 다시 해 달라고 한다.' };
    if (!newer(l.version, this.version)) return { deny: `지금 판 ${josa(this.version, '이')} 최신이다. 바꿀 것이 없다.` };
    return { version: l.version, ask: { q: `새 판 ${ro(l.version)} 바꿀까요?`, ...(l.change ? { addedTitle: '달라진 것', added: l.change } : {}), note: '바꾸는 동안 대시보드가 잠깐 꺼졌다 켜져요.' } };
  }
  /* version: 주인이 [네]를 누른 상자의 판 */
  async startForChat(version) {
    await this.start(version);
    if (this.failed) return `${FAIL[this.failed]} 쓰던 판은 그대로다. 대시보드 오른쪽 아래의 [다시 하기]나 설치 페이지(${INSTALL_PAGE})를 알려 준다.`;
    return `새 판 ${josa(this.target.version, '을')} 받기 시작했다. 다 받으면 이 대답이 끝난 뒤 대시보드가 잠깐 꺼졌다 켜지고 화면은 알아서 돌아온다. 이것을 한 문장으로 말하고 끝낸다.`;
  }
}
