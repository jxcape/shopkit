/* 미리 보기 줄. 미리 보기에서만 첫 화면에 붙는다(app/preview/hook.mjs). 쓰는 사람의 대시보드에는 이 파일이 없다.
   고르는 것: 자료(서버의 임시 매장 폴더를 바꾼다), 화면 상태(서버가 알려 준 상태에 덧씌워 보인다. 서버의 상태는 그대로다),
   막대 → 일별이 바뀌는 방식, 모양 후보(looks 폴더의 css를 덧붙인다), 번호(화면 덩어리마다 작은 번호). 고른 것은 이 브라우저에 기억한다 */
'use strict';
(() => {
  const KEY = 'shopkit.preview.v1';
  let pref = {};
  try { pref = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* 처음 */ }
  pref = { state: 'now', numbers: false, look: '', drill: 'hover', ...pref };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch { /* 못 남기면 그만 */ } };

  // ---------- 화면 상태 ----------
  const job = (phase, more = {}) => ({ phase, page: null, from: null, to: null, browser: '크롬', via: null, notYet: false, quiet: false, ...more });
  const auto = (s, more) => ({ on: true, why: null, running: null, joined: false, fails: 0, next: null, lost: null, ...(s.auto || {}), ...more });
  const first = (more) => ({ onboarded: false, claude: 'in', cafe24: 'none', last: null, job: null, ...more });
  /* [이름, 보이는 글, 덧씌울 것(서버 상태 → 바꿀 칸), 먼저 한 번 보일 것(그 상태로 넘어온 것처럼), 보인 뒤 할 일] */
  const STATES = [
    ['now', '지금 그대로'],
    ['c1', '처음 준비 ① Claude 연결', () => first({ claude: 'out' })],
    ['c1w', '처음 준비 ① 로그인 기다림', () => first({ claude: 'signing' })],
    ['c2', '처음 준비 ② 카페24 로그인', () => first()],
    ['c2w', '처음 준비 ② 로그인 창 열림', () => first({ job: job('plain') })],
    ['c2c', '처음 준비 ② 창을 그냥 닫음', () => first({ job: job('closed') })],
    ['c2f', '처음 준비 ② 실패', () => first(), null, () => Steps.failed('카페24 화면을 열지 못했어요. 다시 눌러 주세요.')],
    ['c3', '처음 준비 ③ 재고', () => first({ cafe24: 'in' })],
    ['c3r', '처음 준비 ③ 가져오는 중', () => first({ cafe24: 'in', job: job('read', { page: 2 }) })],
    ['c4', '처음 준비 ④ 구글(골라서)', (s) => ({ sheets: { ...s.sheets, state: 'none', later: false } }), () => first({ cafe24: 'in' })],
    ['lostOpen', '카페24 로그인 풀림(열 때 알림)', (s) => ({ cafe24: 'out', auto: auto(s, { why: 'out', lost: 'open' }) })],
    ['lostQuiet', '로그인 풀려 쉬는 중', (s) => ({ cafe24: 'out', auto: auto(s, { why: 'out', lost: 'every' }) }), (s) => s],
    ['plain', '카페24 로그인 창 열림', () => ({ cafe24: 'out', job: job('plain') })],
    ['fetch', '재고 가져오는 중', () => ({ job: job('read', { page: 2 }) })],
    ['daily', '일별 매출 읽는 중', () => ({ job: job('daily') })],
    ['quiet', '자동으로 확인하는 중', (s) => ({ job: job('read', { quiet: true }), auto: auto(s, { running: 'every' }) })],
    ['fails', '못 가져옴', (s) => ({ auto: auto(s, { fails: 2, next: Date.now() + 40 * 60000 }) })],
    ['noDaily', '켜 둔 동안만 가져와요', () => ({ daily: 'off' })],
    ['autoOff', '자동 꺼짐', (s) => ({ auto: auto(s, { on: false }) })],
    ['noGoogle', '구글 연결 안 됨', (s) => ({ sheets: { ...s.sheets, state: 'none', later: true } })],
    ['claudeUnknown', 'Claude 확인 못 함', () => ({ claude: 'unknown' })],
  ];
  const chosen = STATES.find((x) => x[0] === pref.state) ?? STATES[0];
  const [, , over, pre, after] = chosen;
  let preDone = false, afterDone = false;
  const realSet = setStatus;
  // 위쪽 줄과 팝업은 모두 setStatus로 그린다. 그 앞에서 고른 상태를 덧씌운다
  setStatus = function (st) {
    if (!over || !st) { realSet(st); return keepBar(); }
    if (pre && !preDone) { preDone = true; realSet({ ...st, ...pre(st) }); }
    realSet({ ...st, ...over(st) });
    keepBar();
    if (after && !afterDone) { afterDone = true; setTimeout(after, 0); }
  };

  // ---------- 줄 ----------
  const bar = el('div', { id: 'pv-bar', class: 'pv-bar', role: 'region', 'aria-label': '미리 보기' });
  /* 처음 준비 팝업이 뒤를 막을 때(inert)도 이 줄은 쓸 수 있게 */
  function keepBar() { bar.inert = false; }
  const pick = (label, options, value, onChange) => {
    const sel = el('select', { class: 'pv-sel', 'aria-label': label, onchange: (ev) => onChange(ev.target.value) }, ...options.map(([v, text]) => el('option', { value: v, selected: v === value }, text)));
    return el('label', { class: 'pv-pick' }, el('span', null, label), sel);
  };
  const dataPick = pick('자료', [], '', async (v) => {
    try { await api('POST', '/api/preview/data', { scene: v }); toast('자료를 바꿨어요'); } catch (e) { toast(e.message, true); }
  });
  const lookPick = pick('모양', [['', '지금 모양']], pref.look, (v) => { pref.look = v; save(); look(); });
  const nums = el('input', { type: 'checkbox', checked: pref.numbers, onchange: (ev) => { pref.numbers = ev.target.checked; save(); numbers(); } });
  bar.append(el('b', { class: 'pv-name' }, '미리 보기'),
    dataPick,
    pick('화면', STATES.map(([id, text]) => [id, text]), chosen[0], (v) => { pref.state = v; save(); location.reload(); }),
    pick('막대 → 일별', [['hover', '올려 두면 바뀜'], ['click', '누르면 바뀜']], pref.drill, (v) => { pref.drill = v; save(); Overview.drillHow(v); }),
    lookPick,
    el('label', { class: 'pv-pick pv-check' }, nums, el('span', null, '번호')));
  document.body.prepend(bar);
  Overview.drillHow(pref.drill);

  api('GET', '/api/preview/info').then((info) => {
    dataPick.querySelector('select').replaceChildren(...info.scenes.map((s) => el('option', { value: s.id, selected: s.id === info.scene }, s.name)));
    lookPick.querySelector('select').replaceChildren(el('option', { value: '' }, '지금 모양'), ...info.looks.map((n) => el('option', { value: n, selected: n === pref.look }, n)));
    if (pref.look && !info.looks.includes(pref.look)) { pref.look = ''; save(); }
    look();
  }).catch(() => {});

  // ---------- 모양 후보 ----------
  function look() {
    document.getElementById('pv-look')?.remove();
    if (pref.look) document.head.append(el('link', { id: 'pv-look', rel: 'stylesheet', href: `look-${pref.look}.css` }));
  }

  // ---------- 번호: 화면 덩어리마다. 번호는 늘 같은 덩어리를 가리킨다(보이는 것만 붙는다) ----------
  const BLOCKS = ['#status', '.tabs', '#job', '#steps', '#icon-hint', '#notice', '#alerts-card', '#tiles', '#profit-head', '#profit-chart', '#profit-legend', '#profit-foot',
    '#flow-card', '#trend-card', '#item-card', '#stock-toolbar', '#stock-body', '#burn-card', '#add-card', '#rec-list',
    '#chat-log', '#chat-quick', '#chat-form', '#first-use .first-use-box', '#sheet'];
  const layer = el('div', { class: 'pv-nums', 'aria-hidden': 'true' });
  document.body.append(layer);
  let queued = false;
  function place() {
    queued = false;
    if (!pref.numbers) { layer.replaceChildren(); return; }
    const W = window.innerWidth, H = window.innerHeight, out = [];
    BLOCKS.forEach((sel, i) => {
      const n = document.querySelector(sel);
      if (!n || n.closest('[hidden]') || !n.getClientRects().length) return;
      const r = n.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > H || r.right < 0 || r.left > W) return;
      const b = el('span', { class: 'pv-num' }, String(i + 1));
      b.style.left = `${Math.min(W - 26, Math.max(2, r.left - 6))}px`;
      b.style.top = `${Math.min(H - 22, Math.max(2, r.top - 6))}px`;
      out.push(b);
    });
    layer.replaceChildren(...out);
  }
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(place); } };
  function numbers() { later(); }
  document.addEventListener('scroll', later, true);
  window.addEventListener('resize', later);
  new MutationObserver((list) => { if (pref.numbers && list.some((m) => !layer.contains(m.target))) later(); }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  numbers();

  // ---------- 서버를 다시 켜면(서버 쪽 파일을 고쳤을 때) 새로 고친다. 열쇠가 바뀌어 그대로는 이어지지 않는다 ----------
  let boot = null;
  setInterval(async () => {
    try {
      const h = await (await fetch('/api/health', { cache: 'no-store' })).json();
      if (boot && h.preview && h.preview !== boot) location.reload();
      boot = h.preview ?? boot;
    } catch { /* 다시 켜는 중 */ }
  }, 1500);
})();
