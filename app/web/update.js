/* 새 판 알림. 오른쪽 아래(대화 칸 왼쪽)에 작게 뜬다. 서버의 st.update(lib/update.mjs)를 그대로 그린다.
   - 새 판이 있으면 [지금 업데이트] [나중에]. 누르면 받는 중 → 바꾸는 중 → 다시 켜는 중을 한 줄로 보인다.
   - 서버가 새 판으로 바꾸려고 꺼지면(bye의 update) 다시 켜질 때까지 기다렸다가 화면을 새로 읽는다. 열쇠는 새 서버가 이어 받는다.
   - 처음 준비 팝업이 떠 있는 동안에는 띄우지 않는다 */
'use strict';
const Update = (() => {
  const box = document.getElementById('update');
  let st = null;          // 마지막 st.update
  let restarting = null;  // 다시 켜지기를 기다리는 판
  let shownDone = null, doneTimer = null;
  const STEPS = ['받는 중', '바꾸는 중', '다시 켜는 중'];
  /* 0.3.16으로, 0.3.15로(끝 숫자를 읽은 소리로) */
  const ro = (v) => `${v}${/[036]$/.test(String(v)) ? '으로' : '로'}`;

  async function post(url, body) {
    try { const r = await api('POST', url, body || {}); if (r && r.claude) setStatus(r); } catch (e) { toast(e.message, true); }
  }
  // 본 판으로만 바꾼다(그사이 더 새 판이 나왔으면 서버가 다시 묻는다)
  const start = (u) => post('/api/update/start', { version: u.latest });
  const btn = (text, fn, cls) => el('button', { type: 'button', class: 'btn' + (cls ? ' ' + cls : ''), onclick: fn }, text);
  const pageLink = (u) => el('a', { class: 'btn ghost', href: u.page, target: '_blank', rel: 'noopener noreferrer' }, '설치 페이지');

  /* 받는 중 › 바꾸는 중 › 다시 켜는 중. 지나간 것은 흐리게, 지금 것은 진하게 */
  function steps(at, note) {
    return el('p', { class: 'update-steps' }, ...STEPS.flatMap((s, i) => [
      i ? el('span', { class: 'update-arrow', 'aria-hidden': 'true' }, '›') : null,
      el('span', { class: i === at ? 'now' : i < at ? 'past' : '' }, s + (i === at && note ? ` (${note})` : '')),
    ]).filter(Boolean));
  }

  /* 진행 막대. 설치가 받은 양을 알려 주지 않으므로 단계마다 정해 둔 구간을 천천히 채운다(어림). 같은 단계면 같은 모양이라 다시 그려도 처음부터 차지 않는다 */
  const bar = (phase) => el('div', { class: 'update-bar', role: 'progressbar', 'aria-label': '새 판으로 바꾸는 중' }, el('i', { class: `p-${phase}` }));

  function draw() {
    const u = st;
    let body = null;
    if (restarting) {
      body = [el('p', { class: 'update-title' }, `새 판 ${restarting}`), bar('restart'), steps(2)];
    } else if (u && u.phase) {
      const wait = u.phase === 'wait' && u.wait ? { cafe24: '재고를 다 가져오면', chat: '채팅 답이 끝나면', claude: 'Claude 로그인이 끝나면' }[u.wait] : null;
      // 아래 줄이 '바꾸는 중'을 말하므로 제목은 판 번호만
      body = [el('p', { class: 'update-title' }, `새 판 ${u.to ?? u.latest ?? ''}`), bar(u.phase), steps(u.phase === 'get' ? 0 : 1, wait)];
    } else if (u && u.failed) {
      body = [el('p', { class: 'update-title' }, u.failed),
        el('div', { class: 'update-btns' }, u.can && u.latest ? btn('다시 하기', () => start(u)) : null, pageLink(u), btn('닫기', () => post('/api/update/seen'), 'ghost'))];
    } else if (u && u.done) {
      body = [el('p', { class: 'update-title' }, `${ro(u.done)} 바뀌었어요`)];
      if (shownDone !== u.done) {
        shownDone = u.done;
        clearTimeout(doneTimer);
        doneTimer = setTimeout(() => post('/api/update/seen'), 8000); // 한 번 보이고 사라진다
      }
    } else if (u && u.offer) {
      body = [el('p', { class: 'update-title' }, `새 판이 나왔어요 (${u.latest})`), u.change ? el('p', { class: 'update-change' }, u.change) : null,
        el('div', { class: 'update-btns' }, u.can ? btn('지금 업데이트', () => start(u)) : pageLink(u), btn('나중에', () => post('/api/update/later'), 'ghost'))];
    }
    // 처음 준비 팝업이 떠 있으면 숨긴다(그 팝업이 닫히면 다시 그린다)
    const on = Boolean(body) && !document.body.classList.contains('first-use-on');
    box.hidden = !on;
    document.body.classList.toggle('update-on', on);
    if (on) {
      putSame(box, body); // 같은 알림이면 단추를 새로 만들지 않는다(누르는 도중에 상태가 와도 눌린다)
      document.body.style.setProperty('--update-h', `${box.offsetHeight}px`);
    }
  }

  let loaded = null; // 이 화면을 읽어 온 서버의 판
  function onStatus(s) {
    st = s.update ?? null;
    // 다시 이어진 서버의 판이 다르면(꺼진다는 말을 놓쳤거나 설치 페이지로 새로 깔았다) 새 판의 화면을 읽는다
    if (st?.now && loaded && st.now !== loaded) { location.reload(); return; }
    loaded = loaded ?? st?.now ?? null;
    if (!restarting) draw();
  }

  /* 서버가 새 판으로 바꾸려고 꺼졌다. 다시 켜지면(한 번 내려간 뒤 대답하거나, 판이 바뀌었으면) 화면을 새로 읽는다 */
  function restart(to) {
    restarting = to;
    draw();
    const was = st?.now;
    let down = false;
    const until = Date.now() + 5 * 60 * 1000;
    (async function wait() {
      try {
        const r = await fetch('/api/health', { cache: 'no-store' });
        const h = await r.json();
        if (h.ok && (down || h.version !== was)) { location.reload(); return; }
      } catch (e) { down = true; }
      if (Date.now() > until) {
        restarting = null;
        turnOffScreen('대시보드가 다시 켜지지 않았어요. 바탕화면의 매장 대시보드 아이콘을 눌러 주세요.');
        return;
      }
      setTimeout(wait, 1000);
    })();
  }

  // 처음 준비 팝업이 열리고 닫힐 때
  new MutationObserver(() => { if (!restarting) draw(); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  return { onStatus, restart };
})();
