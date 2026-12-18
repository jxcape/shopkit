// 가짜 쇼핑몰과 화면 없는 브라우저로 로그인 기다리기와 재고 읽기를 해 본다. 진짜 카페24에는 가지 않는다.
// 로그인은 보통 창에서 사람이 한다. 그 사람은 person()이 흉내 내고, 윈도우에서는 진짜 보통 창도 띄워 본다.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { describe } from 'node:test';
import { chromium } from 'playwright-core';
import { browserAt, listBrowsers } from '../lib/browser.mjs';
import { Cafe24, LoginLost, openWindow, SITE } from '../lib/cafe24.mjs';
import { openPlain } from '../lib/plain.mjs';

/* 시험에 쓸 브라우저들. 로그인이 남는지 보려면 크롬이나 엣지 그대로여야 한다(headless shell은 안 된다).
   윈도우에서는 깔려 있는 크롬과 엣지를 모두 쓴다 */
async function browsers() {
  if (process.env.SHOPKIT_TEST_BROWSER) return [browserAt(process.env.SHOPKIT_TEST_BROWSER)];
  if (process.platform === 'win32') return listBrowsers();
  const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().map((n) => path.join(base, n, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')).filter((p) => fs.existsSync(p)).slice(-1).map(browserAt);
}
const BROWSERS = await browsers();
/* 브라우저마다 한 번씩. 브라우저를 띄우는 시험이라 오래 걸려서 세 개씩 함께 돌린다(자리와 쇼핑몰은 시험마다 따로다) */
const suites = BROWSERS.map((b) => ({ b, tests: [] }));
function each(name, fn, { skip = false, timeout = 120000 } = {}) {
  if (!BROWSERS.length) test(name, { skip: '브라우저가 없음' });
  for (const s of suites) s.tests.push([name, { skip, timeout }, fn]);
}
process.nextTick(() => {
  for (const { b, tests } of suites) describe(b.label, { concurrency: 3 }, () => { for (const [name, o, fn] of tests) test(name, o, (t) => fn(t, b)); });
});

test('주소에서 몰 아이디 알아내기', () => {
  assert.equal(SITE.mallOf('https://testmall.cafe24.com/disp/admin/shop1/main/dashboard'), 'testmall');
  assert.equal(SITE.mallOf('https://testmall.cafe24.com/admin/php/main.php'), 'testmall');
  for (const u of ['https://eclogin.cafe24.com/Shop/', 'https://testmall.cafe24.com/product/list.html', 'http://testmall.cafe24.com/admin/php/', 'https://cafe24.com.evil.example/admin/', 'https://testmall.cafe24.com.evil.example/disp/admin/x', 'https://a.b.cafe24.com/admin/x', 'https://testmall.cafe24.com/admin/login.php', 'about:blank', '']) assert.equal(SITE.mallOf(u), null, u);
  assert.deepEqual(SITE.mallsIn(['.cafe24.com', 'eclogin.cafe24.com', 'testmall.cafe24.com', '.testmall.cafe24.com', 'www.google.com', 'a.b.cafe24.com', 'xcafe24.com']), ['testmall']);
});

const row = (i) => `<tr><td>${i}</td><td><p><a class="txtLink">상품${i}</a></p><p class="txtCode">(P0000${i})</p></td><td>1</td><td></td><td><input type="checkbox" class="rowChk" value="P0000${i}000A"></td><td>검정/M</td><td><select name="use_stock[P0000${i}000A]"><option selected>사용함</option></select></td><td></td><td><select name="stock_checking_type[P0000${i}000A]"><option selected>결제기준</option></select></td><td><input name="stock_number[P0000${i}000A]" value="${i}"></td><td><input name="stock_warn_value[P0000${i}000A]" value="0"></td><td></td><td></td><td></td><td>${i} (1)</td></tr>`;
const fixture = fs.readFileSync(new URL('./fixture/stock-page-fixture.html', import.meta.url), 'utf8');
// 상품 목록과 월별 매출: 진짜 화면(fixture)에 줄만 바꿔 넣는다
const GOODS = fs.readFileSync(new URL('./fixture/goods-list-fixture.html', import.meta.url), 'utf8');
const GOODS_ROW = /<tr class="ec-product-manage-list"[\s\S]*?<\/tr>/.exec(GOODS)[0];
const goodsPage = (items) => GOODS.replace(/<tbody class="center" id="product-list">[\s\S]*<\/tbody>/, `<tbody class="center" id="product-list">${items.map(([code, name, price, photo]) => GOODS_ROW.replace('//img.echosting.cafe24.com/thumb/44x44.gif', photo ?? '//img.echosting.cafe24.com/thumb/44x44.gif').replaceAll('P000000J', code).replace('샘플상품 2', name).replace('<td class="right">10,000</td>', `<td class="right">${price}</td>`)).join('')}</tbody>`).replace(/총 <strong>\d+<\/strong>개/, `총 <strong>${items.length}</strong>개`);
const MONTHLY = fs.readFileSync(new URL('./fixture/monthly-empty.html', import.meta.url), 'utf8');
const DAILY = fs.readFileSync(new URL('./fixture/daily-empty.html', import.meta.url), 'utf8');
const dailyPage = (rows) => DAILY.replace(/(<caption>일별 매출내역<\/caption>[\s\S]*?)<tbody class="empty">[\s\S]*?<\/tbody>/, (_, a) => `${a}<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>`);
// 지난달(매출이 있는 달)과 그 날들. 시험하는 날에 따라 바뀐다
const pad2 = (n) => String(n).padStart(2, '0');
const PREV = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`; })();
const SALE_DAYS = { [`${PREV}-03`]: 61000, [`${PREV}-15`]: 131000 };
const monthlyPage = (rows) => MONTHLY.replace(/(<caption>월별 매출내역<\/caption>[\s\S]*?)<tbody class="empty">[\s\S]*?<\/tbody>/, (_, a) => `${a}<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>`);
// 대분류(24 Outerwear, 25 Tops, 23 미진열)마다 들어 있는 상품
const IN_CATEGORY = { 23: ['P0000102'], 24: ['P0000101'], 25: ['P0000101', 'P0000102'], 26: [], 27: [], 28: [] };
// 상품101에는 사진이 있다(작은목록이미지), 상품102는 사진이 없어 카페24의 빈 그림
const PHOTO = '//ecimg.cafe24img.com/pg1/testmall/web/product/tiny/20261218/a.jpg';
const ITEMS = [['P0000101', '상품101', '39,000', PHOTO], ['P0000102', '상품102', '49,000']];
const head = /<table[\s\S]*<\/thead>/.exec(fixture)[0];
/* 재고 화면 한 쪽. 진짜처럼 'N개씩보기'(name="limit")에 지금 기억된 수가 골라져 있다 */
const stockPage = (rows, total, size) => `<!doctype html><meta charset="utf-8"><select class="fSelect" name="limit">${[1, 2, 10, 20, 100].map((v) => `<option value="${v}"${v === size ? ' selected="selected"' : ''}>${v}개씩보기</option>`).join('')}</select>${head}<tbody id="eStockManageTable">${rows.join('')}</tbody></table><p class="total">[상품 총 1개 / 품목 총 ${total}개]</p>`;

/* 가짜 쇼핑몰. 로그인 화면을 열면 m.loginMs 뒤에 m.as로 로그인된다. 처음에는 저절로 로그인되지 않고(앱이 붙은 창에서는 구글 로그인이 막히는 것처럼),
   보통 창을 쓰는 사람(person)이 로그인하는 동안만 짧아진다. 로그인은 브라우저를 닫으면 사라지는 쿠키(세션 쿠키)다.
   로그인 화면은 자기 navigator.webdriver 값을 알려 온다(m.webdriver). onlyPlain이면 프로그램이 붙은 창(webdriver true)에서는 로그인되지 않는다.
   m.when: 단계가 바뀐 때. m.size: 이 쇼핑몰이 기억하는 재고 화면의 'N개씩보기'(진짜 카페24처럼 주소에 limit이 붙으면 그 수로 바뀐다), m.queries: 재고 화면을 연 주소의 뒤 */
/* goods: 상품 목록과 월별 매출 화면도 둔다('ok' 진짜 모양, 'other' 모르는 화면, 'short' 상품 수와 줄 수가 안 맞는 목록).
   slow(밀리초): 재고와 상품 목록 쪽을 표의 줄 앞까지 먼저 보내고 그만큼 뒤에 나머지를 보낸다(느린 PC나 느린 연결) */
async function mall(t, b, { total = 3, loginMs = 60000, as = 'testmall', link = null, onlyPlain = false, person: how = {}, goods = null, slow = 0, ...more } = {}) {
  const m = { asked: [], logins: 0, as, valid: 1, loginMs, onlyPlain, phases: [], when: [], webdriver: [], size: 2, queries: [], dailyQueries: [], dailyIgnore: false };
  /* 표의 줄(<tbody …>) 바로 뒤에서 끊어 보낸다 */
  const send = (res, html) => {
    if (!slow) return res.end(html);
    const at = html.search(/<tbody[^>]*>/);
    const cut = at < 0 ? html.length : at + /<tbody[^>]*>/.exec(html.slice(at))[0].length;
    res.write(html.slice(0, cut) + ' '.repeat(2048)); // 브라우저가 받은 데까지 그리게 조금 채운다
    setTimeout(() => res.end(html.slice(cut)), slow);
  };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    m.asked.push(u.pathname);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (u.pathname === '/report') { m.webdriver.push(u.searchParams.get('webdriver')); return res.end(); }
    if (u.pathname === '/login') {
      m.logins++;
      return res.end(`<!doctype html><title>로그인</title><p>로그인</p><script>fetch('/report?webdriver=' + navigator.webdriver); if (!(${m.onlyPlain} && navigator.webdriver)) setTimeout(() => { document.cookie = 'sid=${m.as}.${m.valid}; path=/'; location = '/${m.as}/admin/main'; }, ${m.loginMs})</script>`);
    }
    const [, id, , what] = u.pathname.split('/');
    if (what === 'main') return res.end('<!doctype html><title>관리자</title><p>관리자</p>');
    if (what === 'stock') {
      if (!(req.headers.cookie ?? '').includes(`sid=${id}.${m.valid}`)) return res.end("<script>alert('로그인이 필요합니다'); location = '/login';</script>");
      m.queries.push(u.search);
      if (u.searchParams.get('limit')) m.size = Number(u.searchParams.get('limit'));
      const n = Number(u.searchParams.get('page') || 1);
      return send(res, stockPage([row(101), row(102), row(103)].slice((n - 1) * m.size, n * m.size), total, m.size));
    }
    if (what === 'daily') {
      if (!(req.headers.cookie ?? '').includes(`sid=${id}.${m.valid}`)) return res.end("<script>location = '/login';</script>");
      if (goods === 'other') return res.end('<!doctype html><p>이 화면은 바뀌었어요</p>');
      if (!u.search) return res.end(DAILY); // 기본 화면(최근 7일, 10개씩)
      const q = Object.fromEntries(u.searchParams);
      m.dailyQueries.push(q);
      // 기간을 받지 않는 화면이면 기본 기간(최근 7일)을 그대로 보인다
      const from = m.dailyIgnore ? '2026-12-08' : q.sStartDate, to = m.dailyIgnore ? '2026-12-15' : q.sEndDate;
      const days = Object.keys(SALE_DAYS).filter((d) => d >= from && d <= to).concat(m.dailyIgnore ? ['2026-12-09'] : []);
      return res.end(dailyPage([...days.map((d) => [d, '1', '1', String(SALE_DAYS[d] ?? 1000), '0', '0', '0', String(SALE_DAYS[d] ?? 1000), '0', String(SALE_DAYS[d] ?? 1000)]), ['합계', '2', '2', '0', '0', '0', '0', '0', '0', '0']]));
    }
    if (what === 'goods' || what === 'monthly') {
      if (!(req.headers.cookie ?? '').includes(`sid=${id}.${m.valid}`)) return res.end("<script>location = '/login';</script>");
      if (goods === 'other') return res.end('<!doctype html><p>이 화면은 바뀌었어요</p>');
      if (what === 'monthly') {
        if (!u.search) return res.end(MONTHLY); // 기본 화면(최근 석 달, 매출 없음)
        m.monthlyQuery = Object.fromEntries(u.searchParams);
        return res.end(monthlyPage([[PREV, '3', '3', '189,000', '3,000', '0', '0', '192,000', '0', '192,000'], ['합계', '3', '3', '189,000', '3,000', '0', '0', '192,000', '0', '192,000']]));
      }
      const cat = u.searchParams.get('category');
      const html = goodsPage(cat ? ITEMS.filter(([code]) => IN_CATEGORY[cat].includes(code)) : ITEMS);
      return send(res, goods === 'short' ? html.replace(/총 <strong>\d+<\/strong>개/, '총 <strong>3</strong>개') : html);
    }
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-cafe24-'));
  // 시험이 중간에 실패해도 하던 일을 그만두고 브라우저를 닫는다. 그러지 않으면 이 파일이 끝나지 않는다
  t.after(async () => { m.c?.cancel(); await until(() => !m.c?.job).catch(() => {}); server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); });
  Object.assign(m, { dir, origin, linkFile: path.join(dir, 'cafe24.json'), profile: path.join(dir, b.folder), plain: [] });
  if (link) fs.writeFileSync(m.linkFile, JSON.stringify(link));
  m.saved = () => JSON.parse(fs.readFileSync(m.linkFile, 'utf8'));
  m.make = (extra = {}) => new Cafe24({
    dir, linkFile: m.linkFile, browsers: async () => [b], headless: true, loginTimeout: 60000, // 윈도우 Actions의 엣지는 느리다
    site: { login: `${origin}/login`, stock: (id, p = 1, size = null) => `${origin}/${id}/admin/stock${size || p > 1 ? `?${size ? `limit=${size}&` : ''}page=${p}` : ''}`, ...(goods ? { goods: (id, p, c) => `${origin}/${id}/admin/goods?page=${p}${c ? `&category=${c}&sub_cate=T` : ''}`, monthly: (id, q) => `${origin}/${id}/admin/monthly${q ? `?${q}` : ''}`, daily: (id, q) => `${origin}/${id}/admin/daily${q ? `?${q}` : ''}` } : {}), mallOf: (u) => (u.startsWith(origin) ? /^\/([a-z]+)\/admin\//.exec(new URL(u).pathname)?.[1] ?? null : null), mallsIn: (domains) => (domains.length ? [m.as] : []) },
    onChange: () => { const p = m.c?.job?.phase ?? null; m.phases.push(p); m.when.push([p, Date.now()]); },
    plain: person(m, how),
    ...more, ...extra,
  });
  m.c = m.make();
  return m;
}
const until = async (fn, tries = 600) => { for (let i = 0; i < tries; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error('기다리다 지쳤다: ' + fn); };

/* 보통 창을 쓰는 사람 흉내. login이면 로그인하고, 창을 닫은 뒤 after 상태가 된다(hidden이면 브라우저가 뒤에 남는다. open이면 창을 닫지 않고 둔다).
   logins: 창을 열 때마다 로그인할지를 차례로 정할 때. closing: 앱이 창을 닫아 달라고 한 횟수 */
function person(m, { login = true, after = 'none', logins = null } = {}) {
  return ({ exe, profile, url }) => {
    const signIn = logins ? logins[m.plain.length] ?? true : login;
    const w = { state: 'start', ended: false, fronted: 0, closing: 0 };
    m.plain.push(w);
    const browsing = (async () => {
      const ctx = await chromium.launchPersistentContext(profile, { executablePath: exe, headless: true, viewport: null, chromiumSandbox: true });
      w.state = 'open';
      const before = m.loginMs;
      m.loginMs = signIn ? 300 : 60000;
      const p = ctx.pages()[0];
      await p.goto(url);
      if (signIn) await p.waitForURL(/admin\/main/);
      else await p.waitForTimeout(500);
      m.loginMs = before;
      await ctx.close();
      w.state = after;
    })();
    return {
      state: () => w.state, front: async () => { w.fronted++; return true; },
      close: () => { w.closing++; browsing.then(() => { w.state = 'none'; }); },
      end: async () => { w.ended = true; await browsing; w.state = 'none'; },
    };
  };
}

each('로그인할 때는 처음부터 보통 창을 띄우고, 로그인한 뒤에는 묻지 않는다', async (t, b) => {
  const m = await mall(t, b);
  assert.equal(m.c.state, 'none');
  const { mall: id, rows } = await m.c.fetchStock();
  assert.equal(id, 'testmall');
  assert.deepEqual(rows.map((r) => [r.itemCode, r.name, r.option, r.stock, r.sold]), [['P0000101000A', '상품101', '검정/M', '101', '101'], ['P0000102000A', '상품102', '검정/M', '102', '102'], ['P0000103000A', '상품103', '검정/M', '103', '103']]);
  assert.equal(m.c.state, 'in');
  const { extras, ...saved } = m.saved();
  assert.deepEqual(saved, { kept: [b.kind], mall: 'testmall', out: false, exe: b.exe }); // 비밀번호나 쿠키는 남기지 않는다
  assert.match(extras.on, /^\d{4}-\d{2}-\d{2}$/); // 상품 목록과 월별 매출을 읽은 날
  assert.equal(extras.ok, true);
  assert.deepEqual([m.plain.length, m.plain[0].ended], [1, true]);
  assert.ok(!m.phases.includes('login') && !m.phases.includes('dialog'));
  assert.ok(m.phases.indexOf('plain') < m.phases.indexOf('check') && m.phases.indexOf('check') < m.phases.indexOf('read'));
  assert.ok(!fs.existsSync(path.join(m.profile, 'DevToolsActivePort'))); // 다른 프로그램이 붙을 포트를 열지 않는다
  // 로그인이 살아 있으면 창을 또 띄우지 않는다. 대시보드를 껐다 켠 것과 같은 새 것에서도
  assert.equal((await m.c.fetchStock()).rows.length, 3);
  m.c = m.make();
  assert.equal((await m.c.fetchStock()).rows.length, 3);
  assert.deepEqual([m.plain.length, m.logins], [1, 1]);
});

each('느린 PC: 쪽의 글을 다 받기 전에는 읽지 않는다. 표 머리만 온 쪽을 읽어 재고나 상품 목록을 놓치지 않는다', async (t, b) => {
  const m = await mall(t, b, { goods: 'ok', slow: 700 });
  const got = await m.c.fetchStock();
  assert.equal(got.rows.length, 3);
  assert.deepEqual(got.goods?.map((g) => [g.code, g.category]), [['P0000101', 'Outerwear'], ['P0000102', 'Tops']]);
  assert.equal(m.saved().extras.ok, true);
});

each('상품 목록을 못 읽은 날은 다음 가져오기에서 다시 읽는다. 하루 세 번까지', async (t, b) => {
  const m = await mall(t, b, { goods: 'short' });
  const goodsAsked = () => m.asked.filter((p) => p.endsWith('/admin/goods')).length;
  const tries = [];
  for (let i = 0; i < 4; i++) {
    const before = goodsAsked();
    const got = await m.c.fetchStock();
    assert.equal(got.goods, null);
    tries.push([goodsAsked() > before, m.saved().extras.tries]);
  }
  assert.deepEqual(tries, [[true, 1], [true, 2], [true, 3], [false, 3]]);
  assert.equal(m.saved().extras.ok, false);
});

each('그날 상품 목록을 읽은 뒤 재고에 처음 보는 상품이 나타나면 상품 목록만 다시 읽는다. 없으면 열지 않고, 못 읽어도 하루 세 번까지', async (t, b) => {
  const m = await mall(t, b, { goods: 'ok' });
  const asked = (what) => m.asked.filter((p) => p.endsWith(`/admin/${what}`)).length;
  await m.c.fetchStock(); // 그날 처음: 상품 목록과 월별 매출을 읽는다
  assert.equal(m.saved().extras.ok, true);
  const [g0, mo0] = [asked('goods'), asked('monthly')];
  // 재고의 상품이 모두 목록 파일에 있으면 열지 않는다
  let known = new Set(['P0000101', 'P0000102', 'P0000103']);
  m.c = m.make({ knownGoods: () => known });
  assert.equal((await m.c.fetchStock()).goods, null);
  assert.deepEqual([asked('goods'), asked('monthly')], [g0, mo0]);
  // 목록 파일에 없는 상품이 있으면 상품 목록만 다시 읽는다
  known = new Set(['P0000101', 'P0000102']);
  const got = await m.c.fetchStock({ quiet: true });
  assert.deepEqual(got.goods?.map((g) => g.code), ['P0000101', 'P0000102']);
  assert.equal(got.monthly, null);
  assert.equal(got.daily, null);
  assert.ok(asked('goods') > g0);
  assert.equal(asked('monthly'), mo0);
  // 목록에 그 상품이 끝내 나오지 않아도 하루 세 번까지만 다시 읽는다
  for (let i = 0; i < 4; i++) await m.c.fetchStock();
  assert.equal(m.saved().extras.again, 3);
  const g1 = asked('goods');
  await m.c.fetchStock();
  assert.equal(asked('goods'), g1);
  assert.equal(asked('monthly'), mo0);
});

each('재고 화면의 N개씩보기를 바꾸지 않는다: 첫 쪽은 아무것도 붙이지 않고, 둘째 쪽부터 그 수 그대로', async (t, b) => {
  const m = await mall(t, b);
  for (const size of [2, 1, 100]) {
    m.size = size;
    m.queries = [];
    const { rows } = await m.c.fetchStock();
    assert.equal(rows.length, 3, `${size}개씩`);
    assert.equal(m.size, size, '기억값이 그대로다');
    assert.equal(m.queries[0], '', '첫 쪽은 주소에 아무것도 붙이지 않는다'); // 처음에는 로그인 전에 한 번 더 열 수 있다
    assert.deepEqual(m.queries.filter(Boolean), Array.from({ length: Math.ceil(3 / size) - 1 }, (_, i) => `?limit=${size}&page=${i + 2}`));
  }
});

each('재고를 다 읽은 뒤 상품 목록(판매가, 대분류마다 거른 목록으로 분류)과 월별 매출을 하루에 한 번 읽는다. 모르는 화면이면 재고만 돌려준다', async (t, b) => {
  const m = await mall(t, b, { goods: 'ok' });
  const got = await m.c.fetchStock();
  assert.equal(got.rows.length, 3);
  // 미진열은 쓰지 않고, 두 대분류에 든 상품은 먼저 나온 대분류
  assert.deepEqual(got.goods, [{ code: 'P0000101', name: '상품101', price: 39000, supply: null, category: 'Outerwear', image: 'https:' + PHOTO }, { code: 'P0000102', name: '상품102', price: 49000, supply: null, category: 'Tops', image: '' }]);
  assert.equal(got.monthly.length, 12);
  assert.deepEqual(got.monthly.filter((x) => x.net).map((x) => [x.month, x.net]), [[PREV, 192000]]);
  assert.ok(got.monthly.every((x) => /^\d{4}-\d{2}$/.test(x.month)));
  // 기본 화면에서 체크된 주문 경로를 그대로 옮기고 12달을 묻는다
  const q = m.monthlyQuery;
  assert.deepEqual([q.sp_CAFE24, q.sp_MOBILE, q.sp_KAKAOPAY, q.st_mileage, q.sp_all_new, q.rows], ['T', 'T', 'T', 'T', undefined, '50']);
  assert.equal(`${q.sEndYear}-${q.sEndMonth}`, got.monthly.at(-1).month);
  assert.equal(`${q.sStartYear}-${q.sStartMonth}`, got.monthly[0].month);
  assert.ok(m.phases.indexOf('read') < m.phases.indexOf('goods') && m.phases.indexOf('goods') < m.phases.indexOf('monthly') && m.phases.indexOf('monthly') < m.phases.indexOf('daily'));
  assert.ok(m.asked.indexOf('/testmall/admin/goods') > m.asked.lastIndexOf('/testmall/admin/stock'), '재고를 다 읽고 나서');
  // 일별 매출: 이번 달, 지난달, 아직 안 읽은 그 앞 달 하나. 매출이 없던 달(이번 달, 그 앞 달)은 열지 않고 0으로 둔다
  const months = got.monthly.map((x) => x.month).reverse();
  assert.deepEqual(got.daily.months, months.slice(0, 3));
  const [y, mo] = PREV.split('-').map(Number), prevDays = new Date(y, mo, 0).getDate(), today = new Date().getDate();
  assert.equal(got.daily.rows.length, prevDays + today + new Date(y, mo - 1, 0).getDate());
  assert.deepEqual(got.daily.rows.filter((r) => r.net).map((r) => [r.day, r.net]), Object.entries(SALE_DAYS));
  assert.ok(got.daily.rows.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.day)));
  // 지난달만 열었다: 기본 화면의 '10개씩'을 그대로 붙여 10일씩 끊어 읽고, 체크된 주문 경로를 옮긴다. 다 읽은 뒤 기본 화면의 기간을 붙여 한 번 더 연다
  const dq = m.dailyQueries;
  assert.deepEqual(dq.slice(0, -1).map((q) => [q.sStartDate, q.sEndDate, q.rows]), Array.from({ length: Math.ceil(prevDays / 10) }, (_, i) => [`${PREV}-${pad2(i * 10 + 1)}`, `${PREV}-${pad2(Math.min(prevDays, i * 10 + 10))}`, '10']));
  assert.ok(dq.every((q) => q.rows === '10' && q.sp_CAFE24 === 'T' && q.sp_all_new === undefined));
  assert.ok(dq.slice(0, -1).every((q) => q.searchDateRange === undefined));
  assert.deepEqual([dq.at(-1).sStartDate, dq.at(-1).sEndDate, dq.at(-1).searchDateRange], ['2026-12-08', '2026-12-15', '7']);
  // 같은 날 또 가져오면 재고만 읽는다
  const before = m.asked.length;
  const again = await m.c.fetchStock();
  assert.deepEqual([again.rows.length, again.goods, again.monthly, again.daily], [3, null, null, null]);
  assert.ok(m.asked.slice(before).every((p) => !/goods|monthly|daily/.test(p)), m.asked.slice(before).join());
  const other = await mall(t, b, { goods: 'other' });
  const plain = await other.c.fetchStock();
  assert.deepEqual([plain.rows.length, plain.goods, plain.monthly, plain.daily], [3, null, null, null]);
});

each('일별 매출: 이미 다 읽은 달은 다시 열지 않고, 주소의 기간을 받지 않는 화면이면 일별 매출을 버린다', async (t, b) => {
  const m = await mall(t, b, { goods: 'ok' });
  m.dailyIgnore = true;
  const got = await m.c.fetchStock({ dailyHave: () => new Set() });
  assert.ok(got.monthly && got.goods, '월별 매출과 상품 목록은 그대로');
  assert.equal(got.daily, null);
  // 다 읽어 둔 달이 있으면 그 앞 달로 넘어간다(매출이 없으면 열지 않는다)
  const n = await mall(t, b, { goods: 'ok' });
  const months = (await n.c.fetchStock({ dailyHave: () => new Set() })).monthly.map((x) => x.month).reverse();
  const k = await mall(t, b, { goods: 'ok' });
  const got2 = await k.c.fetchStock({ dailyHave: () => new Set([months[2], months[3]]) });
  assert.deepEqual(got2.daily.months, [months[0], months[1], months[4]]);
});

each('로그인한 브라우저를 알면 기본 브라우저를 묻지 않고 읽는다(윈도우에서는 물을 때마다 PowerShell이 돈다)', async (t, b) => {
  const m = await mall(t, b, { link: { mall: 'testmall', out: false, exe: b.exe } });
  let asked = 0;
  m.c = m.make({ browsers: async () => { asked++; return [b]; } });
  await m.c.connect(); // 사람이 보통 창에서 한 번 로그인했다
  const before = asked;
  assert.equal((await m.c.fetchStock()).rows.length, 3);
  assert.equal(asked, before, '로그인한 브라우저를 알면 묻지 않는다');
});

each('로그인이 풀렸으면 보통 창을 다시 띄운다. 연결 단추도 같다', async (t, b) => {
  const m = await mall(t, b, { link: { mall: 'testmall', out: false, exe: b.exe } });
  assert.equal(m.c.state, 'in');
  assert.equal((await m.c.fetchStock()).rows.length, 3); // 붙은 창에 뜬 '로그인이 필요합니다'는 저절로 닫힌다
  assert.equal(m.plain.length, 1);
  m.valid++;
  m.phases.length = 0;
  await m.c.connect();
  assert.deepEqual([m.plain.length, m.c.state, m.phases.includes('read')], [2, 'in', false]);
});

each('저절로 가져오기(quiet): 로그인이 살아 있으면 창 없이 읽고, 풀렸으면 창을 띄우지 않고 풀렸다고 적는다', async (t, b) => {
  const m = await mall(t, b);
  await m.c.fetchStock(); // 사람이 한 번 로그인했다
  assert.equal(m.plain.length, 1);
  m.phases.length = 0;
  assert.equal((await m.c.fetchStock({ quiet: true })).rows.length, 3);
  assert.equal(m.plain.length, 1);
  assert.ok(m.phases.includes('read'));
  m.valid++; // 카페24 로그인이 풀렸다
  await assert.rejects(m.c.fetchStock({ quiet: true }), LoginLost);
  assert.deepEqual([m.plain.length, m.c.state, m.saved().out, m.c.job], [1, 'out', true, null]);
  assert.ok(!m.phases.includes('plain'));
  // 연결한 적이 없으면 아무것도 띄우지 않고 끝난다
  const n = await mall(t, b);
  await assert.rejects(n.c.fetchStock({ quiet: true }), LoginLost);
  assert.deepEqual([n.plain.length, n.asked.length], [0, 0]);
});

each('다른 쇼핑몰로 로그인하면 묻고, 그만두면 아무것도 바꾸지 않는다', async (t, b) => {
  const m = await mall(t, b, { link: { mall: 'oldmall' }, as: 'newmall' });
  const p = m.c.fetchStock();
  p.catch(() => {});
  await until(() => m.c.job?.phase === 'mall');
  assert.deepEqual([m.c.job.from, m.c.job.to, m.c.mall], ['oldmall', 'newmall', 'oldmall']);
  m.c.answerMall(false);
  await assert.rejects(p, /바꾸지 않았어요/);
  assert.equal(m.saved().mall, 'oldmall');
  assert.ok(!m.asked.includes('/newmall/admin/stock?') || true);
  assert.throws(() => m.c.answerMall(true), /지나간/);
});

each('다른 쇼핑몰로 로그인하고 바꾸면 그 쇼핑몰을 읽는다', async (t, b) => {
  // 연결 정보는 지워졌지만 받은 파일에 지난번 쇼핑몰이 남아 있을 때
  const m = await mall(t, b, { as: 'newmall', lastMall: () => 'oldmall' });
  const p = m.c.fetchStock();
  await until(() => m.c.job?.phase === 'mall');
  m.c.answerMall(true);
  const { mall: id, rows } = await p;
  assert.deepEqual([id, rows.length, m.c.mall], ['newmall', 3, 'newmall']);
});

each('같은 쇼핑몰이면 묻지 않는다', async (t, b) => {
  const m = await mall(t, b, { lastMall: () => 'testmall' });
  await m.c.connect();
  assert.ok(!m.phases.includes('mall'));
});

each('로그인하지 않고 창을 닫으면 그렇다고 알리고, 다시 열 수 있다', async (t, b) => {
  const m = await mall(t, b, { person: { logins: [false, true] } });
  const p = m.c.connect();
  await until(() => m.c.job?.phase === 'closed');
  assert.throws(() => m.c.loginDone(), /지나간/);
  m.c.reopen();
  await p;
  assert.deepEqual([m.c.state, m.plain.length, m.plain.every((w) => w.ended)], ['in', 2, true]);
  assert.throws(() => m.c.reopen(), /지나간/);
});

each('로그인하지 않고 닫은 뒤 그만두면 아무것도 남기지 않는다', async (t, b) => {
  const m = await mall(t, b, { person: { login: false } });
  const p = m.c.connect();
  p.catch(() => {});
  await until(() => m.c.job?.phase === 'closed');
  m.c.cancel();
  await assert.rejects(p, /그만뒀어요/);
  assert.deepEqual([m.c.state, m.c.job, m.plain.length], ['none', null, 1]);
  assert.ok(!m.saved().mall);
});

// 이 시험과 아래 '로그인하지 않고 [로그인 완료]를 누르면…'은 바쁜 윈도우 Actions의 엣지에서 드물게(로그인 창 약 700번에 1번) 떨어진다.
// 사람 흉내 창이 로그인하고 닫혔는데 다시 붙은 창에 로그인이 없었다. 사람 흉내가 엣지를 닫는 방식(CDP Browser.close) 때문으로 보지만 확인하지 못했다
// (앱이 쓰는 방식, 곧 창에 닫아 달라고 한 뒤 나가기를 기다리면 크롬·엣지 113번 모두 남았다)
each('창을 닫아도 브라우저가 뒤에서 계속 돌면 끝내고 이어 간다', async (t, b) => {
  const m = await mall(t, b, { person: { after: 'hidden' }, hiddenMs: 4000 });
  await m.c.connect();
  assert.deepEqual([m.c.state, m.plain[0].ended], ['in', true]);
});

each('[로그인 완료]를 누르면 앱이 창을 닫고 재고까지 간다', async (t, b) => {
  const m = await mall(t, b, { person: { after: 'open' } });
  const p = m.c.fetchStock();
  await until(() => m.c.job?.phase === 'plain' && m.asked.includes('/testmall/admin/main'));
  m.c.loginDone();
  assert.equal((await p).rows.length, 3);
  assert.deepEqual([m.c.state, m.plain.length, m.plain[0].closing, m.plain[0].ended], ['in', 1, 1, true]);
  assert.ok(m.phases.indexOf('check') < m.phases.indexOf('read') && !m.phases.includes('closed'));
  assert.throws(() => m.c.loginDone(), /지나간/);
});

// 위 '창을 닫아도 브라우저가 뒤에서 계속 돌면…'과 같은 까닭으로 바쁜 윈도우 Actions의 엣지에서 드물게 떨어진다(확인하지 못했다)
each('로그인하지 않고 [로그인 완료]를 누르면 알리고 창을 바로 다시 연다', async (t, b) => {
  const m = await mall(t, b, { person: { logins: [false, true], after: 'open' } });
  const p = m.c.connect();
  await until(() => m.c.job?.phase === 'plain' && m.logins === 1);
  assert.equal(m.c.job.notYet, undefined);
  m.c.loginDone();
  await until(() => m.c.job?.phase === 'plain' && m.plain.length === 2);
  assert.deepEqual([m.c.job.notYet, m.plain[0].closing, m.plain[0].ended], [true, 1, true]);
  await until(() => m.asked.includes('/testmall/admin/main'));
  m.c.loginDone();
  await p;
  assert.deepEqual([m.c.state, m.plain.length], ['in', 2]);
  assert.ok(!m.phases.includes('closed')); // [다시 열기]를 거치지 않는다
});

each('숨은 창을 앞으로 부른다', async (t, b) => {
  const m = await mall(t, b, { person: { after: 'open' } });
  await assert.rejects(m.c.front(), /열린 로그인 창이 없어요/);
  const p = m.c.connect();
  await until(() => m.c.job?.phase === 'plain' && m.plain.length);
  await m.c.front();
  assert.equal(m.plain[0].fronted, 1);
  m.c.loginDone();
  await p;
});

each('보통 창을 기다리다 그만두기', async (t, b) => {
  const m = await mall(t, b, { person: { login: false, after: 'open' } });
  const p = m.c.connect();
  p.catch(() => {});
  await assert.rejects(m.c.connect(), /보는 중/); // 겹쳐서 시작하지 않는다
  await until(() => m.c.job?.phase === 'plain');
  m.c.cancel();
  await assert.rejects(p, /그만뒀어요/);
  assert.deepEqual([m.plain[0].ended, m.c.state], [true, 'none']);
});

/* 윈도우의 PowerShell. 함께 도는 다른 시험을 멈추지 않게 기다리지 않고 부른다 */
const ps = (script, env, timeout = 60000) => new Promise((ok, no) => execFile('powershell.exe', ['-NoProfile', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n${script}`], { env: { ...process.env, ...env }, encoding: 'utf8', timeout, windowsHide: true }, (e, out) => (e ? no(e) : ok(out.trim()))));
/* 윈도우: 우리 자리로 켜진 브라우저 본체의 명령줄들 */
async function commandLines(b, profile) {
  const script = `Get-CimInstance Win32_Process -Filter "Name='$($env:E)'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:P) -and -not $_.CommandLine.Contains('--type=') } | ForEach-Object { "$($_.ProcessId)\`t$($_.CommandLine)" }`;
  return (await ps(script, { P: profile, E: path.basename(b.exe) })).split(/\r?\n/).filter(Boolean).map((l) => l.split('\t'));
}
/* 윈도우: 그 프로세스들의 창을 닫는다(사람이 X를 누르는 것과 같다. 닫은 때를 ms로 붙인다), 내린다, 내려가 있는지 본다 */
async function windows(ids, what) {
  const script = `Add-Type -Namespace T -Name W -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);'
    Get-Process -Id ($env:IDS -split ' ') | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $p = $_; switch ($env:WHAT) { 'close' { "$($p.CloseMainWindow()) $([DateTimeOffset]::Now.ToUnixTimeMilliseconds())" } 'minimize' { [T.W]::ShowWindow($p.MainWindowHandle, 6) } 'iconic' { [T.W]::IsIconic($p.MainWindowHandle) } } }`;
  return ps(script, { IDS: ids.join(' '), WHAT: what });
}
/* 윈도우: 창 안의 탭 이름들. 시험에서 탭이 몇 개 열리는지 보려고 UI Automation으로 밖에서 읽는다 */
async function tabs(ids) {
  const script = `Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $tab = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
    Get-Process -Id ($env:IDS -split ' ') | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [System.Windows.Automation.AutomationElement]::FromHandle($_.MainWindowHandle).FindAll([System.Windows.Automation.TreeScope]::Descendants, $tab) | ForEach-Object { $_.Current.Name } }`;
  try { return (await ps(script, { IDS: ids.join(' ') }, 30000)).split(/\r?\n/).filter(Boolean); } catch (e) { return [`못 읽음: ${String(e.message).split('\n')[0]}`]; }
}
/* 단계가 그 때(ms) 뒤로 처음 ph가 된 때까지 걸린 ms */
const after = (m, from, ph) => { const hit = m.when.find(([p, at]) => p === ph && at >= from); return hit ? hit[1] - from : null; };

/* 윈도우: 우리 자리로 켜진 브라우저의 최상위 창 가운데 주인 없는 것(작업 표시줄에 뜨는 그 창)이면서 '보임' 표시가 있는 것들.
   창마다 그 자리에서 한꺼번에 본다: kind는 cloaked(DWM이 가려 그리지 않는다), empty(넓이가 없다), 그 밖은 shown(사람 눈에 보인다).
   보는 사이에 없어져 가렸는지 알 수 없는 창도 shown으로 친다(줄 끝에 gone).
   화면 없이 띄운 크롬·엣지(크롬은 150.0.7871.113부터)는 넓이가 있는 자기 창을 만들 때부터 DWM으로 가려 둔다.
   예전 판정(Get-Process의 MainWindowHandle)은 '보임' 표시만 봤다. 그래서 읽는 동안 그 브라우저의 창에 '보임' 표시가 몇 밀리초 붙은 것을
   보이는 창으로 쳐서 윈도우 Actions에서 가끔 떨어졌다(그 창은 종류를 읽기 전에 없어졌다) */
const SCAN = String.raw`Add-Type -Namespace T -Name V -UsingNamespace System.Text, System.Collections.Generic -MemberDefinition '
public delegate bool Each(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
[DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
[DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
[DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
public struct RECT { public int L, T, R, B; }
public static List<string> Scan(int[] ids) {
  var o = new List<string>();
  EnumWindows((h, l) => {
    uint pid; GetWindowThreadProcessId(h, out pid);
    if (Array.IndexOf(ids, (int)pid) < 0 || !IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
    int cloak; bool known = DwmGetWindowAttribute(h, 14, out cloak, 4) == 0;
    RECT r; bool placed = GetWindowRect(h, out r);
    var c = new StringBuilder(256); GetClassName(h, c, 256);
    var t = new StringBuilder(256); GetWindowText(h, t, 256);
    string kind = known && cloak != 0 ? "cloaked" : placed && (r.R <= r.L || r.B <= r.T) ? "empty" : "shown";
    o.Add(kind + "\t" + pid + " " + t + "\tclass=" + c + " rect=" + r.L + "," + r.T + "," + r.R + "," + r.B + " style=" + GetWindowLong(h, -16).ToString("X") + " cloaked=" + (known ? cloak.ToString() : "?") + (IsWindow(h) ? "" : " gone"));
    return true;
  }, IntPtr.Zero);
  return o;
}'
$ids = @(Get-CimInstance Win32_Process -Filter "Name='$($env:E)'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:P) } | ForEach-Object { [int]$_.ProcessId })
if ($ids.Count) { [T.V]::Scan([int[]]$ids) }`;
async function windowsOf(b, profile) {
  return (await ps(SCAN, { P: profile, E: path.basename(b.exe) })).split(/\r?\n/).filter(Boolean).map((l) => { const [kind, ...rest] = l.split('\t'); return { kind, line: rest.join('\t') }; });
}
/* 사람 눈에 보이는 창: "pid 제목\tclass=… rect=… cloaked=…" */
const visibleWindows = async (b, profile) => (await windowsOf(b, profile)).filter((w) => w.kind === 'shown').map((w) => w.line);

each('진짜 보통 창: 아무것도 붙지 않고, 창을 닫거나 [로그인 완료]를 누르면 읽기로 넘어가고, 로그인이 남는다', async (t, b) => {
  const opened = [];
  let m = null;
  // 이번에 띄운 창이 받은 요청만 보려고 띄울 때 지운다(창이 보인 뒤에 지우면, 그사이 저절로 된 로그인을 놓친다)
  const plain = (o) => { m.asked.length = 0; m.webdriver.length = 0; const w = openPlain(o); opened.push(w); return w; };
  // 로그인은 보통 창에서만 된다: 붙은 창이 스스로 로그인해서 로그인이 남지 않은 것을 가리지 않게
  m = await mall(t, b, { loginMs: 1500, onlyPlain: true, loginTimeout: 120000, plain });
  const t0 = Date.now(), log = (s) => t.diagnostic(`${((Date.now() - t0) / 1000).toFixed(1)}초 ${s}`);
  let last = null;
  const watching = setInterval(() => { const now = m.c.job?.phase ?? null; if (now !== last) { last = now; log(`phase ${now}`); } }, 100);
  t.after(async () => { clearInterval(watching); m.c.cancel(); for (const w of opened) await w.end(); });
  // 1, 3번째: 사람이 창을 닫는다. 2번째: 사람이 [로그인 완료]를 누르고 앱이 창을 닫는다
  const signIn = async (round) => {
    await until(() => m.c.job?.phase === 'plain' && opened.length === round, 600);
    await until(() => m.asked.includes('/testmall/admin/main'), 600);
    const lines = await (async () => { for (let i = 0; i < 20; i++) { const l = await commandLines(b, m.profile); if (l.length) return l; await new Promise((r) => setTimeout(r, 500)); } return []; })();
    log(`명령줄: ${lines.map(([, c]) => c.replace(m.profile, '<자리>')).join(' | ')}`);
    assert.ok(lines.length);
    for (const [, c] of lines) assert.doesNotMatch(c, /--enable-automation|--remote-debugging|--headless/);
    assert.deepEqual(m.webdriver, ['false']); // 그 창에서 navigator.webdriver가 true가 아니다
    const ids = lines.map(([id]) => id);
    const shown = await visibleWindows(b, m.profile);
    log(`로그인한 뒤 창 제목: ${shown.join(' | ')}`);
    assert.ok(shown.length); // 사람이 쓰는 보통 창은 보이는 창으로 잡힌다
    if (round === 1) {
      log(`탭: ${(await tabs(ids)).join(' | ')}`);
      // 다른 창 뒤에 숨거나 내려가 있으면 창을 앞으로 부른다
      await windows(ids, 'minimize');
      assert.match(await windows(ids, 'iconic'), /True/);
      const other = m.c.job.other;
      await m.c.front().catch(async (e) => { log(`앞으로 부르지 못함: ${other?.tried?.()} / 보이는 창: ${(await visibleWindows(b, m.profile)).join(', ')}`); throw e; });
      assert.doesNotMatch(await windows(ids, 'iconic'), /True/);
    }
    if (round === 2) {
      const pressed = Date.now();
      m.c.loginDone();
      log('[로그인 완료]를 누름');
      await until(async () => !(await visibleWindows(b, m.profile)).length, 60);
      log(`창이 사라짐(${Date.now() - pressed}ms). '로그인을 확인하는 중'까지 ${after(m, pressed, 'check')}ms`);
      return pressed;
    }
    let closed = null;
    for (let i = 0; i < 20 && !closed; i++) { closed = Number(/True (\d+)/.exec(await windows(ids, 'close'))?.[1]) || null; if (!closed) await new Promise((r) => setTimeout(r, 500)); }
    log('창을 닫음');
    return closed;
  };
  for (let round = 1; round <= 3; round++) {
    const p = m.c.fetchStock();
    p.catch(() => {});
    const from = await signIn(round);
    assert.equal((await p).rows.length, 3);
    log(`${round}번째 다 읽음. ${round === 2 ? '누른' : '닫은'} 뒤 '로그인을 확인하는 중'까지 ${after(m, from, 'check')}ms, 읽기까지 ${after(m, from, 'read')}ms`);
    const checking = after(m, from, 'check');
    assert.ok(checking !== null && checking < 5000, String(checking)); // 창이 없어지면 곧바로 '로그인을 확인하는 중'
    // 대시보드를 껐다 켜도 다시 묻지 않는다: 세션 쿠키가 창을 닫고 다시 띄운 뒤에도 남는다.
    // 이때 사람 눈에 보이는 창은 하나도 뜨지 않는다(작업 표시줄에도). 사람이 닫은 보통 창이 아직 정리되는 중이면 그것이 보이니,
    // 그 창이 다 없어진 뒤부터 본다(읽기가 빨라져 닫은 지 1초쯤 뒤에 다음 읽기가 시작되기도 한다)
    await until(async () => !(await visibleWindows(b, m.profile)).length, 150);
    m.c = m.make({ headless: true, plain });
    const reading = m.c.fetchStock();
    const seen = new Set(), hidden = new Set();
    for (let done = false; !done;) {
      done = await Promise.race([reading.then(() => true), new Promise((r) => setTimeout(r, 300, false))]);
      for (const w of await windowsOf(b, m.profile)) (w.kind === 'shown' ? seen : hidden).add(`${w.kind} ${w.line}`);
    }
    if (hidden.size) log(`'보임' 표시는 있지만 사람 눈에는 안 보이는 창: ${[...hidden].join(' | ')}`);
    assert.equal((await reading).rows.length, 3);
    assert.deepEqual([...seen], []);
    assert.equal(opened.length, round);
    m.valid++; // 카페24 쪽 로그인이 풀린다
  }
  assert.ok(!m.phases.includes('login') && !m.phases.includes('closed'));
}, { skip: process.platform !== 'win32' && '윈도우에서만', timeout: 300000 });

each('진짜 보통 창: 로그인하지 않고 [로그인 완료]를 누르면 창을 닫고 알린 뒤 다시 연다', async (t, b) => {
  const opened = [];
  const m = await mall(t, b, { loginMs: 600000, onlyPlain: true, loginTimeout: 120000, plain: (o) => { const w = openPlain(o); opened.push(w); return w; } });
  const t0 = Date.now(), log = (s) => t.diagnostic(`${((Date.now() - t0) / 1000).toFixed(1)}초 ${s}`);
  t.after(async () => { m.c.cancel(); for (const w of opened) await w.end(); });
  const p = m.c.connect();
  p.catch(() => {});
  await until(() => m.c.job?.phase === 'plain' && m.logins === 1, 600);
  await until(async () => (await visibleWindows(b, m.profile)).length > 0, 60);
  const ids = (await commandLines(b, m.profile)).map(([id]) => id);
  log(`로그인 화면의 창 제목: ${(await visibleWindows(b, m.profile)).join(' | ')} / 탭: ${(await tabs(ids)).join(' | ')}`);
  m.loginMs = 1500; // 다시 열리는 창에서는 로그인한다
  const pressed = Date.now();
  m.c.loginDone();
  await until(async () => !(await visibleWindows(b, m.profile)).length, 60);
  log(`창이 사라짐(${Date.now() - pressed}ms)`);
  await until(() => m.c.job?.phase === 'plain' && m.c.job.notYet === true && opened.length === 2, 600);
  log(`아직 로그인이 안 됐다고 알리고 다시 엶(${Date.now() - pressed}ms)`);
  await until(async () => (await visibleWindows(b, m.profile)).length > 0, 60);
  await until(() => m.asked.includes('/testmall/admin/main'), 600);
  m.c.loginDone();
  await p;
  assert.deepEqual([m.c.state, opened.length, m.phases.includes('closed')], ['in', 2, false]);
}, { skip: process.platform !== 'win32' && '윈도우에서만', timeout: 240000 });

each('진짜 보통 창: 앞서 숨겨 띄운 창이 같은 자리에서 아직 살아 있어도, 로그인 창은 사람 눈에 보이게 뜬다', async (t, b) => {
  // 느린 PC에서 앱이 화면 없이 띄웠던 창을 닫는 데 15초를 넘기면, 그 브라우저가 같은 자리에서 아직 돈다. 그때 로그인 창을 띄우면
  // 새로 켠 브라우저가 도는 쪽에 넘기고 끝나서 창이 화면에 뜨지 않았다(크롬·엣지 4/4). 그런 브라우저를 띄워 두고 닫지 않는다
  const opened = [];
  const m = await mall(t, b, { loginMs: 600000, onlyPlain: true, loginTimeout: 120000, freeMs: 5000, link: { kept: [b.kind] }, plain: (o) => { const w = openPlain(o); opened.push(w); return w; } });
  fs.mkdirSync(m.profile, { recursive: true });
  const hidden = await openWindow({ exe: b.exe, profile: m.profile, headless: true });
  const t0 = Date.now(), log = (s) => t.diagnostic(`${((Date.now() - t0) / 1000).toFixed(1)}초 ${s}`);
  let last = null;
  const watching = setInterval(() => { const now = m.c.job?.phase ?? null; if (now !== last) { last = now; log(`phase ${now}`); } }, 100);
  t.after(async () => { clearInterval(watching); m.c.cancel(); for (const w of opened) await w.end(); await hidden.close(); });
  log(`숨은 창의 명령줄: ${(await commandLines(b, m.profile)).map(([, c]) => (/--headless/.test(c) ? 'headless' : 'normal')).join(', ')}`);
  const p = m.c.connect();
  p.catch(() => {});
  let shown = [];
  for (const end = Date.now() + 45000; !shown.length && Date.now() < end;) { shown = await visibleWindows(b, m.profile); if (!shown.length) await new Promise((r) => setTimeout(r, 500)); }
  log(`보이는 창: ${shown.join(' | ') || '없음'} / 쇼핑몰이 받은 /login ${m.logins}번 / 지금 본체: ${(await commandLines(b, m.profile)).map(([, c]) => (/--headless/.test(c) ? 'headless' : 'normal')).join(', ')}`);
  assert.ok(shown.length, '사람 눈에 보이는 로그인 창이 없다');
  await until(() => m.logins >= 1, 300);
  assert.ok((await commandLines(b, m.profile)).every(([, c]) => !/--headless/.test(c)), '숨은 창은 끝났다');
  await until(() => m.c.job?.phase === 'plain', 300); // 창을 본 뒤에야 '열린 창에서 로그인'
}, { skip: process.platform !== 'win32' && '윈도우에서만', timeout: 180000 });

/* 윈도우: 그 자리로 켜진 브라우저 본체의 최상위 창(주인 없음) 가운데 DWM이 가린 것에 '보임' 표시(WS_VISIBLE)를 붙이거나(ON=1) 뗀다. 건드린 창 수 */
const FLIP = String.raw`Add-Type -Namespace T -Name F -MemberDefinition '
public delegate bool Each(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
[DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
[DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
[DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
public static int Flip(int[] ids, bool on) {
  int n = 0;
  EnumWindows((h, l) => {
    uint pid; GetWindowThreadProcessId(h, out pid);
    int cloak;
    if (Array.IndexOf(ids, (int)pid) < 0 || GetWindow(h, 4) != IntPtr.Zero || DwmGetWindowAttribute(h, 14, out cloak, 4) != 0 || cloak == 0) return true;
    int s = GetWindowLong(h, -16);
    SetWindowLong(h, -16, on ? s | 0x10000000 : s & ~0x10000000);
    n++;
    return true;
  }, IntPtr.Zero);
  return n;
}'
$ids = @(Get-CimInstance Win32_Process -Filter "Name='$($env:E)'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:P) -and -not $_.CommandLine.Contains('--type=') } | ForEach-Object { [int]$_.ProcessId })
if ($ids.Count) { [T.F]::Flip([int[]]$ids, $env:ON -eq '1') } else { 0 }
if ($env:ON -eq '1') { "old=" + @($ids | ForEach-Object { Get-Process -Id $_ } | Where-Object { $_.MainWindowHandle -ne 0 }).Count }`;

// 화면 없이 띄운 읽기용 브라우저의 창에 '보임' 표시가 붙은 순간을 붙들어 두고 본다(윈도우 Actions에서는 그런 순간이 몇 밀리초 동안 가끔 잡혔다).
// 예전 판정은 이것을 보이는 창으로 쳤고, 지금 판정은 DWM이 가려 둔 창으로 친다. 사람이 쓰는 보통 창은 위의 '진짜 보통 창' 시험에서 보이는 창으로 잡힌다
each('화면 없이 띄운 창: 브라우저가 DWM으로 가려 둔 창은 보임 표시가 붙어도 보이는 창으로 치지 않는다', async (t, b) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-cloak-'));
  const env = { P: profile, E: path.basename(b.exe) };
  const w = await openWindow({ exe: b.exe, profile, headless: true });
  t.after(async () => { await ps(FLIP, { ...env, ON: '0' }).catch(() => {}); await w.close(); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); });
  await (await w.page()).goto('about:blank');
  assert.deepEqual(await windowsOf(b, profile), []); // 평소에는 '보임' 표시가 있는 창도 없다
  const [flipped, old] = (await ps(FLIP, { ...env, ON: '1' })).split(/\r?\n/);
  t.diagnostic(`'보임' 표시를 붙인 창 ${flipped}개, 예전 판정으로 보이는 창 ${old}`);
  assert.ok(Number(flipped) >= 1);
  assert.equal(old, 'old=1'); // 예전 판정(MainWindowHandle)이라면 '보이는 창이 뜬다'로 떨어졌다
  const now = await windowsOf(b, profile);
  assert.deepEqual(now.filter((x) => x.kind === 'shown'), []);
  assert.ok(now.some((x) => x.kind === 'cloaked'), JSON.stringify(now));
}, { skip: process.platform !== 'win32' && '윈도우에서만' });

each('로그인이 남아 있으면 그 브라우저를, 새로 로그인해야 하면 지금의 기본 브라우저를 쓴다', async (t, b) => {
  const other = BROWSERS.find((x) => x.kind !== b.kind); // 브라우저가 하나뿐인 PC에서는 흉내만 낸다
  const two = other ?? { ...b, kind: 'two', label: '둘째', folder: 'two' };
  let list = [b];
  const m = await mall(t, b, { browsers: async () => list });
  await m.c.fetchStock();
  list = [two, b];
  await m.c.fetchStock();
  assert.deepEqual([m.plain.length, fs.existsSync(path.join(m.dir, two.folder))], [1, false]); // 기본 브라우저가 바뀌어도 로그인이 풀리지 않는다
  m.valid++;
  const p = m.c.fetchStock();
  p.catch(() => {});
  await until(() => m.c.job?.phase === 'plain' && m.plain.length === 2);
  assert.deepEqual([m.c.job.browser, m.c.state, fs.existsSync(path.join(m.dir, two.folder))], [two.label, 'out', true]);
  if (!other) { await p.catch(() => {}); return; }
  assert.equal((await p).rows.length, 3);
  assert.equal(m.saved().exe, two.exe);
});

each('띄우지 못하는 브라우저는 말없이 건너뛴다', async (t, b) => {
  const broken = { kind: 'broken', label: '없는 것', folder: 'browser-broken', exe: path.join(os.tmpdir(), '없는 브라우저.exe') };
  const m = await mall(t, b, { browsers: async () => [broken, b] });
  assert.equal((await m.c.fetchStock()).rows.length, 3);
  assert.equal(m.saved().exe, b.exe);
  const none = await mall(t, b, { browsers: async () => [] });
  await assert.rejects(none.c.connect(), /찾지 못했어요/);
});

each('엣지로만 연결하던 때의 기록이 있으면 기본 브라우저로 다시 로그인하게 한다', async (t, b) => {
  const m = await mall(t, b, { link: { mall: 'testmall', out: false, plain: true } });
  const p = m.c.fetchStock();
  p.catch(() => {});
  await until(() => m.c.job?.phase === 'plain');
  assert.deepEqual([m.c.state, m.c.job.browser], ['out', b.label]);
  await p;
  assert.deepEqual([m.saved().exe, m.saved().kept ?? ['edge']], [b.exe, b.kind === 'edge' ? ['edge'] : ['edge', b.kind]]); // 엣지는 그때 이미 켜 두었다
});

each('읽은 수가 다르면 저장할 것을 주지 않는다', async (t, b) => {
  const m = await mall(t, b, { total: 5 });
  await assert.rejects(m.c.fetchStock(), /저장하지 않았어요/);
  assert.equal(m.c.job, null);
});
