// 카페24 재고 화면을 읽는다. 브라우저를 우리 전용 자리로 띄우고, 로그인은 사람이 한다.
// 여는 화면은 로그인 화면과 재고 관리 화면뿐이고, 단추는 누르지 않는다.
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
/* 대답이 늦으면(확인 창이 떠 있거나 다른 쪽으로 넘어가는 중) null */
function quick(promise, ms = 3000) {
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, ms, null); });
  return Promise.race([Promise.resolve(promise).catch(() => null), late]).finally(() => clearTimeout(timer));
}

/* 창 하나를 띄운다. 앱과 브라우저는 둘만 아는 통로(pipe)로 이야기한다. 포트를 열면 이 PC의 다른 프로그램도 로그인된 창을 부릴 수 있다 */
export async function openWindow({ exe, profile, headless = false, onDialog = () => {} }) {
  const { chromium } = await import('playwright-core');
  const ctx = await chromium.launchPersistentContext(path.resolve(profile), {
    executablePath: exe, headless, viewport: null, chromiumSandbox: true, timeout: 60000,
    ignoreDefaultArgs: ['--enable-automation'], // 사람이 로그인하는 창이다
    args: ['--restore-last-session'],           // '이어서 열기'로 켜면 카페24 로그인이 다음번까지 남는다
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
  });
  let open = true, dialog = null;
  ctx.on('close', () => { open = false; });
  // 듣는 곳이 없으면 Playwright가 확인 창을 저절로 취소한다. 사람이 누를 때까지 그대로 둔다
  ctx.on('dialog', (d) => { dialog = d; onDialog(d); });
  const page = async () => ctx.pages()[0] ?? ctx.newPage();
  return {
    page,
    urls: () => ctx.pages().map((p) => p.url()),
    lost: () => !open || ctx.pages().length === 0,
    /* 사람이 눌러야 할 확인 창이 떠 있나 */
    async asking() {
      if (!dialog) return false;
      const p = dialog.page() ?? await page();
      if (p.isClosed() || await quick(p.evaluate(() => 1), 1000)) dialog = null;
      return dialog !== null;
    },
    /* 창을 내리거나('minimized') 다시 올린다('normal') */
    async window(state) {
      await quick((async () => {
        const s = await ctx.newCDPSession(await page());
        const { windowId } = await s.send('Browser.getWindowForTarget');
        await s.send('Browser.setWindowBounds', { windowId, bounds: { windowState: state } });
      })());
    },
    async close() {
      if (!open) return;
      // 다음에 이어서 열 때 관리자 화면이 저절로 뜨지 않게 빈 쪽 하나만 남긴다
      await quick((async () => { for (const p of ctx.pages().slice(1)) await p.close(); await ctx.pages()[0]?.goto('about:blank'); })());
      await quick(ctx.close(), 15000);
    },
  };
}

/* 읽는 사이에 쇼핑몰이 바뀌었다. 처음부터 다시 읽는다 */
class MallChanged extends Error {}

export class Cafe24 {
  /* job: null 또는 { phase: 'open'|'login'|'dialog'|'mall'|'read', page, from, to }
     lastMall: 연결 정보가 없을 때 지난번 쇼핑몰을 알려 주는 것 */
  constructor({ profile, linkFile, site = SITE, browser = findBrowser, headless = false, onDialog, lastMall = () => null, onChange = () => {}, loginTimeout = 10 * 60 * 1000 }) {
    Object.assign(this, { profile, linkFile, site, browser, headless, onDialog, lastMall, onChange, loginTimeout, job: null });
    this.link = readJson(linkFile, {}) ?? {};
  }
  get mall() { return typeof this.link.mall === 'string' && /^[a-z0-9-]+$/.test(this.link.mall) ? this.link.mall : null; }
  /* none 연결한 적 없음, in 연결됨, out 로그인이 풀림 */
  get state() { return !this.mall ? 'none' : this.link.out ? 'out' : 'in'; }
  #save(patch) { this.link = { ...this.link, ...patch }; writeFileSafe(this.linkFile, JSON.stringify(this.link), 0o600); this.onChange(); }
  #phase(phase, more = {}) {
    if (!this.job || (this.job.phase === phase && this.job.page === (more.page ?? null))) return;
    Object.assign(this.job, { page: null, from: null, to: null, phase, ...more });
    this.onChange();
  }
  cancel() { if (this.job) this.job.cancelled = true; }
  /* "지난번과 다른 쇼핑몰이에요. 이 쇼핑몰로 바꿀까요?"에 대한 답 */
  answerMall(yes) {
    if (this.job?.phase !== 'mall') throw new Say('이미 지나간 물음이에요.', 409);
    this.job.answer = yes === true;
  }

  connect() { return this.#work((b) => this.#waitLogin(b, this.site.login)); }

  /* 재고 화면을 끝까지 읽는다. { mall, rows }. 로그인이 풀려 있으면 사람이 로그인하기를 기다린다 */
  fetchStock() {
    return this.#work(async (b) => {
      if (!this.mall) await this.#waitLogin(b, this.site.login);
      for (;;) {
        const mall = this.mall;
        const getPage = async (n) => {
          for (let tries = 0; tries < 3; tries++) {
            this.#phase('read', { page: n });
            const html = await this.#stockHtml(b, mall, n);
            if (html) return html;
            await this.#waitLogin(b, null);
            if (this.mall !== mall) throw new MallChanged();
          }
          throw new Say('재고 화면을 열지 못했어요. 카페24에 로그인한 사람이 재고를 볼 수 있는지 확인해 주세요.', 502);
        };
        try {
          const rows = await readAllPages(getPage, { onPage: () => this.#check(b) });
          this.#save({ out: false });
          return { mall, rows };
        } catch (e) {
          if (e instanceof MallChanged) continue;
          if (!(e instanceof PageError)) throw e;
          console.error('재고 화면 읽기:', e.message);
          throw new Say('재고 화면에서 숫자를 다 읽지 못해서 저장하지 않았어요. 잠시 뒤에 다시 해 보고, 또 그러면 카페24 화면이 바뀐 것이니 만든 사람에게 알려 주세요.', 502);
        }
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
      this.#check(b);
      return await fn(b);
    } catch (e) {
      if (e instanceof Say) throw e;
      if (this.job.cancelled) throw new Say('그만뒀어요.', 409);
      if (b?.lost()) throw new Say(LOST, 409);
      console.error('카페24 오류:', String(e?.message ?? e).split('\n')[0]);
      throw new Say(/net::ERR_/.test(e?.message) ? '인터넷이 끊긴 것 같아요. 연결을 확인하고 다시 해 주세요.' : '카페24 화면을 열지 못했어요. 다시 눌러 주세요.', 502);
    } finally {
      await b?.close();
      this.job = null;
      this.onChange();
    }
  }

  async #open() {
    const exe = this.browser();
    if (!exe) throw new Say(process.platform === 'win32' ? '엣지를 찾지 못했어요.' : '크롬을 찾지 못했어요.', 500);
    fs.mkdirSync(this.profile, { recursive: true });
    try { return await openWindow({ exe, profile: this.profile, headless: this.headless, onDialog: this.onDialog }); } catch (e) {
      console.error('브라우저 열기:', String(e?.message ?? e).split('\n').slice(0, 3).join(' / '));
      throw new Say(/ProcessSingleton|existing browser session|user data directory is already in use/i.test(e?.message) ? '카페24 창이 이미 열려 있어요. 그 창을 닫고 다시 눌러 주세요.' : '브라우저를 열지 못했어요. 다시 눌러 주세요.', 500);
    }
  }

  async #go(b, url) {
    const page = await b.page();
    let bad = null;
    await quick(page.goto(url, { waitUntil: 'commit', timeout: 60000 }).catch((e) => { if (/net::ERR_(?!ABORTED)/.test(e.message)) bad = e; }), 30000);
    if (bad) throw bad;
    return page;
  }

  /* 창에서 관리자 화면이 뜰 때까지 기다린다 */
  async #waitLogin(b, url) {
    this.#phase('login');
    if (this.mall && !this.link.out) this.#save({ out: true });
    const until = Date.now() + this.loginTimeout;
    if (url) await quick((await this.#go(b, url)).bringToFront());
    // 방금 재고 화면에서 튕겨 나왔으면 주소가 아직 그대로일 수 있다. 조금 기다렸다가 보기 시작한다
    await sleep(1500);
    while (Date.now() < until) {
      this.#check(b);
      this.#phase(await b.asking() ? 'dialog' : 'login');
      const mall = b.urls().map((u) => this.site.mallOf(u)).find(Boolean);
      if (mall) { await this.#useMall(b, mall); return; }
      await sleep(600);
    }
    throw new Say('로그인을 기다리다 그만뒀어요. 다시 눌러 주세요.', 408);
  }

  /* 로그인한 쇼핑몰을 쓴다. 지난번과 다르면 먼저 묻는다 */
  async #useMall(b, mall) {
    const before = this.mall ?? this.lastMall();
    if (before && before !== mall) {
      this.job.answer = null;
      this.#phase('mall', { from: before, to: mall });
      await b.window('minimized'); // 물음은 대시보드에 뜬다
      const until = Date.now() + this.loginTimeout;
      while (this.job.answer === null && Date.now() < until) { this.#check(b); await sleep(200); }
      if (this.job.answer !== true) throw new Say('그만뒀어요. 쇼핑몰은 바꾸지 않았어요.', 409);
      await b.window('normal');
    }
    this.#save({ mall, out: false });
  }

  /* 재고 화면의 글. 로그인 화면으로 넘어가면 null */
  async #stockHtml(b, mall, n) {
    const url = this.site.stock(mall, n), want = new URL(url);
    const page = await this.#go(b, url);
    const until = Date.now() + this.loginTimeout;
    for (let i = 0; i < 40 && Date.now() < until; i++) {
      this.#check(b);
      if (await b.asking()) { this.#phase('dialog'); i--; await sleep(300); continue; }
      this.#phase('read', { page: n });
      let here = null;
      try { here = new URL(page.url()); } catch { /* 넘어가는 중 */ }
      if (here && here.host === want.host && here.pathname === want.pathname) {
        const html = await quick(page.content()) ?? '';
        if (/id="eStockManageTable"/.test(html) && /품목\s*총/.test(html)) return html;
      } else if (i >= 6) return null; // 다른 곳으로 넘어가 3초가 지났다
      await sleep(500);
    }
    return null;
  }
}
