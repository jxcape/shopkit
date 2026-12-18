// 구글 시트를 채팅으로 다룬다. 쓰는 사람의 Claude 계정에 이어 둔 구글 커넥터(Google Sheets, Google Drive)를 쓴다.
// 채팅(모델)에게는 커넥터 도구를 주지 않는다. 채팅은 shop 도구(find_sheet, read_sheet, change_sheet, add_rows, new_sheet, copy_sheet)를 부르고,
// 이 파일이 모델 없는 Claude Code 세션에서 정해진 커넥터 도구만 mcp_call로 부른다. 그래서 [네] 상자의 내용은 늘 방금 구글에서 읽은 값이다.
// 부르는 도구: Sheets get_spreadsheet·get_values·update_spreadsheet(칸 적기와 줄 덧붙이기만), Drive search_files(구글 시트만)·create_file·copy_file.
// 시트 내용은 PC에 두지 않는다. 기억하는 것은 다룬 시트의 이름과 id뿐이다(data/sheets.json).
import { query } from '@anthropic-ai/claude-agent-sdk';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { textOf } from './chrome.mjs';
import { findClaude } from './claude.mjs';
import { readJson, writeFileSafe } from './env.mjs';
import { Say } from './http.mjs';

/* Claude에서 구글 커넥터를 켜는 화면. 대시보드의 [켜기]가 평소 브라우저에 연다. Claude 쪽이 주소를 바꾸면 여기만 고친다.
   걸음 안내(web/google.js의 ROWS)는 이 주소에서 누를 것이라, 주소를 바꾸면 그쪽도 같이 본다. 확인한 것은 docs/google.md '켜는 주소'.
   - drive: claude.com 커넥터 목록의 Google Drive 페이지(claude.com/marketplace/connectors/google-drive)에 있는 [Add to Claude]가 가리키는 주소
   - sheets: Google Sheets 커넥터는 공개 페이지가 없다(2026-12-16). Claude 문서가 Connectors directory로 안내하는 주소를 연다.
     Claude가 탭을 Plugins 페이지 하나로 합친 뒤로는 여러 플러그인이 섞인 페이지가 열리므로, 검색 칸에 Google Sheets를 치게 한다 */
export const CONNECT_URLS = {
  sheets: 'https://claude.ai/customize/connectors',
  drive: 'https://claude.ai/directory/b89f7865-a755-4f86-8062-c3bd651740ce',
};
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
/* 부를 수 있는 커넥터 도구. 이 밖의 것은 부르지 않는다(지우기·공유·옮기기·비우기·다른 파일 읽기는 여기 없다) */
export const ALLOWED = { sheets: ['get_spreadsheet', 'get_values', 'update_spreadsheet'], drive: ['search_files', 'create_file', 'copy_file'] };
const INFO = ['spreadsheetId', 'properties.title', 'sheets.properties.sheetId', 'sheets.properties.title', 'sheets.properties.index', 'sheets.properties.sheetType', 'sheets.properties.gridProperties.rowCount', 'sheets.properties.gridProperties.columnCount'];
const CELLS = ['sheets.data.startRow', 'sheets.data.startColumn', 'sheets.data.rowData.values.formattedValue', 'sheets.data.rowData.values.effectiveValue', 'sheets.data.rowData.values.userEnteredValue.formulaValue', 'sheets.data.rowData.values.effectiveFormat.numberFormat.type'];
const CHUNK = 5000; // 탭 하나를 읽을 때 한 번에 받는 줄 수
const MAX_ROWS = 50000; // 이보다 긴 탭은 앞부분만 본다
const MAX_CELLS = 50; // 한 번에 고치는 칸
const MAX_ADD = 50; // 한 번에 덧붙이는 줄
const SHOW = 8; // [네] 상자에 보이는 줄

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

/* ---------- 주소와 칸 ---------- */
export function idOf(text) {
  let u;
  try { u = new URL(String(text ?? '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.hostname !== 'docs.google.com') return null;
  return /^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})(?:\/|$)/.exec(u.pathname)?.[1] ?? null;
}
export const urlOf = (id, gid, range) => `https://docs.google.com/spreadsheets/d/${id}/edit${gid != null ? `#gid=${gid}${range ? `&range=${range}` : ''}` : ''}`;
export function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
const colIndex = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const quoteTab = (t) => `'${String(t).replaceAll("'", "''")}'`;
/* 줄과 열은 0부터, 끝은 넣지 않는다 */
export const a1 = (tab, r0, r1, c0, c1) => `${quoteTab(tab)}!${colName(c0)}${r0 + 1}:${colName(c1 - 1)}${r1}`;
const refOf = (id) => crypto.createHash('sha256').update(id).digest('hex').slice(0, 8);
const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, '');
const short = (s, n = 60) => { const t = String(s ?? '').replace(/[\t\r\n]+/g, ' '); return t.length > n ? `${t.slice(0, n)}…` : t; };

/* 구글의 칸 하나. t: 보이는 글자, n: 숫자, k: num date other text bool error, f: 식 */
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
/* 새 숫자를 원래 칸의 모양(₩, 쉼표, 소수 자리, 붙은 글자)대로 쓴다 */
export function likeText(text, to) {
  if (typeof to !== 'number') return String(to);
  const m = /^([^\d-]*?)(-?)(\d[\d,]*(?:\.\d+)?)(\D*)$/.exec(String(text ?? '').trim());
  const decimals = (n) => (String(n).split('.')[1] ?? '').length;
  if (!m) return new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(to);
  const [, pre, , num, post] = m;
  const dec = (num.split('.')[1] ?? '').length;
  const body = new Intl.NumberFormat('en-US', { minimumFractionDigits: dec, maximumFractionDigits: Math.min(6, Math.max(dec, decimals(Math.abs(to)))), useGrouping: num.includes(',') }).format(Math.abs(to));
  return `${to < 0 ? '-' : ''}${pre}${body}${post}`;
}

/* 고객 정보처럼 보이는 열(가게 규칙 4번). 머리글이 그렇거나, 값의 3할 넘게가 전화번호·메일·주소 꼴이면 */
const PRIVATE_HEAD = /전화|휴대|핸드폰|연락처|phone|\btel\b|mobile|메일|e-?mail|주소|address|우편번호|zip|수령인|수취인|받는\s*(사람|분)|주문자|구매자|고객\s*(명|이름)|성함/i;
const PRIVATE_VALUE = [/^\+?\d{2,3}[-.\s]?\d{3,4}[-.\s]?\d{4}$/, /^[^\s@]+@[^\s@]+\.[^\s@]+$/, /(시|도)\s+\S+(구|군|시)\s+\S+(로|길|동)\s*\d/];
export function privateCols(header, rows) {
  const out = new Set();
  const n = Math.max(header.length, ...rows.slice(0, 200).map((r) => r.length));
  for (let c = 0; c < n; c++) {
    if (PRIVATE_HEAD.test(String(header[c] ?? ''))) { out.add(c); continue; }
    const vals = rows.slice(0, 200).map((r) => String(r[c] ?? '').trim()).filter(Boolean);
    if (vals.length && vals.filter((v) => PRIVATE_VALUE.some((re) => re.test(v))).length / vals.length > 0.3) out.add(c);
  }
  return out;
}

/* ---------- 세션 ---------- */
/* 대화 없이 Claude Code를 하나 띄운다. servers를 주면 그 커넥터만 이름으로 넣고 나머지는 들이지 않는다(strictMcpConfig) */
export function openSession({ claude, cwd, servers = null }) {
  let release;
  const prompt = (async function* () { await new Promise((r) => { release = r; }); })();
  const q = query({
    prompt,
    options: {
      cwd, pathToClaudeCodeExecutable: claude, persistSession: false,
      settingSources: [], // 사람이 따로 둔 설정은 읽지 않는다
      tools: [], mcpServers: servers ?? {}, ...(servers ? { strictMcpConfig: true } : {}), permissionMode: 'default',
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

export function openDefault(url) {
  if (process.env.SHOPKIT_NO_BROWSER) { console.log(`열 주소: ${url}`); return; }
  const [cmd, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => console.error('브라우저를 열지 못했습니다'));
  child.unref();
}

const isGoogle = (s, what) => typeof s?.name === 'string' && s.name.endsWith(` Google ${what}`) && ['claudeai', 'dynamic'].includes(s.source ?? s.scope);
const toolName = (server, tool) => `mcp__${server.replace(/[^a-zA-Z0-9_-]/g, '_')}__${tool}`;
/* 채팅이 주인에게 전할 말(구글이 안 이어졌을 때) */
export const HOW_TO_LINK = '대시보드 탭 줄 오른쪽의 [Claude에서 구글 시트 켜기]를 누르면 켜는 법이 나온다. Google Sheets를 켜야 시트를 읽고 고칠 수 있고, Google Drive도 켜면 이름으로 찾기와 새 시트 만들기가 된다. 켜고 나서 다시 부탁하면 된다';

export class Sheets {
  #spawn;
  /* state: unknown 아직 모름, ready 둘 다 이어짐, partial Sheets만, none Sheets가 안 이어짐, off 확인하지 못함 */
  constructor({ dir, find = findClaude, open = openSession, launch = openDefault, onChange = () => {}, settleMs = 12000, pollMs = 500, idleMs = 120000, copyWaitMs = 60000, prefix = process.env.SHOPKIT_SHEET_PREFIX ?? '' }) {
    Object.assign(this, { dir, find, launch, onChange, settleMs, pollMs, idleMs, copyWaitMs, prefix, state: 'unknown', found: { sheets: 'missing', drive: 'missing' }, names: {}, configs: {}, warm: null, checking: null, picks: new Map() });
    this.#spawn = open;
    this.file = path.join(dir, 'sheets.json');
    this.saved = { later: false, list: [], ...(readJson(this.file) ?? {}) };
    this.#migrate();
  }

  /* 0.3.8은 시트 탭에서 가져온 사본을 data/sheets에 두었다. 이름과 id만 남기고 지운다 */
  #migrate() {
    const old = path.join(this.dir, 'sheets');
    if (!fs.existsSync(old)) return;
    try {
      const list = readJson(path.join(old, 'list.json')) ?? {};
      for (const key of list.order ?? []) {
        const s = readJson(path.join(old, key, 'sheet.json'));
        if (s?.id && !this.saved.list.some((x) => x.id === s.id)) this.saved.list.push({ id: s.id, title: s.title ?? '이름 없는 시트', at: s.at ?? Date.now() });
      }
      if (list.later === true) this.saved.later = true;
      this.#keep({});
      fs.rmSync(old, { recursive: true, force: true });
    } catch (e) { console.error('지난 시트 사본 정리:', String(e?.message ?? e).slice(0, 200)); }
  }

  get view() { return { state: this.state, sheets: this.found.sheets, drive: this.found.drive, later: this.saved.later === true }; }
  #keep(more) { this.saved = { ...this.saved, ...more }; writeFileSafe(this.file, JSON.stringify(this.saved)); }
  later(on = true) { this.#keep({ later: on === true }); this.onChange(); return this.view; }
  /* which: 'sheets' 또는 'drive'. 그 커넥터에 가장 가까운 Claude 페이지를 연다 */
  openConnectors(which = 'sheets') {
    const url = Object.hasOwn(CONNECT_URLS, which) ? CONNECT_URLS[which] : null;
    if (!url) throw new Say('켤 수 없는 것이에요.', 400);
    this.launch(url);
    return { url };
  }

  #cwd() { const cwd = path.join(this.dir, 'google'); fs.mkdirSync(cwd, { recursive: true }); return cwd; }
  #claude() { const c = this.find(); if (!c) throw new Say('Claude 프로그램을 찾지 못했어요. 설치를 다시 해 주세요.', 503); return c; }

  /* 커넥터 목록이 다 올라올 때까지 기다리고, 어떤 것이 이어졌는지 적는다 */
  async #settled(s, named = false) {
    const end = Date.now() + this.settleMs;
    let list = [];
    for (;;) {
      list = (await s.status()) ?? [];
      const g = list.filter((x) => isGoogle(x, 'Sheets') || isGoogle(x, 'Drive'));
      if (list.length && list.every((x) => x.status !== 'pending') && (g.length || Date.now() > end - this.settleMs / 2)) break;
      if (Date.now() > end) break;
      await sleep(this.pollMs);
    }
    if (named) return list;
    const pick = (what) => list.filter((x) => isGoogle(x, what)).sort((a, b) => (b.status === 'connected') - (a.status === 'connected'))[0] ?? null;
    const sheets = pick('Sheets'), drive = pick('Drive');
    this.names = { sheets: sheets?.status === 'connected' ? sheets.name : null, drive: drive?.status === 'connected' ? drive.name : null };
    this.configs = { sheets: sheets?.config ?? null, drive: drive?.config ?? null };
    const before = JSON.stringify(this.view);
    this.found = { sheets: sheets?.status ?? 'missing', drive: drive?.status ?? 'missing' };
    this.state = this.names.sheets ? (this.names.drive ? 'ready' : 'partial') : 'none';
    if (before !== JSON.stringify(this.view)) this.onChange();
    return this.state;
  }

  /* 커넥터가 이어졌는지 본다. 새로 이은 커넥터는 새 세션에만 보이므로 매번 새로 띄운다 */
  check() {
    this.checking ??= (async () => {
      let s = null;
      try { s = this.#spawn({ claude: this.#claude(), cwd: this.#cwd() }); await this.#settled(s); } catch (e) {
        console.error('구글 커넥터 확인:', String(e?.message ?? e).slice(0, 200));
        if (this.state !== 'off') { this.state = 'off'; this.onChange(); }
      } finally { s?.close(); }
      this.#cool();
      return this.view;
    })().finally(() => { this.checking = null; });
    return this.checking;
  }

  /* 일하는 세션. 이어진 구글 커넥터만 이름으로 넣어 띄우고, 한동안 다시 쓴다 */
  async #session() {
    if (this.warm) { this.#touch(); return this.warm; }
    if (this.state === 'unknown' || this.state === 'off' || (this.state !== 'none' && !this.names.sheets)) await this.check();
    if (!this.names.sheets) throw new Lost('sheets');
    const servers = {};
    for (const w of ['sheets', 'drive']) if (this.names[w] && this.configs[w]) servers[this.names[w]] = this.configs[w];
    const named = Boolean(servers[this.names.sheets]);
    const s = this.#spawn({ claude: this.#claude(), cwd: this.#cwd(), servers: named ? servers : null });
    try { await this.#settled(s, true); } catch (e) { s.close(); throw e; }
    this.warm = { s, timer: null, busy: 0, retired: false };
    this.#touch();
    return this.warm;
  }
  #touch() { const w = this.warm; clearTimeout(w.timer); w.timer = setTimeout(() => this.#cool(w), this.idleMs); w.timer.unref?.(); }
  /* 일하는 세션을 놓는다. 다음 일은 새 세션으로 한다. 부르는 중인 도구가 있으면 그 대답을 받은 뒤에 닫는다.
     확인(check)은 끝날 때 이것을 부르고, 대시보드는 창에 돌아올 때나 구글을 잇는 동안 5초마다 확인한다. 그때 닫으면 채팅이 읽던 시트가 끊긴다 */
  #cool(w = this.warm, now = false) {
    if (!w) return;
    if (this.warm === w) this.warm = null;
    clearTimeout(w.timer);
    w.retired = true;
    if (!w.busy || now) w.s.close();
  }
  close() { this.#cool(this.warm, true); }

  /* 커넥터 도구 하나. ALLOWED 밖의 것은 부르지 않는다 */
  async #call(which, tool, args, ms) {
    if (!ALLOWED[which]?.includes(tool)) throw new Error(`부르지 않는 도구: ${which}.${tool}`);
    if (this.state === 'unknown' || this.state === 'off') await this.check();
    const server = this.names?.[which];
    if (!server) throw new Lost(which);
    const w = await this.#session();
    let r;
    w.busy++;
    try { r = await w.s.call(toolName(server, tool), args, ms); } catch (e) {
      const m = String(e?.message ?? e);
      if (/not connected|needs[- ]auth|unknown (mcp )?server/i.test(m)) { this.#cool(w); throw new Lost(which); }
      throw new GoogleError(m);
    } finally { if (--w.busy === 0 && w.retired) w.s.close(); }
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
  /* 채팅에 돌려줄 글로 오류를 바꾼다 */
  #why(e) {
    if (e instanceof Say) return e.message;
    if (e instanceof Lost) {
      setTimeout(() => this.check(), 0);
      return e.which === 'drive' ? `Google Drive가 이어져 있지 않아 이 일은 할 수 없다. 주인에게: ${HOW_TO_LINK}.` : `구글 시트가 이어져 있지 않다. 주인에게 이렇게 알린다: ${HOW_TO_LINK}.`;
    }
    const m = String(e?.message ?? e);
    // 숫자는 따로 선 것만 본다. 세션이 죽은 글에는 다른 숫자가 섞인다(윈도우의 EPERM은 errno -4048)
    if (/not.?found|\b404\b|does not exist/i.test(m)) return '그 시트를 찾지 못했다. 지운 시트이거나, 지금 이은 구글 계정으로는 열 수 없는 시트일 수 있다. 주인에게 시트 주소를 다시 붙여 달라고 한다.';
    if (/permission|\b403\b|forbidden|not have access/i.test(m)) return '지금 이은 구글 계정으로는 그 시트를 열거나 고칠 수 없다. 주인에게 구글 시트에서 권한을 확인하라고 한다.';
    console.error('구글 시트:', m.slice(0, 300));
    return '구글에서 대답을 받지 못했어요. 잠시 뒤에 다시 해 주세요.';
  }
  async #safe(fn) { try { return await fn(); } catch (e) { return this.#why(e); } }

  /* ---------- 기억 ---------- */
  #remember(id, title) {
    const list = [{ id, title, at: Date.now() }, ...this.saved.list.filter((x) => x.id !== id)].slice(0, 50);
    this.#keep({ list });
    this.picks.set(refOf(id), { id, title });
  }
  #byRef(ref) {
    const r = String(ref ?? '').trim();
    const hit = this.picks.get(r) ?? this.saved.list.find((x) => refOf(x.id) === r);
    if (hit) return hit;
    const id = idOf(r);
    if (id) return { id, title: null };
    throw new Say('그 시트를 모른다. find_sheet로 먼저 찾는다.');
  }
  async #info(id) {
    const info = await this.#call('sheets', 'get_spreadsheet', { spreadsheetId: id, fields: INFO });
    const tabs = (info.sheets ?? []).filter((x) => (x.properties?.sheetType ?? 'GRID') === 'GRID').map((x) => ({ id: x.properties.sheetId ?? 0, title: x.properties.title, rows: x.properties.gridProperties?.rowCount ?? 0, cols: Math.min(200, x.properties.gridProperties?.columnCount ?? 26) }));
    return { id, title: info.properties?.title || '이름 없는 시트', tabs };
  }
  #tab(info, name) {
    if (!info.tabs.length) throw new Say(`‘${info.title}’에는 표가 있는 탭이 없다.`);
    if (name == null || name === '') return info.tabs[0];
    const t = info.tabs.find((x) => x.title === name) ?? info.tabs.find((x) => norm(x.title).includes(norm(name)));
    if (!t) throw new Say(`‘${info.title}’에 ‘${name}’ 탭이 없다. 탭: ${info.tabs.map((x) => x.title).join(', ')}`);
    return t;
  }

  /* ---------- 찾기 ---------- */
  /* name으로 찾거나 url로 연다. 기억한 시트 → Drive 이름 검색(구글 시트만) 순서 */
  findSheet({ name, url } = {}) {
    return this.#safe(async () => {
      const id = idOf(url) ?? idOf(name);
      if (id) {
        const info = await this.#info(id);
        this.#remember(id, info.title);
        return this.#found([{ id, title: info.title }], info);
      }
      const want = String(name ?? '').trim();
      if (!want) return '찾을 시트의 이름을 name에 준다.';
      if (this.prefix && !want.startsWith(this.prefix)) return `지금은 시험 중이라 이름이 ‘${this.prefix}’(으)로 시작하는 시트만 찾는다.`;
      if (this.state === 'unknown' || this.state === 'off') await this.check();
      if (!this.names.sheets) throw new Lost('sheets');
      const hits = new Map();
      for (const x of this.saved.list) if (norm(x.title).includes(norm(want))) hits.set(x.id, { id: x.id, title: x.title, known: true });
      let searched = false;
      if (this.names.drive) {
        searched = true;
        const q = `title contains '${want.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}' and mimeType = '${SHEET_MIME}' and trashed = false`;
        const r = await this.#call('drive', 'search_files', { query: q, pageSize: 10, orderBy: 'modifiedTime desc', excludeContentSnippets: true });
        for (const f of r.files ?? r.items ?? []) {
          if (f.mimeType && f.mimeType !== SHEET_MIME) continue;
          if (this.prefix && !String(f.title ?? '').startsWith(this.prefix)) continue;
          hits.set(f.id, { ...hits.get(f.id), id: f.id, title: f.title ?? hits.get(f.id)?.title, modified: f.modifiedTime ?? null });
        }
      }
      const list = [...hits.values()];
      if (!list.length) {
        return searched ? `‘${want}’(이)라는 이름의 구글 시트를 찾지 못했다. 주인에게 다른 이름인지 묻거나, 그 시트의 주소를 채팅에 한 번 붙여 달라고 한다.`
          : `Google Drive가 이어져 있지 않아 이름으로 찾을 수 없고, 전에 다룬 시트 가운데 ‘${want}’도 없다. 주인에게 그 시트의 주소를 채팅에 한 번 붙여 달라고 한다(그 뒤로는 이름으로 된다). Google Drive를 이으면 이름으로 찾을 수 있다는 것도 한 줄로 알린다.`;
      }
      if (list.length === 1) {
        const info = await this.#info(list[0].id);
        this.#remember(info.id, info.title);
        return this.#found(list, info);
      }
      for (const x of list) this.picks.set(refOf(x.id), { id: x.id, title: x.title });
      const day = (t) => (t ? new Date(t).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' }) : '모름');
      return [`이름에 ‘${want}’이(가) 든 구글 시트가 ${list.length}개다. 주인에게 이름과 마지막으로 고친 날로 짧게 보여 주고 어느 것인지 묻는다(시트 값은 아직 읽지 않았다).`,
        ...list.slice(0, 8).map((x, i) => `${i + 1}. ${x.title} (마지막 고친 날 ${day(x.modified)}) sheet=${refOf(x.id)}`),
        list.length > 8 ? `외 ${list.length - 8}개` : ''].filter(Boolean).join('\n');
    });
  }
  #found(list, info) {
    return [`찾았다: ‘${info.title}’ sheet=${refOf(info.id)}`, `탭: ${info.tabs.map((t) => t.title).join(', ')}`, `구글 시트에서 열기: ${urlOf(info.id)}`,
      '값은 read_sheet로 필요한 만큼만 읽는다.'].join('\n');
  }

  /* ---------- 읽기 ---------- */
  /* 탭의 값을 끝까지 받는다(보이는 글자). 큰 탭은 5,000줄씩 */
  async #values(info, t) {
    const rows = [];
    const last = colName(Math.max(1, t.cols) - 1);
    for (let r0 = 0; r0 < Math.min(t.rows || MAX_ROWS, MAX_ROWS); r0 += CHUNK) {
      const got = await this.#call('sheets', 'get_values', { spreadsheetId: info.id, range: `${quoteTab(t.title)}!A${r0 + 1}:${last}${r0 + CHUNK}` });
      const vals = got.values ?? [];
      vals.forEach((v, i) => { rows[r0 + i] = v; });
      if (vals.length < CHUNK) break;
    }
    return Array.from({ length: rows.length }, (_, i) => rows[i] ?? []);
  }
  /* 칸들을 하나씩 읽는다(식과 숫자 종류까지). 돌려주는 것: Map('r/c' → 칸) */
  async #cells(info, t, spots) {
    const out = new Map();
    const ranges = [...new Set(spots.map(([r, c]) => a1(t.title, r, r + 1, c, c + 1)))];
    for (let i = 0; i < ranges.length; i += 100) {
      const data = await this.#call('sheets', 'get_spreadsheet', { spreadsheetId: info.id, ranges: ranges.slice(i, i + 100), fields: CELLS });
      for (const d of data.sheets?.[0]?.data ?? []) out.set(`${d.startRow ?? 0}/${d.startColumn ?? 0}`, toCell(d.rowData?.[0]?.values?.[0]));
    }
    return out;
  }

  /* 좁게 읽는다. tab 없이: 탭과 제목 줄. find: 그 글이 든 줄만(제목 줄과 함께, 30줄까지). rows: "12-40"처럼(100줄까지). 아무것도 없으면 앞의 20줄 */
  readSheet({ sheet, tab, find, rows } = {}) {
    return this.#safe(async () => {
      const s = this.#byRef(sheet);
      const info = await this.#info(s.id);
      this.#remember(info.id, info.title);
      if (tab == null && find == null && rows == null && info.tabs.length > 1) {
        const heads = await Promise.all(info.tabs.map(async (t) => (await this.#call('sheets', 'get_values', { spreadsheetId: info.id, range: `${quoteTab(t.title)}!A1:${colName(Math.max(1, t.cols) - 1)}1` })).values?.[0] ?? []));
        return [`‘${info.title}’의 탭 ${info.tabs.length}개. 탭을 골라 다시 읽는다.`, ...info.tabs.map((t, i) => `- ${t.title}: 제목 줄 ${heads[i].map((h, c) => `${colName(c)} ${short(h, 20)}`).join(' | ') || '(비어 있음)'}`), `구글 시트에서 열기: ${urlOf(info.id)}`].join('\n');
      }
      const t = this.#tab(info, tab);
      const all = await this.#values(info, t);
      const header = all[0] ?? [];
      const hidden = privateCols(header, all.slice(1));
      let picked, what;
      if (find != null && String(find).trim()) {
        const want = norm(find);
        const hit = [];
        for (let r = 1; r < all.length; r++) if ((all[r] ?? []).some((v, c) => !hidden.has(c) && norm(v).includes(want))) hit.push(r);
        picked = hit.slice(0, 30);
        what = `‘${find}’이(가) 든 줄 ${hit.length}개${hit.length > 30 ? ' 가운데 앞의 30개' : ''}`;
      } else if (rows != null && /^\s*\d+\s*(-\s*\d+\s*)?$/.test(String(rows))) {
        const [a, b = a] = String(rows).split('-').map((x) => Number(x.trim()));
        const from = Math.max(2, a), to = Math.min(all.length, b, from + 99);
        picked = Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from - 1 + i);
        what = `${from}~${to}번째 줄`;
      } else {
        picked = Array.from({ length: Math.min(20, Math.max(0, all.length - 1)) }, (_, i) => i + 1);
        what = '앞의 줄';
      }
      // 고르는 줄의 식 칸을 알아 둔다(고칠 때 도움이 되게)
      const width = Math.max(header.length, ...picked.map((r) => all[r]?.length ?? 0));
      const formulas = new Set();
      if (picked.length && width) {
        for (let i = 0; i < picked.length; i += 30) {
          const data = await this.#call('sheets', 'get_spreadsheet', { spreadsheetId: info.id, ranges: picked.slice(i, i + 30).map((r) => a1(t.title, r, r + 1, 0, width)), fields: ['sheets.data.startRow', 'sheets.data.rowData.values.userEnteredValue.formulaValue'] });
          for (const d of data.sheets?.[0]?.data ?? []) (d.rowData?.[0]?.values ?? []).forEach((v, c) => { if (v?.userEnteredValue?.formulaValue) formulas.add(`${d.startRow}/${c}`); });
        }
      }
      const cell = (r, c) => `${colName(c)}=${short(all[r]?.[c])}${formulas.has(`${r}/${c}`) ? '(식)' : ''}`;
      const line = (r) => `${r + 1}행: ${(all[r] ?? []).map((v, c) => (hidden.has(c) || v === '' || v == null ? null : cell(r, c))).filter(Boolean).join(' | ')}`;
      const out = [
        `시트 ‘${info.title}’ sheet=${refOf(info.id)} 탭 ‘${t.title}’: 줄 ${all.length}개 가운데 ${what}. 칸 이름은 열 글자와 줄 번호다(예: K12).`,
        `1행(제목): ${header.map((h, c) => (hidden.has(c) ? null : `${colName(c)}=${short(h, 30)}`)).filter(Boolean).join(' | ')}`,
        ...picked.map(line),
        hidden.size ? `연락처처럼 보이는 열(${[...hidden].map((c) => `${colName(c)} ${short(header[c], 20)}`).join(', ')})은 가게 규칙대로 읽어 오지 않았다. 주인에게 그렇게 했다고 한 줄로 알린다.` : '',
        `구글 시트에서 열기: ${urlOf(info.id, t.id)}`,
      ];
      return out.filter(Boolean).join('\n');
    });
  }

  /* ---------- 고치기: 확인받을 계획 → [네] → 적기 ---------- */
  /* kind: change_sheet | add_rows | new_sheet | copy_sheet. { deny: 채팅에 돌려줄 글 } 또는 { ask: 화면 물음, plan } */
  async plan(kind, args, extra = {}) {
    try {
      if (kind === 'change_sheet') return await this.#planChange(args);
      if (kind === 'add_rows') return await this.#planAdd(args);
      if (kind === 'new_sheet') return await this.#planNew(args, extra.stock);
      if (kind === 'copy_sheet') return await this.#planCopy(args);
      return { deny: '모르는 일이다.' };
    } catch (e) { return { deny: this.#why(e) }; }
  }
  apply(plan) {
    return this.#safe(() => ({ change_sheet: () => this.#applyChange(plan), add_rows: () => this.#applyAdd(plan), new_sheet: () => this.#applyNew(plan), copy_sheet: () => this.#applyCopy(plan) })[plan.kind]());
  }

  async #planChange({ sheet, tab, cells, replace_formula: replace = false }) {
    const s = this.#byRef(sheet);
    if (!Array.isArray(cells) || !cells.length) return { deny: '고칠 칸을 cells에 준다.' };
    if (cells.length > MAX_CELLS) return { deny: `한 번에 ${MAX_CELLS}칸까지 고친다. 나눠서 부른다.` };
    const info = await this.#info(s.id);
    const t = this.#tab(info, tab);
    const want = [];
    for (const x of cells) {
      const m = /^\s*([A-Za-z]{1,3})(\d{1,7})\s*$/.exec(String(x?.cell ?? ''));
      if (!m) return { deny: `‘${x?.cell}’은(는) 칸 이름이 아니다. K12처럼 칸 하나씩 준다.` };
      want.push({ r: Number(m[2]) - 1, c: colIndex(m[1].toUpperCase()), value: x.value });
    }
    if (new Set(want.map((w) => `${w.r}/${w.c}`)).size !== want.length) return { deny: '같은 칸이 두 번 들었다.' };
    // 지금 값과 줄·열 이름(첫 열, 제목 줄)을 구글에서 읽는다
    const spots = want.flatMap((w) => [[w.r, w.c], [0, w.c], [w.r, 0]]);
    const got = await this.#cells(info, t, spots);
    const head = await this.#call('sheets', 'get_values', { spreadsheetId: info.id, range: `${quoteTab(t.title)}!A1:${colName(Math.max(1, t.cols) - 1)}1` });
    const hidden = privateCols(head.values?.[0] ?? [], []);
    const items = [];
    for (const w of want) {
      const now = got.get(`${w.r}/${w.c}`) ?? null;
      const ref = `${colName(w.c)}${w.r + 1}`;
      if (w.r === 0) return { deny: `${ref}은(는) 제목 줄이라 고치지 않는다.` };
      if (hidden.has(w.c)) return { deny: `${ref}은(는) 연락처처럼 보이는 열이라 가게 규칙대로 고치지 않는다.` };
      if (now?.f && !replace) return { deny: `${ref}에는 식(${now.f})이 들어 있어 고치지 않는다. 주인이 식을 없애고 값으로 바꾸라고 분명히 말한 때만 replace_formula를 true로 다시 부른다.` };
      if (now?.k === 'date') return { deny: `${ref}은(는) 날짜 칸이라 여기서는 고치지 않는다. 구글 시트에서 고치라고 알린다.` };
      let value = w.value;
      if (typeof value === 'string' && (now?.k === 'num' || now?.k === 'other' || (now?.f && now?.n != null))) {
        const raw = value.replace(/[₩$원,\s]/g, '');
        if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(raw)) return { deny: `${ref}은(는) 숫자 칸이다. 숫자로 준다.` };
        value = Number(raw);
      }
      if (typeof value !== 'number' && typeof value !== 'string') return { deny: `${ref}의 새 값은 숫자나 글로 준다.` };
      if (typeof value === 'number' && !Number.isFinite(value)) return { deny: `${ref}의 새 값이 숫자가 아니다.` };
      if (typeof value === 'string' && value.length > 1000) return { deny: `${ref}의 글이 너무 길다.` };
      const label = [short(got.get(`${w.r}/0`)?.t, 20), short(got.get(`0/${w.c}`)?.t, 20)].filter((x, i) => x && !(i === 0 && w.c === 0) && !(i === 0 && hidden.has(0))).join(' · ');
      items.push({ ref, r: w.r, c: w.c, now, value, label });
    }
    const show = (x) => `${x.ref}${x.label ? ` (${x.label})` : ''}: ${x.now?.t || '(빈 칸)'} → ${typeof x.value === 'number' && x.now?.t ? likeText(x.now.t, x.value) : x.value === '' ? '(빈 칸)' : x.value}`;
    const fx = items.filter((x) => x.now?.f);
    const lines = items.slice(0, SHOW).map(show);
    if (items.length > SHOW) lines.push(`외 ${items.length - SHOW}칸`);
    this.#remember(info.id, info.title);
    return {
      ask: {
        q: `‘${info.title}’의 ‘${t.title}’ 탭에서 칸 ${items.length}개를 바꿀까요?`,
        addedTitle: '바뀌는 칸 (지금 → 새 값)', added: lines.join('\n'),
        ...(fx.length ? { removedTitle: '없어지는 식', removed: fx.slice(0, SHOW).map((x) => `${x.ref}: ${x.now.f}`).join('\n') } : {}),
        note: `구글 시트의 원래 칸에 바로 적어요.${fx.length ? ' 식은 없어지고 적은 값만 남아요.' : ''}`,
      },
      plan: { kind: 'change_sheet', id: info.id, title: info.title, tab: t.title, gid: t.id, items },
    };
  }
  async #applyChange(p) {
    const info = await this.#info(p.id);
    const t = this.#tab(info, p.tab);
    // [네] 뒤에 다시 읽어, 상자에 보인 지금 값과 같을 때만 적는다
    const now = await this.#cells(info, t, p.items.map((x) => [x.r, x.c]));
    const moved = p.items.filter((x) => !same(now.get(`${x.r}/${x.c}`), x.now));
    if (moved.length) return `확인한 뒤에 구글에서 값이 바뀐 칸이 있어 아무것도 적지 않았다: ${moved.slice(0, 5).map((x) => `${x.ref} ${x.now?.t || '(빈 칸)'} → 지금 ${now.get(`${x.r}/${x.c}`)?.t || '(빈 칸)'}`).join(', ')}. 주인에게 알리고, 다시 읽은 뒤 물어본다.`;
    await this.#call('sheets', 'update_spreadsheet', {
      spreadsheetId: p.id,
      requests: p.items.map((x) => ({ updateCells: { start: { sheetId: t.id, rowIndex: x.r, columnIndex: x.c }, rows: [{ values: [{ userEnteredValue: typeof x.value === 'number' ? { numberValue: x.value } : { stringValue: x.value } }] }], fields: 'userEnteredValue' } })),
    });
    const after = await this.#cells(info, t, p.items.map((x) => [x.r, x.c]));
    const bad = p.items.filter((x) => { const a = after.get(`${x.r}/${x.c}`); return typeof x.value === 'number' ? a?.n !== x.value : (a?.t ?? '') !== x.value; });
    const done = p.items.map((x) => `${x.ref}${x.label ? ` (${x.label})` : ''}: ${x.now?.t || '(빈 칸)'} → ${after.get(`${x.r}/${x.c}`)?.t || '(빈 칸)'}`);
    return [bad.length ? `적었지만 다시 읽어 보니 ${bad.map((x) => x.ref).join(', ')}이(가) 기대와 다르게 보인다. 주인에게 구글 시트에서 확인하라고 한다.` : `적고 다시 읽어 확인했다. ‘${p.title}’ ‘${p.tab}’ 탭:`,
      ...done.slice(0, 20), done.length > 20 ? `외 ${done.length - 20}칸` : '', `구글 시트에서 열기: ${urlOf(p.id, t.id, p.items[0].ref)}`].filter(Boolean).join('\n');
  }

  async #planAdd({ sheet, tab, rows }) {
    const s = this.#byRef(sheet);
    if (!Array.isArray(rows) || !rows.length || !rows.every(Array.isArray)) return { deny: '덧붙일 줄을 rows에 [[칸, 칸, …], …]로 준다.' };
    if (rows.length > MAX_ADD) return { deny: `한 번에 ${MAX_ADD}줄까지 덧붙인다.` };
    const info = await this.#info(s.id);
    const t = this.#tab(info, tab);
    const all = await this.#values(info, t);
    const header = all[0] ?? [];
    const hidden = privateCols(header, all.slice(1));
    for (const row of rows) {
      if (row.some((v, c) => hidden.has(c) && v != null && v !== '')) return { deny: `연락처처럼 보이는 열(${[...hidden].map(colName).join(', ')})에는 가게 규칙대로 적지 않는다. 그 칸을 비우고 다시 부른다.` };
      if (row.some((v) => v != null && typeof v !== 'number' && typeof v !== 'string')) return { deny: '칸은 숫자나 글로 준다.' };
    }
    const show = (row) => row.map((v, c) => (v === '' || v == null ? null : `${short(header[c], 12) || colName(c)}=${short(v, 30)}`)).filter(Boolean).join(' · ');
    const lines = rows.slice(0, SHOW).map(show);
    if (rows.length > SHOW) lines.push(`외 ${rows.length - SHOW}줄`);
    this.#remember(info.id, info.title);
    return {
      ask: { q: `‘${info.title}’의 ‘${t.title}’ 탭 맨 아래에 줄 ${rows.length}개를 덧붙일까요?`, addedTitle: `덧붙일 줄 (${all.length + 1}번째 줄부터)`, added: lines.join('\n'), note: '구글 시트의 원래 탭에 바로 적어요. 있던 줄은 건드리지 않아요.' },
      plan: { kind: 'add_rows', id: info.id, title: info.title, tab: t.title, count: all.length, rows },
    };
  }
  async #applyAdd(p) {
    const info = await this.#info(p.id);
    const t = this.#tab(info, p.tab);
    const all = await this.#values(info, t);
    if (all.length !== p.count) return `확인한 뒤에 ‘${p.tab}’ 탭의 줄 수가 바뀌어(${p.count} → ${all.length}) 아무것도 적지 않았다. 다시 읽은 뒤 물어본다.`;
    await this.#call('sheets', 'update_spreadsheet', {
      spreadsheetId: p.id,
      requests: [{ appendCells: { sheetId: t.id, rows: p.rows.map((row) => ({ values: row.map((v) => (v === '' || v == null ? {} : { userEnteredValue: typeof v === 'number' ? { numberValue: v } : { stringValue: String(v) } })) })), fields: 'userEnteredValue' } }],
    });
    const after = await this.#values(info, t);
    const added = after.slice(p.count, p.count + p.rows.length);
    const ok = added.length === p.rows.length;
    return [ok ? `덧붙이고 다시 읽어 확인했다. ‘${p.title}’ ‘${p.tab}’ 탭 ${p.count + 1}~${p.count + p.rows.length}번째 줄.` : '덧붙였지만 다시 읽어 보니 줄 수가 기대와 다르다. 주인에게 구글 시트에서 확인하라고 한다.',
      `구글 시트에서 열기: ${urlOf(p.id, t.id, `A${p.count + 1}`)}`].join('\n');
  }

  async #planNew({ title, source = 'stock', rows }, stock) {
    if (!this.names.drive && this.state !== 'unknown') throw new Lost('drive');
    if (this.state === 'unknown') { await this.check(); if (!this.names.sheets) throw new Lost('sheets'); if (!this.names.drive) throw new Lost('drive'); }
    let table;
    if (source === 'stock') {
      table = stock?.();
      if (!table?.rows?.length) return { deny: '가져온 카페24 재고가 없다. 주인에게 위의 [재고 가져오기]를 먼저 눌러 달라고 한다.' };
    } else {
      if (!Array.isArray(rows) || rows.length < 2 || !rows.every(Array.isArray)) return { deny: 'rows에 [[제목 칸들], [칸들], …]을 준다.' };
      if (rows.length > 5001) return { deny: '5,000줄까지 만든다.' };
      table = { header: rows[0].map(String), rows: rows.slice(1) };
    }
    const name = String(title ?? '').trim() || (source === 'stock' ? `카페24 재고 ${table.date ?? ''}`.trim() : '새 시트');
    if (name.length > 200) return { deny: '이름이 너무 길다.' };
    const lines = [table.header.join(' · '), ...table.rows.slice(0, 3).map((r) => r.map((v) => short(v, 20)).join(' · '))];
    if (table.rows.length > 3) lines.push(`외 ${table.rows.length - 3}줄`);
    return {
      ask: { q: `구글 드라이브에 새 시트 ‘${name}’를 만들까요?`, addedTitle: `들어갈 표 (줄 ${table.rows.length}개, 열 ${table.header.length}개)`, added: lines.join('\n'), note: '새 시트를 만들어요. 있는 시트는 건드리지 않아요.' },
      plan: { kind: 'new_sheet', title: name, header: table.header, rows: table.rows },
    };
  }
  async #applyNew(p) {
    const cell = (v) => { const s = String(v ?? ''); const t = /^[=+\-@]/.test(s) && typeof v !== 'number' ? `'${s}` : s; return /[",\r\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
    const csv = [p.header, ...p.rows].map((r) => r.map(cell).join(',')).join('\n');
    const made = await this.#call('drive', 'create_file', { title: p.title, textContent: csv, contentMimeType: 'text/csv' });
    if (!made.id) throw new GoogleError('만든 파일의 id가 없음');
    this.#remember(made.id, p.title);
    return `새 구글 시트 ‘${p.title}’를 만들었다(줄 ${p.rows.length}개). 만든 직후에는 구글에서 내용이 보이기까지 몇 초 걸릴 수 있다.\nsheet=${refOf(made.id)}\n구글 시트에서 열기: ${urlOf(made.id)}`;
  }

  async #planCopy({ sheet, title }) {
    const s = this.#byRef(sheet);
    if (this.state === 'unknown') await this.check();
    if (!this.names.drive) throw new Lost('drive');
    const info = await this.#info(s.id);
    const name = String(title ?? '').trim() || `${info.title} 사본`;
    return {
      ask: { q: `‘${info.title}’의 사본을 ‘${name}’(으)로 만들까요?`, note: '원래 시트는 그대로 두고 새 사본을 만들어요.' },
      plan: { kind: 'copy_sheet', id: info.id, title: info.title, name },
    };
  }
  async #applyCopy(p) {
    const made = await this.#call('drive', 'copy_file', { fileId: p.id, title: p.name });
    if (!made.id) throw new GoogleError('복사한 파일의 id가 없음');
    this.#remember(made.id, p.name);
    return `‘${p.title}’의 사본 ‘${p.name}’를 만들었다.\nsheet=${refOf(made.id)}\n구글 시트에서 열기: ${urlOf(made.id)}`;
  }
}

/* 상자에 보인 칸과 지금 칸이 같은지(보이는 글자, 숫자, 식) */
function same(a, b) {
  return (a?.t ?? '') === (b?.t ?? '') && (a?.n ?? null) === (b?.n ?? null) && (a?.f ?? null) === (b?.f ?? null);
}
