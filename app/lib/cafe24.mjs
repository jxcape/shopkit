// 카페24 재고 화면을 읽는다. 브라우저를 우리 전용 자리로 띄운다.
// 로그인은 사람이 아무것도 붙이지 않은 보통 창에서 한다. 앱이 붙는 창은 로그인이 된 뒤 재고 화면을 읽을 때만 쓰고, 화면 없이(headless) 띄운다.
// 그래서 사람 눈에 창이 보이는 것은 로그인할 때 한 번뿐이다.
// 여는 화면은 로그인 화면, 재고 관리 화면, 상품 목록 화면(판매가·공급가·분류), 월별 매출 화면, 일별 매출 화면뿐이고, 단추는 누르지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { browserAt, listBrowsers, runnable } from './browser.mjs';
import { formValues, monthlyDefaults, PageError, readAllGoods, readAllPages, readDailyPage, readMonthlyPage, selectedRows } from './stockpage.mjs';
import { localDate, readJson, writeFileSafe } from './env.mjs';
import { Say } from './http.mjs';
import { endProcesses, holders, openPlain } from './plain.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NOT_MALL = new Set(['www', 'eclogin', 'login', 'user', 'auth', 'account', 'accounts', 'support', 'ecsupport', 'store', 'hosting', 'echosting', 'img', 'partners', 'developers', 'm']);

/* abc.cafe24.com이면 abc. 쇼핑몰이 아닌 카페24 주소면 null */
function mallHost(host) {
  const m = /^([a-z0-9][a-z0-9-]*)\.cafe24\.com$/.exec(host);
  return m && !NOT_MALL.has(m[1]) ? m[1] : null;
}

/* 목록 화면 주소의 뒤: 첫 쪽이고 거르는 것이 없으면 아무것도 붙이지 않는다 */
function listQuery(page, size, more = []) {
  const q = new URLSearchParams(more);
  if (size) q.set('limit', String(size));
  if (page > 1) q.set('page', String(page));
  const t = q.toString();
  return t ? `?${t}` : '';
}

/* 카페24의 주소들. 시험에서는 가짜 쇼핑몰로 바꾼다 */
export const SITE = {
  login: 'https://eclogin.cafe24.com/Shop/',
  // 목록 화면은 주소에 붙은 limit(N개씩보기)을 이 계정의 기억값으로 남긴다(2026-12-15 시험 쇼핑몰에서 확인, docs/cafe24.md).
  // 그래서 첫 쪽은 아무것도 붙이지 않고 열고, 둘째 쪽부터는 첫 쪽에 골라져 있던 수(size)를 그대로 붙인다. 쓰는 사람의 'N개씩보기'가 바뀌지 않는다
  stock: (mall, page = 1, size = null) => `https://${mall}.cafe24.com/disp/admin/shop1/product/ManageStockManage${listQuery(page, size)}`,
  // 상품 목록(상품 > 상품목록). category가 있으면 그 대분류와 그 아래 분류의 상품만(하위분류 포함검색)
  goods: (mall, page = 1, category = null, size = null) => `https://${mall}.cafe24.com/disp/admin/shop1/product/productmanage${listQuery(page, size, category ? [['category', category], ['sub_cate', 'T']] : [])}`,
  // 월별 매출(통계 > 매출분석 > 월별 매출). query가 없으면 기본 화면(최근 석 달)
  monthly: (mall, query = '') => `https://${mall}.cafe24.com/disp/admin/shop1/report/DailyMonthly${query ? `?${query}` : ''}`,
  // 일별 매출(통계 > 매출분석 > 일별 매출). query가 없으면 기본 화면(최근 7일)
  daily: (mall, query = '') => `https://${mall}.cafe24.com/disp/admin/shop1/report/DailyList${query ? `?${query}` : ''}`,
  /* 관리자 화면이면 몰 아이디, 아니면 null */
  mallOf(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (u.protocol !== 'https:') return null;
    return /^\/(disp\/)?admin\//.test(u.pathname) && !/login/i.test(u.pathname) ? mallHost(u.hostname) : null;
  },
  /* 이 브라우저가 들른 곳의 이름들 가운데 쇼핑몰 */
  mallsIn: (domains) => [...new Set(domains.map((d) => mallHost(d.replace(/^\./, ''))).filter(Boolean))],
};

const IN_USE = /ProcessSingleton|existing browser session|user data directory is already in use/i;
const EXTRA_TRIES = 3; // 상품 목록과 월별 매출을 못 읽었을 때 하루에 다시 읽는 횟수(처음 포함)
const NOT_YET = '로그인했는데도 재고 화면이 열리지 않아요. 카페24에 로그인한 사람이 재고를 볼 수 있는지 확인해 주세요.';
/* 대답이 늦으면(다른 쪽으로 넘어가는 중) null */
function quick(promise, ms = 3000) {
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, ms, null); });
  return Promise.race([Promise.resolve(promise).catch(() => null), late]).finally(() => clearTimeout(timer));
}

/* 앱이 붙는 창을 띄운다. 앱과 브라우저는 둘만 아는 통로(pipe)로 이야기한다. 포트를 열면 이 PC의 다른 프로그램도 로그인된 창을 부릴 수 있다.
   이 창에서는 로그인하지 않는다. 프로그램이 붙은 창은 구글이 로그인을 막는다(navigator.webdriver가 true다) */
export async function openWindow({ exe, profile, headless = false }) {
  const { chromium } = await import('playwright-core');
  const ctx = await chromium.launchPersistentContext(path.resolve(profile), {
    executablePath: exe, headless, viewport: null, chromiumSandbox: true, timeout: 60000,
    ignoreDefaultArgs: ['--enable-automation'], // 창 위에 '자동화 중' 띠를 띄우지 않는다
    args: ['--restore-last-session'],           // '이어서 열기'로 켜면 보통 창에서 한 카페24 로그인을 이어받는다
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
  });
  // 확인 창은 Playwright가 저절로 취소한다. 이 창에서는 무엇도 바꾸지 않으므로 취소가 맞다
  let open = true;
  ctx.on('close', () => { open = false; });
  const page = async () => ctx.pages()[0] ?? ctx.newPage();
  return {
    page,
    urls: () => ctx.pages().map((p) => p.url()),
    lost: () => !open || ctx.pages().length === 0,
    /* 쿠키가 있는 곳의 이름. 쿠키의 내용은 보지도 남기지도 않는다 */
    domains: async () => [...new Set((await quick(ctx.cookies()) ?? []).map((c) => c.domain))],
    /* 창을 내린다('minimized'). 사람이 보지 않아도 되는 창이다 */
    async window(state) {
      await quick((async () => {
        const s = await ctx.newCDPSession(await page());
        const { windowId } = await s.send('Browser.getWindowForTarget');
        await s.send('Browser.setWindowBounds', { windowId, bounds: { windowState: state } });
      })());
    },
    /* 우리 자리의 브라우저 설정에서 [시작할 때] '이전 세션의 탭 열기'를 켠다. 꺼져 있으면 사람이 마지막 창을 닫을 때 브라우저가 로그인을 지운다.
       실행할 때 주는 '이어서 열기'로는 막지 못하는 것을 윈도우 엣지에서 봤다 */
    async keepSignIn() {
      const p = await ctx.newPage();
      const done = await quick((async () => {
        await p.goto('chrome://settings/'); // 엣지에서는 edge://settings로 저절로 바뀐다
        return p.evaluate(() => new Promise((ok) => { chrome.settingsPrivate.setPref('session.restore_on_startup', 1, '', ok); }));
      })(), 8000);
      await quick(p.close());
      return done === true;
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
/* 창 없이 읽다가(quiet) 카페24 로그인이 풀린 것을 알았다. 로그인 창은 띄우지 않았다 */
export class LoginLost extends Say {
  constructor() { super('카페24 로그인이 풀렸어요. 다시 로그인하면 이어서 가져와요.', 409); }
}

export class Cafe24 {
  #win = null; // 지금 붙어 있는 창

  /* job: null 또는 { phase, page, from, to, browser }. browser는 창을 띄운 브라우저의 이름('크롬'). phase는
       open 여는 중, plain 보통 창에서 로그인하고 [로그인 완료]나 창 닫기를 기다림, closed 로그인하지 않고 창을 닫음(다시 열기를 기다림),
       check 로그인이 됐는지 보는 중, read 재고를 읽는 중, mall 다른 쇼핑몰이라 물어봄.
       notYet: [로그인 완료]를 눌렀는데 로그인이 안 돼 있어서 창을 다시 열었다
       quiet: 저절로 가져오는 중이다. 창을 띄우지 않고, 화면에도 안내를 띄우지 않는다
     dir: 브라우저들의 전용 자리를 두는 곳
     browsers: 쓸 브라우저들을 쓸 순서대로 알려 주는 것
     lastMall: 연결 정보가 없을 때 지난번 쇼핑몰을 알려 주는 것
     knownGoods(mall): 가장 최근 상품 목록 파일에 있는 상품코드들의 Set. 파일이 없거나 모르면 null
     headless: 앱이 붙는 창을 화면 없이 띄우나. 같은 전용 자리를 쓰므로 보통 창에서 한 로그인이 그대로 쓰인다
     hiddenMs: 창은 없는데 브라우저가 뒤에서 돌 때 끝내기까지 기다리는 시간. 로그인이 파일에 적히는 데 30초쯤 걸린다
     freeMs: 로그인 창을 띄우기 전에, 우리가 띄웠던 브라우저가 그 자리에서 나가기를 더 기다리는 시간. 넘으면 끝낸다
     holders: 그 자리를 쓰는 브라우저 본체의 프로세스 번호들 */
  constructor({ dir, linkFile, site = SITE, browsers = listBrowsers, headless = true, plain = openPlain, lastMall = () => null, knownGoods = () => null, onChange = () => {}, loginTimeout = 10 * 60 * 1000, hiddenMs = 35000, freeMs = 30000, holders: holding = holders }) {
    Object.assign(this, { dir, linkFile, site, browsers, headless, plain, lastMall, knownGoods, onChange, loginTimeout, hiddenMs, freeMs, holding, job: null });
    /* 남기는 것: mall 쇼핑몰, out 로그인이 풀렸나, exe 로그인한 브라우저, kept '이전 세션의 탭 열기'를 켜 둔 브라우저들 */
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
  /* [로그인 완료]: 우리가 보통 창을 닫고 로그인됐는지 본다. 창이 막 닫혀 이미 보는 중이면 그대로 둔다 */
  loginDone() {
    if (this.job?.phase === 'check' && this.job.other) { this.job.done = true; return; }
    if (this.job?.phase !== 'plain') throw new Say('이미 지나간 물음이에요.', 409);
    this.job.done = true;
  }
  /* 로그인하지 않고 닫은 창을 다시 연다 */
  reopen() {
    if (this.job?.phase !== 'closed') throw new Say('이미 지나간 물음이에요.', 409);
    this.job.reopen = true;
  }
  /* 다른 창 뒤에 숨은 보통 창을 앞으로 부른다 */
  async front() {
    if (this.job?.phase !== 'plain' || !this.job.other) throw new Say('지금은 열린 로그인 창이 없어요.', 409);
    if (!await this.job.other.front()) throw new Say('창을 앞으로 부르지 못했어요. 화면 맨 아래 작업 표시줄에서 찾아 주세요.', 409);
  }

  connect() { return this.#work(() => this.#plainLogin()); }

  /* 재고 화면을 끝까지 읽는다. { mall, rows }. 로그인이 풀려 있으면 사람이 보통 창에서 로그인하기를 기다린다.
     quiet(저절로 가져오기): 창을 하나도 띄우지 않는다. 로그인이 풀려 있으면 풀렸다고 적고 LoginLost로 끝낸다 */
  /* dailyHave(mall): 일별 매출을 이미 다 읽어 둔 지난 달들('YYYY-MM'의 Set). 그 달은 다시 읽지 않는다 */
  fetchStock({ quiet = false, dailyHave = () => new Set() } = {}) {
    return this.#work(async () => {
      if (!this.mall) { if (quiet) throw new LoginLost(); await this.#plainLogin(); }
      for (;;) {
        const mall = this.mall;
        const getPage = async (n, size) => {
          for (let tries = 0; tries < 2; tries++) {
            this.#phase('read', { page: n });
            const html = await this.#stockHtml(mall, n, 'read', size);
            if (html) return html;
            if (quiet) { this.#save({ out: true }); throw new LoginLost(); }
            await this.#plainLogin();
            if (this.mall !== mall) throw new MallChanged();
          }
          throw new Say(NOT_YET, 502);
        };
        try {
          const rows = await readAllPages(getPage, { onPage: () => this.#check() });
          this.#save({ out: false });
          // 상품 목록과 월별 매출은 하루에 한 번 읽는다(바뀌는 일이 드물고, 화면을 여럿 열어 가져오기가 길어진다). 못 읽은 것은 null.
          // 못 읽었으면 그날 다음 가져오기에서 다시 읽되 하루 세 번까지(화면이 바뀌어 늘 못 읽을 때 가져오기마다 길어지지 않게)
          const today = localDate(), was = this.link.extras?.on === today ? this.link.extras : { tries: 0 };
          if (was.ok || was.tries >= EXTRA_TRIES) {
            // 재고에 상품 목록 파일에 없는 상품이 있으면(그날 읽은 뒤에 등록한 상품) 상품 목록만 다시 읽는다. 못 읽어도 하루 세 번까지
            const known = this.site.goods ? this.knownGoods(mall) : null, again = was.again ?? 0;
            if (!known || again >= EXTRA_TRIES || rows.every((r) => known.has(r.code))) return { mall, rows, goods: null, monthly: null, daily: null };
            const goods = await this.#goods(mall);
            this.#save({ extras: { ...was, on: today, again: again + 1 } });
            return { mall, rows, goods, monthly: null, daily: null };
          }
          const goods = await this.#goods(mall), monthly = await this.#monthly(mall), daily = await this.#daily(mall, monthly, dailyHave(mall));
          this.#save({ extras: { on: today, ok: (goods !== null || !this.site.goods) && (monthly !== null || !this.site.monthly) && (daily !== null || !this.site.daily), tries: was.tries + 1 } });
          return { mall, rows, goods, monthly, daily };
        } catch (e) {
          if (e instanceof MallChanged) continue;
          if (!(e instanceof PageError)) throw e;
          console.error('재고 화면 읽기:', e.message);
          throw new Say('재고 화면에서 숫자를 다 읽지 못해서 저장하지 않았어요. 잠시 뒤에 다시 해 보고, 또 그러면 카페24 화면이 바뀐 것이니 만든 사람에게 알려 주세요.', 502);
        }
      }
    }, { quiet });
  }

  #check() {
    if (this.job?.cancelled) throw new Say('그만뒀어요.', 409);
  }

  /* 상품 목록의 판매가(공급가와 상품분류는 주인이 목록에 켜 두었으면). 재고를 다 읽은 뒤에 읽는다.
     상품분류 칸이 없으면 대분류마다 그 분류로 거른 목록을 읽어 상품의 대분류를 정한다(대분류 수만큼 화면을 더 연다).
     한 상품이 대분류 여럿에 들어 있으면 분류 고르는 칸에 먼저 나온 것. '미진열' 대분류는 쓰지 않는다.
     화면이 우리가 아는 모양이 아니거나 열리지 않으면 null(재고는 그대로 저장한다) */
  async #goods(mall) {
    if (!this.site.goods) return null;
    const list = (category = null) => {
      let first = null;
      return readAllGoods(async (n, size) => {
        this.#phase('goods', { page: n });
        const html = await this.#pageHtml(this.site.goods(mall, n, category, size), (h) => /판매가/.test(h) && /<table/i.test(h), 'goods', n, 16);
        if (!html) throw new PageError('상품 목록이 열리지 않음');
        return html;
      }, { onFirst: (p) => { first = p; } }).then((rows) => ({ rows, first }));
    };
    try {
      const { rows, first } = await list();
      if (!first.hasCategory) {
        const at = new Map();
        for (const c of first.categories.filter((x) => !/미진열/.test(x.name))) {
          for (const r of (await list(c.no)).rows) if (!at.has(r.code)) at.set(r.code, c.name);
        }
        for (const r of rows) r.category = at.get(r.code) ?? '';
      }
      return rows;
    } catch (e) {
      if (e instanceof Say) throw e; // 그만두기
      console.error('상품 목록 읽기:', String(e?.message ?? e).split('\n')[0]);
      return null;
    }
  }

  /* 월별 매출: 이번 달까지 12달. 매출이 없던 달은 0으로 채운다(표에는 매출이 있는 달만 나온다고 보고). 못 읽으면 null */
  async #monthly(mall) {
    if (!this.site.monthly) return null;
    const ready = (h) => /월별\s*매출내역/.test(h) && /<tbody/.test(h);
    try {
      this.#phase('monthly');
      const base = await this.#pageHtml(this.site.monthly(mall), ready, 'monthly', null, 16);
      if (!base) throw new PageError('월별 매출이 열리지 않음');
      const now = new Date(), months = [];
      for (let k = 11; k >= 0; k--) { const d = new Date(now.getFullYear(), now.getMonth() - k, 1); months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }
      const [sy, sm] = months[0].split('-'), [ey, em] = months.at(-1).split('-');
      const q = new URLSearchParams([...monthlyDefaults(base), ['sStartYear', sy], ['sStartMonth', sm], ['sEndYear', ey], ['sEndMonth', em], ['rows', '50']]);
      const html = await this.#pageHtml(this.site.monthly(mall, q.toString()), ready, 'monthly', null, 16);
      if (!html) throw new PageError('월별 매출이 열리지 않음');
      const got = new Map(readMonthlyPage(html).map((m) => [m.month, m]));
      return months.map((month) => got.get(month) ?? { month, orders: 0, items: 0, goods: 0, shipping: 0, discount: 0, coupon: 0, paid: 0, refund: 0, net: 0 });
    } catch (e) {
      if (e instanceof Say) throw e;
      console.error('월별 매출 읽기:', String(e?.message ?? e).split('\n')[0]);
      return null;
    }
  }

  /* 일별 매출: 이번 달과 지난달은 날마다 다시 읽고(그사이 늘거나 환불이 생긴다), 그 앞 열 달은 아직 다 읽지 않은 달 하나씩 읽어 채운다.
     월별 매출에서 매출이 하나도 없던 달은 열지 않고 날마다 0으로 둔다(매출이 없는 가게는 화면을 하나도 더 열지 않는다).
     기간은 주소의 sStartDate, sEndDate로 준다. 몇 줄씩 보기(rows)는 기본 화면에 골라져 있는 수를 그대로 쓰고, 기간을 그 수만큼씩 끊어 읽는다.
     그래서 쓰는 사람이 보는 '몇 줄씩 보기'는 바뀌지 않는다. 기간이 계정에 기억되는지는 아직 보지 못해서, 다 읽은 뒤 기본 화면의 기간을 그대로 붙여 한 번 더 연다.
     돌려주는 것: { months: 읽은 달들, rows: [{day, …}] }(읽은 달은 오늘까지 날마다 한 줄). 못 읽으면 null */
  async #daily(mall, monthly, have) {
    if (!this.site.daily) return null;
    const ready = (h) => /일별\s*매출내역/.test(h) && /<tbody/.test(h);
    const pad = (n) => String(n).padStart(2, '0'), now = new Date(), today = localDate(now);
    const months = [];
    for (let k = 0; k < 12; k++) { const d = new Date(now.getFullYear(), now.getMonth() - k, 1); months.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`); }
    const want = [...months.slice(0, 2), ...months.slice(2).filter((m) => !have.has(m)).slice(0, 1)];
    const sold = new Map((monthly ?? []).map((m) => [m.month, Boolean(m.orders || m.paid || m.net || m.refund)]));
    const daysOf = (month) => {
      const [y, m] = month.split('-').map(Number), end = new Date(y, m, 0).getDate(), out = [];
      for (let d = 1; d <= end; d++) { const day = `${month}-${pad(d)}`; if (day > today) break; out.push(day); }
      return out;
    };
    const zero = (day) => ({ day, orders: 0, items: 0, goods: 0, shipping: 0, discount: 0, coupon: 0, paid: 0, refund: 0, net: 0 });
    try {
      const rows = [];
      let base = null, checks = null, size = null;
      for (const month of want) {
        const days = daysOf(month);
        if (monthly && sold.get(month) === false) { rows.push(...days.map(zero)); continue; }
        if (!base) {
          this.#phase('daily');
          base = await this.#pageHtml(this.site.daily(mall), ready, 'daily', null, 16);
          if (!base) throw new PageError('일별 매출이 열리지 않음');
          checks = monthlyDefaults(base);
          size = Math.min(100, selectedRows(base) ?? 10);
        }
        for (let i = 0; i < days.length; i += size) {
          const part = days.slice(i, i + size);
          const q = new URLSearchParams([...checks, ['sStartDate', part[0]], ['sEndDate', part.at(-1)], ['rows', String(size)]]);
          const html = await this.#pageHtml(this.site.daily(mall, q.toString()), ready, 'daily', null, 16);
          if (!html) throw new PageError('일별 매출이 열리지 않음');
          const got = new Map(readDailyPage(html).map((r) => [r.day, r]));
          // 주소에 준 기간이 아닌 날이 나오면 기간이 먹지 않은 것이다(기본 화면의 최근 7일 등)
          if ([...got.keys()].some((d) => !part.includes(d))) throw new PageError('일별 매출 기간이 주소대로 바뀌지 않음');
          rows.push(...part.map((d) => got.get(d) ?? zero(d)));
        }
      }
      if (base) {
        const was = formValues(base, ['sStartDate', 'sEndDate', 'searchDateRange']);
        await this.#pageHtml(this.site.daily(mall, new URLSearchParams([...checks, ...Object.entries(was), ['rows', String(size)]]).toString()), ready, 'daily', null, 16);
      }
      return { months: want, rows };
    } catch (e) {
      if (e instanceof Say) throw e;
      console.error('일별 매출 읽기:', String(e?.message ?? e).split('\n')[0]);
      return null;
    }
  }

  async #work(fn, { quiet = false } = {}) {
    if (this.job) throw new Say('지금 카페24를 보는 중이에요. 잠시만 기다려 주세요.', 409);
    this.job = { phase: 'open', page: null, browser: null, cancelled: false, failed: new Set(), quiet };
    this.onChange();
    try { return await fn(); } catch (e) {
      if (e instanceof Say) throw e;
      if (this.job.cancelled) throw new Say('그만뒀어요.', 409);
      console.error('카페24 오류:', String(e?.message ?? e).split('\n')[0]);
      throw new Say(/net::ERR_/.test(e?.message) ? '인터넷이 끊긴 것 같아요. 연결을 확인하고 다시 해 주세요.' : '카페24 화면을 열지 못했어요. 다시 눌러 주세요.', 502);
    } finally {
      await this.#close();
      this.job = null;
      this.onChange();
    }
  }

  async #close() { const w = this.#win; this.#win = null; await w?.close(); }

  /* 이번에 쓸 브라우저. 카페24 로그인이 남아 있으면 그때의 브라우저를 그대로 쓴다. 기본 브라우저가 바뀌었다고 멀쩡한 로그인을 버리지 않는다.
     로그인을 새로 해야 하면 지금의 기본 브라우저를 쓴다. 띄우지 못한 것은 건너뛴다 */
  async #browser() {
    // 로그인한 브라우저를 알고 아직 실패하지 않았으면 기본 브라우저를 묻지 않는다(윈도우에서는 물을 때마다 PowerShell이 하나 돈다)
    const last = this.state === 'in' && fs.existsSync(this.link.exe ?? '') ? browserAt(this.link.exe) : null;
    const list = last && !this.job.failed.has(last.kind) ? [] : await (this.job.list ??= this.browsers());
    const b = [last, ...list].find((x) => x && !this.job.failed.has(x.kind));
    if (!b) throw new Say(this.job.failed.size ? '브라우저를 열지 못했어요. 다시 눌러 주세요.' : '크롬이나 엣지를 찾지 못했어요.', 500);
    if (this.job.browser !== b.label) { this.job.browser = b.label; this.onChange(); }
    return { ...b, run: runnable(b), profile: path.resolve(this.dir, b.folder) };
  }
  /* 앱이 붙는 창을 띄운다. 띄우지 못한 브라우저는 다음 것으로 */
  async #attach({ headless = this.headless } = {}) {
    for (let again = false; ;) {
      const b = await this.#browser();
      fs.mkdirSync(b.profile, { recursive: true });
      try {
        const w = { ...await openWindow({ exe: b.run, profile: b.profile, headless }), browser: b };
        this.#check();
        return w;
      } catch (e) {
        if (e instanceof Say) throw e;
        // 방금 닫힌 보통 창이 아직 정리되는 중일 수 있다
        if (this.job.tried && !again) { again = true; await sleep(3000); continue; }
        console.error(`${b.label} 열기:`, String(e?.message ?? e).split('\n').slice(0, 3).join(' / '));
        if (IN_USE.test(e?.message)) throw new Say('카페24 창이 이미 열려 있어요. 그 창을 닫고 다시 눌러 주세요.', 500);
        this.job.failed.add(b.kind); // 다음 브라우저로
      }
    }
  }
  /* 재고를 읽을 붙은 창. 사람이 볼 일이 없어 화면 없이 띄운다(화면이 있게 띄우는 시험에서는 작업 표시줄로 내려 둔다).
     기본 브라우저가 그사이 바뀌었으면 새로 연다 */
  async #window() {
    const b = await this.#browser();
    if (this.#win && this.#win.browser.kind !== b.kind) await this.#close();
    if (!this.#win) {
      this.#win = await this.#attach();
      if (!this.headless) await this.#win.window('minimized');
    }
    return this.#win;
  }

  async #go(url) {
    const page = await (await this.#window()).page();
    let bad = null;
    await quick(page.goto(url, { waitUntil: 'commit', timeout: 60000 }).catch((e) => { if (/net::ERR_(?!ABORTED)/.test(e.message)) bad = e; }), 30000);
    if (bad) throw bad;
    return page;
  }
  /* 열린 탭 가운데 관리자 화면의 쇼핑몰 */
  #adminMall() { return this.#win.urls().map((u) => this.site.mallOf(u)).find(Boolean) ?? null; }

  /* 로그인이 필요하다. 붙어 있던 창을 닫고, 같은 자리로 아무것도 붙이지 않은 보통 창을 띄워 사람이 로그인하게 한다.
     사람이 [로그인 완료]를 누르면 우리가 그 창을 닫고, 사람이 창을 닫으면 그대로, 다시 붙어서 로그인이 됐는지 본다.
     구글은 프로그램이 붙은 창의 로그인을 막기 때문이다 */
  async #plainLogin() {
    if (this.job.tried) throw new Say(NOT_YET, 409); // 한 번 로그인했는데 또 묻지 않는다
    this.job.tried = true;
    if (this.mall && !this.link.out) this.#save({ out: true });
    await this.#close();
    const b = await this.#keepSignIn();
    for (const until = Date.now() + this.loginTimeout; ;) {
      this.job.done = false;
      // 창이 보일 때까지는 '열린 창에서 로그인'이라고 하지 않는다(#untilClosed가 창을 보면 plain으로 바꾼다)
      this.#phase('open');
      await this.#free(b);
      const other = this.plain({ exe: b.run, profile: b.profile, url: this.site.login });
      this.job.other = other;
      try { await this.#untilClosed(other); this.#phase('check'); } finally { this.job.other = null; await other.end(); }
      this.#check();
      const mall = await this.#signedIn();
      if (mall) return this.#useMall(mall);
      await this.#close();
      // [로그인 완료]를 눌렀는데 로그인이 안 돼 있다. 알리고 창을 바로 다시 연다
      if (this.job.done) { this.job.notYet = true; continue; }
      // 로그인하지 않고 창을 닫았다. 다시 열지 묻는다
      this.job.notYet = false;
      this.job.reopen = false;
      this.#phase('closed');
      while (!this.job.reopen) {
        this.#check();
        if (Date.now() > until) throw new Say('로그인을 기다리다 그만뒀어요. 다시 눌러 주세요.', 408);
        await sleep(200);
      }
    }
  }
  /* 브라우저 설정에서 [시작할 때] '이전 세션의 탭 열기'를 켠다. 꺼져 있으면 사람이 보통 창을 닫을 때 브라우저가 로그인을 지운다.
     화면 없이 잠깐 붙어서 바꾸고, 브라우저마다 한 번만 한다. 쓸 브라우저를 돌려준다 */
  async #keepSignIn() {
    const b = await this.#browser();
    const kept = this.link.kept ?? (this.link.plain ? ['edge'] : []); // 엣지만 쓰던 때에는 적어 두지 않았다
    if (kept.includes(b.kind)) return b;
    await this.#free(b); // 앞서 읽던 창이 아직 나가는 중이면 이 자리에 붙지 못한다
    const w = await this.#attach({ headless: true });
    let set = false;
    try { set = await w.keepSignIn(); } finally { await w.close(); }
    // 바꾼 설정은 브라우저가 나가면서 파일에 남는다. 나가기 전에 끝내야 했으면 남았다고 믿지 않고 다음에 또 켠다
    const ended = (await this.#free(w.browser)) === 'ended';
    if (set && !ended) this.#save({ kept: [...new Set([...kept, w.browser.kind])] });
    else console.error(`${w.browser.label} 설정을 ${set ? '바꿨지만 브라우저를 끝내야 해서 남았는지 모름' : '바꾸지 못함'}: 창을 닫으면 로그인이 지워질 수 있음`);
    return w.browser; // 띄우지 못해 다른 브라우저로 물러났을 수 있다
  }
  /* 로그인 창을 띄우기 전에 그 자리를 쓰는 브라우저 본체가 다 나갔는지 본다. 크롬 계열은 같은 자리에 본체가 살아 있으면 새로 켠 것을 거기에 넘기고 끝나서,
     그 본체가 화면 없이 띄운 우리 창이면 로그인 창이 화면에 뜨지 않는다(크롬·엣지 모두 4/4. 느린 PC에서는 우리 창을 닫는 데 15초를 넘기기도 한다).
     남아 있으면 나가기를 기다리고, freeMs를 넘으면 닫아 달라고 한 뒤 끝낸다. 그 자리에는 우리가 띄운 브라우저만 뜬다.
     'free' 처음부터 비었다, 'waited' 기다리니 나갔다, 'ended' 끝냈다 */
  async #free(b) {
    let ids = await this.holding(b.run, b.profile);
    if (!ids.length) return 'free';
    const until = Date.now() + this.freeMs;
    while (ids.length && Date.now() < until) { this.#check(); await sleep(500); ids = await this.holding(b.run, b.profile); }
    if (!ids.length) return 'waited';
    console.error(`${b.label}: 숨은 창이 ${Math.round(this.freeMs / 1000)}초 넘게 남아 끝냄`);
    for (const force of [false, true]) {
      endProcesses(ids, force);
      for (let i = 0; i < 10 && ids.length; i++) { await sleep(500); ids = await this.holding(b.run, b.profile); }
      if (!ids.length) return 'ended';
    }
    throw new Say('로그인 창을 띄우지 못했어요. 잠시 뒤에 다시 눌러 주세요.', 500);
  }
  /* 보통 창이 닫힐 때까지 기다린다. 창이 없어지면 바로 '로그인을 확인하는 중'으로 보이고, 브라우저가 끝나면 넘어간다 */
  async #untilClosed(other) {
    const born = Date.now();
    let seen = false, hidden = 0, asked = 0;
    while (Date.now() - born < this.loginTimeout) {
      this.#check();
      const s = other.state();
      if (this.job.done && !asked) { asked = Date.now(); this.#phase('check'); other.close(); }
      if (asked) {
        if (s === 'none' || s === 'start') return; // 'start': 창이 뜨는 것을 보기 전에 눌렀다
        if (s === 'open' && Date.now() - asked > 15000) return; // 닫히지 않으면(묻는 창이 떴을 때 등) 끝낸다
      }
      if (s === 'open') { seen = true; hidden = 0; if (!asked) this.#phase('plain'); }
      if (s === 'none' && seen) return;
      // 창을 한 번도 못 봤다. 켜지자마자 스스로 다시 켜지며 잠깐 사라지는 브라우저도 있어(엣지) 조금 기다린다. 창이 없는데 '열린 창에서 로그인'이라고 하지 않는다
      if (!seen && !asked && Date.now() - born > (s === 'none' ? 15000 : 30000)) throw new Say('로그인 창을 띄우지 못했어요. 다시 눌러 주세요.', 500);
      // 창이 없어졌다. 브라우저가 곧 끝나거나, 끝나지 않고 뒤에서 계속 도는 설정이다
      if (s === 'hidden' && seen) {
        hidden ||= Date.now();
        this.#phase('check');
        if (Date.now() - hidden > this.hiddenMs) return;
      }
      await sleep(150);
    }
    throw new Say('로그인을 기다리다 그만뒀어요. 다시 눌러 주세요.', 408);
  }
  /* 다시 붙은 창이 로그인돼 있으면 그 쇼핑몰, 아니면 null */
  async #signedIn() {
    const b = await this.#window();
    const look = async (ms) => {
      let last = null, since = 0;
      for (const until = Date.now() + ms; Date.now() < until; await sleep(300)) {
        this.#check();
        const mall = this.#adminMall();
        if (mall && mall === last && Date.now() - since > 1000) return mall; // 잠깐 떴다가 로그인 화면으로 튕기는 것은 아니다. 재고 화면이 열리는지 뒤에서 또 본다
        if (mall !== last) { last = mall; since = Date.now(); }
      }
      return null;
    };
    // 닫은 창에 떠 있던 관리자 화면이 되살아난다. 저장해 둔 글이 보이는 것일 수 있어 재고 화면이 열리는지까지 본다
    const tried = new Set([null]);
    const inside = async (mall) => !tried.has(mall) && tried.add(mall) && await this.#stockHtml(mall, 1, 'check');
    for (const mall of [await look(4000), this.mall ?? this.lastMall()]) if (await inside(mall)) return mall;
    // 처음 연결하는데 관리자 화면이 되살아나지 않았으면, 들른 쇼핑몰에서 찾는다
    for (const mall of this.site.mallsIn(await b.domains()).slice(0, 5)) if (await inside(mall)) return mall;
    await this.#go(this.site.login);
    const late = await look(5000);
    tried.delete(late); // 이번에는 로그인 화면에서 저절로 넘어왔다
    return late && await inside(late) ? late : null;
  }

  /* 로그인한 쇼핑몰을 쓴다. 지난번과 다르면 먼저 묻는다 */
  async #useMall(mall) {
    const before = this.mall ?? this.lastMall();
    if (before && before !== mall) {
      this.job.answer = null;
      this.#phase('mall', { from: before, to: mall });
      const until = Date.now() + this.loginTimeout;
      while (this.job.answer === null && Date.now() < until) { this.#check(); await sleep(200); }
      if (this.job.answer !== true) throw new Say('그만뒀어요. 쇼핑몰은 바꾸지 않았어요.', 409);
    }
    this.#save({ mall, out: false, exe: this.#win.browser.exe });
  }

  /* 재고 화면의 글. 로그인 화면으로 넘어가면 null */
  #stockHtml(mall, n, phase = 'read', size = null) {
    return this.#pageHtml(this.site.stock(mall, n, size), (html) => /id="eStockManageTable"/.test(html) && /품목\s*총/.test(html), phase, n);
  }
  /* 관리자 화면 하나의 글. ready(html)이 참이 될 때까지 0.5초마다 tries번 본다. 다른 곳으로 넘어가거나 끝까지 아니면 null */
  async #pageHtml(url, ready, phase, n, tries = 40) {
    // 0.5초마다 tries번 보던 것과 같은 시간을 기다리되, 더 자주(0.15초마다) 본다. 쪽이 많을 때 한 쪽에 0.5초씩 더 걸리지 않게.
    // 글을 다 받기 전(document.readyState가 loading)에는 받지 않는다. 표 머리만 오고 줄이 아직 안 온 쪽을 읽으면 수가 모자란다
    const want = new URL(url);
    const page = await this.#go(url);
    const start = Date.now(), until = start + tries * 500;
    while (Date.now() < until) {
      this.#check();
      this.#phase(phase, { page: n });
      let here = null;
      try { here = new URL(page.url()); } catch { /* 넘어가는 중 */ }
      if (here && here.host === want.host && here.pathname.toLowerCase() === want.pathname.toLowerCase()) {
        // 물어보지 못하면(넘어가는 중이라 대답이 없으면) 전처럼 글을 본다. 'loading'이라고 대답할 때만 기다린다
        const parsed = await quick(page.evaluate(() => document.readyState), 1500);
        const html = parsed === 'loading' ? '' : await quick(page.content()) ?? '';
        if (ready(html)) return html;
      } else if (Date.now() - start > 3000) return null; // 다른 곳으로 넘어가 3초가 지났다
      await sleep(150);
    }
    return null;
  }


}
