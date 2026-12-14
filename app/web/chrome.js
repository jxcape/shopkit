/* 처음 한 번: 평소 크롬으로 카페24 보기. 크롬 확장을 깔고 Claude로 로그인하면 저절로 넘어간다 */
'use strict';
const ChromeSetup = (() => {
  let poll = null, was = null;
  const box = () => $('#chrome-setup');
  const stop = () => { clearInterval(poll); poll = null; };
  async function store() {
    try {
      const r = await api('POST', '/api/chrome/store', {});
      if (r.browser === 'edge') toast('엣지에서는 위쪽의 [다른 스토어의 확장 허용]을 먼저 눌러 주세요.', false, undefined, 8000);
    } catch (e) { toast(e.message, true); }
  }
  /* 이 칸을 할 차례인가. [카페24 연결]보다 먼저 하게 이끈다 */
  const wanted = (st) => Boolean(st.chrome) && st.claude === 'in' && !st.chrome.later && (st.chrome.state === 'none' || st.chrome.state === 'installed');
  function show(st) {
    const c = st.chrome;
    const on = wanted(st);
    if (was && was !== 'ready' && c?.state === 'ready') toast(`크롬과 연결했어요. 이제 ${st.cafe24 === 'in' ? '' : '[카페24 연결]과 '}[재고 가져오기]는 평소 크롬의 새 탭을 써요.`, false, undefined, 7000);
    was = c?.state ?? null;
    box().hidden = !on;
    if (!on) return stop();
    // 연결되면 저절로 넘어가도록 사이사이 확인한다
    poll ??= setInterval(() => { if (!document.hidden) act('/api/chrome/check'); }, 5000);
    const steps = c.state === 'none'
      ? [el('li', null, '아래 [크롬 확장 열기]를 눌러요.'), el('li', null, '열린 쪽에서 [Chrome에 추가]를 누르고, 확장에서 Claude로 로그인해요.')]
      : [el('li', null, '확장이 깔렸어요. 크롬 오른쪽 위 퍼즐 단추에서 Claude를 열고 Claude로 로그인해요.')];
    box().replaceChildren(
      el('h2', null, '평소 크롬으로 카페24 보기'),
      el('p', { class: 'plain' }, '[카페24 연결]보다 이걸 먼저 해 두면, 카페24 로그인과 [재고 가져오기]가 따로 창을 띄우지 않고 평소 크롬의 새 탭을 써요. 연결되면 여기가 저절로 넘어가요.'),
      el('ol', null, steps),
      el('div', { class: 'btns' },
        stBtn(c.state === 'none' ? '크롬 확장 열기' : '확장 다시 열기', store, c.state === 'none' ? 'on' : ''),
        stBtn('나중에', () => act('/api/chrome/later'), 'ghost')));
  }
  return { show, wanted };
})();
