/* 대화 칸을 여닫는 것, 접힌 동안 온 새 답 표시, 좁은 창의 덮개. 대화 내용과 대화 목록은 chat.js.
   펴져 있으면 칸 머리 오른쪽의 접는 단추(#chat-fold)로 접고, 접혀 있으면 오른쪽 아래 구석의 둥근 단추(#chat-open) 하나만 남는다.
   넓은 창에서 접었는지는 이 PC(브라우저)에 기억한다. 좁은 창의 덮개는 늘 닫힌 채로 연다.
   chat.js가 보내는 알림: chat:reply(답이 끝났다), chat:ask([네] [아니요]를 받아야 한다) */
'use strict';
const Dock = (() => {
  const KEEP = 'shopkit.chat.folded.v1';
  const body = document.body, chat = document.getElementById('chat'), back = document.getElementById('chat-back');
  const fold = document.getElementById('chat-fold'), open = document.getElementById('chat-open'), mark = document.getElementById('chat-new-mark');
  const wide = matchMedia('(min-width: 1080px)');
  let folded = false; // 넓은 창: 접었다
  let over = false;   // 좁은 창: 덮개를 열었다
  let fresh = 0;      // 안 보이는 동안 온 답의 수
  try { folded = localStorage.getItem(KEEP) === '1'; } catch (e) { /* 저장소를 못 쓰면 편 채로 */ }

  const shown = () => (wide.matches ? !folded : over);
  function draw() {
    const on = shown();
    if (on) fresh = 0;
    body.classList.toggle('chat-folded', folded);
    body.classList.toggle('chat-on', !wide.matches && over);
    back.hidden = wide.matches || !over;
    chat.inert = !on;
    open.hidden = on;
    open.setAttribute('aria-label', fresh ? `대화 펴기, 새 답 ${fresh}개` : '대화 펴기');
    mark.hidden = !fresh;
    mark.textContent = fresh > 9 ? '9+' : String(fresh);
  }
  /* keep: 사람이 누른 것만 기억한다(확인 상자 때문에 저절로 편 것은 기억하지 않는다) */
  function set(on, { keep = true, focus = true } = {}) {
    if (wide.matches) {
      folded = !on;
      if (keep) { try { localStorage.setItem(KEEP, folded ? '1' : '0'); } catch (e) { /* 무시 */ } }
    } else over = on;
    draw();
    if (on && focus) document.getElementById('chat-text').focus({ preventScroll: true });
  }

  fold.addEventListener('click', () => set(false));
  open.addEventListener('click', () => set(true));
  back.addEventListener('click', () => set(false));
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !wide.matches && over) set(false); });
  wide.addEventListener('change', draw);
  document.addEventListener('chat:reply', () => { if (!shown()) { fresh++; draw(); } });
  // 확인 상자가 안 보이는 채로 기다리지 않게 편다
  document.addEventListener('chat:ask', () => { if (!shown()) set(true, { keep: false, focus: false }); });
  // 탭을 바꾸면 본문을 맨 위로
  window.addEventListener('hashchange', () => { document.querySelector('main').scrollTop = 0; });
  draw();
  return { set, shown };
})();
