/* 대화 칸 후보 'side'(미리 보기에서만. 쓰는 사람의 대시보드에는 이 파일이 없다). 미리 보기 줄(bar.js)의 '대화 칸'에서 고르면 불린다.
   오른쪽 끝의 띠를 쓰지 않는다. 대화 칸이 열려 있으면 칸 머리의 »로 접고, 접혀 있으면 오른쪽 아래 구석의 둥근 단추로 편다.
   칸 머리 왼쪽은 지금 대화의 이름이다. 누르면 지난 대화 목록이 열려 고를 수 있고, 그 옆 단추로 새 대화를 연다.
   여닫는 것 자체는 dock.js(Dock.set, Dock.shown)가, 대화를 옮기는 것은 chat.js(Chat.list, Chat.open, Chat.fresh, Chat.current)가 한다.
   접힌 동안 온 새 답의 수는 dock.js가 띠의 표시(#chat-new-mark)에 적는 것을 그대로 옮겨 보인다 */
'use strict';
const DockSide = (() => {
  let on = false, name = null, pop = null, fab = null, count = null, fresh = null, items = [];
  const pad = (n) => String(n).padStart(2, '0');
  const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  function dayLabel(ms) {
    const y = new Date(); y.setDate(y.getDate() - 1);
    const day = dayOf(ms);
    return day === dayOf(Date.now()) ? '오늘' : day === dayOf(y) ? '어제' : DATE_KO(day);
  }

  function build() {
    const head = document.querySelector('.chat-head');
    name = el('span', { class: 'side-name-text' }, '새 대화');
    const pick = el('button', { type: 'button', class: 'side-name', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', title: '지난 대화', onclick: (ev) => { ev.stopPropagation(); toggle(); } }, name, Icons.icon('chevron-down'));
    fresh = el('button', { type: 'button', class: 'side-btn', 'aria-label': '새 대화', title: '새 대화', onclick: () => { close(); Chat.fresh(); } }, Icons.icon('square-pen'));
    const fold = el('button', { type: 'button', class: 'side-btn', 'aria-label': '대화 접기', title: '대화 접기', onclick: () => { close(); Dock.set(false); } }, Icons.icon('chevrons-right'));
    pop = el('div', { class: 'side-list', role: 'listbox', 'aria-label': '지난 대화', hidden: true });
    head.append(pick, el('span', { class: 'side-gap' }), fresh, fold, pop);
    count = el('span', { class: 'side-count', hidden: true });
    fab = el('button', { type: 'button', class: 'side-fab', 'aria-label': '대화 펴기', title: '대화 펴기', onclick: () => Dock.set(true) }, Icons.icon('message-circle'), count);
    document.body.append(fab);
  }

  /* 여닫힌 모습과 새 답의 수를 dock.js에 맞춘다 */
  function draw() {
    const open = Dock.shown(), mark = document.getElementById('chat-new-mark');
    fab.hidden = open;
    count.hidden = mark.hidden;
    count.textContent = mark.textContent;
    fab.setAttribute('aria-label', mark.hidden ? '대화 펴기' : `대화 펴기, 새 답 ${mark.textContent}개`);
    if (!open) close();
  }

  /* 지금 대화의 이름: 목록에 있으면 그 첫 물음, 없으면(새 대화, 아직 말이 없는 화면) '새 대화' */
  function name1() {
    const cur = Chat.current();
    name.textContent = items.find((x) => x.id === cur)?.title || '새 대화';
    fresh.disabled = Chat.busy() || (cur === 'new' || cur === null) && !document.querySelector('#chat-log > .msg');
    if (!pop.hidden) list();
  }
  /* 있던 목록으로 바로 그리고, 목록을 새로 받아 한 번 더 그린다(새 대화가 방금 이름을 얻었을 때) */
  async function title() {
    name1();
    try { items = await Chat.list(); } catch (e) { return; }
    name1();
  }

  function list() {
    const cur = Chat.current(), busy = Chat.busy();
    const row = (x) => el('button', { type: 'button', class: 'side-item', role: 'option', 'aria-selected': x.id === cur ? 'true' : 'false', disabled: busy && x.id !== cur, onclick: () => { close(); Chat.open(x.id); } },
      el('span', { class: 'side-item-title' }, x.title), el('span', { class: 'side-item-day' }, dayLabel(x.last ?? x.at)));
    pop.replaceChildren(...[...(items.length ? items.map(row) : [el('p', { class: 'side-none' }, '지난 대화가 아직 없어요')]),
      busy ? el('p', { class: 'side-none' }, '답을 받는 중에는 다른 대화로 옮기지 않아요') : null].filter(Boolean));
  }
  function toggle() {
    if (!pop.hidden) return close();
    pop.hidden = false;
    document.querySelector('.side-name').setAttribute('aria-expanded', 'true');
    list();
    title();
  }
  function close() {
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    document.querySelector('.side-name').setAttribute('aria-expanded', 'false');
  }

  function use() {
    if (on) return;
    on = true;
    build();
    new MutationObserver(draw).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    new MutationObserver(draw).observe(document.getElementById('chat-new-mark'), { attributes: true, childList: true, characterData: true, subtree: true });
    window.matchMedia('(min-width: 1080px)').addEventListener('change', draw);
    for (const ev of ['chat:session', 'chat:reply']) document.addEventListener(ev, title);
    document.addEventListener('click', (ev) => { if (!ev.target.closest('.side-list, .side-name')) close(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') close(); });
    draw();
    // 화면은 한 줄로 잇는 방식으로 먼저 그려졌다. 나눠 보는 방식으로 다시 읽는다
    Chat.resume().then(title, title);
  }
  return { use };
})();
