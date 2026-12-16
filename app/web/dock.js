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
  /* 후보(<html data-dock>, 미리 보기에서만): 오른쪽 끝 띠를 쓰지 않는다.
     head: 위쪽 탭 줄 오른쪽 끝에 [대화] 단추(편 동안 눌린 모양). bubble: 접으면 오른쪽 아래에 둥근 단추 하나.
     둘 다 대화 칸 머리에 접는 단추가 있고, 접힌 동안 온 새 답은 단추에 수로 붙는다 */
  const style = () => document.documentElement.dataset.dock || '';
  const ICON_TALK = 'M4 6.5A3.5 3.5 0 0 1 7.5 3h9A3.5 3.5 0 0 1 20 6.5v6a3.5 3.5 0 0 1-3.5 3.5H11l-4.4 3.7A1 1 0 0 1 5 19v-3.2A3.5 3.5 0 0 1 4 12.5z';
  const icon = (d, cls) => { const g = svg('svg', { viewBox: '0 0 24 24', class: cls, 'aria-hidden': 'true' }); g.append(svg('path', { d })); return g; };
  let extra = null; // { head, close, bubble }
  function build() {
    if (extra || !style()) return;
    const count = () => el('span', { class: 'dock-count', hidden: true });
    extra = {
      close: el('button', { type: 'button', class: 'btn ghost dock-close', 'aria-label': '대화 접기', title: '대화 접기', onclick: () => set(false) }, icon('M9 5l7 7-7 7', 'ic')),
      head: el('button', { type: 'button', class: 'btn dock-head', onclick: () => set(!shown()) }, icon(ICON_TALK, 'ic fill'), '대화', count()),
      bubble: el('button', { type: 'button', class: 'dock-bubble', onclick: () => set(true) }, icon(ICON_TALK, 'ic fill'), count()),
    };
    document.querySelector('.chat-head').append(extra.close);
    document.querySelector('header.top').append(extra.head);
    body.append(extra.bubble);
    const log = document.getElementById('chat-log');
    log.tabIndex = 0; // 막대가 없어도 키보드로 굴린다
    log.setAttribute('aria-label', '대화');
  }
  function drawExtra(open) {
    if (!extra) return;
    const s = style();
    extra.head.hidden = s !== 'head';
    extra.bubble.hidden = s !== 'bubble' || open;
    extra.head.setAttribute('aria-pressed', String(open));
    extra.head.title = open ? '대화 접기' : '대화 펴기';
    for (const b of [extra.head, extra.bubble]) {
      const c = b.querySelector('.dock-count');
      c.hidden = !fresh;
      c.textContent = fresh > 9 ? '9+' : String(fresh);
      b.setAttribute('aria-label', open ? '대화 접기' : fresh ? `대화 펴기, 새 답 ${fresh}개` : '대화 펴기');
    }
  }
  function draw() {
    const open = shown();
    if (open) fresh = 0;
    drawExtra(open);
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
  /* 미리 보기가 후보를 붙인 뒤 부른다 */
  function refresh() { build(); draw(); }
  return { set, shown, refresh };
})();
