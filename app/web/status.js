/* 위의 상태 줄과, 서버가 알려 주는 것(바뀐 자료, 끝난 일, 꺼짐) */
'use strict';
let STATUS_NOW = null;

async function act(url) {
  try { const r = await api('POST', url, {}); if (r && r.claude) setStatus(r); } catch (e) { toast(e.message, true); }
}
async function answerMall(yes) { try { await api('POST', '/api/cafe24/mall', { yes }); } catch (e) { toast(e.message, true); } }
const dotPill = (text, ok) => el('span', { class: 'st' + (ok ? ' ok' : '') }, el('i', null), text);
const stBtn = (text, fn, cls) => el('button', { type: 'button', class: 'btn' + (cls ? ' ' + cls : ''), onclick: fn }, text);
function lastText(last) {
  if (!last) return '아직 가져온 적 없음';
  const d = new Date(last.at), p = (n) => String(n).padStart(2, '0');
  const sameDay = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` === last.date;
  return `${DATE_KO(last.date)}${sameDay ? ` ${d.getHours() < 12 ? '오전' : '오후'} ${d.getHours() % 12 || 12}:${p(d.getMinutes())}` : ''}에 가져옴`;
}
function setStatus(st) {
  const before = STATUS_NOW;
  STATUS_NOW = st;
  const c = st.claude, f = st.cafe24, working = Boolean(st.job);
  const claude = c === 'in' ? dotPill('Claude 연결됨', true)
    : c === 'checking' ? dotPill('Claude 확인 중')
      : c === 'signing' ? dotPill('Claude 로그인 기다리는 중')
        : c === 'missing' ? el('span', { class: 'st' }, 'Claude 없음 ', stBtn('다시 찾기', () => act('/api/claude/check')))
          : c === 'unknown' ? el('span', { class: 'st' }, 'Claude 확인 못 함 ', stBtn('다시 확인', () => act('/api/claude/check')))
            : stBtn('Claude 연결', () => act('/api/claude/login'), 'on');
  const cafe = f === 'in' ? dotPill('카페24 연결됨', true) : stBtn(f === 'out' ? '카페24 다시 연결' : '카페24 연결', () => act('/api/cafe24/connect'), 'on');
  if (cafe.tagName === 'BUTTON') cafe.disabled = working;
  $('#status').replaceChildren(claude, cafe, el('span', { class: 'st last' }, lastText(st.last)),
    el('button', { type: 'button', class: 'btn fetch', disabled: working, onclick: () => act('/api/stock/fetch') }, '재고 가져오기'),
    el('button', { type: 'button', class: 'btn ghost', title: '대시보드를 끕니다', onclick: turnOff }, '끄기'));

  const job = $('#job');
  let text = null, stop = null, more = null, hint = null;
  if (st.job && st.job.phase === 'mall') {
    text = `지난번과 다른 쇼핑몰이에요(지난번 ${st.job.from}, 지금 ${st.job.to}). 이 쇼핑몰로 바꿀까요?`;
    more = stBtn('바꾸기', () => answerMall(true), 'on');
    stop = () => answerMall(false);
  } else if (st.job) {
    // 평소 쓰는 창과 따로 열리고 그 안에서는 로그인이 안 되어 있어 놀라기 쉽다. 무슨 창인지, 왜 또 로그인하는지 말해 준다
    const win = st.job.browser ? `${st.job.browser} 창` : '창';
    text = st.job.via === 'chrome' ? (st.job.phase === 'tab' ? '열린 탭에서 카페24에 로그인해 주세요. 로그인하면 알아서 이어져요.'
      : st.job.phase === 'read' ? `크롬의 새 탭에서 카페24 재고를 읽는 중이에요${st.job.page > 1 ? ` (${st.job.page}쪽)` : ''}. 그 탭은 그대로 두세요.` : '크롬에 새 탭을 여는 중이에요.')
      : st.job.phase === 'login' ? `${f === 'out' ? `카페24 로그인이 풀렸어요. 따로 열린 ${win}에서 다시 로그인해 주세요.` : `따로 열린 ${win}에서 카페24에 로그인해 주세요. 평소 쓰는 창과 따로라서 처음 한 번은 로그인해야 해요.`} 로그인하면 알아서 이어져요. 창이 안 보이면 화면 맨 아래 작업 표시줄에서 찾아 주세요.`
      : st.job.phase === 'plain' ? `새로 열린 ${win}에서 카페24에 로그인해 주세요. 로그인한 뒤 그 창을 닫아 주세요.`
      : st.job.phase === 'check' ? '로그인이 됐는지 보는 중이에요. 조금 걸릴 수 있어요.'
      : st.job.phase === 'dialog' ? `열린 ${win}에 뜬 물음에 답해 주세요. 그러면 알아서 이어져요.`
      : st.job.phase === 'read' ? `카페24 재고를 읽는 중이에요${st.job.page > 1 ? ` (${st.job.page}쪽)` : ''}. 열린 창은 그대로 두세요.`
      : !st.job.browser || f === 'in' ? `${win}을 여는 중이에요.`
      : `${win}이 따로 하나 열려요. ${f === 'out' ? '카페24에 다시 로그인해 주세요.' : '처음 한 번만 카페24에 로그인해 주세요.'}`;
    stop = () => act('/api/cafe24/cancel');
    if (st.job.phase === 'login') { hint = '구글 로그인이 막히나요?'; more = stBtn('다른 창으로 로그인', () => act('/api/cafe24/other')); }
    if (st.job.phase === 'plain') { hint = '닫았는데 그대로인가요?'; more = stBtn('닫았어요', () => act('/api/cafe24/closed')); }
  } else if (c === 'signing') {
    text = '열린 브라우저에서 Claude에 로그인해 주세요. 끝나면 이 화면이 알아서 바뀌어요.';
    stop = () => act('/api/claude/cancel');
  }
  job.hidden = !text;
  if (text) job.replaceChildren(el('span', null, text), el('span', { class: 'btns' }, hint ? el('span', { class: 'hint' }, hint) : null, more, stBtn('그만두기', stop)));
  if (before && before.claude === 'signing' && c === 'in') toast('Claude에 연결했어요');
  if (before && before.claude === 'signing' && c === 'out') toast('로그인이 끝나지 않았어요. 다시 눌러 주세요', true);
  showIconHint(st.icon === true);
  ChromeSetup.show(st);
  Chat.onStatus(st);
}

/* 설치한 뒤 한 번: 다음부터 어떻게 여는지 */
function showIconHint(on) {
  const box = $('#icon-hint');
  if (on !== box.hidden) return; // 이미 그대로다
  box.hidden = !on;
  if (!on) return;
  const text = el('span', null, '다음부터는 바탕화면의 이 아이콘을 누르면 열려요');
  const lost = stBtn('아이콘이 안 보여요', async () => {
    lost.disabled = true;
    try { text.textContent = (await api('POST', '/api/icon/again', {})).text; lost.remove(); } catch (e) { toast(e.message, true); lost.disabled = false; }
  }, 'ghost');
  box.replaceChildren(el('img', { src: 'icon.png', alt: '매장 대시보드', width: 36, height: 36 }), text, el('span', { class: 'btns' }, lost, stBtn('알겠어요', () => act('/api/icon/seen'))));
}

function turnOffScreen(text) { $('#off-text').textContent = text; $('#off').hidden = false; }
async function turnOff() {
  try { await api('POST', '/api/quit', {}); } catch (e) { /* 이미 꺼졌다 */ }
  turnOffScreen('대시보드를 껐어요. 다시 쓰려면 바탕화면의 매장 대시보드 아이콘을 눌러 주세요.');
}

(function connect() {
  const live = new EventSource('/api/live');
  let bye = false, lost = null;
  const gone = () => { if (!bye) turnOffScreen('대시보드가 꺼져 있어요. 바탕화면의 매장 대시보드 아이콘을 눌러 다시 켜 주세요.'); };
  live.addEventListener('status', (ev) => { setStatus(JSON.parse(ev.data)); });
  live.addEventListener('data', () => { reload().catch(() => {}); });
  live.addEventListener('notice', (ev) => { const d = JSON.parse(ev.data); toast(d.s, d.bad, undefined, 7000); });
  live.addEventListener('bye', () => { bye = true; live.close(); turnOffScreen('대시보드가 꺼졌어요. 다시 쓰려면 바탕화면의 매장 대시보드 아이콘을 눌러 주세요.'); });
  live.addEventListener('open', () => {
    if (lost) { clearTimeout(lost); lost = null; reload().catch(() => {}); Chat.resume(); }
    if (!bye) $('#off').hidden = true;
  });
  live.addEventListener('error', () => {
    if (bye) return;
    if (live.readyState === EventSource.CLOSED) return gone();
    lost = lost || setTimeout(gone, 8000);
  });
  window.addEventListener('focus', () => { reload().catch(() => {}); });
})();
