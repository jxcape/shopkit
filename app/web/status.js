/* 서버가 알려 주는 상태를 화면의 자리마다 그린다: 탭 줄 오른쪽의 연결 상태와 자동 스위치와 [재고 가져오기], 본문 머리의 확인한 때,
   맨 아래 한 줄의 판 번호·읽는 길·끄기, 하는 일 안내. 서버가 알려 주는 것(바뀐 자료, 끝난 일, 꺼짐)도 여기서 받는다 */
'use strict';
let STATUS_NOW = null;

async function act(url) {
  try { const r = await api('POST', url, {}); if (r && r.claude) setStatus(r); } catch (e) { toast(e.message, true); }
}
async function answerMall(yes) { try { await api('POST', '/api/cafe24/mall', { yes }); } catch (e) { toast(e.message, true); } }
const dotPill = (text, ok) => el('span', { class: 'st' + (ok ? ' ok' : '') }, el('i', null), text);
const stBtn = (text, fn, cls) => el('button', { type: 'button', class: 'btn' + (cls ? ' ' + cls : ''), onclick: fn }, text);
const hm = (d) => `${d.getHours() < 12 ? '오전' : '오후'} ${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
const dayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/* 마지막으로 카페24를 확인한 때. 숫자가 같아서 새 파일을 만들지 않은 확인도 들어간다 */
function lastText(last) {
  if (!last) return '가져온 기록 없음';
  const d = new Date(last.at), day = dayOf(d);
  return `${day === todayStr() ? '오늘' : DATE_KO(day)} ${hm(d)} 확인`;
}
/* 카페24 로그인이 풀렸을 때 ⓘ에 올리는 설명(steps.js의 다시 로그인 팝업도 쓴다). 카페24는 관리자 화면에서 아무 작업이 없으면
   세션 만료 시간(30~120분) 뒤 로그아웃시키고, 중복 로그인 제한을 쓰면 같은 아이디로 다른 곳에서 로그인할 때 먼저 것이 끊긴다 */
const CAFE24_LOGIN_HELP = '**자주 풀릴 때** 카페24 관리자의 쇼핑몰 설정 > 운영자 설정 > 운영 보안 관리 > 로그인 보안 설정\n세션 만료 시간 120분\n중복 로그인 제한 사용안함, 또는 대시보드 전용 부운영자 계정으로 로그인\nPC를 끄거나 2시간 넘게 재우면 다시 로그인';
// 예약 작업이 있는 PC: 대시보드를 닫아 두어도 1시간마다
const CLOSED_TEXT = 'PC가 켜져 있으면 대시보드를 닫아 두어도 가져와요.';
async function turnAuto(on) {
  try {
    const st = await api('POST', '/api/auto', { on });
    setStatus(st);
    toast(on ? `1시간마다 자동으로 가져와요.${st.daily === 'on' ? ` ${CLOSED_TEXT}` : ''}` : '자동으로 가져오기를 껐어요. [재고 가져오기]를 누를 때만 가져와요.', false, undefined, 6000);
  } catch (e) { toast(e.message, true); }
}
/* 마지막으로 확인한 때와 그 옆의 한마디(when), 자동 가져오기 스위치(sw). 처음 준비를 끝내기 전에는 확인한 때만 */
function autoPart(st) {
  const a = st.auto, when = el('span', { class: 'st last' }, lastText(st.last));
  if (!a || a.why === 'first') return { when: [when], sw: null };
  let note = null;
  if (a.running) when.replaceChildren(el('i', { class: 'spin' }), '카페24 확인 중');
  else if (a.on && a.lost) note = el('span', { class: 'st auto-note warn' }, '로그인 만료 · 자동 가져오기 중지', helpIcon(CAFE24_LOGIN_HELP));
  else if (a.on && a.why === 'chrome') note = el('span', { class: 'st auto-note' }, '크롬 탭으로 읽는 동안 자동 가져오기 중지');
  else if (a.on && a.fails && a.next) note = el('span', { class: 'st auto-note warn', title: '가져오기 실패 · 연속 실패 시 재시도 간격 증가' }, `가져오기 실패 · ${hm(new Date(a.next))} 재시도`);
  // 예약 작업을 이 PC에 등록하지 못했거나 누가 지웠다(윈도우에서만 안다)
  else if (a.on && st.daily === 'off') note = el('span', { class: 'st auto-note', title: '이 PC에 자동으로 가져오는 작업을 두지 못했어요. 설치를 다시 하면 다시 해 봐요' }, '대시보드가 켜져 있을 때만 자동 가져오기');
  const how = '켜 둔 동안 1시간마다 카페24 재고를 자동으로 가져와요.' + (st.daily === 'off' ? '' : ` ${CLOSED_TEXT}`) + ' 창 없이 가져오기';
  const sw = el('button', {
    type: 'button', class: 'auto-sw', role: 'switch', 'aria-checked': a.on ? 'true' : 'false',
    title: a.on ? how : `누르면 다시 자동으로 가져와요. ${how}`,
    onclick: () => turnAuto(!a.on),
  }, el('i', { 'aria-hidden': 'true' }), '자동');
  return { when: [when, note], sw };
}
function setStatus(st) {
  const before = STATUS_NOW;
  STATUS_NOW = st;
  // 저절로 가져오는 일(quiet)은 화면에 안내를 띄우지 않고, [재고 가져오기]도 막지 않는다(누르면 그 일에 얹는다)
  const c = st.claude, f = st.cafe24, busy = Boolean(st.job), working = busy && !st.job.quiet;
  const claude = c === 'in' ? dotPill('Claude 연결됨', true)
    : c === 'checking' ? dotPill('Claude 확인 중')
      : c === 'signing' ? dotPill('Claude 로그인 기다리는 중')
        : c === 'missing' ? el('span', { class: 'st' }, 'Claude 없음 ', stBtn('다시 찾기', () => act('/api/claude/check')))
          : c === 'unknown' ? el('span', { class: 'st' }, 'Claude 확인 못 함 ', stBtn('다시 확인', () => act('/api/claude/check')))
            : stBtn('Claude 연결', () => act('/api/claude/login'), 'on');
  // 처음 쓰는 동안에는 단계(팝업이나 띠)가 이끈다. 탭 줄의 단추는 그대로 두되 단계의 단추만 눈에 띄게 한다
  const guided = Steps.stepOf(st) !== 0;
  const cafe = f === 'in' ? dotPill('카페24 연결됨', true) : stBtn(f === 'out' ? '카페24 다시 연결' : '카페24 연결', () => act('/api/cafe24/connect'), guided ? '' : 'on');
  if (cafe.tagName === 'BUTTON') cafe.disabled = busy;
  // 읽는 길을 되돌리는 자리: 이미 크롬 길을 고른 PC에만 보인다(크롬 길은 화면에서 새로 고를 수 없다)
  const how = f === 'in' && !guided && st.chrome?.use ? el('button', { type: 'button', class: 'steps-skip how', disabled: busy, title: '따로 창을 띄우지 않고 안 보이게 읽어요', onclick: () => Steps.choose(false) }, '기본 창으로 읽기') : null;
  const google = Google.pill(st); // 구글 연결 상태(골라서). google.js
  // 아래 자리들은 그릴 것이 지금 것과 같으면 그대로 둔다(putSame). 단추의 할 일은 보이는 글과 속성이 같으면 같다
  // 탭 줄 오른쪽(#page-acts 옆): 연결 상태. 모두 이어져 있으면 '연결됨' 하나로 줄이고(올리면 하나씩 보인다), 하나라도 할 일이 있으면 줄이지 않는다
  const links = [claude, cafe, google].filter(Boolean);
  const allOk = links.every((n) => n.matches('.st.ok'));
  putSame($('#status'), allOk ? [el('span', { class: 'st ok all', title: links.map((n) => n.textContent).join(' · ') }, el('i'), '연결됨')] : links);
  const auto = autoPart(st);
  putSame($('#page-when'), auto.when);
  putSame($('#page-acts'), [auto.sw, el('button', { type: 'button', class: 'btn fetch', disabled: working, onclick: () => act('/api/stock/fetch') }, '재고 가져오기')]);
  putSame($('#page-foot-acts'), [how, el('button', { type: 'button', class: 'btn ghost', title: '대시보드를 끕니다', onclick: turnOff }, '끄기')]);
  $('#page-ver').textContent = st.update?.now ? `매장 대시보드 ${st.update.now}` : '매장 대시보드';

  const job = $('#job');
  let text = null, stop = null, more = null, big = false;
  if (st.job && st.job.phase === 'mall') {
    text = `지난번과 다른 쇼핑몰이에요(지난번 ${st.job.from}, 지금 ${st.job.to}). 이 쇼핑몰로 바꿀까요?`;
    more = stBtn('바꾸기', () => answerMall(true), 'on');
    stop = () => answerMall(false);
  } else if (st.job && !st.job.quiet) {
    // 크롬 확장으로 읽을 때는 평소 크롬의 새 탭을 쓴다. 아니면 로그인은 따로 뜨는 보통 창에서 하고, 그 창이 대시보드를 덮으므로 뜨기 전에 할 일을 먼저 말해 둔다
    const win = st.job.browser ? `${st.job.browser} 창` : '창', p = st.job.phase;
    text = st.job.via === 'chrome' ? (p === 'tab' ? '열린 탭에서 카페24에 로그인해 주세요. 로그인하면 알아서 이어져요.'
        : p === 'check' ? '크롬의 새 탭에서 카페24에 로그인돼 있는지 보는 중이에요.'
        : p === 'read' ? `크롬의 새 탭에서 카페24 재고를 읽는 중이에요${st.job.page > 1 ? ` (${st.job.page}쪽)` : ''}. 그 탭은 그대로 두세요.` : '크롬에 새 탭을 여는 중이에요.')
      : p === 'plain' ? `${st.job.notYet ? '아직 로그인이 안 됐어요. ' : ''}열린 ${win}에서 카페24에 로그인한 뒤 [로그인 완료]를 눌러 주세요.`
      : p === 'closed' ? '로그인하지 않고 창을 닫았어요. 다시 열어서 로그인해 주세요.'
      : p === 'check' ? '로그인을 확인하는 중이에요.'
      : p === 'read' ? `카페24 재고를 읽는 중이에요${st.job.page > 1 ? ` (${st.job.page}쪽)` : ''}.`
      : p === 'goods' ? '카페24 상품 목록에서 판매가를 읽는 중이에요.'
      : p === 'monthly' ? '카페24 월별 매출을 읽는 중이에요.'
      : p === 'daily' ? '카페24 일별 매출을 읽는 중이에요.'
      : !st.job.browser ? '카페24를 여는 중이에요.'
      : f === 'in' ? '카페24 재고를 가져오는 중이에요.'
      : `${st.job.notYet ? '아직 로그인이 안 됐어요. ' : f === 'out' ? '카페24 로그인이 풀렸어요. ' : ''}${win}이 따로 하나 열려요. 카페24에 로그인한 뒤 [로그인 완료]를 눌러 주세요.`;
    big = st.job.via !== 'chrome' && (p === 'plain' || p === 'closed') || st.job.via === 'chrome' && p === 'tab';
    // 로그인은 연결이라 그만둘 수 없다. 읽는 일(재고·상품·매출)과 크롬 탭 밖의 일만 그만둘 수 있다
    const reading = p === 'read' || p === 'goods' || p === 'monthly' || p === 'daily' || (st.job.via === 'chrome' ? p !== 'tab' : f === 'in' && !['plain', 'closed', 'check'].includes(p));
    if (reading) stop = () => act('/api/cafe24/cancel');
    // 그 단계에서 할 일 하나만 크게(go). 창을 그냥 닫아도 저절로 넘어간다
    if (p === 'plain') more = stBtn('로그인 완료', () => act('/api/cafe24/done'), 'go');
    if (p === 'closed') more = stBtn('다시 열기', () => act('/api/cafe24/reopen'), 'go');
  } else if (c === 'signing') {
    text = '열린 브라우저에서 Claude에 로그인해 주세요. 끝나면 이 화면이 알아서 바뀌어요.';
    stop = () => act('/api/claude/cancel');
  }
  if (before && before.claude === 'signing' && c === 'out' && !Steps.failed('Claude 로그인이 끝나지 않았어요.', false)) toast('로그인이 끝나지 않았어요. 다시 눌러 주세요', true);
  // 처음 준비 팝업이 떠 있으면 이 안내도 팝업 안에 보인다. 같은 안내가 두 군데 겹치지 않게 위쪽 줄은 숨긴다
  const body = text ? [el('span', null, text), el('span', { class: 'btns' }, more, stop ? stBtn('그만두기', stop) : null)] : null;
  const inPopup = Steps.show(st, body);
  job.hidden = !text || inPopup;
  job.classList.toggle('big', big);
  if (text && !inPopup) putSame(job, body);
  if (before && before.claude === 'signing' && c === 'in') toast('Claude에 연결했어요');
  showIconHint(st.icon === true && !document.body.classList.contains('first-use-on'));
  Chat.onStatus(st);
  Google.onStatus(st);
  Update.onStatus(st);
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
  live.addEventListener('bye', (ev) => {
    bye = true;
    live.close();
    // 새 판으로 바꾸려고 꺼졌다. 다시 켜지면 화면을 새로 읽는다(update.js)
    const to = (() => { try { return JSON.parse(ev.data).update; } catch (e) { return null; } })();
    if (to) Update.restart(to); else turnOffScreen('대시보드가 꺼졌어요. 다시 쓰려면 바탕화면의 매장 대시보드 아이콘을 눌러 주세요.');
  });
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
