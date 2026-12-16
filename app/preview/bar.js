/* 미리 보기 줄. 미리 보기에서만 첫 화면에 붙는다(app/preview/hook.mjs). 쓰는 사람의 대시보드에는 이 파일이 없다.
   고르는 것: 자료(서버의 임시 매장 폴더를 바꾼다), 화면 상태(서버가 알려 준 상태에 덧씌워 보인다. 서버의 상태는 그대로다),
   막대 → 일별이 바뀌는 방식, 틀 후보(looks 폴더의 css를 덧붙이고 frame.js가 조각을 옮긴다), 모양 후보와 결 후보(looks 폴더의 css를 덧붙인다),
   번호(화면 덩어리마다 작은 번호). 고른 것은 이 브라우저에 기억한다 */
'use strict';
(() => {
  const KEY = 'shopkit.preview.v1';
  let pref = {};
  try { pref = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* 처음 */ }
  pref = { state: 'now', numbers: false, frame: '', look: '', skin: '', dock: '', scroll: '', flow: '', drill: 'hover', ...pref };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch { /* 못 남기면 그만 */ } };

  // ---------- 화면 상태 ----------
  const job = (phase, more = {}) => ({ phase, page: null, from: null, to: null, browser: '크롬', via: null, notYet: false, quiet: false, ...more });
  const auto = (s, more) => ({ on: true, why: null, running: null, joined: false, fails: 0, next: null, lost: null, ...(s.auto || {}), ...more });
  const first = (more) => ({ onboarded: false, claude: 'in', cafe24: 'none', last: null, job: null, ...more });
  /* [이름, 보이는 글, 덧씌울 것(서버 상태 → 바꿀 칸), 먼저 차례로 보일 것들(그 상태로 넘어온 것처럼), 보인 뒤 할 일] */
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
    ['c4', '처음 준비 ④ 구글(골라서)', (s) => ({ sheets: gsheets(s, 'none') }), [() => first({ cafe24: 'in' })]],
    ['lostOpen', '카페24 로그인 풀림(열 때 알림)', (s) => ({ cafe24: 'out', auto: auto(s, { why: 'out', lost: 'open' }) })],
    ['lostQuiet', '로그인 풀려 쉬는 중', (s) => ({ cafe24: 'out', auto: auto(s, { why: 'out', lost: 'every' }) }), [(s) => s]],
    ['plain', '카페24 로그인 창 열림', () => ({ cafe24: 'out', job: job('plain') })],
    ['fetch', '재고 가져오는 중', () => ({ job: job('read', { page: 2 }) })],
    ['daily', '일별 매출 읽는 중', () => ({ job: job('daily') })],
    ['quiet', '자동으로 확인하는 중', (s) => ({ job: job('read', { quiet: true }), auto: auto(s, { running: 'every' }) })],
    ['fails', '못 가져옴', (s) => ({ auto: auto(s, { fails: 2, next: Date.now() + 40 * 60000 }) })],
    ['noDaily', '켜 둔 동안만 가져와요', () => ({ daily: 'off' })],
    ['autoOff', '자동 꺼짐', (s) => ({ auto: auto(s, { on: false }) })],
    ['noGoogle', '구글 연결 안 됨', (s) => ({ sheets: { ...s.sheets, state: 'none', later: true } })],
    ['claudeUnknown', 'Claude 확인 못 함', () => ({ claude: 'unknown' })],
    // 구글 단계(처음 준비 ④와 위쪽 단추). 앞 단계를 거쳐 온 것처럼 먼저 보이고(pre), 단추를 누른 것처럼 안내를 연다(then)
    ['g1', '구글 ① 누르기 전', (s) => ({ sheets: gsheets(s, 'none') }), [() => first({ cafe24: 'in' })]],
    ['g2', '구글 ② 누른 뒤', (s) => ({ sheets: gsheets(s, 'none') }), [() => first({ cafe24: 'in' }), (s) => ({ sheets: gsheets(s, 'none') })], () => Google.show()],
    ['g3', '구글 ③ Sheets만 켜짐', (s) => ({ sheets: gsheets(s, 'partial') }), [() => first({ cafe24: 'in' }), (s) => ({ sheets: gsheets(s, 'none') })], () => Google.show()],
    ['g4', '구글 ④ 둘 다 켜짐', (s) => ({ sheets: gsheets(s, 'ready') }), [() => first({ cafe24: 'in' }), (s) => ({ sheets: gsheets(s, 'none') })], () => Google.show()],
    ['g5', '구글: 위쪽 단추로 열었을 때', (s) => ({ sheets: gsheets(s, 'none', true) }), null, () => Google.show()],
    // 새 판(update.js). 미리 보기에서는 받지도 바꾸지도 않는다(누르면 그렇다고 알린다)
    ['uOffer', '새 판 알림', (s) => ({ update: upd(s, { offer: true }) })],
    ['uGet', '새 판 받는 중', (s) => ({ update: upd(s, { phase: 'get' }) })],
    ['uWait', '새 판 기다리는 중(채팅 답이 끝나면)', (s) => ({ update: upd(s, { phase: 'wait', wait: 'chat' }) })],
    ['uSwap', '새 판 바꾸는 중', (s) => ({ update: upd(s, { phase: 'swap' }) })],
    ['uRestart', '새 판 다시 켜는 중', (s) => ({ update: upd(s, { phase: 'swap' }) }), null, () => Update.restart(nextOf(STATUS_NOW))],
    ['uDone', '새 판으로 바뀐 뒤', (s) => ({ update: upd(s, { done: nextOf(s) }) })],
    ['uFail', '새 판 바꾸기 실패', (s) => ({ update: upd(s, { failed: '새 판을 받지 못했어요. 인터넷 연결을 확인해 주세요. 쓰던 판은 그대로예요.' }) })],
    ['uChat', '새 판: 채팅의 바꿀까요 상자', () => ({}), null, () => askInChat()],
  ];
  /* 새 판의 상태(lib/update.mjs의 view와 같은 모양). 지금 판의 다음 판을 새 판으로 친다 */
  const CHANGE = '새 판이 나오면 대시보드가 알려 주고, 누르면 바뀌어요';
  const nowOf = (s) => s?.update?.now ?? '0.3.15';
  const nextOf = (s) => nowOf(s).replace(/(\d+)$/, (d) => String(Number(d) + 1));
  const upd = (s, more) => ({ now: nowOf(s), latest: nextOf(s), change: CHANGE, offer: false, can: true, phase: null, to: nextOf(s), wait: null, failed: null, done: null, page: 'https://jxcape.github.io/shopkit/', ...more });
  // 다시 켜는 중: 진짜로는 새 서버가 대답할 때까지 /api/health를 묻다가 새로 읽는다. 미리 보기에서는 그 물음을 붙잡아 그 모습에 머문다
  if (pref.state === 'uRestart') { const real = window.fetch.bind(window); window.fetch = (u, o) => (String(u).includes('/api/health') ? new Promise(() => {}) : real(u, o)); }
  /* 채팅에서 "업데이트해 줘"에 뜨는 확인 상자(chat.js의 askBox, lib/update.mjs의 planForChat과 같은 글). 누르면 미리 보기라고 알린다 */
  function askInChat() {
    const log = document.getElementById('chat-log');
    let tries = 0;
    (function put() {
      if (!log.querySelector('.msg') && tries++ < 25) { setTimeout(put, 200); return; }
      const no = () => toast('미리 보기에서는 새 판으로 바꾸지 않아요'), next = nextOf(STATUS_NOW);
      log.append(el('div', { class: 'msg me' }, '업데이트해 줘'),
        el('div', { class: 'ask chat-ask' }, el('p', { class: 'ask-q' }, `새 판 ${next}${/[036]$/.test(next) ? '으로' : '로'} 바꿀까요?`),
          el('div', { class: 'ask-detail' }, el('b', null, '달라진 것'), el('div', { tabindex: 0 }, CHANGE)),
          el('p', { class: 'ask-note' }, '바꾸는 동안 대시보드가 잠깐 꺼졌다 켜져요.'),
          el('div', { class: 'ask-btns' }, el('button', { type: 'button', class: 'btn primary', onclick: no }, '네'), el('button', { type: 'button', class: 'btn', onclick: no }, '아니요'))));
      if (!Dock.shown()) Dock.set(true, { keep: false, focus: false });
      log.scrollTop = log.scrollHeight;
    })();
  }
  /* 구글 커넥터 상태. state: none(둘 다 안 켜짐), partial(Sheets만), ready(둘 다) */
  function gsheets(s, state, later = false) {
    const on = { none: ['missing', 'missing'], partial: ['connected', 'missing'], ready: ['connected', 'connected'] }[state];
    return { ...(s.sheets || {}), state, sheets: on[0], drive: on[1], later };
  }
  const chosen = STATES.find((x) => x[0] === pref.state) ?? STATES[0];
  const [, , over, pre, then] = chosen;
  let started = false;
  const realSet = setStatus;
  // 위쪽 줄과 팝업은 모두 setStatus로 그린다. 그 앞에서 고른 상태를 덧씌운다.
  // 처음 한 번은 그 상태로 넘어온 것처럼 앞 단계들(pre)을 차례로 보이고, 누르는 일(then)이 있으면 한다
  setStatus = function (st) {
    if (!over || !st) { realSet(st); return keepBar(); }
    if (!started) {
      started = true;
      const steps = [].concat(pre || []);
      if (!steps.length && then) steps.push(over);
      for (const p of steps) realSet({ ...st, ...p(st) });
      // 누르는 일은 그 앞 상태에서 한다. 그 일이 다시 그리면 위에서 고른 상태가 덧씌워진다
      if (then) { keepBar(); then(); return keepBar(); }
    }
    realSet({ ...st, ...over(st) });
    keepBar();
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
  /* 모양 후보: 메인 화면의 모양과 대화 칸을 여닫는 모양. 고르면 <html>에 표시를 붙이고 looks 폴더의 css를 덧붙인 채 새로 그린다 */
  /* 틀 후보: 위쪽 줄, 탭, 본문 머리, 맨 아래 한 줄의 자리. 본문 안 덩어리의 모양(아래 '모양')과 따로 고른다 */
  const FRAMES = [['', '지금 틀'], ['top', '1. 위 한 줄'], ['under', '1-2. 탭은 제목 아래']];
  const framePick = pick('틀', FRAMES, pref.frame, (v) => { pref.frame = v; save(); location.reload(); });
  const LOOKS = [['', '지금 모양'], ['ga', '가. 띠와 줄'], ['na', '나. 할 일 한 줄과 큰 숫자']];
  /* 결 후보: 색, 선, 글자 무게, 단추. 자리(틀)와 덩어리의 차례(모양)는 바꾸지 않는다. 모양의 css 뒤에 붙여 그 위에 얹는다 */
  const SKINS = [['', '지금 결'], ['paper', '흰 바탕과 작은 제목']];
  const skinPick = pick('결', SKINS, pref.skin, (v) => { pref.skin = v; save(); location.reload(); });
  const DOCKS = [['', '지금'], ['head', '접기 1. 위쪽 [대화] 단추'], ['bubble', '접기 2. 오른쪽 아래 둥근 단추']];
  const FLOWS = [['', '없음'], ['1', '1. 그래프 아래 설명'], ['2', '2. 대화가 먼저 꺼내는 말'], ['12', '1과 2']];
  const flowPick = pick('흐름', FLOWS, pref.flow, (v) => { pref.flow = v; save(); location.reload(); });
  const lookPick = pick('모양', LOOKS, pref.look, (v) => { pref.look = v; save(); location.reload(); });
  const dockPick = pick('대화 칸', DOCKS, pref.dock, (v) => { pref.dock = v; save(); location.reload(); });
  /* 스크롤 막대: 대화 칸을 여닫는 모양과 따로 고른다. 접기 1·2는 고르지 않아도 본문 하나다 */
  const SCROLLS = [['', '지금(둘)'], ['one', '본문 하나']];
  const scrollPick = pick('스크롤 막대', SCROLLS, pref.scroll, (v) => { pref.scroll = v; save(); location.reload(); });
  const nums = el('input', { type: 'checkbox', checked: pref.numbers, onchange: (ev) => { pref.numbers = ev.target.checked; save(); numbers(); } });
  bar.append(el('b', { class: 'pv-name' }, '미리 보기'),
    dataPick,
    pick('화면', STATES.map(([id, text]) => [id, text]), chosen[0], (v) => { pref.state = v; save(); location.reload(); }),
    pick('막대 → 일별', [['hover', '올려 두면 바뀜'], ['click', '누르면 바뀜']], pref.drill, (v) => { pref.drill = v; save(); Overview.drillHow(v); }),
    framePick, lookPick, skinPick, dockPick, scrollPick, flowPick,
    el('label', { class: 'pv-pick pv-check' }, nums, el('span', null, '번호')));
  document.body.prepend(bar);
  const barHeight = () => document.body.style.setProperty('--pv-h', `${bar.offsetHeight}px`);
  barHeight();
  window.addEventListener('resize', barHeight);
  Overview.drillHow(pref.drill);
  look();
  // 이 줄은 화면 파일들보다 늦게 읽힌다. 그사이 자료나 상태가 먼저 와서 그려졌으면 고른 모양과 상태로 다시 그린다
  if (S) renderAll();
  if (STATUS_NOW) setStatus(STATUS_NOW);

  api('GET', '/api/preview/info').then((info) => {
    dataPick.querySelector('select').replaceChildren(...info.scenes.map((s) => el('option', { value: s.id, selected: s.id === info.scene }, s.name)));
    // css가 없는 후보는 고르는 자리에 올리지 않는다
    for (const [sel, list, key, pre] of [[framePick, FRAMES, 'frame', 'frame-'], [lookPick, LOOKS, 'look', 'main-'], [skinPick, SKINS, 'skin', 'skin-'], [dockPick, DOCKS, 'dock', 'dock-'], [scrollPick, SCROLLS, 'scroll', 'scroll-']]) {
      sel.querySelector('select').replaceChildren(...list.filter(([v]) => !v || info.looks.includes(pre + v)).map(([v, text]) => el('option', { value: v, selected: v === pref[key] }, text)));
      if (pref[key] && !info.looks.includes(pre + pref[key])) { pref[key] = ''; save(); location.reload(); }
    }
  }).catch(() => {});

  // ---------- 모양 후보 ----------
  function look() {
    const root = document.documentElement;
    if (pref.frame) { root.dataset.frame = pref.frame; document.head.append(el('link', { rel: 'stylesheet', href: `look-frame-${pref.frame}.css` })); Frame.use(pref.frame); }
    if (pref.look) { root.dataset.look = pref.look; document.head.append(el('link', { rel: 'stylesheet', href: `look-main-${pref.look}.css` })); }
    if (pref.skin) { root.dataset.skin = pref.skin; document.head.append(el('link', { rel: 'stylesheet', href: `look-skin-${pref.skin}.css` })); }
    if (pref.dock) { root.dataset.dock = pref.dock; document.head.append(el('link', { rel: 'stylesheet', href: `look-dock-${pref.dock}.css` })); Dock.refresh(); }
    if (pref.scroll) { root.dataset.scroll = pref.scroll; document.head.append(el('link', { rel: 'stylesheet', href: `look-scroll-${pref.scroll}.css` })); }
    if (pref.dock || pref.scroll) Chat.refresh();
    if (pref.flow) {
      root.dataset.flow = pref.flow;
      document.head.append(el('link', { rel: 'stylesheet', href: 'look-flow.css' }));
      // 2는 그날 처음 열 때만 보인다. 미리 보기에서는 열 때마다 보이게 그날 표시를 지운다
      try { localStorage.removeItem('shopkit.first.v1'); } catch { /* 그만 */ }
    }
  }

  // ---------- 번호: 화면 덩어리마다. 번호는 늘 같은 덩어리를 가리킨다(보이는 것만 붙는다) ----------
  const BLOCKS = ['#status', '.tabs', '#job', '#steps', '#icon-hint', '#notice', '#alerts-card', '#tiles', '#profit-head', '#profit-chart', '#profit-legend', '#profit-foot',
    '#flow-card', '#trend-card', '#item-card', '#stock-toolbar', '#stock-body', '#burn-card', '#add-card', '#rec-list',
    '#chat-log', '#chat-quick', '#chat-form', '#first-use .first-use-box', '#sheet', '#update', '#page-head', '#page-foot'];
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
