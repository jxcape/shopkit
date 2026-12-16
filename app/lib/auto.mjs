// 카페24 재고를 자동으로 가져온다. 여기서는 언제, 얼마나 자주만 정한다. 읽기는 cafe24.mjs, 저장은 office.mjs가 한다.
// - 열 때: 대시보드를 열었는데 마지막으로 확인한 지 OPEN_AFTER가 지났으면 바로 한 번
// - 켜 둔 동안: 마지막으로 확인한 때에서 EVERY마다
// - 실패가 이어지면: GAP에서 두 배씩 늘려 RETRY_MAX까지. 어떤 경우에도 자동으로 가져오기 사이는 GAP보다 가깝지 않다
// - 카페24 로그인이 풀린 것을 알면 로그인 창을 띄우지 않고 멈춘다. 사람이 다시 로그인하면 이어 간다
// - 예약 작업(윈도우 작업 스케줄러, windows/daily.js)이 1시간마다 부른다: 대시보드를 열지 않아도 때가 됐으면 한 번(daily).
//   이름의 daily는 하루 한 번이던 때의 것을 그대로 둔다. 이미 깔린 작업이 start.js --daily로 부르기 때문이다
// 창은 하나도 띄우지 않는다. 사람이 누른 가져오기와 겹치면 하나로 합친다(manual)
import { LoginLost } from './cafe24.mjs';
import { readJson, writeFileSafe } from './env.mjs';

const MIN = 60 * 1000;
export const OPEN_AFTER = 60 * MIN;
export const EVERY = 60 * MIN;
export const GAP = 30 * MIN;
export const RETRY_MAX = 12 * 60 * MIN;
/* 예약 작업은 정각마다 부르는데, 지난번 확인은 읽기가 끝난 때(정각에서 몇십 초~몇 분 뒤)로 적힌다.
   그래서 예약 작업이 부를 때는 이만큼 일찍 와도 때가 된 것으로 본다. 아니면 한 번씩 걸러 2시간마다가 된다 */
export const EARLY = 10 * MIN;
const LOOK = 10 * MIN; // 기다리는 동안 이만큼마다 시계를 다시 본다. PC가 잠들었다 깨면 타이머가 벽시계와 어긋나기 때문이다
const BUSY = 1 * MIN;  // 사람이 시킨 일이 도는 중이면 이만큼 뒤에 다시 본다

/* 실패가 fails번 이어진 뒤 다음에 해 볼 때까지: 30분, 1시간, 2시간, 4시간, 8시간, 그 뒤로 12시간 */
export const retryAfter = (fails) => Math.min(GAP * 2 ** (fails - 1), RETRY_MAX);

export const CLOCK = {
  now: () => Date.now(),
  set: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; },
  clear: (t) => clearTimeout(t),
};

export class AutoFetch {
  /* file: 켜고 끈 것, 마지막으로 해 본 때와 확인한 때, 이어진 실패 수, 로그인이 풀린 것을 안 때를 남기는 곳(data/auto.json)
     why(): 지금 자동으로 가져올 수 없는 까닭. 'first' 처음 준비 전, 'chrome' 평소 크롬 탭으로 읽는 중(탭이 열리므로), 'out' 카페24 로그인이 없거나 풀림,
       'closed' 열린 대시보드가 없음. 되면 null
     busy(): 사람이 시킨 카페24 일(가져오기, 연결)이 도는 중인가
     last(): 마지막으로 가져온 재고의 때(ms). 없으면 null
     fetch(keep): 창 없이 가져와 저장한다. { n, file }. keep()이 참이면 숫자가 같아도 새 파일로 남긴다. 로그인이 풀렸으면 LoginLost
     clock: { now, set, clear }. 시험은 가짜 시계를 준다 */
  constructor({ file, why, busy, last, fetch, onChange = () => {}, clock = CLOCK }) {
    Object.assign(this, { file, why, busy, last, fetch, onChange, clock, run: null, timer: null, stopped: false });
    this.saved = readJson(file, {}) ?? {};
  }
  #keep(more) { this.saved = { ...this.saved, ...more }; writeFileSafe(this.file, JSON.stringify(this.saved)); }
  /* 켜 두었나. 기본은 켬. 이 PC에 남는다 */
  get on() { return this.saved.on !== false; }
  /* 마지막으로 확인한 때: 가져온 파일과, 같아서 파일을 만들지 않은 확인 가운데 늦은 것 */
  checkedAt() { return Math.max(this.last() ?? -Infinity, this.saved.checked ?? -Infinity); }
  /* 다음에 자동으로 가져올 때(ms). early: 그만큼 일찍 와도 된다(예약 작업). 지난번에 해 본 때에서 GAP은 늘 지킨다 */
  due(early = 0) {
    const { tried = null, fails = 0 } = this.saved;
    const at = (fails && tried != null ? tried + retryAfter(fails) : this.checkedAt() + EVERY) - early;
    return tried == null ? at : Math.max(at, tried + GAP);
  }
  get view() {
    const why = this.why(), next = this.on && !why && !this.run ? this.due() : null;
    return {
      on: this.on, why, running: this.run?.why ?? null, joined: this.run?.manual === true, fails: this.saved.fails ?? 0,
      next: Number.isFinite(next) ? next : null,
      lost: why === 'out' ? this.saved.lost?.why ?? null : null, // 로그인이 풀린 것을 언제 알았나: open 열 때, every 켜 둔 동안, daily 예약 작업
    };
  }

  turn(on) { this.#keep({ on: on === true }); this.changed(); this.onChange(); }

  /* 대시보드를 열었다(화면이 새로 이어졌다). 오래됐으면 한 번 가져온다 */
  opened() {
    const now = this.clock.now(), { tried = null } = this.saved;
    const stale = now - this.checkedAt() >= OPEN_AFTER && (tried == null || now - tried >= GAP);
    if (this.on && !this.why() && !this.run && !this.busy() && !this.stopped && stale) this.#start('open'); else this.#plan();
  }

  /* 예약 작업이 1시간마다 부른다. 열린 화면이 없어도 한다. 켜 둔 동안과 같은 때(due)를 따르므로 실패가 이어지면 그만큼 거른다.
     했으면 'started', 아니면 하지 않은 까닭(off 스위치가 꺼짐, first, chrome, out, recent 아직 때가 아님, running, busy) */
  daily() {
    const why = this.why();
    if (!this.on) return 'off';
    if (why && why !== 'closed') return why;
    if (this.stopped) return 'stopped';
    if (this.run) return 'running';
    if (this.busy()) return 'busy';
    if (this.clock.now() < this.due(EARLY)) return 'recent';
    this.#start('daily');
    return 'started';
  }

  /* 카페24 로그인, 고른 길, 처음 준비처럼 까닭이 바뀌었을 수 있다. 다음 때를 다시 잡는다 */
  changed() {
    if (this.saved.lost && this.why() !== 'out') this.#keep({ lost: null }); // 다시 로그인했다
    this.#plan();
  }

  #plan(ms) {
    this.clock.clear(this.timer);
    this.timer = null;
    if (!this.on || this.why() || this.run || this.stopped) return;
    const wait = ms ?? Math.max(0, this.due() - this.clock.now());
    this.timer = this.clock.set(() => this.#tick(), Math.min(wait, LOOK));
  }
  #tick() {
    this.timer = null;
    if (!this.on || this.why() || this.run || this.stopped) return;
    if (this.busy()) return this.#plan(BUSY);
    if (this.clock.now() < this.due()) return this.#plan();
    this.#start('every');
  }

  #start(why) {
    const run = { why, manual: false };
    this.run = run;
    this.#keep({ tried: this.clock.now() });
    this.onChange();
    run.done = (async () => {
      try {
        run.result = await this.fetch(() => run.manual);
        this.#keep({ fails: 0, checked: this.clock.now(), lost: null });
      } catch (e) {
        if (e instanceof LoginLost) { run.lost = true; this.#keep({ fails: 0, lost: { why, at: this.clock.now() } }); } else {
          run.error = e;
          this.#keep({ fails: (this.saved.fails ?? 0) + 1 });
          console.error('자동으로 가져오기 실패:', String(e?.message ?? e).split('\n')[0]);
        }
      } finally {
        this.run = null;
        this.onChange();
        this.#plan();
      }
    })();
    return run.done;
  }

  /* 사람이 [재고 가져오기]를 눌렀다(채팅이 시킨 것도). fetchNow: 보통 가져오기(로그인이 풀렸으면 로그인 창을 띄운다). 품목 수를 준다.
     자동으로 가져오는 중이면 새로 읽지 않고 그 일에 얹는다: 숫자가 같아도 저장하고, 그 일이 로그인이 풀린 것을 알면 이어서 보통 가져오기를 한다 */
  async manual(fetchNow) {
    const run = this.run;
    if (run) {
      run.manual = true;
      this.onChange();
      await run.done;
      if (run.error) throw run.error;
      if (!run.lost) return run.result.n;
    }
    try {
      const n = await fetchNow();
      this.#keep({ fails: 0, checked: this.clock.now() }); // 사람이 가져온 것도 확인이다. 실패로 늘어난 간격을 되돌린다
      return n;
    } finally { this.changed(); }
  }

  stop() { this.stopped = true; this.clock.clear(this.timer); this.timer = null; }
}
