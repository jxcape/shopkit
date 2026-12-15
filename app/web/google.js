/* 구글 연결(골라서). 구글 시트는 채팅이 다루고, 이 파일은 연결 상태와 [구글 연결] 단추, 채팅에 해 볼 말 단추만 맡는다.
   연결은 쓰는 사람의 Claude 계정에서 한다(Claude의 연결 설정에서 Google Sheets와 Google Drive를 켠다).
   app.js, chat.js 다음, steps.js와 status.js 앞에 읽힌다. */
'use strict';
const Google = (() => {
  // 구글이 이어졌을 때 채팅 칸에 더하는 해 볼 말. fill은 누르면 보내지 않고 입력 칸에 넣어 고치게 한다
  const TRY = [{ text: '재고 시트 열어 줘' }, { text: '○○ 재고를 30으로 바꿔 줘', fill: true }, { text: '카페24 재고를 구글 시트로 만들어 줘' }];
  let state = null, waitTimer = null, waitUntil = 0, lastCheck = 0;
  const linked = (s) => s === 'ready' || s === 'partial';

  async function check(force) {
    if (!force && Date.now() - lastCheck < 3000) return;
    lastCheck = Date.now();
    try { setStatus(await api('POST', '/api/sheets/check', {})); } catch (e) { /* 다음에 다시 */ }
  }
  /* Claude의 연결 설정을 평소 브라우저에 열고, 이어질 때까지 사이사이 확인한다 */
  async function connect() {
    try { await api('POST', '/api/sheets/connect', {}); } catch (e) { toast(e.message, true); return; }
    toast('브라우저에 Claude의 연결 설정을 열었어요. Google Sheets를 켜고, 이름으로 찾기와 새 시트 만들기를 쓰려면 Google Drive도 켜 주세요.', false, undefined, 9000);
    waitUntil = Date.now() + 15 * 60 * 1000;
    clearInterval(waitTimer);
    waitTimer = setInterval(() => {
      if (Date.now() > waitUntil || STATUS_NOW?.sheets?.state === 'ready') { clearInterval(waitTimer); waitTimer = null; return; }
      if (!document.hidden) check(true);
    }, 5000);
  }
  window.addEventListener('focus', () => { if (waitTimer || (STATUS_NOW?.claude === 'in' && STATUS_NOW?.sheets?.state !== 'ready')) check(); });

  /* 위쪽 상태 줄의 작은 표시. Claude가 안 이어졌으면 보이지 않는다 */
  function pill(st) {
    const s = st.sheets;
    if (st.claude !== 'in' || !s) return null;
    if (s.state === 'ready') return el('span', { class: 'st ok', title: 'Google Sheets와 Google Drive가 이어져 있어요. 채팅으로 구글 시트를 다뤄요' }, el('i'), '구글 연결됨');
    if (s.state === 'unknown') return el('span', { class: 'st' }, el('i'), '구글 확인 중');
    if (s.state === 'partial') return el('button', { type: 'button', class: 'steps-skip how', title: 'Google Drive도 켜면 이름으로 찾기와 새 시트 만들기가 돼요', onclick: connect }, '구글 시트만 연결됨 · Drive 켜기');
    return el('button', { type: 'button', class: 'btn', title: 'Claude의 연결 설정에서 Google Sheets를 켜면 채팅으로 구글 시트를 다룰 수 있어요', onclick: connect }, '구글 연결');
  }

  /* 상태가 바뀔 때: 처음이면 한 번 확인하고, 이어지면 알리고, 해 볼 말 단추를 붙이거나 뗀다 */
  function onStatus(st) {
    const s = st.sheets?.state ?? null;
    if (st.claude === 'in' && s === 'unknown') check();
    if (state && !linked(state) && linked(s)) toast(s === 'ready' ? '구글과 이어졌어요. 채팅에 "재고 시트 열어 줘"처럼 말해 보세요.' : 'Google Sheets와 이어졌어요. 이름으로 찾으려면 Google Drive도 켜 주세요.', false, undefined, 8000);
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
  return { connect, check, pill, onStatus };
})();
