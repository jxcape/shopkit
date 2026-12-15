/* 처음 쓸 때의 단계: ① Claude 연결 ② 카페24 로그인 ③ 재고. 끝나면 저절로 다음으로 넘어간다.
   아직 재고를 한 번도 가져오지 않았으면 가운데 팝업으로 이끌고, [나중에 하기]로 닫으면 맨 위 띠로 남는다.
   가져온 적이 있는데 연결이 풀린 때는 팝업 없이 띠로만 알린다.
   기본 길은 따로 열리는 창에서 한 번 로그인하고, 그 뒤 가져올 때는 아무것도 띄우지 않는다.
   평소 크롬 탭으로 읽는 길은 고른 사람만 쓴다. 고르면 ②에서 크롬 확장을 붙인다.
   ④ 구글 연결(골라서)은 팝업에서 재고까지 끝낸 사람에게만 이어서 보인다. [나중에 하기]로 넘길 수 있고, 띠로는 알리지 않는다.
   구글 시트는 채팅이 다루고, 연결은 Claude의 연결 설정에서 한다(google.js) */
'use strict';
const Steps = (() => {
  const NAMES = ['Claude 연결', '카페24 로그인', '재고', '구글 연결(골라서)'];
  /* 넷째 단계(구글 연결)가 남았나. Google Sheets만 이어져도 쓸 수 있으니 끝난 것으로 본다 */
  const sheetsLeft = (st) => Boolean(st.sheets) && st.sheets.later !== true && !['ready', 'partial'].includes(st.sheets.state);
  async function sheetsLater() { try { setStatus(await api('POST', '/api/sheets/later', { on: true })); } catch (e) { toast(e.message, true); } }
  let poll = null, closed = false, popupOn = false, chromeWas = null;
  const stop = () => { clearInterval(poll); poll = null; };
  const small = (text, fn) => el('button', { type: 'button', class: 'steps-skip', onclick: fn }, text);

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

  /* 지금 단계의 한 줄, 큰 단추, 작은 글 */
  function now(n, st) {
    const c = st.chrome ?? {};
    if (n === 4) {
      const s = st.sheets;
      if (s.state === 'unknown') return { text: '구글이 이어져 있는지 보는 중이에요.' };
      return {
        text: `${s.state === 'off' ? '구글 연결을 확인하지 못했어요.' : '구글은 아직 이어져 있지 않아요.'} 이으면 채팅으로 구글 시트를 찾고, 읽고, 고칠 수 있어요. 단추를 누르면 Claude의 연결 설정이 열려요. Google Sheets는 꼭 켜고, Google Drive는 이름으로 찾기와 새 시트 만들기에 써요. 켜면 저절로 넘어가요.`,
        main: stBtn('Claude 연결 설정 열기', () => Google.connect(), 'on'),
      };
    }
    if (n === 1) {
      if (st.claude === 'signing') return { text: '열린 브라우저에서 Claude에 로그인해 주세요. 끝나면 저절로 다음으로 넘어가요.' };
      return {
        text: 'Claude에 연결해요. Claude 앱의 로그인은 앱 안에서만 쓰여서 대시보드는 브라우저에서 한 번 더 이어야 해요. 브라우저에 Claude 로그인이 돼 있으면 [승인]만 누르면 돼요.',
        main: stBtn('Claude 연결', () => act('/api/claude/login'), 'on'),
      };
    }
    if (n === 2 && c.use && c.state !== 'ready') {
      const back = small('기본 창으로 하기', () => choose(false));
      if (c.state === 'unknown') return { text: '평소 크롬에 Claude 확장이 있는지 보는 중이에요.', more: back };
      if (c.state === 'installed') return { text: '크롬 확장에서 Claude로 로그인해 주세요. 대시보드와 같은 Claude 계정이에요. 로그인하면 저절로 넘어가요.', main: stBtn('로그인 화면 열기', () => act('/api/chrome/signin'), 'on'), more: back };
      return { text: '평소 크롬에 Claude 확장을 추가해요. 열린 쪽에서 [Chrome에 추가]를 누르면 로그인 화면이 이어서 떠요.', main: stBtn('크롬 확장 열기', store, 'on'), more: back };
    }
    if (n === 2 && c.use) {
      return { text: '평소 크롬의 새 탭으로 카페24를 열어요. 로그인돼 있으면 바로 연결되고, 재고까지 저절로 가져와요.', main: stBtn('카페24 연결', () => act('/api/cafe24/connect'), 'on'), more: small('기본 창으로 하기', () => choose(false)) };
    }
    if (n === 2) {
      const text = c.had ? '이제부터는 재고를 가져올 때 창이 뜨지 않아요. 그래서 이번 한 번만 새로 열리는 창에서 카페24에 로그인해 주세요. [로그인 다 했어요]를 누르면 재고까지 저절로 가져와요.'
        : st.cafe24 === 'out' ? '카페24 로그인이 풀렸어요. 새로 열리는 창에서 다시 로그인한 뒤 [로그인 다 했어요]를 눌러 주세요.'
        : '카페24에 로그인해요. 창이 하나 열리면 로그인한 뒤 [로그인 다 했어요]를 눌러 주세요. 재고까지 저절로 가져오고, 그 뒤로는 가져올 때 아무것도 뜨지 않아요.';
      return { text, main: stBtn('카페24 로그인', () => act('/api/cafe24/connect'), 'on'), more: small('평소 크롬 탭으로 하기', () => choose(true)) };
    }
    return { text: '카페24에서 재고를 가져와요.', main: stBtn('재고 가져오기', () => act('/api/stock/fetch'), 'on') };
  }

  const row = (n) => el('ol', { class: 'steps-row' }, NAMES.map((name, i) => el('li', { class: i + 1 < n ? 'done' : i + 1 === n ? 'now' : '', 'aria-current': i + 1 === n ? 'step' : null }, el('b', null, i + 1 < n ? '✓' : String(i + 1)), name)));

  /* job: 위쪽 안내 줄에 보일 것(글과 단추). 팝업이 떠 있으면 팝업 안에 보이고 true를 돌려준다. 그때 위쪽 줄은 숨긴다 */
  function show(st, job = null) {
    let n = stepOf(st);
    const first = !st.last;
    if (n === 0 && popupOn && sheetsLeft(st)) n = 4; // 재고까지 끝낸 팝업은 구글 시트로 이어 간다. 이미 끝난 사람에게 새로 띄우지는 않는다
    if (n === 4 && st.sheets.state === 'unknown') Google.check();
    if (popupOn && n === 0) {
      const items = st.last?.items;
      setTimeout(() => toast(`처음 준비가 끝났어요.${items ? ` 재고 품목 ${items}개를 가져왔어요.` : ''}${['ready', 'partial'].includes(st.sheets?.state) ? ' 구글 시트는 채팅에 "재고 시트 열어 줘"처럼 말해 보세요.' : ''}`, false, undefined, 9000), 600);
    }
    if (st.chrome?.use && chromeWas && chromeWas !== 'ready' && st.chrome.state === 'ready') toast('크롬과 연결했어요.');
    chromeWas = st.chrome?.state ?? null;
    // 고른 크롬 길의 확장을 기다리는 동안에는 사이사이 확인해 저절로 넘어간다
    if (n === 2 && st.chrome?.use && st.chrome.state !== 'ready') poll ??= setInterval(() => { if (!document.hidden) act('/api/chrome/check'); }, 4000); else stop();

    popupOn = n !== 0 && (first || n === 4) && !closed;
    const pop = $('#first-use'), strip = $('#steps');
    pop.hidden = !popupOn;
    strip.hidden = n === 0 || n === 4 || popupOn;
    document.body.classList.toggle('first-use-on', popupOn);
    if (n === 0) return false;
    const what = now(n, st);
    if (popupOn) {
      const body = job ? [el('div', { class: 'first-use-job' }, job)]
        : [el('p', { class: 'first-use-text' }, what.text), el('div', { class: 'first-use-btns' }, what.main ?? null), what.more ? el('div', { class: 'first-use-more' }, what.more) : null];
      pop.firstElementChild.replaceChildren(
        el('h2', { id: 'first-use-title' }, '처음 한 번만 준비해요'), row(n), ...body.filter(Boolean),
        el('div', { class: 'first-use-foot' }, small('나중에 하기', n === 4 ? sheetsLater : () => { closed = true; setStatus(STATUS_NOW); })));
      return Boolean(job);
    }
    strip.replaceChildren(row(n), el('div', { class: 'steps-now' },
      el('p', null, st.job ? '위의 안내를 따라 주세요.' : what.text),
      el('span', { class: 'btns' }, st.job ? null : what.main, st.job ? null : what.more, first ? small('크게 보기', () => { closed = false; setStatus(STATUS_NOW); }) : null)));
    return false;
  }
  return { show, stepOf, choose };
})();
