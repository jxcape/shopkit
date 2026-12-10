// 카페24 재고 화면을 읽는다. 브라우저를 우리 전용 자리로 보통 방식으로 띄우고 붙는다. 로그인은 사람이 한다.
// 여는 화면은 로그인 화면과 재고 관리 화면뿐이고, 단추는 누르지 않는다.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PageError, readAllPages } from './stockpage.mjs';
import { readJson, writeFileSafe } from './env.mjs';
import { Say } from './http.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NOT_MALL = new Set(['www', 'eclogin', 'login', 'user', 'auth', 'account', 'accounts', 'support', 'ecsupport', 'store', 'hosting', 'echosting', 'img', 'partners', 'developers', 'm']);

/* 카페24의 주소들. 시험에서는 가짜 쇼핑몰로 바꾼다 */
export const SITE = {
  login: 'https://eclogin.cafe24.com/Shop/',
  stock: (mall, page) => `https://${mall}.cafe24.com/disp/admin/shop1/product/ManageStockManage?limit=100&page=${page}`,
  /* 관리자 화면이면 몰 아이디, 아니면 null */
  mallOf(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    const m = /^([a-z0-9][a-z0-9-]*)\.cafe24\.com$/.exec(u.hostname);
    if (u.protocol !== 'https:' || !m || NOT_MALL.has(m[1])) return null;
    return /^\/(disp\/)?admin\//.test(u.pathname) && !/login/i.test(u.pathname) ? m[1] : null;
  },
};

export function findBrowser(env = process.env) {
  if (env.SHOPKIT_BROWSER) return env.SHOPKIT_BROWSER;
  const spots = process.platform === 'win32'
    ? [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean).map((d) => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] : ['/usr/bin/google-chrome'];
  return spots.find((p) => fs.existsSync(p)) ?? null;
}

const LOST = '열린 창이 닫혀서 그만뒀어요. 다시 눌러 주세요.';

export class Cafe24 {
  /* job: null 또는 { phase: 'open'|'login'|'read'|'done', page } */
  constructor({ profile, linkFile, site = SITE, browser = findBrowser, browserArgs = [], onChange = () => {}, loginTimeout = 10 * 60 * 1000 }) {
    Object.assign(this, { profile, linkFile, site, browser, browserArgs, onChange, loginTimeout, job: null });
    this.link = readJson(linkFile, {}) ?? {};
  }
  get mall() { return typeof this.link.mall === 'string' && /^[a-z0-9-]+$/.test(this.link.mall) ? this.link.mall : null; }
  /* none 연결한 적 없음, in 연결됨, out 로그인이 풀림 */
  get state() { return !this.mall ? 'none' : this.link.out ? 'out' : 'in'; }
  #save(patch) { this.link = { ...this.link, ...patch }; writeFileSafe(this.linkFile, JSON.stringify(this.link), 0o600); this.onChange(); }
  #phase(phase, page = null) { if (this.job) { this.job.phase = phase; this.job.page = page; this.onChange(); } }
  cancel() { if (this.job) { this.job.cancelled = true; this.job.wake?.(); } }

  connect() { return this.#work(async (b) => { await this.#waitLogin(b, this.site.login); }); }

  /* 재고 화면을 끝까지 읽어 품목들을 돌려준다. 로그인이 풀려 있으면 사람이 로그인하기를 기다린다 */
  fetchStock() {
    return this.#work(async (b) => {
      if (!this.mall) await this.#waitLogin(b, this.site.login);
      const page = await b.page();
      const getPage = async (n) => {
        for (let tries = 0; tries < 3; tries++) {
          this.#phase('read', n);
          const html = await this.#stockHtml(b, page, n);
          if (html) return html;
          await this.#waitLogin(b, null);
        }
        throw new Say('재고 화면을 열지 못했어요. 카페24에 로그인한 사람이 재고를 볼 수 있는지 확인해 주세요.', 502);
      };
      try {
        const rows = await readAllPages(getPage, { onPage: () => this.#check(b) });
        this.#save({ out: false });
        return rows;
      } catch (e) {
        if (!(e instanceof PageError)) throw e;
        console.error('재고 화면 읽기:', e.message);
        throw new Say('재고 화면을 끝까지 읽지 못해서 저장하지 않았어요. 잠시 뒤에 다시 해 주세요.', 502);
      }
    });
  }

  #check(b) {
    if (this.job?.cancelled) throw new Say('그만뒀어요.', 409);
    if (b.lost()) throw new Say(LOST, 409);
  }

  async #work(fn) {
    if (this.job) throw new Say('지금 카페24를 보는 중이에요. 잠시만 기다려 주세요.', 409);
    this.job = { phase: 'open', page: null, cancelled: false };
    this.onChange();
    let b = null;
    try {
      b = await this.#open();
      return await fn(b);
    } catch (e) {
      if (e instanceof Say) throw e;
      if (this.job.cancelled) throw new Say('그만뒀어요.', 409);
      if (b?.lost()) throw new Say(LOST, 409);
      console.error('카페24 오류:', String(e?.message ?? e).split('\n')[0]);
      throw new Say(/ERR_INTERNET|ERR_NAME_NOT|ERR_NETWORK|ERR_CONNECTION/.test(e?.message) ? '인터넷이 끊긴 것 같아요. 연결을 확인하고 다시 해 주세요.' : '카페24 화면을 열지 못했어요. 다시 눌러 주세요.', 502);
    } finally {
      await b?.close();
      this.job = null;
      this.onChange();
    }
  }

  /* 창에서 관리자 화면이 뜰 때까지 기다린다 */
  async #waitLogin(b, url) {
    this.#phase('login');
    if (this.mall && !this.link.out) this.#save({ out: true });
    const until = Date.now() + this.loginTimeout;
    if (url) { const p = await b.page(); await p.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {}); await p.bringToFront().catch(() => {}); }
    // 방금 재고 화면에서 튕겨 나왔으면 주소가 아직 그대로일 수 있다. 조금 기다렸다가 보기 시작한다
    await sleep(1500);
    while (Date.now() < until) {
      this.#check(b);
      const mall = b.urls().map((u) => this.site.mallOf(u)).find(Boolean);
      if (mall) { this.#save({ mall, out: false }); return; }
      await sleep(600);
    }
    throw new Say('로그인을 기다리다 그만뒀어요. 다시 눌러 주세요.', 408);
  }

  /* 재고 화면의 글. 로그인 화면으로 넘어가면 null */
  async #stockHtml(b, page, n) {
    const url = this.site.stock(this.mall, n);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => { if (/net::ERR_(?!ABORTED)/.test(e.message)) throw e; });
    const want = new URL(url);
    for (let i = 0; i < 40; i++) {
      this.#check(b);
      let here = null;
      try { here = new URL(page.url()); } catch { /* 넘어가는 중 */ }
      const there = here && here.host === want.host && here.pathname === want.pathname;
      if (there) {
        const html = await page.content().catch(() => ''); // 넘어가는 중이면 다시
        if (/id="eStockManageTable"/.test(html) && /품목\s*총/.test(html)) return html;
      } else if (i >= 6) return null; // 다른 곳으로 넘어가 3초가 지났다
      await sleep(500);
    }
    return null;
  }

  async #open() {
    const exe = this.browser();
    if (!exe) throw new Say(process.platform === 'win32' ? '엣지를 찾지 못했어요.' : '크롬을 찾지 못했어요.', 500);
    fs.mkdirSync(this.profile, { recursive: true });
    const { chromium } = await import('playwright-core');
    const portFile = path.join(this.profile, 'DevToolsActivePort');
    const attach = async () => {
      const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
      if (!(port > 0)) throw new Error('no port');
      return chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 10000 });
    };
    // 지난번에 띄운 창이 남아 있으면 그것을 쓴다
    let browser = await attach().catch(() => null), child = null;
    if (!browser) {
      fs.rmSync(portFile, { force: true });
      // 자동화 표시가 붙지 않게 사람이 켜는 것과 같은 방식으로 켠다
      child = spawn(exe, [`--user-data-dir=${this.profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', ...this.browserArgs, 'about:blank'], { stdio: 'ignore' });
      let dead = false;
      child.on('error', () => { dead = true; });
      for (let i = 0; i < 100 && !browser; i++) {
        await sleep(300);
        if (dead || this.job?.cancelled) break;
        if (fs.existsSync(portFile)) browser = await attach().catch(() => null);
      }
      if (!browser) { child.kill(); throw new Say(this.job?.cancelled ? '그만뒀어요.' : '브라우저를 열지 못했어요. 다시 눌러 주세요.', 500); }
    }
    const ctx = browser.contexts()[0];
    return {
      page: async () => ctx.pages()[0] ?? ctx.newPage(),
      urls: () => ctx.pages().map((p) => p.url()),
      lost: () => !browser.isConnected() || ctx.pages().length === 0,
      close: async () => {
        try { const s = await browser.newBrowserCDPSession(); await Promise.race([s.send('Browser.close'), sleep(3000)]); } catch { /* 이미 닫혔다 */ }
        await browser.close().catch(() => {});
        if (child && child.exitCode === null) { await Promise.race([new Promise((r) => child.once('exit', r)), sleep(3000)]); if (child.exitCode === null) child.kill(); }
        fs.rmSync(portFile, { force: true });
      },
    };
  }
}
