// 자동으로 가져오기: 가짜 시계와 가짜 카페24로 언제 가져오는지, 무엇을 남기는지 본다. 저장은 진짜 Office가 임시 매장 폴더에 한다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AutoFetch, EARLY, EVERY, GAP, OPEN_AFTER } from '../lib/auto.mjs';
import { DailyTask } from '../lib/daily.mjs';
import { LoginLost } from '../lib/cafe24.mjs';
import { localDate } from '../lib/env.mjs';
import { Say } from '../lib/http.mjs';
import { Office } from '../lib/office.mjs';
import { ensureShop, stockFiles } from '../lib/shop.mjs';

const MIN = 60 * 1000, HOUR = 60 * MIN;
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

/* 가짜 시계. 진짜 파일의 시각보다 늦게 시작한다(받은 파일의 시각은 진짜 시계로 적히므로) */
class FakeClock {
  t = Date.parse('2030-03-04T09:00:00');
  timers = new Map();
  #id = 0;
  now = () => this.t;
  set = (fn, ms) => { const id = ++this.#id; this.timers.set(id, { at: this.t + ms, fn }); return id; };
  clear = (id) => { this.timers.delete(id); };
  /* ms만큼 시간을 보낸다. 그사이 때가 된 타이머를 차례로 부르고, 시작된 일이 끝나기를 기다린다 */
  async pass(ms) {
    const end = this.t + ms;
    for (;;) {
      const [id, next] = [...this.timers].sort((a, b) => a[1].at - b[1].at)[0] ?? [];
      if (!next || next.at > end) break;
      this.timers.delete(id);
      this.t = Math.max(this.t, next.at);
      next.fn();
      await settle();
    }
    this.t = end;
    await settle();
  }
}

const item = (stock, sold) => ({ itemCode: 'P1A', code: 'P1', name: '코트', option: '검정/M', use: '사용함', basis: '결제기준', stock: String(stock), safe: '0', sold: String(sold) });

/* 가짜 카페24. mode: ok 읽힘, lost 로그인이 풀림, fail 읽지 못함. gate를 주면 그 약속이 풀릴 때까지 읽는 중이다.
   보통 가져오기(quiet가 아님)에서 로그인이 풀려 있으면 로그인 창을 띄운 것으로 센다(windows) */
function fakeCafe24(clock) {
  const c = {
    mall: 'mall', state: 'in', mode: 'ok', rows: [item(10, 5)], goods: null, calls: [], windows: 0, busy: false, gate: null,
    async fetchStock({ quiet = false } = {}) {
      c.calls.push({ at: clock.now(), quiet });
      if (c.gate) await c.gate;
      if (c.mode === 'fail') throw new Say('인터넷이 끊긴 것 같아요.', 502);
      if (c.mode === 'lost' || c.state !== 'in') {
        if (quiet) { c.state = 'out'; throw new LoginLost(); }
        c.windows++; c.state = 'in'; c.mode = 'ok'; // 사람이 로그인 창에서 다시 로그인했다
      }
      return { mall: c.mall, rows: c.rows.map((r) => ({ ...r })), goods: c.goods && c.goods.map((g) => ({ ...g })) };
    },
  };
  return c;
}

function make(t, { onboarded = true, chrome = false, closed = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-auto-'));
  t.after(() => { auto.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const shop = path.join(dir, '매장');
  ensureShop(shop);
  const clock = new FakeClock(), cafe24 = fakeCafe24(clock), seen = { changes: 0 };
  const office = new Office({ shop, cafe24, checkFile: path.join(dir, 'checked.json'), now: clock.now });
  const opts = {
    file: path.join(dir, 'auto.json'), clock,
    why: () => (!onboarded ? 'first' : chrome ? 'chrome' : cafe24.state !== 'in' ? 'out' : closed ? 'closed' : null),
    busy: () => cafe24.busy,
    last: () => office.last()?.at ?? null,
    fetch: (keep) => office.fetch({ quiet: true, keep }),
    onChange: () => { seen.changes++; },
  };
  const auto = new AutoFetch(opts);
  auto.changed();
  const files = () => stockFiles(shop).length;
  const byHand = () => auto.manual(() => office.fetchStock());
  return { dir, shop, clock, cafe24, office, auto, opts, files, byHand, seen };
}

test('열 때: 마지막으로 확인한 지 1시간이 지났으면 창 없이 가져오고, 아니면 가져오지 않는다', async (t) => {
  const { clock, cafe24, auto, files } = make(t);
  auto.opened(); // 가져온 적이 없다
  await settle();
  assert.deepEqual(cafe24.calls.map((c) => c.quiet), [true]);
  assert.deepEqual([files(), cafe24.windows], [1, 0]);
  auto.opened(); // 방금 확인했다
  await clock.pass(OPEN_AFTER - MIN);
  auto.opened();
  await settle();
  assert.equal(cafe24.calls.length, 1);
  await clock.pass(2 * MIN);
  auto.opened();
  await settle();
  assert.equal(cafe24.calls.length, 2);
  assert.equal(auto.view.running, null);
});

test('켜 둔 동안: 마지막으로 확인한 때에서 1시간마다 가져온다', async (t) => {
  const { clock, cafe24, auto } = make(t);
  assert.equal(EVERY, HOUR);
  const t0 = clock.now();
  auto.opened();
  await settle();
  await clock.pass(5 * HOUR + MIN);
  assert.deepEqual(cafe24.calls.map((c) => (c.at - t0) / HOUR), [0, 1, 2, 3, 4, 5]);
  assert.ok(cafe24.calls.every((c) => c.quiet));
  assert.equal(auto.view.next, t0 + 6 * HOUR);
});

test('숫자가 같으면 새 파일을 만들지 않고 확인한 때만 적는다. 사람이 누른 것은 같아도 저장한다', async (t) => {
  const { dir, shop, clock, cafe24, office, auto, files, byHand } = make(t);
  auto.opened();
  await settle();
  const first = fs.readdirSync(path.join(shop, '받은파일'));
  await clock.pass(30 * HOUR); // 서른 번 확인한다
  assert.equal(cafe24.calls.length, 31);
  assert.deepEqual(fs.readdirSync(path.join(shop, '받은파일')), first); // 지우거나 덮어쓰지 않았고 늘지도 않았다
  // 마지막으로 확인한 때와 그날이 화면의 기준이다. 예전처럼 같은 파일을 또 저장했을 때와 같다
  const checked = JSON.parse(fs.readFileSync(path.join(dir, 'checked.json'), 'utf8'));
  assert.deepEqual([checked.file, checked.mall, checked.at], [first[0], 'mall', cafe24.calls.at(-1).at]);
  assert.equal(office.last().at, cafe24.calls.at(-1).at);
  assert.equal(office.state().settings.as_of, localDate(new Date(clock.now())));
  assert.equal(office.state().lastSold, 0); // 그사이 팔린 것이 없다
  // 숫자가 바뀌면 새 파일
  cafe24.rows = [item(9, 6)];
  await clock.pass(EVERY);
  assert.equal(files(), 2);
  assert.equal(office.state().lastSold, 1);
  // 사람이 누른 것은 같아도 저장한다
  await clock.pass(MIN);
  assert.equal(await byHand(), 1);
  assert.equal(files(), 3);
});

test('사람이 누른 가져오기와 겹치지 않는다: 저절로 가져오는 중이면 그 일에 얹고, 사람이 가져오는 중이면 기다린다', async (t) => {
  const { clock, cafe24, auto, files, byHand } = make(t);
  auto.opened();
  await settle();
  await clock.pass(EVERY - MIN);
  // 자동으로 가져오는 중에 누른다
  let open;
  cafe24.gate = new Promise((r) => { open = r; });
  await clock.pass(MIN);
  assert.equal(auto.view.running, 'every');
  const mine = byHand();
  await settle();
  assert.equal(auto.view.joined, true);
  cafe24.gate = null;
  open();
  assert.equal(await mine, 1);
  assert.equal(cafe24.calls.length, 2); // 한 번만 읽었다
  assert.equal(files(), 2); // 숫자는 같지만 사람이 눌렀으니 저장했다
  // 사람이 가져오는 중이면 때가 되어도 기다렸다가 한다
  cafe24.busy = true;
  await clock.pass(EVERY + 5 * MIN);
  auto.opened();
  await settle();
  assert.equal(cafe24.calls.length, 2);
  cafe24.busy = false;
  await clock.pass(MIN);
  assert.equal(cafe24.calls.length, 3);
});

test('로그인이 풀렸으면 로그인 창을 띄우지 않고 멈춘다. 한 번 알고 나면 다시 해 보지 않고, 사람이 다시 로그인하면 이어 간다', async (t) => {
  const { clock, cafe24, auto, files, byHand } = make(t);
  auto.opened();
  await settle();
  cafe24.mode = 'lost';
  await clock.pass(EVERY);
  assert.deepEqual([cafe24.state, cafe24.windows, cafe24.calls.length], ['out', 0, 2]);
  assert.equal(auto.view.lost, 'every'); // 켜 둔 동안 알았다. 화면은 팝업 없이 위쪽에만 보인다(steps.js)
  assert.equal(auto.view.next, null);
  await clock.pass(48 * HOUR);
  auto.opened(); // 다시 열어도 가져오려 하지 않는다. 화면이 연 때에 한 번 알린다
  await settle();
  assert.deepEqual([cafe24.calls.length, cafe24.windows], [2, 0]);
  // 사람이 [재고 가져오기]를 누르면 그때 로그인 창을 띄운다
  assert.equal(await byHand(), 1);
  assert.deepEqual([cafe24.windows, cafe24.state, auto.view.lost], [1, 'in', null]);
  assert.equal(files(), 2);
  await clock.pass(EVERY);
  assert.equal(cafe24.calls.length, 4);
});

test('열 때 로그인이 풀린 것을 알면 그렇게 적는다', async (t) => {
  const { cafe24, auto } = make(t);
  cafe24.mode = 'lost';
  auto.opened();
  await settle();
  assert.deepEqual([auto.view.lost, cafe24.windows], ['open', 0]);
});

test('저절로 가져오는 중에 사람이 눌렀는데 로그인이 풀려 있었으면 이어서 로그인 창을 띄운다', async (t) => {
  const { cafe24, auto, byHand } = make(t);
  cafe24.mode = 'lost';
  let open;
  cafe24.gate = new Promise((r) => { open = r; });
  auto.opened();
  await settle();
  const mine = byHand();
  await settle();
  cafe24.gate = null;
  open();
  assert.equal(await mine, 1);
  assert.deepEqual([cafe24.calls.map((c) => c.quiet), cafe24.windows], [[true, false], 1]);
});

test('실패가 이어지면 30분부터 두 배씩, 12시간까지 늘린다. 30분 안에는 열어도 다시 해 보지 않는다', async (t) => {
  const { clock, cafe24, auto } = make(t);
  cafe24.mode = 'fail';
  const t0 = clock.now();
  auto.opened();
  await settle();
  assert.equal(auto.view.fails, 1);
  auto.opened();
  await clock.pass(GAP - MIN);
  auto.opened();
  await settle();
  assert.equal(cafe24.calls.length, 1);
  await clock.pass(50 * HOUR);
  const gaps = cafe24.calls.map((c, i) => (i ? (c.at - cafe24.calls[i - 1].at) / MIN : 0)).slice(1);
  assert.deepEqual(gaps.slice(0, 7), [30, 60, 120, 240, 480, 720, 720]);
  assert.ok(gaps.every((g) => g >= GAP / MIN));
  assert.equal(cafe24.calls[0].at, t0);
  // 다시 되면 1시간마다로 돌아온다
  cafe24.mode = 'ok';
  const before = cafe24.calls.length;
  await clock.pass(20 * HOUR);
  const back = cafe24.calls.slice(before - 1).map((c) => c.at);
  assert.equal(auto.view.fails, 0);
  assert.ok(back.length >= 4, back.length);
  assert.deepEqual(back.slice(2).map((x, i) => x - back[i + 1]), back.slice(2).map(() => EVERY));
});

test('끄면 열 때도 켜 둔 동안에도 가져오지 않는다. 끈 것은 이 PC에 남는다', async (t) => {
  const { clock, cafe24, auto, opts, seen } = make(t);
  auto.turn(false);
  assert.ok(seen.changes > 0);
  auto.opened();
  await clock.pass(24 * HOUR);
  assert.equal(cafe24.calls.length, 0);
  assert.deepEqual([auto.view.on, auto.view.next], [false, null]);
  const again = new AutoFetch(opts); // 대시보드를 껐다 켰다
  assert.equal(again.on, false);
  again.stop();
  auto.turn(true);
  await clock.pass(MIN);
  assert.equal(cafe24.calls.length, 1); // 오래됐으니 곧 가져온다
});

test('처음 준비를 끝내기 전이나 평소 크롬 탭으로 읽을 때는 저절로 가져오지 않는다', async (t) => {
  for (const o of [{ onboarded: false }, { chrome: true }]) {
    const { clock, cafe24, auto } = make(t, o);
    auto.opened();
    await clock.pass(24 * HOUR);
    assert.equal(cafe24.calls.length, 0, JSON.stringify(o));
    assert.equal(auto.view.why, o.chrome ? 'chrome' : 'first');
  }
});

test('받은 파일이 천 개여도: 바뀐 것이 없으면 화면 자료를 다시 셈하지 않는다', (t) => {
  const { shop, office } = make(t);
  const head = '﻿몰아이디,품목코드,상품코드,상품명,품목명,재고관리사용,수량체크기준,재고수량,안전재고,총누적판매량\r\n';
  const day = Date.parse('2026-01-01T09:00:00');
  for (let i = 0; i < 1000; i++) {
    const d = new Date(day + i * 3 * HOUR), p = (n) => String(n).padStart(2, '0');
    const rows = Array.from({ length: 50 }, (_, j) => `mall,P${j}A,P${j},상품${j},검정/M,사용함,결제기준,${100 - Math.floor((i + j) / 7)},0,${Math.floor((i + j) / 7)}\r\n`).join('');
    fs.writeFileSync(path.join(shop, '받은파일', `${localDate(d)}_재고_${p(d.getHours())}${p(d.getMinutes())}.csv`), head + rows);
  }
  const first = office.state();
  assert.equal(first.example, false);
  assert.equal(office.state(), first); // 같은 것을 그대로 준다
  fs.appendFileSync(path.join(shop, '장부', '기록.csv'), '');
  fs.writeFileSync(path.join(shop, 'CLAUDE.md'), '- 가게 이름: 시험 가게\n');
  const after = office.state();
  assert.notEqual(after, first); // 가게 정보가 바뀌었으니 다시 셈했다
  assert.equal(after.settings.title, '시험 가게');
});

/* 예약 작업이 정각마다 부르는 것처럼 hours시간 동안 정각마다 daily()를 부른다. takes: 한 번 읽는 데 걸리는 시간. 부른 결과들 */
async function onTheHour({ clock, cafe24, auto }, hours, { takes = 0 } = {}) {
  const said = [];
  for (let h = 0; h < hours; h++) {
    await clock.pass((HOUR - (clock.now() % HOUR)) % HOUR); // 다음 정각까지
    let open = null;
    if (takes) cafe24.gate = new Promise((r) => { open = r; });
    said.push(auto.daily());
    await settle();
    if (open) { await clock.pass(takes); cafe24.gate = null; open(); await settle(); }
    await clock.pass(MIN);
  }
  return said;
}
const hoursOf = (cafe24, t0) => cafe24.calls.map((c) => (c.at - t0) / HOUR);

test('예약 작업: 열린 화면이 없어도 정각마다 부르면 1시간마다 창 없이 가져온다. 읽는 데 몇 분 걸려 1시간이 조금 못 돼도 거르지 않는다', async (t) => {
  const ctx = make(t, { closed: true }), { clock, cafe24, auto, files } = ctx;
  const t0 = clock.now();
  assert.deepEqual(await onTheHour(ctx, 6, { takes: 3 * MIN }), Array(6).fill('started'));
  assert.deepEqual(hoursOf(cafe24, t0), [0, 1, 2, 3, 4, 5]);
  assert.ok(cafe24.calls.every((c) => c.quiet));
  assert.deepEqual([files(), cafe24.windows, auto.view.running], [1, 0, null]); // 숫자가 같으니 파일은 하나
  assert.equal(EARLY, 10 * MIN);
});

test('예약 작업: 마지막으로 확인한 지 1시간이 안 됐으면 하지 않는다. 대시보드가 열려 있어도 1시간에 한 번만 읽는다', async (t) => {
  const closed = make(t, { closed: true });
  const t0 = closed.clock.now();
  await closed.clock.pass(20 * MIN);
  assert.equal(await closed.byHand(), 1); // 9:20에 사람이 가져왔다
  assert.deepEqual(await onTheHour(closed, 3), ['recent', 'started', 'started']); // 10:00은 40분 뒤라 거르고 11:00부터
  assert.deepEqual(hoursOf(closed.cafe24, t0).map((h) => Math.round(h * 60)), [20, 120, 180]);
  // 열려 있으면 대시보드가 1시간마다 하고, 정각의 예약 작업은 겹쳐 읽지 않는다
  const open = make(t);
  const t1 = open.clock.now();
  open.auto.opened();
  await settle();
  const said = await onTheHour(open, 6);
  assert.ok(said.every((x) => ['recent', 'running'].includes(x)), said.join());
  assert.deepEqual(hoursOf(open.cafe24, t1), [0, 1, 2, 3, 4, 5]);
});

test('예약 작업: 실패가 이어지면 정각마다 불려도 늘어난 간격을 지킨다(30분 → 12시간). 다시 되면 1시간마다로 돌아온다', async (t) => {
  const ctx = make(t, { closed: true }), { clock, cafe24, auto } = ctx;
  cafe24.mode = 'fail';
  const t0 = clock.now();
  await onTheHour(ctx, 30);
  assert.deepEqual(hoursOf(cafe24, t0), [0, 1, 2, 4, 8, 16, 28]);
  assert.equal(auto.view.fails, 7);
  cafe24.mode = 'ok';
  await onTheHour(ctx, 15); // 30시간째부터 44시간째까지. 28시간째 실패 뒤 12시간이 지난 40시간째에 되고, 그 뒤로 1시간마다
  assert.deepEqual(hoursOf(cafe24, t0).slice(7), [40, 41, 42, 43, 44]);
  assert.equal(auto.view.fails, 0);
});

test('예약 작업 등록: 등록된 간격이 이 판과 다르면 다시 등록한다. 같거나, 없거나, 사람이 꺼 둔 것은 건드리지 않는다', async (t) => {
  // 남기는 기록(log.txt)은 받아서 본다. 시험이 stdout에 쓰면 node --test가 결과를 읽다가 깨진다
  const said = t.mock.method(console, 'log', () => {}).mock;
  t.mock.method(console, 'error', () => {});
  /* 가짜 작업 스케줄러. task가 null이면 작업이 없다 */
  const scheduler = (task) => {
    const asked = [];
    const ask = async (what) => {
      asked.push(what);
      if (what === 'register') {
        if (task.refuse) return { ok: false, error: '0x80070005 denied' };
        Object.assign(task, { every: 'PT1H', enabled: true });
        return { ok: true, name: task.name };
      }
      return task.gone ? { ok: false, want: 'PT1H' } : { ok: true, name: task.name, enabled: task.enabled, every: task.every, want: 'PT1H' };
    };
    return { task, asked, daily: new DailyTask({ root: '/없는 자리', ask }) };
  };
  const old = scheduler({ name: '매장 대시보드 재고 가져오기', enabled: true, every: '' }); // 0.3.15까지(하루 한 번)
  assert.equal(await old.daily.check(), 'on');
  assert.deepEqual([old.asked, old.task.every], [['query', 'register', 'query'], 'PT1H']);
  assert.equal(said.calls[0].arguments[0], '예약 작업: 간격 없음 → PT1H로 다시 등록 함');
  assert.equal(await old.daily.check(), 'on'); // 고친 뒤에는 다시 등록하지 않는다
  assert.deepEqual(old.asked, ['query', 'register', 'query', 'query']);
  for (const [task, state] of [[{ enabled: true, every: 'PT1H' }, 'on'], [{ gone: true }, 'off'], [{ enabled: false, every: '' }, 'off']]) {
    const s = scheduler(task);
    assert.equal(await s.daily.check(), state, JSON.stringify(task));
    assert.deepEqual(s.asked, ['query'], JSON.stringify(task));
  }
  const refused = scheduler({ enabled: true, every: '', refuse: true }); // 다시 등록하지 못해도 옛 작업은 돈다
  assert.equal(await refused.daily.check(), 'on');
  assert.deepEqual(refused.asked, ['query', 'register']);
  const twice = scheduler({ enabled: true, every: '' }); // 한꺼번에 불러도 한 번만
  await Promise.all([twice.daily.check(), twice.daily.check()]);
  assert.deepEqual(twice.asked, ['query', 'register', 'query']);
  assert.equal(await new DailyTask({ root: '/없는 자리' }).check(), null); // 윈도우가 아니거나 daily.js가 없다
});

test('예약 작업: 스위치가 꺼져 있거나, 처음 준비 전이거나, 크롬 탭 길이면 아무것도 하지 않는다', async (t) => {
  const off = make(t, { closed: true });
  off.auto.turn(false);
  assert.equal(off.auto.daily(), 'off');
  const first = make(t, { onboarded: false, closed: true });
  assert.equal(first.auto.daily(), 'first');
  const chrome = make(t, { chrome: true });
  assert.equal(chrome.auto.daily(), 'chrome');
  await settle();
  assert.deepEqual([off.cafe24.calls.length, first.cafe24.calls.length, chrome.cafe24.calls.length], [0, 0, 0]);
});

test('예약 작업: 로그인이 풀렸으면 창을 띄우지 않고 적어만 둔다. 그 뒤로 불려도 다시 해 보지 않는다', async (t) => {
  const { clock, cafe24, auto } = make(t, { closed: true });
  cafe24.mode = 'lost';
  assert.equal(auto.daily(), 'started');
  await settle();
  assert.deepEqual([cafe24.state, cafe24.windows, auto.view.lost], ['out', 0, 'daily']); // 대시보드를 열면 팝업으로 한 번 알린다(steps.js)
  assert.deepEqual(await onTheHour({ clock, cafe24, auto }, 24), Array(24).fill('out'));
  assert.equal(cafe24.calls.length, 1);
});

test('예약 작업: 자동으로 가져오는 중이거나 사람이 가져오는 중이면 겹치지 않는다', async (t) => {
  const { cafe24, auto } = make(t);
  let open;
  cafe24.gate = new Promise((r) => { open = r; });
  auto.opened();
  await settle();
  assert.equal(auto.daily(), 'running');
  cafe24.gate = null;
  open();
  await settle();
  const other = make(t, { closed: true });
  other.cafe24.busy = true;
  assert.equal(other.auto.daily(), 'busy');
  assert.equal(cafe24.calls.length, 1);
});

test('예약 작업: 상품 목록(판매가·분류)도 같이 읽어 두고, 같으면 새로 쌓지 않는다', async (t) => {
  const { shop, clock, cafe24, auto } = make(t, { closed: true });
  cafe24.goods = [{ code: 'P1', name: '코트', price: 189000, supply: 74000, category: '아우터' }];
  const goodsFiles = () => fs.readdirSync(path.join(shop, '받은파일')).filter((n) => n.includes('_상품'));
  assert.equal(auto.daily(), 'started');
  await settle();
  assert.equal(goodsFiles().length, 1);
  assert.match(fs.readFileSync(path.join(shop, '받은파일', goodsFiles()[0]), 'utf8'), /P1,코트,189000,74000,아우터/);
  await clock.pass(24 * HOUR);
  assert.equal(auto.daily(), 'started');
  await settle();
  assert.deepEqual([cafe24.calls.length, goodsFiles().length], [2, 1]);
});
