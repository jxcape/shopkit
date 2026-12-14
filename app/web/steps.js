/* 처음 쓸 때의 단계 띠: ① Claude 연결 ② 평소 크롬 연결 ③ 카페24 ④ 재고. 지금 할 것 하나만 크게 보이고, 끝나면 저절로 다음으로 넘어간다.
   ②가 이어지면 서버가 ③과 ④를 저절로 한다. 크롬 없이 가는 길은 ②에 작게 남긴다 */
'use strict';
const Steps = (() => {
  const NAMES = ['Claude 연결', '평소 크롬 연결', '카페24', '재고'];
  let poll = null, was = null;
  const stop = () => { clearInterval(poll); poll = null; };
  const linkBtn = (text, fn) => el('button', { type: 'button', class: 'steps-skip', onclick: fn }, text);

  /* 지금 할 단계(1~4), 다 했으면 0 */
  function stepOf(st) {
    if (st.claude !== 'in') return 1;
    const c = st.chrome;
    if (c && !c.later && ['unknown', 'none', 'installed'].includes(c.state)) return 2;
    if (st.cafe24 !== 'in') return 3;
    return st.last ? 0 : 4;
  }
  async function store() {
    try {
      const r = await api('POST', '/api/chrome/store', {});
      if (r.browser === 'edge') toast('엣지에서는 위쪽의 [다른 스토어의 확장 허용]을 먼저 눌러 주세요.', false, undefined, 8000);
    } catch (e) { toast(e.message, true); }
  }
  async function withoutChrome() { await act('/api/chrome/later'); act('/api/cafe24/connect'); }

  /* 지금 단계의 한 줄과 누를 것 */
  function now(n, st) {
    const c = st.chrome ?? {}, busy = Boolean(st.job);
    if (n === 1) return st.claude === 'signing' ? ['열린 브라우저에서 Claude에 로그인해 주세요. 끝나면 저절로 다음으로 넘어가요.']
      : ['Claude에 로그인해 주세요. 채팅이 이 계정으로 돌아요.', stBtn('Claude 연결', () => act('/api/claude/login'), 'on')];
    if (n === 2) {
      if (c.state === 'unknown') return ['평소 크롬에 Claude 확장이 있는지 보는 중이에요.'];
      const skip = linkBtn('크롬 없이 하기', withoutChrome);
      if (c.state === 'installed') return ['확장에서 Claude로 로그인해 주세요. 대시보드와 같은 Claude 계정이에요. 로그인하면 저절로 넘어가요.', stBtn('로그인 화면 열기', () => act('/api/chrome/signin'), 'on'), skip];
      return ['평소 크롬에 Claude 확장을 추가해요. 열린 쪽에서 [Chrome에 추가]를 누르면 로그인 화면이 이어서 떠요.', stBtn('크롬 확장 열기', store, 'on'), skip];
    }
    if (n === 3) {
      if (busy) return ['위의 안내를 따라 주세요. 연결되면 재고까지 저절로 가져와요.'];
      return [c.state === 'ready' ? '평소 크롬의 새 탭으로 카페24를 열어요. 로그인돼 있으면 바로 연결되고, 재고까지 저절로 가져와요.'
        : '카페24 창이 따로 하나 열려요. 로그인하고 그 창을 닫으면 재고까지 저절로 가져와요.', stBtn('카페24 연결', () => act('/api/cafe24/connect'), 'on')];
    }
    if (busy) return ['재고를 가져오는 중이에요.'];
    return ['카페24에서 재고를 가져와요.', stBtn('재고 가져오기', () => act('/api/stock/fetch'), 'on')];
  }

  function show(st) {
    const box = $('#steps'), n = stepOf(st);
    if (was === 2 && n > 2 && st.chrome?.state === 'ready') toast('크롬과 연결했어요.');
    was = n;
    box.hidden = n === 0;
    // ②에서는 확장이 깔리고 이어지는 것을 사이사이 확인해 저절로 넘어간다
    if (n === 2) poll ??= setInterval(() => { if (!document.hidden) act('/api/chrome/check'); }, 4000); else stop();
    if (n === 0) return;
    const [text, ...buttons] = now(n, st);
    box.replaceChildren(
      el('ol', { class: 'steps-row' }, NAMES.map((name, i) => el('li', { class: i + 1 < n ? 'done' : i + 1 === n ? 'now' : '', 'aria-current': i + 1 === n ? 'step' : null }, el('b', null, i + 1 < n ? '✓' : String(i + 1)), name))),
      el('div', { class: 'steps-now' }, el('p', null, text), el('span', { class: 'btns' }, buttons)));
  }
  return { show, stepOf };
})();
