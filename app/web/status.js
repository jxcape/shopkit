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
  // 처음 쓰는 동안에는 단계(팝업이나 띠)가 이끈다. 위쪽 단추는 그대로 두되 단계의 단추만 눈에 띄게 한다
  const guided = Steps.stepOf(st) !== 0;
  const cafe = f === 'in' ? dotPill('카페24 연결됨', true) : stBtn(f === 'out' ? '카페24 다시 연결' : '카페24 연결', () => act('/api/cafe24/connect'), guided ? '' : 'on');
  if (cafe.tagName === 'BUTTON') cafe.disabled = working;
  // 읽는 길을 바꾸는 자리: 기본은 안 보이는 창, 고르면 평소 크롬 탭
  const how = f === 'in' && !guided ? el('button', { type: 'button', class: 'steps-skip how', disabled: working, title: st.chrome?.use ? '따로 창을 띄우지 않고 안 보이게 읽어요' : '평소 크롬의 새 탭에서 읽어요. 크롬 확장이 필요해요', onclick: () => Steps.choose(!st.chrome?.use) }, st.chrome?.use ? '기본 창으로 읽기' : '평소 크롬 탭으로 읽기') : null;
  const google = Google.pill(st); // 구글 연결 상태(골라서). google.js
  $('#status').replaceChildren(claude, cafe, ...(how ? [how] : []), ...(google ? [google] : []), el('span', { class: 'st last' }, lastText(st.last)),
    el('button', { type: 'button', class: 'btn fetch', disabled: working, onclick: () => act('/api/stock/fetch') }, '재고 가져오기'),
    el('button', { type: 'button', class: 'btn ghost', title: '대시보드를 끕니다', onclick: turnOff }, '끄기'));

  const job = $('#job');
  let text = null, stop = null, more = null, big = false;
  if (st.job && st.job.phase === 'mall') {
    text = `지난번과 다른 쇼핑몰이에요(지난번 ${st.job.from}, 지금 ${st.job.to}). 이 쇼핑몰로 바꿀까요?`;
    more = stBtn('바꾸기', () => answerMall(true), 'on');
    stop = () => answerMall(false);
  } else if (st.job) {
    // 크롬 확장으로 읽을 때는 평소 크롬의 새 탭을 쓴다. 아니면 로그인은 따로 뜨는 보통 창에서 하고, 그 창이 대시보드를 덮으므로 뜨기 전에 할 일을 먼저 말해 둔다
    const win = st.job.browser ? `${st.job.browser} 창` : '창', p = st.job.phase;
    text = st.job.via === 'chrome' ? (p === 'tab' ? '열린 탭에서 카페24에 로그인해 주세요. 로그인하면 알아서 이어져요.'
        : p === 'check' ? '크롬의 새 탭에서 카페24에 로그인돼 있는지 보는 중이에요.'
        : p === 'read' ? `크롬의 새 탭에서 카페24 재고를 읽는 중이에요${st.job.page > 1 ? ` (${st.job.page}쪽)` : ''}. 그 탭은 그대로 두세요.` : '크롬에 새 탭을 여는 중이에요.')
      : p === 'plain' ? `${st.job.notYet ? '아직 로그인이 안 됐어요. ' : ''}열린 ${win}에서 카페24에 로그인한 뒤 [로그인 다 했어요]를 눌러 주세요.`
      : p === 'closed' ? '로그인하지 않고 창을 닫았어요. 다시 열어서 로그인해 주세요.'
      : p === 'check' ? '로그인을 확인하는 중이에요.'
      : p === 'read' ? `카페24 재고를 읽는 중이에요${st.job.page > 1 ? ` (${st.job.page}쪽)` : ''}.`
      : !st.job.browser ? '카페24를 여는 중이에요.'
      : f === 'in' ? '카페24 재고를 가져오는 중이에요.'
      : `${f === 'out' ? '카페24 로그인이 풀렸어요. ' : ''}${win}이 따로 하나 열려요. 카페24에 로그인한 뒤 [로그인 다 했어요]를 눌러 주세요.`;
    big = st.job.via !== 'chrome' && (p === 'plain' || p === 'closed') || st.job.via === 'chrome' && p === 'tab';
    stop = () => act('/api/cafe24/cancel');
    // 그 단계에서 할 일 하나만 크게(go). 창을 그냥 닫아도 저절로 넘어간다
    if (p === 'plain') more = [stBtn('로그인 다 했어요', () => act('/api/cafe24/done'), 'go'), stBtn('창 앞으로', () => act('/api/cafe24/front'))];
    if (p === 'closed') more = stBtn('다시 열기', () => act('/api/cafe24/reopen'), 'go');
  } else if (c === 'signing') {
    text = '열린 브라우저에서 Claude에 로그인해 주세요. 끝나면 이 화면이 알아서 바뀌어요.';
    stop = () => act('/api/claude/cancel');
  }
  if (before && before.claude === 'signing' && c === 'out' && !Steps.failed('Claude 로그인이 끝나지 않았어요.', false)) toast('로그인이 끝나지 않았어요. 다시 눌러 주세요', true);
  // 처음 준비 팝업이 떠 있으면 이 안내도 팝업 안에 보인다. 같은 안내가 두 군데 겹치지 않게 위쪽 줄은 숨긴다
  const body = text ? [el('span', null, text), el('span', { class: 'btns' }, more, stBtn('그만두기', stop))] : null;
  const inPopup = Steps.show(st, body);
  job.hidden = !text || inPopup;
  job.classList.toggle('big', big);
  if (text && !inPopup) job.replaceChildren(...body);
  if (before && before.claude === 'signing' && c === 'in') toast('Claude에 연결했어요');
  showIconHint(st.icon === true && !document.body.classList.contains('first-use-on'));
  Chat.onStatus(st);
  Google.onStatus(st);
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
  // 처음 준비 팝업이 떠 있을 때의 실패는 팝업 안에 [다시 하기]와 함께 보인다
  live.addEventListener('notice', (ev) => { const d = JSON.parse(ev.data); if (!(d.bad && Steps.failed(d.s))) toast(d.s, d.bad, undefined, 7000); });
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
