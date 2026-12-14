// 구글 시트. 쓰는 사람의 Claude 계정에 이어 둔 구글 커넥터(Google Sheets, Google Drive)로 시트를 가져와 표로 보고, 숫자를 고쳐 새 시트로 저장한다.
// 대화를 보내지 않는 Claude Code 세션에서 도구를 mcp_call로 바로 부른다. 모델에게 묻지 않으므로 사용량과 승인 창이 없다.
// 부르는 도구는 Sheets의 get_spreadsheet·update_spreadsheet와 Drive의 copy_file 셋뿐이다. 검색·목록·공유·휴지통은 부르지 않는다.
// 여는 것은 사람이 붙여 넣은 주소의 시트와 우리가 저장한 새 시트뿐이고, 원래 시트는 고치지 않는다.
// 가져온 사본은 data/sheets에 시트마다 가장 최근 것 하나만 둔다. 매장 폴더와 섞지 않고, 시트를 닫으면 지운다.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { textOf } from './chrome.mjs';
import { findClaude } from './claude.mjs';
import { readJson, writeFileSafe } from './env.mjs';
import { Say } from './http.mjs';

/* claude.ai에서 커넥터를 잇는 화면 */
export const CONNECTORS_URL = 'https://claude.ai/customize/connectors';
const ROWS = 1000; // 한 번에 읽는 줄 수
const CELLS = 24000; // 한 번에 읽는 칸 수의 위. 열이 많으면 줄을 줄인다(칸마다 읽으면 1,000줄 12열이 대답 약 340만 글자다)
const MAX_COLS = 200;
const INFO = ['spreadsheetId', 'properties.title', 'properties.locale', 'sheets.properties.sheetId', 'sheets.properties.title', 'sheets.properties.index', 'sheets.properties.sheetType', 'sheets.properties.gridProperties.rowCount', 'sheets.properties.gridProperties.columnCount', 'sheets.merges'];
const GRID = ['sheets.data.startRow', 'sheets.data.rowData.values.formattedValue', 'sheets.data.rowData.values.effectiveValue', 'sheets.data.rowData.values.userEnteredValue.formulaValue', 'sheets.data.rowData.values.effectiveFormat.numberFormat.type'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function within(promise, ms) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('대답이 늦음')), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/* 커넥터가 이어져 있지 않다. which: 'sheets' 또는 'drive' */
class Lost extends Error { constructor(which) { super(`커넥터 없음: ${which}`); this.which = which; } }
/* 구글이 일을 거절했다. 글은 구글의 영어 대답이다 */
class GoogleError extends Error {}
/* 대답이 너무 커서 끊겼다. 줄을 줄여 다시 읽는다 */
class TooBig extends Error {}

/* ---------- 주소와 칸 ---------- */
/* 붙여 넣은 글에서 구글 시트 id. 다른 곳의 주소면 null */
export function idOf(text) {
  let u;
  try { u = new URL(String(text ?? '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.hostname !== 'docs.google.com') return null;
  return /^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})(?:\/|$)/.exec(u.pathname)?.[1] ?? null;
}
export const urlOf = (id) => `https://docs.google.com/spreadsheets/d/${id}/edit`;
const keyOf = (id) => crypto.createHash('sha256').update(id).digest('hex').slice(0, 16);
/* 0 → A, 26 → AA */
export function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
const quoteTab = (t) => `'${String(t).replaceAll("'", "''")}'`;
/* 줄과 열은 0부터, 끝은 넣지 않는다 */
export const a1 = (tab, r0, r1, c0, c1) => `${quoteTab(tab)}!${colName(c0)}${r0 + 1}:${colName(c1 - 1)}${r1}`;

/* 구글의 칸 하나를 화면에 쓸 모양으로. 빈 칸은 null
   t: 구글에 보이는 글자, n: 숫자 값, k: num(숫자·금액) date(날짜·시각) other(백분율 등) text bool error, f: 식 */
export function toCell(v) {
  if (!v) return null;
  const e = v.effectiveValue ?? {}, f = v.userEnteredValue?.formulaValue;
  if (v.formattedValue == null && !Object.keys(e).length && !f) return null;
  const type = v.effectiveFormat?.numberFormat?.type ?? '';
  const c = { t: v.formattedValue ?? '' };
  if (typeof e.numberValue === 'number') { c.n = e.numberValue; c.k = /DATE|TIME/.test(type) ? 'date' : ['PERCENT', 'SCIENTIFIC'].includes(type) ? 'other' : 'num'; } else if (typeof e.boolValue === 'boolean') c.k = 'bool';
  else if (e.errorValue) c.k = 'error';
  else c.k = 'text';
  if (f) c.f = f;
  return c;
}
/* 여기서 고칠 수 있는 칸: 식이 없는 숫자·금액 칸 */
export const editable = (c) => c?.k === 'num' && !c.f;
const trim = (row) => { let n = row.length; while (n && row[n - 1] == null) n--; return n ? row.slice(0, n) : null; };

/* 고친 숫자를 원래 칸의 모양(₩, 천 단위 쉼표, 소수 자리, 붙은 글자)대로 쓴다 */
export function likeText(text, to) {
  const m = /^([^\d-]*?)(-?)(\d[\d,]*(?:\.\d+)?)(\D*)$/.exec(String(text ?? '').trim());
  const decimals = (n) => (String(n).split('.')[1] ?? '').length;
  if (!m) return new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(to);
  const [, pre, , num, post] = m;
  const dec = (num.split('.')[1] ?? '').length;
  const body = new Intl.NumberFormat('en-US', { minimumFractionDigits: dec, maximumFractionDigits: Math.min(6, Math.max(dec, decimals(Math.abs(to)))), useGrouping: num.includes(',') }).format(Math.abs(to));
  return `${to < 0 ? '-' : ''}${pre}${body}${post}`;
}

/* ---------- 세션 ---------- */
/* 대화 없이 Claude Code를 하나 띄운다. claude.ai의 커넥터가 따라 들어온다(chat.mjs처럼 strictMcpConfig를 켜면 들어오지 않는다) */
export function openSession({ claude, cwd }) {
  let release;
  const prompt = (async function* () { await new Promise((r) => { release = r; }); })();
  const q = query({
    prompt,
    options: {
      cwd, pathToClaudeCodeExecutable: claude, persistSession: false,
      settingSources: [], // 사람이 따로 둔 설정은 읽지 않는다
      tools: [], mcpServers: {}, permissionMode: 'default',
      canUseTool: async () => ({ behavior: 'deny', message: '이 세션은 모델 없이 도구만 바로 부른다.' }),
      env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }, stderr: () => {},
    },
  });
  return {
    status: () => within(q.mcpServerStatus(), 30000),
    async call(tool, args, ms = 120000) { return (await within(q.request({ subtype: 'mcp_call', tool, arguments: args, result_not_for_model: true }), ms)).response; },
    close() { release?.(); q.close(); },
  };
}

/* 이 PC의 기본 브라우저로 연다 */
export function openDefault(url) {
  if (process.env.SHOPKIT_NO_BROWSER) { console.log(`열 주소: ${url}`); return; }
  const [cmd, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => console.error('브라우저를 열지 못했습니다'));
  child.unref();
}

const isGoogle = (s, what) => typeof s?.name === 'string' && s.name.endsWith(` Google ${what}`) && (s.source ?? s.scope) === 'claudeai';
const toolName = (server, tool) => `mcp__${server.replace(/[^a-zA-Z0-9_-]/g, '_')}__${tool}`;
const NOT_LINKED = '구글 시트가 아직 이어지지 않았어요. 시트 탭의 [구글 연결 열기]로 이어 주세요.';
const DRIVE_NEEDED = '새 시트로 저장하려면 Google Drive도 이어야 해요. 시트 탭의 [구글 연결 열기]에서 Google Drive를 이어 주세요.';
const CHANGED = '가져온 뒤에 구글에서 이 시트가 바뀌어서, 고친 칸이 어느 줄인지 확실하지 않아요. 저장하지 않았어요. [다시 가져오기]로 새로 받은 뒤 저장해 주세요.';

export class Sheets {
  #spawn;
  /* state: unknown 아직 모름, ready 둘 다 이어짐, partial Sheets만(저장은 못 함), none Sheets가 안 이어짐, off 확인하지 못함
     job: null 또는 { kind: open|reload|save, key, title, phase, done, total } */
  constructor({ dir, find = findClaude, open = openSession, launch = openDefault, onChange = () => {}, onData = () => {}, settleMs = 12000, pollMs = 500, copyWaitMs = 60000 }) {
    // open(세션 띄우기)은 #spawn에 둔다. 이 클래스의 open은 [가져오기]다
    Object.assign(this, { find, launch, onChange, onData, settleMs, pollMs, copyWaitMs, state: 'unknown', found: { sheets: null, drive: null }, job: null, checking: null });
    this.#spawn = open;
    this.dir = path.join(dir, 'sheets');
    this.file = path.join(this.dir, 'list.json');
    this.saved = { later: false, order: [], current: null, ...(readJson(this.file) ?? {}) };
    this.saved.order = this.saved.order.filter((k) => fs.existsSync(this.#path(k, 'sheet.json')));
    this.cache = new Map();
  }

  get view() {
    const j = this.job;
    return { state: this.state, sheets: this.found.sheets ?? 'missing', drive: this.found.drive ?? 'missing', later: this.saved.later === true, job: j && { kind: j.kind, key: j.key, title: j.title, phase: j.phase, done: j.done, total: j.total } };
  }
  #set(state) { if (this.state !== state) { this.state = state; this.onChange(); } }
  #keep(more) { this.saved = { ...this.saved, ...more }; writeFileSafe(this.file, JSON.stringify(this.saved)); }
  #path(key, name) { return path.join(this.dir, key, name); }
  #phase(phase, more = {}) { if (this.job) { Object.assign(this.job, { phase, ...more }); this.onChange(); } }

  #session() {
    const claude = this.find();
    if (!claude) throw new Say('Claude 프로그램을 찾지 못했어요. 설치를 다시 해 주세요.', 503);
    const cwd = path.join(this.dir, 'session');
    fs.mkdirSync(cwd, { recursive: true });
    return this.#spawn({ claude, cwd });
  }
  /* 커넥터 목록이 다 올라올 때까지 기다린다. 켜자마자는 빈 목록이다 */
  async #settled(s) {
    const end = Date.now() + this.settleMs;
    let list = [];
    for (;;) {
      list = (await s.status()) ?? [];
      const g = list.filter((x) => isGoogle(x, 'Sheets') || isGoogle(x, 'Drive'));
      if (list.length && list.every((x) => x.status !== 'pending') && (g.length || Date.now() > end - this.settleMs / 2)) break;
      if (Date.now() > end) break;
      await sleep(this.pollMs);
    }
    const pick = (what) => list.filter((x) => isGoogle(x, what)).sort((a, b) => (b.status === 'connected') - (a.status === 'connected'))[0] ?? null;
    const sheets = pick('Sheets'), drive = pick('Drive');
    this.names = { sheets: sheets?.status === 'connected' ? sheets.name : null, drive: drive?.status === 'connected' ? drive.name : null };
    const before = JSON.stringify(this.found);
    this.found = { sheets: sheets?.status ?? 'missing', drive: drive?.status ?? 'missing' };
    const state = this.names.sheets ? (this.names.drive ? 'ready' : 'partial') : 'none';
    if (state !== this.state || before !== JSON.stringify(this.found)) { this.state = state; this.onChange(); }
    return state;
  }

  /* 커넥터가 이어졌는지 본다. 새로 이은 커넥터는 새 세션에만 보이므로 매번 새로 띄운다. 여러 번 불러도 한 번만 돈다 */
  check() {
    this.checking ??= (async () => {
      if (this.job) return this.view;
      let s = null;
      try { s = this.#session(); await this.#settled(s); } catch (e) {
        console.error('구글 커넥터 확인:', String(e?.message ?? e).slice(0, 200));
        this.#set('off');
      } finally { s?.close(); }
      return this.view;
    })().finally(() => { this.checking = null; });
    return this.checking;
  }
  /* [구글 연결 열기]: 평소 브라우저에 claude.ai의 커넥터 화면을 연다 */
  openConnectors() { this.launch(CONNECTORS_URL); return { url: CONNECTORS_URL }; }
  /* 처음 준비의 구글 시트 단계를 [나중에]로 넘겼다 */
  later(on = true) { this.#keep({ later: on === true }); this.onChange(); return this.view; }

  /* 커넥터 도구를 부른다. 대답은 JSON으로 풀어 준다 */
  async #call(s, which, tool, args, ms) {
    const server = this.names?.[which];
    if (!server) throw new Lost(which);
    let r;
    try { r = await s.call(toolName(server, tool), args, ms); } catch (e) {
      const m = String(e?.message ?? e);
      if (/not connected|needs[- ]auth|unknown (mcp )?server/i.test(m)) throw new Lost(which);
      if (/too large|could not be parsed/i.test(m)) throw new TooBig(m);
      throw e;
    }
    const res = r?.result ?? r;
    const text = textOf(res);
    if (r?.isError || res?.isError) throw new GoogleError(text.slice(0, 500));
    let data = res?.structuredContent ?? null;
    if (!data) try { data = JSON.parse(text); } catch { data = null; }
    // Sheets 도구는 대답을 { content: {...} }로 한 겹 싸서 준다
    if (data?.content && typeof data.content === 'object' && !Array.isArray(data.content)) data = data.content;
    if (!data || typeof data !== 'object') throw new GoogleError(`알아볼 수 없는 대답: ${text.slice(0, 200)}`);
    return data;
  }

  /* 오래 걸리는 일 하나. 세션을 띄우고 커넥터를 확인한 뒤 fn을 한다. 한 번에 하나만 */
  async #run(kind, key, title, fn) {
    if (this.job) throw new Say('지금 시트를 가져오거나 저장하는 중이에요. 끝나면 다시 해 주세요.', 409);
    this.job = { kind, key, title, phase: 'start', done: 0, total: 0 };
    this.onChange();
    let s = null;
    try {
      s = this.#session();
      if ((await this.#settled(s)) === 'none') throw new Say(NOT_LINKED, 409);
      return await fn(s);
    } catch (e) { throw this.#say(e); } finally {
      s?.close();
      this.job = null;
      this.onChange();
    }
  }
  #say(e) {
    if (e instanceof Say) return e;
    if (e instanceof Lost) {
      setTimeout(() => this.check(), 0); // 일이 끝난 뒤 다시 보고 연결이 끊긴 것을 화면에 알린다. 고친 칸은 지우지 않는다
      return new Say(e.which === 'drive' ? DRIVE_NEEDED : NOT_LINKED, 409);
    }
    const m = String(e?.message ?? e);
    if (e instanceof GoogleError && /not.?found|404|does not exist/i.test(m)) return new Say('그 시트를 찾지 못했어요. 주소가 맞는지, 지금 이은 구글 계정으로 열 수 있는 시트인지 확인해 주세요.', 404);
    if (e instanceof GoogleError && /permission|403|forbidden|not have access/i.test(m)) return new Say('지금 이은 구글 계정으로는 그 시트를 열거나 복사할 수 없어요.', 403);
    console.error('구글 시트:', m.slice(0, 300));
    return new Say('구글에서 대답을 받지 못했어요. 잠시 뒤에 다시 해 주세요.', 502);
  }

  /* ---------- 저장해 둔 것 ---------- */
  #sheet(key) {
    if (!this.saved.order.includes(key)) throw new Say('닫았거나 없는 시트예요. 화면을 새로 고쳐 주세요.', 404);
    let hit = this.cache.get(key);
    if (!hit) { hit = readJson(this.#path(key, 'sheet.json')); if (!hit) throw new Say('저장해 둔 시트를 읽지 못했어요. [다시 가져오기]를 눌러 주세요.', 500); this.cache.set(key, hit); }
    return hit;
  }
  #store(key, sheet) { writeFileSafe(this.#path(key, 'sheet.json'), JSON.stringify(sheet)); this.cache.set(key, sheet); }
  edits(key) { return readJson(this.#path(key, 'edits.json'), []); }
  #setEdits(key, list) { writeFileSafe(this.#path(key, 'edits.json'), JSON.stringify(list)); }
  #remember(key, current = true) {
    const order = [key, ...this.saved.order.filter((k) => k !== key)];
    this.#keep({ order, current: current ? key : this.saved.current ?? key });
  }

  /* 화면에 보일 목록. 칸은 빼고 */
  list() {
    const sheets = this.saved.order.map((key) => {
      let s;
      try { s = this.#sheet(key); } catch { return null; }
      return { key, title: s.title, url: s.url, at: s.at, loading: s.loading === true, edits: this.edits(key).length, tabs: s.tabs.map(({ id, title, rows, cols, complete }) => ({ id, title, rows, cols, complete })) };
    }).filter(Boolean);
    const current = sheets.some((x) => x.key === this.saved.current) ? this.saved.current : sheets[0]?.key ?? null;
    return { link: this.view, sheets, current };
  }
  pick(key) { this.#sheet(key); this.#keep({ current: key }); return { ok: true }; }
  tab(key, id) {
    const s = this.#sheet(key);
    const t = s.tabs.find((x) => x.id === Number(id)) ?? s.tabs[0];
    if (!t) throw new Say('탭이 없는 시트예요.', 404);
    return { key, title: s.title, url: s.url, loading: s.loading === true, tab: t, edits: this.edits(key).filter((e) => e.tab === t.id) };
  }

  /* ---------- 가져오기 ---------- */
  /* [가져오기]. 이미 연 시트면 그것을 고른다. 끝나면 { key, title, rows } */
  async open(text) {
    const id = idOf(text);
    if (!id) throw new Say('구글 시트 주소를 붙여 넣어 주세요. https://docs.google.com/spreadsheets/d/ 로 시작해요.');
    const key = keyOf(id);
    if (this.saved.order.includes(key)) { this.#keep({ current: key }); return { key, title: this.#sheet(key).title, already: true }; }
    return this.#run('open', key, null, async (s) => {
      try {
        const sheet = await this.#fetch(s, id, key, true);
        this.#store(key, sheet);
        this.#remember(key);
        return { key, title: sheet.title, rows: rowsOf(sheet) };
      } catch (e) {
        // 받다 만 새 시트는 남기지 않는다
        this.#keep({ order: this.saved.order.filter((k) => k !== key) });
        this.cache.delete(key);
        fs.rmSync(path.join(this.dir, key), { recursive: true, force: true });
        throw e;
      }
    });
  }

  /* 시트를 통째로 받는다. publish면 첫 덩어리를 받자마자 목록에 올려 앞부분부터 보여 준다 */
  async #fetch(s, id, key, publish) {
    this.#phase('info');
    const info = await this.#call(s, 'sheets', 'get_spreadsheet', { spreadsheetId: id, fields: INFO });
    const tabs = (info.sheets ?? []).filter((x) => (x.properties?.sheetType ?? 'GRID') === 'GRID');
    const sheet = {
      id, title: info.properties?.title || '이름 없는 시트', url: urlOf(id), at: Date.now(), loading: true,
      tabs: tabs.map((x) => ({ id: x.properties.sheetId ?? 0, title: x.properties.title, rows: 0, cols: 0, cells: [], complete: false, merges: (x.merges ?? []).map((m) => ({ r0: m.startRowIndex ?? 0, r1: m.endRowIndex ?? 0, c0: m.startColumnIndex ?? 0, c1: m.endColumnIndex ?? 0 })) })),
    };
    if (!sheet.tabs.length) throw new Say('표가 있는 탭이 없는 시트예요.', 422);
    if (this.job) Object.assign(this.job, { title: sheet.title, done: 0, total: tabs.reduce((n, x) => n + (x.properties.gridProperties?.rowCount ?? 0), 0) });
    let done = 0, shown = false; // done: 지금까지 받은 줄 가운데 빈 줄이 아닌 것
    for (const [i, x] of tabs.entries()) {
      const out = sheet.tabs[i], grid = x.properties.gridProperties ?? {};
      const rowCount = grid.rowCount ?? 0, cols = Math.max(1, Math.min(grid.columnCount ?? 26, MAX_COLS));
      let per = Math.max(50, Math.min(ROWS, Math.floor(CELLS / cols)));
      for (let r0 = 0; r0 < rowCount;) {
        const r1 = Math.min(rowCount, r0 + per);
        let rows;
        try { rows = await this.#rows(s, id, out.title, r0, r1, cols); } catch (e) {
          if (e instanceof TooBig && per > 50) { per = Math.max(50, Math.floor(per / 2)); continue; }
          throw e;
        }
        // 통째로 빈 덩어리를 만나면 표가 끝난 것으로 본다(줄이 수만 개인 빈 격자를 끝까지 읽지 않게)
        if (r0 > 0 && !rows.some(Boolean)) break;
        rows.forEach((row, k) => { out.cells[r0 + k] = row; });
        done += rows.filter(Boolean).length;
        r0 = r1;
        this.#phase('read', { done });
        if (publish && !shown) { shown = true; this.#tidy(out); this.#store(key, sheet); this.#remember(key); this.onData({ key }); }
      }
      this.#tidy(out);
      out.complete = true;
    }
    sheet.loading = false;
    return sheet;
  }
  #tidy(t) {
    const cells = Array.from({ length: t.cells.length }, (_, r) => t.cells[r] ?? null);
    let n = cells.length;
    while (n && !cells[n - 1]) n--;
    t.cells = cells.slice(0, n);
    t.rows = n;
    t.cols = Math.max(0, ...t.cells.map((r) => r?.length ?? 0), ...t.merges.map((m) => m.c1));
  }
  /* 줄 r0~r1(끝은 빼고)을 칸마다 읽는다. 빈 줄은 null */
  async #rows(s, id, title, r0, r1, cols) {
    const data = await this.#call(s, 'sheets', 'get_spreadsheet', { spreadsheetId: id, ranges: [a1(title, r0, r1, 0, cols)], fields: GRID });
    const d = data.sheets?.[0]?.data?.[0] ?? {};
    const out = new Array(r1 - r0).fill(null), at = (d.startRow ?? r0) - r0;
    (d.rowData ?? []).forEach((row, k) => { if (at + k < out.length) out[at + k] = trim((row.values ?? []).map(toCell)); });
    return out;
  }

  /* [다시 가져오기]. 아직 저장하지 않은 고친 칸은 keep이면 줄이 그대로인 것만 남기고, 아니면 버린다 */
  async reload(key, keep) {
    const old = this.#sheet(key), edits = this.edits(key);
    if (edits.length && typeof keep !== 'boolean') throw new Say(`아직 저장하지 않은 고친 칸이 ${edits.length}개 있어요.`, 409);
    return this.#run('reload', key, old.title, async (s) => {
      const fresh = await this.#fetch(s, old.id, key, false);
      let kept = [];
      if (keep) kept = edits.filter((e) => sameRow(old, fresh, e.tab, e.r, edits) && fresh.tabs.find((t) => t.id === e.tab)?.cells[e.r]?.[e.c]?.n === e.from && editable(fresh.tabs.find((t) => t.id === e.tab).cells[e.r][e.c]));
      this.#store(key, fresh);
      this.#setEdits(key, kept);
      return { key, title: fresh.title, rows: rowsOf(fresh), kept: kept.length, dropped: edits.length - kept.length };
    });
  }

  /* ---------- 고치기 ---------- */
  /* 칸 하나를 고친다. to가 null이면 원래대로 */
  edit({ key, tab, r, c, to }) {
    const s = this.#sheet(key);
    if (this.job && this.job.key === key && this.job.kind !== 'open') throw new Say('지금 이 시트를 가져오거나 저장하는 중이에요. 끝나면 다시 해 주세요.', 409);
    const cell = s.tabs.find((t) => t.id === tab)?.cells[r]?.[c];
    if (!cell) throw new Say('그 칸을 찾지 못했어요. 화면을 새로 고쳐 주세요.', 409);
    if (cell.f) throw new Say('식으로 계산되는 칸이라 고칠 수 없어요.');
    if (!editable(cell)) throw new Say('숫자 칸만 고칠 수 있어요.');
    const list = this.edits(key).filter((e) => !(e.tab === tab && e.r === r && e.c === c));
    if (to !== null && to !== undefined) {
      if (typeof to !== 'number' || !Number.isFinite(to) || Math.abs(to) > 1e15) throw new Say('숫자로 적어 주세요.');
      if (to !== cell.n) list.push({ tab, r, c, from: cell.n, fromText: cell.t, to, toText: likeText(cell.t, to), at: Date.now() });
    }
    this.#setEdits(key, list);
    return { edits: list.filter((e) => e.tab === tab), count: list.length };
  }
  revert(key) { this.#sheet(key); this.#setEdits(key, []); return { count: 0 }; }

  /* ---------- 저장 ---------- */
  /* [구글에 새 시트로 저장]. 원본을 복사한 새 시트에 고친 칸만 적고, 다시 읽어 확인한다. 새 시트가 지금 보는 시트가 된다.
     복사와 적기는 따로다. 어디까지 했는지 save.json에 남겨, 중간에 멈춘 뒤 다시 누르면 같은 새 시트에서 이어 간다 */
  async save(key) {
    const sheet = this.#sheet(key), edits = this.edits(key);
    if (!edits.length) throw new Say('고친 칸이 없어요.');
    if (sheet.loading) throw new Say('아직 시트를 받는 중이에요. 다 받은 뒤에 저장해 주세요.', 409);
    const planFile = this.#path(key, 'save.json');
    return this.#run('save', key, sheet.title, async (s) => {
      if (!this.names.drive) throw new Lost('drive');
      this.#phase('check');
      await this.#unchanged(s, sheet, edits);
      // 같은 가져오기에서 시작한 저장이면 그때 만든 새 시트를 이어 쓴다
      let plan = readJson(planFile);
      if (!plan || plan.from !== sheet.id || plan.base !== sheet.at || !plan.copy) {
        this.#phase('copy');
        const made = await this.#call(s, 'drive', 'copy_file', { fileId: sheet.id, title: copyTitle(sheet.title) });
        if (!made.id) throw new GoogleError('복사한 파일의 id가 없음');
        plan = { from: sheet.id, base: sheet.at, copy: made.id, written: [], at: Date.now() };
        writeFileSafe(planFile, JSON.stringify(plan));
      }
      this.#phase('write');
      const info = await this.#arrived(s, plan.copy);
      const tabOf = new Map(sheet.tabs.map((t, i) => [t.id, (info.sheets.find((x) => x.properties.title === t.title) ?? info.sheets[i])?.properties.sheetId]));
      if (edits.some((e) => tabOf.get(e.tab) == null)) throw new Say('새 시트에서 같은 탭을 찾지 못했어요. 다시 눌러 주세요.', 502);
      // 지난번에 적었는데 그사이 되돌린 칸은 원래 숫자로 돌려 적는다
      const now = new Set(edits.map((e) => `${e.tab}/${e.r}/${e.c}`));
      const cells = [...edits.map((e) => ({ ...e, value: e.to })), ...plan.written.filter((w) => !now.has(`${w.tab}/${w.r}/${w.c}`)).map((w) => ({ ...w, value: w.from }))];
      await this.#call(s, 'sheets', 'update_spreadsheet', {
        spreadsheetId: plan.copy,
        requests: cells.map((x) => ({ updateCells: { start: { sheetId: tabOf.get(x.tab), rowIndex: x.r, columnIndex: x.c }, rows: [{ values: [{ userEnteredValue: { numberValue: x.value } }] }], fields: 'userEnteredValue' } })),
      });
      plan.written = edits.map(({ tab, r, c, from }) => ({ tab, r, c, from }));
      writeFileSafe(planFile, JSON.stringify(plan));
      this.#phase('verify', { done: 0 });
      const copyKey = keyOf(plan.copy);
      const fresh = await this.#fetch(s, plan.copy, copyKey, false);
      const { bad, other } = compare(sheet, fresh, edits, tabOf);
      if (bad.length) throw new Say(`새 시트를 다시 읽어 보니 고친 칸 ${bad.length}개가 다르게 보여요. 다시 눌러 주세요.`, 502);
      // 새 시트가 지금 보는 시트가 된다. 원래 시트는 목록에 남고 고친 표시는 비운다
      this.#store(copyKey, fresh);
      this.#setEdits(copyKey, []);
      this.#setEdits(key, []);
      fs.rmSync(planFile, { force: true });
      this.#remember(copyKey);
      return { key: copyKey, title: fresh.title, url: fresh.url, count: edits.length, other: other.length };
    });
  }
  /* 원본을 다시 읽어, 고친 칸이 있는 줄이 가져올 때와 같은지 본다. 줄이 밀리거나 정렬이 바뀌었으면 멈춘다 */
  async #unchanged(s, sheet, edits) {
    const info = await this.#call(s, 'sheets', 'get_spreadsheet', { spreadsheetId: sheet.id, fields: INFO });
    for (const t of sheet.tabs) {
      const rows = [...new Set(edits.filter((e) => e.tab === t.id).map((e) => e.r))];
      if (!rows.length) continue;
      const now = info.sheets?.find((x) => x.properties?.sheetId === t.id);
      if (!now) throw new Say(CHANGED, 409);
      const cols = Math.max(1, t.cols);
      for (let i = 0; i < rows.length; i += 100) {
        const part = rows.slice(i, i + 100);
        const data = await this.#call(s, 'sheets', 'get_spreadsheet', { spreadsheetId: sheet.id, ranges: part.map((r) => a1(now.properties.title, r, r + 1, 0, cols)), fields: GRID });
        const got = data.sheets?.[0]?.data ?? [];
        part.forEach((r, k) => {
          const fresh = trim((got[k]?.rowData?.[0]?.values ?? []).map(toCell));
          if (!sameCells(t.cells[r], fresh)) throw new Say(CHANGED, 409);
        });
      }
    }
  }
  /* 드라이브로 만든 새 시트가 Sheets에 보일 때까지 기다린다(만든 직후에는 잠깐 안 보일 때가 있다) */
  async #arrived(s, id) {
    const end = Date.now() + this.copyWaitMs;
    for (;;) {
      try {
        const info = await this.#call(s, 'sheets', 'get_spreadsheet', { spreadsheetId: id, fields: INFO });
        if (info.sheets?.length) return info;
      } catch (e) { if (!(e instanceof GoogleError) || Date.now() > end) throw e; }
      if (Date.now() > end) throw new GoogleError('복사한 시트가 보이지 않음');
      await sleep(Math.max(this.pollMs, 1000));
    }
  }

  /* [시트 닫기]. 목록에서 빼고 가져온 사본을 지운다. 저장하지 않은 고친 칸이 있으면 force일 때만 */
  close(key, force = false) {
    this.#sheet(key);
    if (this.job?.key === key) throw new Say('지금 이 시트를 가져오거나 저장하는 중이에요.', 409);
    const n = this.edits(key).length;
    if (n && !force) throw new Say(`아직 저장하지 않은 고친 칸이 ${n}개 있어요.`, 409);
    const order = this.saved.order.filter((k) => k !== key);
    this.#keep({ order, current: this.saved.current === key ? order[0] ?? null : this.saved.current });
    this.cache.delete(key);
    fs.rmSync(path.join(this.dir, key), { recursive: true, force: true });
    return { ok: true };
  }

  /* ---------- 채팅 ---------- */
  /* 채팅이 가져온 시트를 읽는다. sheet·tab은 이름의 일부, from은 1부터 */
  forChat({ sheet, tab, from_row: from = 1, rows: count = 100 } = {}) {
    const all = this.list().sheets;
    if (!all.length) return '가져온 구글 시트가 없다. 주인에게 위쪽 [시트] 탭에서 구글 시트 주소를 붙여 넣어 가져오라고 안내한다.';
    const day = (at) => new Date(at).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    if (!sheet && !tab) {
      return ['가져온 구글 시트:', ...all.map((s) => `- ${s.title} (${day(s.at)}에 가져옴${s.edits ? `, 아직 구글에 저장하지 않은 고친 칸 ${s.edits}개` : ''}): 탭 ${s.tabs.map((t) => `${t.title} ${t.rows}줄`).join(', ')}`), '탭 하나를 보려면 sheet와 tab을 주고 다시 부른다.'].join('\n');
    }
    const want = (a, b) => String(a).normalize('NFC').toLowerCase().includes(String(b ?? '').normalize('NFC').toLowerCase());
    const s = all.find((x) => x.key === this.saved.current && (!sheet || want(x.title, sheet))) ?? all.find((x) => !sheet || want(x.title, sheet));
    if (!s) return `"${sheet}"(이)라는 시트를 가져온 적이 없다. 가져온 시트: ${all.map((x) => x.title).join(', ')}`;
    const t = s.tabs.find((x) => !tab || want(x.title, tab));
    if (!t) return `"${s.title}"에 "${tab}" 탭이 없다. 탭: ${s.tabs.map((x) => x.title).join(', ')}`;
    const { tab: full, edits } = this.tab(s.key, t.id);
    const a = Math.max(1, Math.floor(from)), b = Math.min(full.rows, a + Math.min(200, Math.max(1, Math.floor(count))) - 1);
    const by = new Map(edits.map((e) => [`${e.r}/${e.c}`, e]));
    const lines = [];
    for (let r = a - 1; r < b; r++) {
      const row = full.cells[r] ?? [];
      const cells = Array.from({ length: full.cols }, (_, c) => {
        const e = by.get(`${r}/${c}`);
        return e ? `${e.toText}(고침, 아직 구글에 저장 안 함. 원래 ${e.fromText})` : String(row[c]?.t ?? '').replace(/[\t\r\n]+/g, ' ');
      });
      lines.push(`${r + 1}\t${cells.join('\t')}`);
    }
    return [`시트 "${s.title}" 탭 "${full.title}", ${full.rows}줄 가운데 ${a}~${b}줄(${day(s.at)}에 가져옴). 칸은 탭으로 나눴고 맨 앞은 줄 번호다. 식이 든 칸은 계산된 값이다.`, ...lines].join('\n');
  }
}

const rowsOf = (sheet) => sheet.tabs.reduce((n, t) => n + t.rows, 0);
function copyTitle(title) {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  return `${title} (대시보드에서 고침 ${d.getMonth() + 1}월 ${d.getDate()}일 ${p(d.getHours())}:${p(d.getMinutes())})`;
}
/* 두 줄의 칸이 같은지: 보이는 글자, 숫자 값, 식 */
function sameCells(a, b) {
  const n = Math.max(a?.length ?? 0, b?.length ?? 0);
  for (let c = 0; c < n; c++) {
    const x = a?.[c] ?? null, y = b?.[c] ?? null;
    if ((x?.t ?? '') !== (y?.t ?? '') || (x?.n ?? null) !== (y?.n ?? null) || (x?.f ?? null) !== (y?.f ?? null)) return false;
  }
  return true;
}
/* 고친 칸이 있는 줄에서 고친 칸을 뺀 나머지가 같은지 */
function sameRow(a, b, tab, r, edits) {
  const skip = new Set(edits.filter((e) => e.tab === tab && e.r === r).map((e) => e.c));
  const strip = (row) => (row ?? []).map((x, c) => (skip.has(c) ? null : x));
  return sameCells(strip(a.tabs.find((t) => t.id === tab)?.cells[r]), strip(b.tabs.find((t) => t.id === tab)?.cells[r]));
}
/* 원본(가져온 것)과 저장한 새 시트를 견준다. bad: 고친 칸인데 숫자가 다른 것, other: 고치지 않았고 식도 아닌데 글자가 다른 것 */
function compare(orig, fresh, edits, tabOf) {
  const bad = [], other = [];
  const by = new Map(edits.map((e) => [`${e.tab}/${e.r}/${e.c}`, e]));
  for (const t of orig.tabs) {
    const f = fresh.tabs.find((x) => x.id === tabOf.get(t.id));
    if (!f) { other.push(`${t.title}`); continue; }
    const rows = Math.max(t.rows, f.rows);
    for (let r = 0; r < rows; r++) {
      const n = Math.max(t.cells[r]?.length ?? 0, f.cells[r]?.length ?? 0);
      for (let c = 0; c < n; c++) {
        const x = t.cells[r]?.[c] ?? null, y = f.cells[r]?.[c] ?? null;
        const e = by.get(`${t.id}/${r}/${c}`);
        if (e) { if (y?.n !== e.to) bad.push([t.id, r, c]); continue; }
        if (x?.f || y?.f) continue; // 식의 결과는 구글이 다시 계산한다
        if ((x?.t ?? '') !== (y?.t ?? '')) other.push([t.id, r, c]);
      }
    }
  }
  return { bad, other };
}
