// 평소 크롬의 새 탭으로 카페24 재고를 읽는다. 크롬 확장 Claude in Chrome과 이어진 Claude Code에게 크롬 도구만 바로 부르게 한다.
// Claude(모델)에게는 아무것도 묻지 않으므로 사용량이 들지 않는다. 이어져 있지 않으면 null을 돌려주고, 부른 쪽이 cafe24.mjs의 길로 간다.
// 여는 화면은 로그인 화면과 재고 관리 화면뿐이고, 글만 읽는다.
import { query } from '@anthropic-ai/claude-agent-sdk';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { listBrowsers } from './browser.mjs';
import { findClaude } from './claude.mjs';
import { readJson, writeFileSafe } from './env.mjs';
import { Say } from './http.mjs';
import { PageError, readAllPages } from './stockpage.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const STORE = 'https://chromewebstore.google.com/detail/claude/fcoeoabgfenejglbffodgkkbkcdhcgfn';
/* 확장에서 Claude로 로그인하고 Claude Code와 잇는 쪽. Claude Code의 /chrome이 [Reconnect extension]으로 여는 곳이다 */
export const SIGN_IN = 'https://clau.de/chrome/reconnect';
const TOOL = 'mcp__claude-in-chrome__';
const CAFE24 = /(^|\.)cafe24\.com$/;

function within(promise, ms, what) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Late(what)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
class Late extends Error {}
/* 크롬과 이어져 있지 않다. 이때는 다른 길로 간다 */
class Unlinked extends Error {}

/* 도구의 대답에서 글만 꺼낸다. 어떤 모양으로 감싸여 와도 */
export function textOf(r) {
  if (r == null) return '';
  if (typeof r === 'string') return r;
  if (Array.isArray(r)) return r.map(textOf).join('\n');
  if (r.type === 'text') return r.text ?? '';
  for (const k of ['content', 'toolResult', 'result', 'response']) if (r[k] !== undefined) return textOf(r[k]);
  return '';
}
const UNLINKED = /not connected|no browsers|no tab group|extension is not|receiving end does not exist|not signed in/i;

/* 쪽에서 돌려받는 글은 표시 사이에, 따옴표나 줄바꿈이 없는 꼴로 둔다. 대답이 JSON으로 감싸여 와도 꺼낼 수 있다 */
const mark = (expr) => `'<<SK' + encodeURIComponent(${expr}) + 'KS>>'`;
export function unmark(text, decode = true) {
  const m = /<<SK([A-Za-z0-9%_.!~*'()-]*)KS>>/.exec(text);
  return m ? (decode ? decodeURIComponent(m[1]) : m[1]) : null;
}
/* 지금 탭이 어디이고, 재고 표가 다 떴는지 */
// table: 재고 표가 있고 글을 다 받았다(readyState가 loading이면 표 머리만 오고 줄이 아직 없을 수 있다)
export const LOOK = mark(`JSON.stringify({ url: location.href, table: document.readyState !== 'loading' && !!document.getElementById('eStockManageTable') && /품목\\s*총/.test(document.body ? document.body.innerText : '') })`);
/* 쪽의 글을 저장해 두고 길이를 준다. 읽는 데 쓰지 않는 것(스크립트, 꾸밈, 고르지 않은 선택지)은 덜어 낸다 */
export const GRAB = `(() => {
  const keep = new Set(['id', 'class', 'name', 'value', 'selected', 'rowspan', 'colspan', 'type']);
  const doc = document.documentElement.cloneNode(true);
  doc.querySelectorAll('script, style, link, noscript, svg, img, iframe').forEach((n) => n.remove());
  doc.querySelectorAll('select').forEach((s) => {
    const all = [...s.querySelectorAll('option')];
    const pick = all.find((o) => o.hasAttribute('selected')) || all[0];
    all.forEach((o) => { if (o !== pick) o.remove(); });
  });
  doc.querySelectorAll('*').forEach((n) => { for (const a of [...n.attributes]) if (!keep.has(a.name)) n.removeAttribute(a.name); });
  window.__shopkit = encodeURIComponent(doc.outerHTML);
  return '<<SK' + window.__shopkit.length + 'KS>>';
})()`;
const SLICE = 30000;
const piece = (from) => `'<<SK' + window.__shopkit.slice(${from}, ${from + SLICE}) + 'KS>>'`;

/* 대답 글에서 탭 번호들. [{ id, url }] */
export function tabsIn(text) {
  const out = [];
  for (const m of String(text).matchAll(/tab\s*_?id["'\s:=]*(\d+)([^\n]*)/gi)) out.push({ id: Number(m[1]), url: /(https?|chrome|about|edge):[^\s"')]+/.exec(m[2])?.[0] ?? '' });
  if (!out.length) for (const m of String(text).matchAll(/"id"\s*:\s*(\d+)/g)) out.push({ id: Number(m[1]), url: '' });
  return out;
}

/* 허락을 물어 오면: 크롬 도구로 카페24에서 하는 일만 된다 */
export function allowTool(name, input) {
  if (!name.startsWith(TOOL)) return false;
  if (input?.url == null) return true;
  try { return CAFE24.test(new URL(/^[a-z]+:/i.test(input.url) ? input.url : `https://${input.url}`).hostname); } catch { return false; }
}

/* Claude Code를 하나 띄워 크롬 쪽 일만 시킨다. 대화는 하지 않는다(prompt를 보내지 않는다) */
export function openSession({ claude, cwd, hosts = [] }) {
  let release;
  const prompt = (async function* () { await new Promise((r) => { release = r; }); })();
  // 확장이 사이트마다 허락을 물으면 여기로 온다
  const canUseTool = async (name, input) => (allowTool(name, input) ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: '카페24 밖은 열지 않는다.' });
  const q = query({
    prompt,
    options: {
      cwd, pathToClaudeCodeExecutable: claude, persistSession: false,
      settingSources: [], // 사람이 따로 둔 설정은 읽지 않는다
      extraArgs: { chrome: null },
      tools: [], mcpServers: {},
      settings: { permissions: { allow: hosts.map((h) => `ClaudeInChromeDomain(${h})`) } },
      permissionMode: 'default', canUseTool,
      env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' },
      stderr: () => {},
    },
  });
  const ask = async (request, ms) => (await within(q.request(request), ms, request.subtype)).response;
  return {
    dialog: () => ask({ subtype: 'get_chrome_dialog' }, 30000),
    async call(name, args = {}, ms = 30000) {
      let r;
      try { r = await ask({ subtype: 'mcp_call', tool: TOOL + name, arguments: args, result_not_for_model: true }, ms); } catch (e) {
        if (e instanceof Late) throw e;
        throw UNLINKED.test(e?.message) ? new Unlinked(e.message) : e;
      }
      const text = textOf(r);
      if (r?.isError || r?.result?.isError) throw UNLINKED.test(text) ? new Unlinked(text) : new Error(`${name}: ${text.slice(0, 300)}`);
      return text;
    },
    close() { release?.(); q.close(); },
  };
}

/* 크롬 웹스토어를 연다. 확장을 깔 수 있는 크롬이나 엣지에서 */
function openIn(exe, url) {
  const child = spawn(exe, [url], { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => console.error('브라우저를 열지 못했습니다'));
  child.unref();
}

export class ChromeLink {
  /* state: unknown 아직 모름, off 쓸 수 없음(Claude 연결 전이거나 조직이 막음), none 확장 없음, installed 깔렸지만 이어지지 않음, ready 이어짐
     job: null 또는 { phase, page, via: 'chrome' }. phase는 open 탭을 여는 중, tab 열린 탭에서 로그인 기다림, check 로그인돼 있는지 보는 중, read 읽는 중 */
  constructor({ dir, find = findClaude, site, open = openSession, browsers = listBrowsers, launch = openIn, onChange = () => {}, loginTimeout = 10 * 60 * 1000, pollMs = 1000 }) {
    Object.assign(this, { dir, find, site, open, browsers, launch, onChange, loginTimeout, pollMs, state: 'unknown', job: null, checking: null });
    this.file = path.join(dir, 'chrome.json');
    this.saved = readJson(this.file) ?? {}; // { use: 사람이 크롬 길을 골랐나, browser: 웹스토어를 연 브라우저, mall: 크롬으로 연결한 쇼핑몰, signIn: 로그인 쪽을 열어 줬나 }
  }
  #set(state) { if (this.state !== state) { this.state = state; this.onChange(); } }
  #keep(more) { this.saved = { ...this.saved, ...more }; writeFileSafe(this.file, JSON.stringify(this.saved)); this.onChange(); }
  /* 크롬 길은 사람이 고른 때만 쓴다. 이어져 있다는 것만으로는 쓰지 않는다 */
  get use() { return this.saved.use === true; }
  choose(on) { this.#keep({ use: on === true }); if (on === true) this.check(); }
  get view() { return { state: this.state, use: this.use, had: Boolean(this.mall), browser: this.saved.browser ?? null }; }
  /* 크롬 탭으로 연결한 쇼핑몰 */
  get mall() { return typeof this.saved.mall === 'string' && /^[a-z0-9-]+$/.test(this.saved.mall) ? this.saved.mall : null; }

  #session(hosts) {
    const claude = this.find();
    if (!claude) throw new Unlinked('Claude Code 없음');
    const cwd = path.join(this.dir, 'chrome');
    fs.mkdirSync(cwd, { recursive: true });
    return this.open({ claude, cwd, hosts });
  }

  /* 확장이 깔렸는지, 이어졌는지 본다. 여러 번 불러도 한 번만 돈다 */
  check() {
    this.checking ??= this.#look().finally(() => { this.checking = null; });
    return this.checking;
  }
  async #look() {
    if (this.job) return this.state;
    let s;
    try {
      s = this.#session([]);
      const d = await s.dialog();
      if (typeof d?.installed !== 'boolean') this.#set('off'); // 이 판의 Claude Code는 알려 주지 않는다
      else if (!d.allowed || d.wsl || !d.subscriber) this.#set('off');
      else if (!d.installed) this.#set('none');
      else {
        let linked = false;
        try { linked = !UNLINKED.test(await s.call('list_connected_browsers', {}, 20000)); } catch { /* 이어지지 않음 */ }
        const before = this.state;
        this.#set(linked ? 'ready' : 'installed');
        // 우리가 연 웹스토어에서 방금 깔았다. 확장의 로그인 쪽을 바로 열어 퍼즐 단추를 찾지 않게 한다. 한 번만
        if (before === 'none' && !linked && this.saved.browser && !this.saved.signIn) await this.openSignIn(d.urls?.reconnect).catch(() => {});
      }
    } catch (e) {
      if (!(e instanceof Unlinked)) console.error('크롬 확장 확인:', String(e?.message ?? e).slice(0, 200));
      this.#set(this.state === 'unknown' ? 'off' : this.state);
    } finally { s?.close(); }
    return this.state;
  }

  /* [크롬 확장 열기]. 기본 브라우저가 크롬이나 엣지면 그것, 아니면 크롬, 그다음 엣지 */
  async openStore() {
    const b = (await this.browsers()).find((x) => x.kind === 'chrome' || x.kind === 'edge');
    if (!b) throw new Say('크롬을 찾지 못했어요. 크롬을 깔고 다시 눌러 주세요.', 404);
    this.launch(b.exe, STORE);
    this.#keep({ browser: b.kind });
    return { browser: b.kind };
  }
  /* 확장에서 Claude로 로그인하는 쪽을 웹스토어를 연 브라우저로 연다 */
  async openSignIn(url = SIGN_IN) {
    const list = await this.browsers();
    const b = list.find((x) => x.kind === this.saved.browser) ?? list.find((x) => x.kind === 'chrome' || x.kind === 'edge');
    if (!b) throw new Say('크롬을 찾지 못했어요.', 404);
    this.launch(b.exe, url || SIGN_IN);
    this.#keep({ signIn: true });
    return { browser: b.kind };
  }

  cancel() { if (this.job) this.job.cancelled = true; }
  #phase(phase, page = null) {
    if (!this.job || (this.job.phase === phase && this.job.page === page)) return;
    Object.assign(this.job, { phase, page });
    this.onChange();
  }
  #check() { if (this.job?.cancelled) throw new Say('그만뒀어요.', 409); }

  /* 재고 화면을 끝까지 읽는다. { mall, rows }. 크롬과 이어져 있지 않으면 null */
  fetchStock(mall) {
    return this.#work(mall, async (s, tab) => {
      mall ??= await this.#signIn(s, tab);
      const rows = await readAllPages((n, size) => this.#stockPage(s, tab, mall, n, 'read', size), { onPage: () => this.#check() });
      this.#keep({ mall });
      return { mall, rows };
    });
  }

  /* [카페24 연결]. 새 탭에서 로그인돼 있으면 바로, 아니면 사람이 그 탭에서 로그인하면 연결된다. 쇼핑몰, 크롬과 이어져 있지 않으면 null */
  connect(mall) {
    return this.#work(mall, async (s, tab) => {
      if (mall) await this.#stockPage(s, tab, mall, 1, 'check'); // 재고 화면이 열리면 로그인돼 있다
      else mall = await this.#signIn(s, tab);
      this.#keep({ mall });
      return mall;
    });
  }

  /* 크롬 탭 하나를 열고 일을 시킨 뒤 닫는다 */
  async #work(mall, fn) {
    if (!['ready', 'installed'].includes(this.state)) return null;
    if (this.job) throw new Say('지금 카페24를 보는 중이에요. 잠시만 기다려 주세요.', 409);
    this.job = { phase: 'open', page: null, via: 'chrome', cancelled: false };
    this.onChange();
    let s = null, tab = null;
    try {
      s = this.#session(['eclogin.cafe24.com', ...(mall ? [`${mall}.cafe24.com`] : [])]);
      tab = await this.#tab(s);
      this.#set('ready');
      return await fn(s, tab);
    } catch (e) {
      if (e instanceof Unlinked || UNLINKED.test(e?.message)) { this.#set('installed'); return null; }
      if (e instanceof Say) throw e;
      if (e instanceof PageError) {
        console.error('크롬으로 재고 화면 읽기:', e.message);
        throw new Say('재고 화면에서 숫자를 다 읽지 못해서 저장하지 않았어요. 잠시 뒤에 다시 해 보고, 또 그러면 만든 사람에게 알려 주세요.', 502);
      }
      console.error('크롬으로 읽기:', String(e?.message ?? e).slice(0, 300));
      return null; // 처음 보는 대답이다. 다른 길로 읽는다
    } finally {
      if (tab !== null) await s.call('tabs_close_mcp', { tabId: tab }, 10000).catch(() => {});
      s?.close();
      this.job = null;
      this.onChange();
    }
  }

  /* 우리 탭. 이 일을 위해 크롬에 새로 연 빈 탭을 쓴다 */
  async #tab(s) {
    const blank = (t) => !t.url || /^(about:blank|chrome:\/\/newtab|edge:\/\/newtab|chrome:\/\/new-tab-page)/.test(t.url);
    const have = tabsIn(await s.call('tabs_context_mcp', { createIfEmpty: true }));
    const empty = have.find(blank);
    if (empty) return empty.id;
    const made = tabsIn(await s.call('tabs_create_mcp', {}));
    if (!made.length) throw new Error('새 탭의 번호를 알 수 없음');
    return made.at(-1).id;
  }

  async #where(s, tab) {
    try { return JSON.parse(unmark(await s.call('javascript_tool', { action: 'javascript_exec', text: LOOK, tabId: tab }, 15000)) ?? 'null'); } catch (e) {
      if (e instanceof Late) return null; // 쪽에 확인 창이 떠 있으면 대답이 없다
      if (!(e instanceof Unlinked) && !UNLINKED.test(e?.message) && /\btab\b/i.test(e?.message)) throw new Say('열린 탭이 닫혀서 그만뒀어요. 다시 눌러 주세요.', 409);
      throw e;
    }
  }

  /* 로그인한 쇼핑몰. 로그인 화면을 열어 두고 사람이 로그인하기를 기다린다 */
  async #signIn(s, tab, want = null) {
    await s.call('navigate', { url: this.site.login, tabId: tab }, 60000);
    for (const until = Date.now() + this.loginTimeout; Date.now() < until; await sleep(this.pollMs)) {
      this.#check();
      const here = await this.#where(s, tab);
      const mall = here && this.site.mallOf(here.url);
      if (mall && (!want || mall === want)) return mall;
      this.#phase('tab');
    }
    throw new Say('로그인을 기다리다 그만뒀어요. 다시 눌러 주세요.', 408);
  }

  /* 재고 화면 한 쪽의 글 */
  async #stockPage(s, tab, mall, n, phase = 'read', size = null) {
    const url = this.site.stock(mall, n, size), want = new URL(url);
    this.#phase(phase, n);
    await s.call('navigate', { url, tabId: tab }, 60000);
    let away = 0;
    for (const until = Date.now() + this.loginTimeout; Date.now() < until; await sleep(this.pollMs)) {
      this.#check();
      const here = await this.#where(s, tab);
      let at = null;
      try { at = here && new URL(here.url); } catch { /* 넘어가는 중 */ }
      const onPage = at && at.host === want.host && at.pathname === want.pathname;
      if (onPage && here.table) return this.#grab(s, tab);
      if (onPage) { this.#phase(phase, n); continue; }
      // 로그인이 풀려 다른 곳으로 넘어갔다. 로그인하고 관리자 화면이 뜨면 다시 연다
      if (++away < 4) continue;
      if (here && this.site.mallOf(here.url) === mall) { away = 0; this.#phase(phase, n); await s.call('navigate', { url, tabId: tab }, 60000); continue; }
      this.#phase('tab');
    }
    throw new Say('로그인을 기다리다 그만뒀어요. 다시 눌러 주세요.', 408);
  }

  async #grab(s, tab) {
    const size = Number(unmark(await s.call('javascript_tool', { action: 'javascript_exec', text: GRAB, tabId: tab }, 30000)));
    if (!Number.isInteger(size) || size <= 0) throw new Error('쪽의 글을 받지 못함');
    let raw = '';
    for (let from = 0; from < size; from += SLICE) {
      this.#check();
      const part = unmark(await s.call('javascript_tool', { action: 'javascript_exec', text: piece(from), tabId: tab }, 30000), false);
      if (part === null) throw new Error('쪽의 글이 중간에 끊김');
      raw += part;
    }
    if (raw.length !== size) throw new Error(`쪽의 글 길이가 다름 (${raw.length}/${size})`);
    return decodeURIComponent(raw);
  }
}
