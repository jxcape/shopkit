/* 처음 준비: ① Claude 연결 ② 카페24 로그인 ③ 재고. 가운데 팝업 하나로, 끝나면 저절로 다음으로 넘어간다.
   - 이 PC에서 처음 준비를 끝낸 적이 없으면(st.onboarded) 팝업은 닫을 수 없고, 뒤의 대시보드는 보이지도 눌리지도 않는다.
   - 끝낸 뒤에 연결이 풀리면 같은 모양의 팝업으로 알리되 [나중에 하기]로 닫을 수 있다. 닫으면 맨 위 띠로 남는다.
   - 켜 둔 동안 저절로 가져오다가(예약 작업이 맡긴 것도) 카페24 로그인이 풀린 것을 알면 팝업도 띠도 띄우지 않는다(quiet). 맨 위 줄과 본문 머리에만 보이고, 대시보드를 다시 열 때 팝업으로 한 번 알린다.
   - 단계가 실패하면 무슨 일인지 한 문장과 [다시 하기]. 같은 단계에서 두 번 넘게 실패해야 '예시 숫자로 먼저 둘러보기'가 보인다.
   - ④ 구글(골라서)은 재고까지 끝낸 그 자리에서만 묻는다. [나중에 하기]로 넘기면 다시 묻지 않는다.
     단추를 누르면 같은 팝업에 켜는 법(google.js의 안내)이 펼쳐지고, 둘 다 켜지거나 [나중에 하기]를 누를 때까지 남는다.
     위쪽의 구글 단추도 같은 안내를 이 팝업에 연다(단계 줄 없이, [닫기]로 닫는다).
   곁길(평소 크롬 탭으로 읽기)은 처음 준비에 넣지 않고, 다 끝난 뒤 본문 맨 아래 줄에서 고른다(status.js) */
'use strict';
const Steps = (() => {
  const NAMES = ['Claude 연결', '카페24 로그인', '재고'];
  /* 넷째 단계(구글)가 남았나. Google Sheets만 이어져도 쓸 수 있으니 끝난 것으로 본다(안내를 펼친 동안은 google.js가 붙잡는다) */
  const sheetsLeft = (st) => Boolean(st.sheets) && st.sheets.later !== true && !['ready', 'partial'].includes(st.sheets.state);
  async function sheetsLater() { Google.hide(false); try { setStatus(await api('POST', '/api/sheets/later', { on: true })); } catch (e) { toast(e.message, true); } }
  let poll = null, closed = false, browse = false, popupOn = false, guiding = false, chromeWas = null, cafeWas = null, quiet = false;
  let fail = null; // { step, text, count }: 지금 단계에서 실패한 것
  let step = 0;
  const stop = () => { clearInterval(poll); poll = null; };
  const small = (text, fn) => el('button', { type: 'button', class: 'steps-skip', onclick: fn }, text);
  const note = (text) => el('p', { class: 'first-use-note' }, text);

  /* 지금 할 단계(1~3), 다 했으면 0 */
  function stepOf(st) {
    if (st.claude !== 'in') return 1;
    const c = st.chrome;
    if (c?.use && ['unknown', 'none', 'installed'].includes(c.state)) return 2; // 고른 크롬 길: 확장부터
    if (st.cafe24 !== 'in') return 2;
    return st.last ? 0 : 3;
  }
  async function choose(on) {
    try { setStatus(await api('POST', '/api/chrome/use', { on })); } catch (e) { toast(e.message, true); }
  }
  async function store() {
    try {
      const r = await api('POST', '/api/chrome/store', {});
      if (r.browser === 'edge') toast('엣지에서는 위쪽의 [다른 스토어의 확장 허용]을 먼저 눌러 주세요.', false, undefined, 8000);
    } catch (e) { toast(e.message, true); }
  }
  const ACTION = { 1: () => act('/api/claude/login'), 2: () => act('/api/cafe24/connect'), 3: () => act('/api/stock/fetch') };

  /* 지금 단계의 한 문장, 큰 단추 하나, 작은 글 한 줄 */
  function now(n, st) {
    const c = st.chrome ?? {};
    if (n === 4) {
      const foot = guiding ? small('나중에 하기', sheetsLater) : small('닫기', () => Google.hide());
      if (Google.isOpen(st)) return { text: Google.headline(st), guide: Google.guide(st), more: foot };
      return { text: '채팅으로 구글 시트도 다룰까요?', main: stBtn(Google.LABEL, () => Google.show(), 'on'), more: foot };
    }
    if (n === 1) {
      if (st.claude === 'checking' || st.claude === 'unknown') return { text: 'Claude 연결을 확인하는 중이에요.' };
      if (st.claude === 'signing') return { text: '열린 브라우저에서 Claude에 로그인해 주세요.', note: '끝나면 자동으로 넘어가요.' };
      if (st.claude === 'missing') return { text: 'Claude 프로그램을 찾지 못했어요.', main: stBtn('다시 찾기', () => act('/api/claude/check'), 'on'), note: '안 되면 설치를 다시 해 주세요.' };
      return { text: 'Claude에 연결해 주세요.', main: stBtn('Claude 연결', ACTION[1], 'on'), note: 'Claude 앱과 따로 한 번 이어요. 브라우저에서 [승인]만 누르면 돼요.' };
    }
    if (n === 2 && c.use && c.state !== 'ready') {
      if (c.state === 'unknown') return { text: '평소 크롬의 Claude 확장을 확인하는 중이에요.' };
      if (c.state === 'installed') return { text: '크롬 확장에서 Claude로 로그인해 주세요.', main: stBtn('로그인 화면 열기', () => act('/api/chrome/signin'), 'on'), note: '로그인하면 자동으로 넘어가요.' };
      return { text: '평소 크롬에 Claude 확장을 추가해 주세요.', main: stBtn('크롬 확장 열기', store, 'on'), note: '[Chrome에 추가]를 누르면 로그인 화면이 이어서 떠요.' };
    }
    if (n === 2) {
      return {
        text: st.cafe24 === 'out' ? '카페24 로그인이 풀렸어요. 다시 로그인해 주세요.' : '카페24에 로그인해 주세요.',
        main: stBtn('카페24 로그인', ACTION[2], 'on'),
        note: c.had ? '이제 가져올 때 창이 안 떠요. 이번 한 번만 로그인해요.' : '창이 하나 열려요. 로그인하고 [로그인 다 했어요]를 누르면 돼요.',
      };
    }
    return { text: '카페24에서 재고를 가져와요.', main: stBtn('재고 가져오기', ACTION[3], 'on') };
  }

  const row = (n) => el('ol', { class: 'steps-row' }, [...NAMES, ...(n === 4 ? ['구글(골라서)'] : [])].map((name, i) => el('li', { class: i + 1 < n ? 'done' : i + 1 === n ? 'now' : '', 'aria-current': i + 1 === n ? 'step' : null }, el('b', null, i + 1 < n ? '✓' : String(i + 1)), name)));

  /* 팝업이 막는 동안 뒤의 것은 눌리지도 읽히지도 않게 한다 */
  function block(on) {
    document.body.classList.toggle('first-use-block', on);
    for (const n of document.body.children) if (!['first-use', 'toast', 'off'].includes(n.id) && n.tagName !== 'SCRIPT') n.inert = on;
  }

  /* 단계가 실패했다(서버의 알림이나 로그인이 끝나지 않음). 팝업이 떠 있으면 팝업 안에 보이고 true. redraw가 거짓이면 그리는 것은 부른 쪽이 한다 */
  function failed(text, redraw = true) {
    if (!popupOn || !step || step > 3) return false;
    fail = fail?.step === step ? { step, text, count: fail.count + 1 } : { step, text, count: 1 };
    if (redraw) setStatus(STATUS_NOW);
    return true;
  }

  /* job: 위쪽 안내 줄에 보일 것(글과 단추). 팝업이 떠 있으면 팝업 안에 보이고 true를 돌려준다. 그때 위쪽 줄은 숨긴다 */
  function show(st, job = null) {
    let n = stepOf(st);
    const must = !st.onboarded;
    // 재고까지 끝낸 그 자리에서는 구글을 묻는다. 이미 끝난 사람에게 새로 띄우지는 않는다. 구글 안내를 펼쳤으면(위쪽 단추도) 그것을 보인다
    if (n === 0 && guiding && sheetsLeft(st)) n = 4;
    if (Google.isOpen(st)) n = 4;
    if (n === 4 && st.sheets.state === 'unknown') Google.check();
    // 준비를 끝냈다고 알린다. 구글이 막 이어져 닫히는 것이면 google.js가 '구글과 이어졌어요'로 알린다
    if (guiding && n === 0 && !(step === 4 && st.sheets?.state === 'ready')) {
      const items = st.last?.items;
      setTimeout(() => toast(`준비가 끝났어요.${items ? ` 재고 품목 ${items}개를 가져왔어요.` : ''}`, false, undefined, 6000), 300);
    }
    if (n !== step) { fail = n === fail?.step ? fail : null; step = n; }
    // 열어 둔 동안 저절로 가져오다가 로그인이 풀린 것을 알았다. 열 때 알았으면(open) 여느 때처럼 팝업으로 한 번 알린다
    const a = st.auto ?? {}, later = (why) => Boolean(why) && why !== 'open';
    if (cafeWas === 'in' && st.cafe24 === 'out' && st.onboarded && (later(a.running) || later(a.lost))) quiet = true;
    if (st.cafe24 !== 'out') quiet = false;
    cafeWas = st.cafe24;
    if (st.chrome?.use && chromeWas && chromeWas !== 'ready' && st.chrome.state === 'ready') toast('크롬과 연결했어요.');
    chromeWas = st.chrome?.state ?? null;
    // 고른 크롬 길의 확장을 기다리는 동안에는 사이사이 확인해 저절로 넘어간다
    if (n === 2 && st.chrome?.use && st.chrome.state !== 'ready') poll ??= setInterval(() => { if (!document.hidden) act('/api/chrome/check'); }, 4000); else stop();

    // 끝낸 PC는 Claude 확인이 끝나기 전에 띄우지 않는다(켤 때마다 번쩍이지 않게)
    const settling = st.onboarded && (st.claude === 'checking' || st.claude === 'unknown');
    const hush = quiet && n === 2 && !job;
    popupOn = n !== 0 && !settling && !hush && (n === 4 || (must ? !browse : !closed));
    guiding = popupOn && (must || guiding);
    const pop = $('#first-use'), strip = $('#steps');
    pop.hidden = !popupOn;
    block(popupOn && must);
    document.body.classList.toggle('first-use-on', popupOn);
    strip.hidden = n === 0 || n === 4 || popupOn || settling || hush;
    if (n === 0) return false;
    const what = now(n, st);
    if (popupOn) {
      if (n === 4) job = null; // 구글 안내는 하던 일의 안내로 덮지 않는다. 그 안내는 위쪽 줄에 남는다
      const failNow = fail?.step === n && !job;
      const body = job ? [el('div', { class: 'first-use-job' }, job)]
        : failNow ? [el('p', { class: 'first-use-text bad' }, fail.text), el('div', { class: 'first-use-btns' }, ACTION[n] ? stBtn('다시 하기', () => { ACTION[n](); }, 'on') : what.main ?? null)]
          : [el('p', { class: 'first-use-text' }, what.text), what.guide ?? el('div', { class: 'first-use-btns' }, what.main ?? null), what.note ? note(what.note) : null];
      const foot = n === 4 ? what.more
        : failNow && must && fail.count > 2 ? small('예시 숫자로 먼저 둘러보기', () => { browse = true; setStatus(STATUS_NOW); })
          : !must ? small('나중에 하기', () => { closed = true; guiding = false; setStatus(STATUS_NOW); }) : null;
      // 위쪽 단추로 연 구글 안내에는 처음 준비의 단계 줄을 넣지 않는다
      // 같은 단계의 같은 글이면 단추를 새로 만들지 않는다(누르는 도중에 상태가 와도 눌린다)
      putSame(pop.firstElementChild, [n === 4 && !guiding ? null : row(n), body, foot ? el('div', { class: 'first-use-foot' }, foot) : null]);
      return Boolean(job);
    }
    putSame(strip, [row(n), el('div', { class: 'steps-now' },
      el('p', null, st.job ? '위의 안내를 따라 주세요.' : what.text),
      el('span', { class: 'btns' }, st.job ? null : what.main, small(must ? '처음 준비 이어서 하기' : '크게 보기', () => { closed = false; browse = false; setStatus(STATUS_NOW); })))]);
    return false;
  }
  return { show, stepOf, choose, failed };
})();
