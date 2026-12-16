// 미리 보기에서만 서버에 붙는 것(server.mjs가 SHOPKIT_PREVIEW=1일 때만 읽는다. 쓰는 사람의 묶음에는 이 폴더가 없다).
// - 카페24는 가짜다. 연결, 로그인 창, 가져오기의 단계를 시간만 흘려 흉내 내고, 진짜 카페24나 브라우저를 부르지 않는다.
// - 화면에 미리 보기 줄(bar.js, bar.css)과 모양 후보(looks/이름.css), 틀 후보가 조각을 옮기는 것(frame.js), 대화 칸 후보(dock-side.js), 아이콘(icons.js)을 붙이고, 고르는 자료(data.mjs)를 바꾸는 길을 둔다.
// - 주소에 열쇠가 없어도 첫 화면을 열게 한다. 자료가 모두 지어낸 것이고 이 PC 안에서만 열리기 때문이다(Host, Origin 확인은 그대로).
// 매장 폴더 옆에 미리 보기 표시(.shopkit-preview)가 없으면 아무것도 붙이지 않는다. 진짜 매장 폴더로 켜졌을 때 자료를 지우지 않게.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, writeFileSafe } from '../lib/env.mjs';
import { LoginLost } from '../lib/cafe24.mjs';
import { Say } from '../lib/http.mjs';
import { readSnapshots } from '../lib/shop.mjs';
import { MALL, MARK, SCENES, writeScene } from './data.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BOOT = Date.now();

/* 가짜 카페24. lib/cafe24.mjs의 Cafe24와 같은 것을 밖에 보인다(mall, state, job, connect, fetchStock …) */
class FakeCafe24 {
  constructor({ linkFile, shop, onChange }) {
    Object.assign(this, { linkFile, shop, onChange, job: null });
    this.link = readJson(linkFile, {}) ?? {};
  }
  get mall() { return typeof this.link.mall === 'string' && /^[a-z0-9-]+$/.test(this.link.mall) ? this.link.mall : null; }
  get state() { return !this.mall ? 'none' : this.link.out ? 'out' : 'in'; }
  save(patch) { this.link = { ...this.link, ...patch }; writeFileSafe(this.linkFile, JSON.stringify(this.link)); this.onChange(); }
  #phase(phase, more = {}) { if (this.job) { Object.assign(this.job, { page: null, phase, ...more }); this.onChange(); } }
  async #step(phase, ms, more) { this.#phase(phase, more); await sleep(ms); if (this.job?.cancelled) throw new Say('그만뒀어요.', 409); }
  async #work(fn, quiet = false) {
    if (this.job) throw new Say('지금 카페24를 보는 중이에요. 잠시만 기다려 주세요.', 409);
    this.job = { phase: 'open', page: null, browser: null, cancelled: false, quiet };
    this.onChange();
    try { return await fn(); } finally { this.job = null; this.onChange(); }
  }
  /* 로그인 창: [로그인 다 했어요]를 누르거나 8초가 지나면 로그인한 것으로 친다 */
  async #login() {
    await this.#step('open', 700, { browser: '크롬' });
    this.#phase('plain');
    for (let i = 0; i < 80 && !this.job.done && !this.job.cancelled; i++) await sleep(100);
    if (this.job.cancelled) throw new Say('그만뒀어요.', 409);
    await this.#step('check', 600);
    this.save({ mall: MALL, out: false });
  }
  connect() { return this.#work(() => this.#login()); }
  loginDone() { if (this.job?.phase !== 'plain') throw new Say('이미 지나간 물음이에요.', 409); this.job.done = true; }
  reopen() { throw new Say('이미 지나간 물음이에요.', 409); }
  async front() { throw new Say('미리 보기에는 로그인 창이 없어요.', 409); }
  answerMall() { throw new Say('이미 지나간 물음이에요.', 409); }
  cancel() { if (this.job) this.job.cancelled = true; }
  /* 사람이 시킨 가져오기는 가장 최근 재고를 그대로 다시 받은 것으로 친다. 자동 가져오기는 단계만 보이고 아무것도 바꾸지 않는다(고른 자료가 그대로 남게) */
  fetchStock({ quiet = false } = {}) {
    return this.#work(async () => {
      if (quiet) { await this.#step('read', 1200, { page: 1, browser: '크롬' }); throw new LoginLost(); }
      if (this.state !== 'in') await this.#login();
      await this.#step('open', 500, { browser: '크롬' });
      for (const page of [1, 2]) await this.#step('read', 600, { page });
      await this.#step('goods', 500);
      await this.#step('monthly', 400);
      await this.#step('daily', 400);
      const last = readSnapshots(this.shop, this.mall).snapshots.at(-1);
      if (!last) throw new Say('미리 보기: 먼저 위 줄에서 자료를 골라 주세요.', 409);
      const rows = [...last.rows.values()].map((r) => ({ itemCode: r.품목코드, code: r.상품코드, name: r.상품명, option: r.품목명, use: r.재고관리사용, basis: r.수량체크기준, stock: r.재고수량, safe: r.안전재고, sold: r.총누적판매량 }));
      return { mall: this.mall, rows, goods: null, monthly: null, daily: null };
    }, quiet);
  }
}

/* 모양 후보: looks 폴더의 이름.css. 고르면 화면에 그 파일을 덧붙인다 */
const LOOKS = path.join(HERE, 'looks');
const looks = () => { try { return fs.readdirSync(LOOKS).filter((n) => /^[a-z0-9-]+\.css$/.test(n)).map((n) => n.slice(0, -4)); } catch { return []; } };

export function hook({ shop, data }) {
  if (!fs.existsSync(path.join(path.dirname(shop), MARK))) return null;
  // 새 판 확인(lib/update.mjs)은 GitHub에 묻는다. 미리 보기에서는 이 PC 안의 닫힌 자리로 보내 아무 데도 묻지 않는다(조용히 실패한다).
  // 새 판 알림과 진행 줄은 미리 보기 줄의 '화면'에서 덧씌워 보인다
  process.env.SHOPKIT_RELEASES = 'http://127.0.0.1:9/preview/no-release';
  let scene = readJson(path.join(data, 'preview.json'), {})?.scene ?? 'weeks';
  return {
    cafe24: ({ linkFile, onChange }) => new FakeCafe24({ linkFile, shop, onChange }),
    /* createServer에 넘기는 것: 화면 파일 밖에 내줄 것, 첫 화면에 붙일 것, 열쇠 없이 열기, health에 붙일 것 */
    web: {
      open: true,
      health: { preview: BOOT },
      file: (name) => (name === 'preview-bar.js' ? path.join(HERE, 'bar.js') : name === 'preview-frame.js' ? path.join(HERE, 'frame.js') : name === 'preview-icons.js' ? path.join(HERE, 'icons.js') : name === 'preview-dock-side.js' ? path.join(HERE, 'dock-side.js') : name === 'preview-bar.css' ? path.join(HERE, 'bar.css')
        : /^look-[a-z0-9-]+\.css$/.test(name) && looks().includes(name.slice(5, -4)) ? path.join(LOOKS, name.slice(5)) : null),
      page: (html) => html.replace('</head>', '<link rel="stylesheet" href="preview-bar.css">\n</head>').replace('</body>', '<script src="preview-icons.js"></script>\n<script src="preview-frame.js"></script>\n<script src="preview-dock-side.js"></script>\n<script src="preview-bar.js"></script>\n</body>'),
    },
    routes: ({ tellData, office }) => ({
      // 새 판: 미리 보기에서는 받지도 바꾸지도 않는다(모양만)
      'POST /api/update/start': () => { throw new Say('미리 보기에서는 새 판을 받지 않아요.', 409); },
      'POST /api/update/later': () => ({ ok: true }),
      'POST /api/update/seen': () => ({ ok: true }),
      'POST /api/update/check': () => ({ ok: true }),
      'GET /api/preview/info': () => ({ scene, scenes: SCENES, looks: looks() }),
      'POST /api/preview/data': ({ body }) => {
        if (!SCENES.some((s) => s.id === body.scene)) throw new Say('모르는 자료예요.');
        writeScene(shop, body.scene);
        scene = body.scene;
        writeFileSafe(path.join(data, 'preview.json'), JSON.stringify({ scene }));
        fs.rmSync(path.join(data, 'checked.json'), { force: true });
        office.checked = null;
        tellData();
        return { scene, scenes: SCENES, looks: looks() };
      },
    }),
  };
}
