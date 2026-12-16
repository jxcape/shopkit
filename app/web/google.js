/* 구글 연결(골라서). 구글 시트는 채팅이 다루고, 이 파일은 연결 상태, 켜는 법 안내, 채팅에 해 볼 말 단추만 맡는다.
   켜는 것은 쓰는 사람의 Claude 계정에서 한다. 줄마다 [켜기]를 누르면 서버가 그 커넥터에 가장 가까운 Claude 페이지를 평소 브라우저에 연다(주소는 lib/sheets.mjs의 CONNECT_URLS).
   안내는 처음 준비 팝업의 넷째 단계와 위쪽 단추에서 같은 모양으로 열리고(steps.js가 팝업에 넣는다), 둘 다 켜지거나 닫을 때까지 남는다.
   app.js, chat.js 다음, steps.js와 status.js 앞에 읽힌다. */
'use strict';
const Google = (() => {
  // 구글이 이어졌을 때 채팅 칸에 더하는 해 볼 말. fill은 누르면 보내지 않고 입력 칸에 넣어 고치게 한다
  const TRY = [{ text: '재고 시트 열어 줘' }, { text: '○○ 재고를 30으로 바꿔 줘', fill: true }, { text: '카페24 재고를 구글 시트로 만들어 줘' }];
  /* 구글 단추의 이름. 누르면 구글 로그인이 바로 뜨는 것이 아니라 Claude에서 켠다는 것을 이름에 넣는다 */
  const LABEL = 'Claude에서 구글 시트 켜기';
  /* 안내의 줄 둘과, [켜기]가 연 Claude 페이지에서 누를 것. 주소(CONNECT_URLS)를 바꾸면 걸음도 같이 본다 */
  const ROWS = [
    { which: 'sheets', name: 'Google Sheets', what: '꼭 필요: 시트 읽기와 고치기', steps: ['열린 Claude 페이지의 검색 칸에 Google Sheets를 쳐서 눌러 주세요.', '[연결](Connect)을 눌러 주세요.', '구글 계정을 고르고 허용해 주세요.'] },
    { which: 'drive', name: 'Google Drive', what: '이름으로 찾기, 새 시트 만들기', steps: ['열린 Claude 페이지에서 Google Drive의 [연결](Connect)을 눌러 주세요.', '구글 계정을 고르고 허용해 주세요.'] },
  ];
  const LOGIN = 'Claude 로그인 화면이 나오면 Claude 앱과 같은 계정으로 로그인해 주세요.';
  let state = null, waitTimer = null, waitUntil = 0, lastCheck = 0;
  let open = false, last = null; // open: 안내를 보이는 중, last: 마지막으로 [켜기]를 누른 줄
  const linked = (s) => s === 'ready' || s === 'partial';
  const isOn = (st, which) => st.sheets?.[which] === 'connected';

  async function check(force) {
    if (!force && Date.now() - lastCheck < 3000) return;
    lastCheck = Date.now();
    try { setStatus(await api('POST', '/api/sheets/check', {})); } catch (e) { /* 다음에 다시 */ }
  }
  /* 그 커넥터의 Claude 페이지를 평소 브라우저에 열고, 켜질 때까지 사이사이 확인한다. 브라우저에서 돌아오면(focus) 바로 확인한다 */
  async function turnOn(which) {
    if (last !== which) { last = which; setStatus(STATUS_NOW); } // 걸음을 누른 줄의 것으로 바꾼다
    try { await api('POST', '/api/sheets/connect', { which }); } catch (e) { toast(e.message, true); return; }
    waitUntil = Date.now() + 15 * 60 * 1000;
    clearInterval(waitTimer);
    waitTimer = setInterval(() => {
      if (Date.now() > waitUntil || STATUS_NOW?.sheets?.state === 'ready') { clearInterval(waitTimer); waitTimer = null; return; }
      if (!document.hidden) check(true);
    }, 5000);
  }
  window.addEventListener('focus', () => { if (waitTimer || (STATUS_NOW?.claude === 'in' && STATUS_NOW?.sheets?.state !== 'ready')) check(); });

  /* 안내를 연다(처음 준비 팝업의 넷째 단계나 위쪽 단추). 닫는 것은 둘 다 켜지거나 [닫기]·[나중에 하기] */
  function show() {
    open = true;
    if (['unknown', 'off'].includes(STATUS_NOW?.sheets?.state)) check(true);
    setStatus(STATUS_NOW);
  }
  function hide(redraw = true) {
    open = false;
    if (redraw) setStatus(STATUS_NOW);
  }
  /* 안내를 보일 때인가. 둘 다 켜지면 닫힌다 */
  const isOpen = (st) => open && st.claude === 'in' && st.sheets?.state !== 'ready';

  /* 안내의 몸통: 줄 둘(상태와 [켜기]), 다음에 켤 것의 걸음, 로그인 한 줄. 팝업 안에 들어간다(steps.js) */
  function guide(st) {
    const checking = st.sheets?.state === 'unknown';
    const rows = ROWS.map((r) => {
      const on = isOn(st, r.which);
      return el('li', { class: 'g-row' + (on ? ' on' : ''), 'data-which': r.which },
        el('span', { class: 'g-name' }, el('b', null, r.name), el('small', null, r.what)),
        el('span', { class: 'g-state' }, on ? el('span', { class: 'st ok' }, el('i'), '켜짐') : checking ? '확인 중' : '안 켜짐',
          on ? null : el('button', { type: 'button', class: 'btn', 'aria-label': `${r.name} 켜기`, onclick: () => turnOn(r.which) }, '켜기')));
    });
    const next = ROWS.find((r) => r.which === last && !isOn(st, r.which)) ?? ROWS.find((r) => !isOn(st, r.which));
    return el('div', { class: 'g-guide' }, el('ul', { class: 'g-rows' }, rows),
      next ? el('ol', { class: 'g-steps', 'aria-label': `${next.name} 켜는 걸음` }, next.steps.map((x) => el('li', null, x))) : null,
      el('p', { class: 'g-login' }, LOGIN));
  }
  /* 안내 맨 위의 한 문장. Sheets만 켜져도 채팅으로 쓸 수 있다 */
  const headline = (st) => (isOn(st, 'sheets') ? '이제 채팅으로 시트를 다룰 수 있어요.' : 'Claude에서 켜 주세요.');

  /* 위쪽 상태 줄의 작은 표시. Claude가 안 이어졌으면 보이지 않는다 */
  function pill(st) {
    const s = st.sheets;
    if (st.claude !== 'in' || !s) return null;
    if (s.state === 'ready') return el('span', { class: 'st ok', title: 'Google Sheets와 Google Drive가 이어져 있어요. 채팅으로 구글 시트를 다뤄요' }, el('i'), '구글 연결됨');
    if (s.state === 'unknown') return el('span', { class: 'st' }, el('i'), '구글 확인 중');
    if (s.state === 'partial') return el('button', { type: 'button', class: 'steps-skip how', onclick: show }, '구글 시트만 연결됨 · Drive 켜기');
    return el('button', { type: 'button', class: 'btn', onclick: show }, LABEL);
  }

  /* 상태가 바뀔 때: 처음이면 한 번 확인하고, 켜지면 알리고, 해 볼 말 단추를 붙이거나 뗀다 */
  function onStatus(st) {
    const s = st.sheets?.state ?? null;
    if (st.claude === 'in' && s === 'unknown') check();
    // 켜기 전을 안 뒤에 바뀐 것만 알린다(켤 때마다 확인이 끝나며 알리지 않게). 안내가 열려 있으면 Sheets는 그 줄이 알린다
    if (s === 'ready' && ['none', 'partial'].includes(state)) toast('구글과 이어졌어요.');
    else if (s === 'partial' && state === 'none' && !open) toast('Google Sheets가 켜졌어요.');
    if (s === 'ready') open = false;
    state = s;
    const box = $('#chat-quick');
    if (!box) return;
    const on = st.claude === 'in' && linked(s);
    const have = box.querySelectorAll('.chip.google');
    if (on && !have.length) {
      box.append(...TRY.map((x) => el('button', { type: 'button', class: 'chip google', title: x.fill ? '누르면 입력 칸에 넣어요. ○○를 바꿔서 보내 주세요' : null, onclick: () => (x.fill ? fill(x.text) : Chat.send(x.text)) }, x.text)));
    } else if (!on) have.forEach((b) => b.remove());
  }
  function fill(text) {
    const input = $('#chat-text');
    input.value = text;
    input.dispatchEvent(new Event('input'));
    input.focus();
    const at = text.indexOf('○○');
    if (at >= 0) input.setSelectionRange(at, at + 2);
  }
  return { LABEL, check, pill, onStatus, show, hide, isOpen, guide, headline };
})();
