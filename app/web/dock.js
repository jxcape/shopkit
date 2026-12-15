/* 대화 칸의 틀: 오른쪽 끝의 여닫는 단추, 접힌 동안 온 새 답 표시, 좁은 창의 덮개. 대화 내용은 chat.js.
   넓은 창에서 접었는지는 이 PC(브라우저)에 기억한다. 좁은 창의 덮개는 늘 닫힌 채로 연다.
   chat.js가 보내는 알림: chat:reply(답이 끝났다), chat:ask([네] [아니요]를 받아야 한다) */
'use strict';
const Dock = (() => {
  const KEEP = 'shopkit.chat.folded.v1';
  const body = document.body, chat = document.getElementById('chat'), back = document.getElementById('chat-back');
  const rail = document.getElementById('chat-rail'), btn = document.getElementById('chat-toggle'), mark = document.getElementById('chat-new-mark');
  const wide = matchMedia('(min-width: 1080px)');
  let folded = false; // 넓은 창: 접었다
  let over = false;   // 좁은 창: 덮개를 열었다
  let fresh = 0;      // 안 보이는 동안 온 답의 수
  try { folded = localStorage.getItem(KEEP) === '1'; } catch (e) { /* 저장소를 못 쓰면 편 채로 */ }

  const shown = () => (wide.matches ? !folded : over);
  function draw() {
    const open = shown();
    if (open) fresh = 0;
    body.classList.toggle('chat-folded', folded);
    body.classList.toggle('chat-on', !wide.matches && over);
    back.hidden = wide.matches || !over;
    chat.inert = !open;
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? '대화 접기' : fresh ? `대화 펴기, 새 답 ${fresh}개` : '대화 펴기');
    btn.title = open ? '대화 접기' : '대화 펴기';
    rail.classList.toggle('closed', !open);
    rail.classList.toggle('has-new', fresh > 0);
    mark.hidden = !fresh;
    mark.textContent = fresh > 9 ? '9+' : String(fresh);
  }
  /* keep: 사람이 누른 것만 기억한다(확인 상자 때문에 저절로 편 것은 기억하지 않는다) */
  function set(open, { keep = true, focus = true } = {}) {
    if (wide.matches) {
      folded = !open;
      if (keep) { try { localStorage.setItem(KEEP, folded ? '1' : '0'); } catch (e) { /* 무시 */ } }
    } else over = open;
    draw();
    if (open && focus) document.getElementById('chat-text').focus({ preventScroll: true });
  }

  btn.addEventListener('click', (ev) => { ev.stopPropagation(); set(!shown()); });
  // 접힌 동안에는 띠 어디를 눌러도 편다
  rail.addEventListener('click', () => { if (!shown()) set(true); });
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
