/* 채팅. Claude의 답은 글자로만 넣는다(HTML로 넣지 않는다).
   대화는 하나씩 나눠 보인다. 칸 머리의 이름(그 대화의 첫 물음)을 누르면 지난 대화 목록이 열려 고를 수 있고, 그 옆 단추로 새 대화를 연다.
   칸을 여닫는 것은 dock.js */
'use strict';
const Chat = (() => {
  const QUICK = ['이번 주 뭐 팔렸어?', '숫자 안 맞는 거 있어?', '리오더 볼 거 있어?'];
  let running = false;  // 답을 받는 중
  let claude = 'checking';
  let lastText = '';
  /* cur: 지금 보이는 대화. null이면 다음 말을 어느 세션에 이을지 서버가 정한다(오늘 말한 대화가 없을 때의 빈 화면), 'new'는 새 대화, 그 밖은 세션 번호.
     picked: 처음 보일 대화를 정했다. items: 지난 대화 목록(마지막으로 말한 것부터).
     목록의 맨 끝에는 설치할 때 Claude 앱에서 나눈 대화(install)가 있을 수 있다. 읽을 수 있고, 거기서 말하면 그 끝부분을 붙인 새 대화로 이어진다(서버가 정한다) */
  let cur = null, picked = false, items = [];
  const mine = () => items.filter((x) => !x.install); // 대시보드에서 나눈 대화

  const log = $('#chat-log'), input = $('#chat-text'), sendBtn = $('#chat-send');
  const tell = (name) => document.dispatchEvent(new CustomEvent(name));

  // ---------- 글 그리기: 굵은 글씨, 목록, 표만 알아본다 ----------
  // 구글 시트 주소만 눌러 열 수 있는 글자로 바꾼다. 다른 주소는 글 그대로 둔다
  const SHEET_LINK = /(\[[^\]\n]{1,80}\]\()?(https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]+[^\s)<>"'\]]*)\)?/;
  function link(part) {
    const m = SHEET_LINK.exec(part);
    if (!m) return [part];
    const label = m[1] ? m[1].slice(1, -2) : '구글 시트에서 열기';
    // "구글 시트에서 열기: 주소"로 쓴 것은 같은 말이 두 번 보이지 않게 앞의 말을 뺀다
    const before = m[1] ? part.slice(0, m.index) : part.slice(0, m.index).replace(/구글\s*시트에서\s*열기\s*[:：]?\s*$/, '');
    return [before, el('a', { href: m[2], target: '_blank', rel: 'noopener noreferrer', class: 'sheet-link' }, label), ...link(part.slice(m.index + m[0].length))].filter((x) => x !== '');
  }
  function inline(text) {
    return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).filter(Boolean).flatMap((p) => (p.startsWith('**') && p.length > 4 ? [el('b', null, p.slice(2, -2))] : p.startsWith('`') && p.length > 2 ? [p.slice(1, -1)] : link(p)));
  }
  function rich(text) {
    const out = [];
    let list = null, rows = null, para = null;
    const close = () => { list = null; rows = null; para = null; };
    for (const raw of text.split('\n')) {
      const line = raw.trimEnd();
      let m;
      if (!line.trim()) { close(); continue; }
      if ((m = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line))) {
        const tag = m[1] ? 'ol' : 'ul';
        if (!list || list.tagName.toLowerCase() !== tag) { close(); list = el(tag, m[1] ? { start: m[1] } : null); out.push(list); }
        list.append(el('li', null, ...inline(m[2])));
      } else if (/^\s*\|.*\|\s*$/.test(line)) {
        const cells = line.trim().slice(1, -1).split('|').map((c) => c.trim());
        if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
        if (!rows) { close(); rows = el('tbody'); out.push(el('div', { class: 'table-wrap' }, el('table', null, rows))); }
        rows.append(el('tr', null, ...cells.map((c) => el('td', { class: 'l' }, ...inline(c)))));
      } else if ((m = /^#{1,6}\s+(.*)$/.exec(line))) { close(); out.push(el('p', null, el('b', null, ...inline(m[1])))); } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) close();
      else if (para) para.append(el('br'), ...inline(line));
      else { close(); para = el('p', null, ...inline(line)); out.push(para); }
    }
    return out;
  }

  const atBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  const toBottom = () => { log.scrollTop = log.scrollHeight; };
  /* 대화 칸에는 스크롤 막대를 두지 않는다(화면에 세로 막대는 본문 하나). 휠, 터치, 키보드(대화 칸을 누른 뒤)로는 굴러간다.
     위로 올려 둔 동안 오른쪽 아래에 맨 아래로 가는 작은 단추가 뜨고, 그사이 새 글이 오면 '새 답'이 붙는다 */
  let jump = null, unseen = false;
  function jumpDraw() {
    if (!jump) {
      jump = el('button', { type: 'button', class: 'chat-jump', hidden: true, 'aria-label': '맨 아래로', onclick: () => { log.scrollTo({ top: log.scrollHeight, behavior: 'smooth' }); } });
      log.after(jump);
    }
    const down = !atBottom();
    if (!down) unseen = false;
    jump.hidden = !down;
    jump.classList.toggle('new', unseen);
    jump.style.bottom = `${(document.querySelector('.chat-foot')?.offsetHeight ?? 0) + 10}px`;
    jump.replaceChildren(svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, null), unseen ? '새 답' : '');
    jump.firstChild.append(svg('path', { d: 'M12 5v14M6 13l6 6 6-6' }));
  }
  const missed = () => { unseen = true; jumpDraw(); };
  log.addEventListener('scroll', jumpDraw, { passive: true });
  function add(node) { const stick = atBottom(); log.append(node); if (stick) toBottom(); else missed(); return node; }
  const bubbleMe = (text) => el('div', { class: 'msg me' }, text);
  const bubbleClaude = (text) => el('div', { class: 'msg claude' }, ...rich(text));

  // ---------- 날짜 줄: 오늘, 어제, 12월 12일 ----------
  const pad = (n) => String(n).padStart(2, '0');
  const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  function dayLabel(day) {
    const y = new Date(); y.setDate(y.getDate() - 1);
    return day === dayOf(Date.now()) ? '오늘' : day === dayOf(y) ? '어제' : DATE_KO(day);
  }
  const dayLine = (day) => el('div', { class: 'day-line', role: 'separator', 'data-day': day }, el('span', null, dayLabel(day)));
  const relabel = () => log.querySelectorAll('.day-line').forEach((d) => { d.firstChild.textContent = dayLabel(d.dataset.day); });
  /* 오늘 말하기 전에: 맨 아래 날짜 줄이 오늘이 아니면 하나 넣는다(자정을 넘겨 켜 둔 화면도) */
  function today() {
    relabel();
    const day = dayOf(Date.now()), last = [...log.querySelectorAll('.day-line')].pop();
    return last?.dataset.day === day ? null : add(dayLine(day));
  }
  function block(messages) {
    const out = [];
    let day = null;
    for (const m of messages) {
      const d = dayOf(m.at ?? Date.now());
      if (d !== day) { out.push(dayLine(d)); day = d; }
      out.push(m.who === 'me' ? bubbleMe(m.text) : bubbleClaude(m.text));
    }
    return out;
  }

  // ---------- 대화 읽기: 고른 대화 하나만 보인다 ----------
  /* 처음에는 마지막으로 말한 대화가 오늘 것이면 그것, 아니면 빈 새 대화(어제 대화를 모르고 이어 쓰면 말할 때마다 그 대화를 통째로 다시 보낸다).
     지난 대화가 하나도 없는 PC에서만 빈 화면에 첫 말(top)을 보인다 */
  async function load() {
    if (!picked) {
      const list = await api('GET', '/api/chats/list');
      // 읽어 오는 사이에 새 대화를 누르거나 다른 대화를 골랐으면 그대로 둔다
      if (!picked) { picked = true; items = list; const last = mine()[0]; cur = last && dayOf(last.last ?? last.at) === dayOf(Date.now()) ? last.id : null; name(); }
    }
    const want = cur;
    const f = want && want !== 'new' ? await api('GET', `/api/chats/feed?id=${encodeURIComponent(want)}`) : { messages: [] };
    if (want !== cur && !running) return; // 그사이 다른 대화로 옮겨 갔다
    if (running) {
      // 읽어 오는 사이에 말을 보냈다. 보낸 말과 받는 답은 그대로 두고 그 대화의 앞부분만 앞에 붙인다.
      // 방금 보낸 말이 벌써 기록의 끝에 들어 있으면 그 말부터는 화면에 이미 있다
      const i = f.messages.findLastIndex((m) => m.who === 'me' && m.text === lastText);
      putOlder(i >= 0 && i >= f.messages.length - 2 ? f.messages.slice(0, i) : f.messages);
      return;
    }
    if (!f.messages.length) { empty(); if (!mine().length) await top(); putPin(); return; }
    log.replaceChildren(...block(f.messages));
    putPin();
    toBottom();
  }
  /* 목록에서 고른 대화를 연다. 답을 받는 중에는 옮기지 않는다 */
  async function open(id) {
    if (running || id === cur) return;
    cur = id; picked = true;
    name();
    try { await load(); } catch (e) { empty(); }
  }
  /* 새 대화: 화면을 비우고, 다음 말은 앞 대화를 붙이지 않은 새 세션으로 간다 */
  function fresh() {
    if (running) return;
    cur = 'new'; picked = true;
    empty();
    putPin();
    name();
    input.focus({ preventScroll: true });
  }

  // ---------- 칸 머리: 지금 대화의 이름과 지난 대화 목록 ----------
  const nameBtn = $('#chat-name'), nameText = $('#chat-name-text'), newBtn = $('#chat-new'), listBox = $('#chat-list');
  function listDay(ms) {
    const y = new Date(); y.setDate(y.getDate() - 1);
    const day = dayOf(ms);
    return day === dayOf(Date.now()) ? '오늘' : day === dayOf(y) ? '어제' : DATE_KO(day);
  }
  /* 이름은 목록에 있으면 그 대화의 첫 물음, 없으면(새 대화, 아직 말이 없는 화면) '새 대화'. 빈 화면에서는 새 대화 단추를 누를 일이 없다
     (대화를 읽어 오기 전의 첫 모습도 그래서 꺼져 있다. index.html) */
  function name() {
    nameText.textContent = items.find((x) => x.id === cur)?.title || '새 대화';
    newBtn.disabled = running || (cur === 'new' || cur === null) && !log.querySelector(':scope > .msg');
    if (!listBox.hidden) drawList();
  }
  /* 목록을 새로 받아 이름을 다시 그린다(새 대화가 방금 이름을 얻었을 때, 목록을 열 때) */
  async function names() {
    name();
    try { items = await api('GET', '/api/chats/list'); } catch (e) { return; }
    name();
  }
  function drawList() {
    const row = (x) => el('button', { type: 'button', class: 'chat-item', role: 'option', 'aria-selected': x.id === cur ? 'true' : 'false', disabled: running && x.id !== cur, onclick: () => { shut(); open(x.id); } },
      el('span', { class: 'chat-item-title' }, x.title), el('span', { class: 'chat-item-day' }, listDay(x.last ?? x.at)));
    listBox.replaceChildren(...[...(items.length ? items.map(row) : [el('p', { class: 'chat-none' }, '지난 대화가 아직 없어요')]),
      running ? el('p', { class: 'chat-none' }, '답을 받는 중에는 다른 대화로 옮기지 않아요') : null].filter(Boolean));
  }
  function shut() {
    if (listBox.hidden) return;
    listBox.hidden = true;
    nameBtn.setAttribute('aria-expanded', 'false');
  }
  nameBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (!listBox.hidden) return shut();
    listBox.hidden = false;
    nameBtn.setAttribute('aria-expanded', 'true');
    drawList();
    names();
  });
  newBtn.addEventListener('click', () => { shut(); fresh(); });
  document.addEventListener('click', (ev) => { if (!ev.target.closest('#chat-list, #chat-name')) shut(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') shut(); });

  /* 화면이 대화 칸 맨 아래에 붙여 두는 글(흐름 후보 2, 미리 보기에서만). 대화를 다시 읽어도 맨 아래에 다시 붙는다. 모델을 부르지 않는다 */
  let pinned = null;
  function putPin() { if (pinned && !log.contains(pinned)) log.append(pinned); }
  function pin(node) { pinned?.remove(); pinned = node; if (node && log.children.length) { log.append(node); toBottom(); } }
  /* 대시보드에서 나눈 대화가 하나도 없는 빈 화면: 처음 준비를 끝냈으면 Claude의 첫 말(정해진 글, 모델을 부르지 않는다).
     그 위에 설치할 때 나눈 대화로 가는 줄을 둔다. 그 대화를 못 찾았고 쪽지에 주인이 따로 한 말이 있으면 그 말을 접어서 */
  async function top() {
    let w = null;
    try { w = await api('GET', '/api/chats/welcome'); } catch (e) { return; }
    log.querySelector('.welcome')?.remove();
    if (!w.onboarded) return;
    const hello = log.querySelector('.chat-hello');
    if (hello) hello.remove();
    const talk = items.find((x) => x.install);
    const said = talk ? el('button', { type: 'button', class: 'linkish install-see', onclick: () => open(talk.id) }, '설치할 때 나눈 대화 보기')
      : w.said ? el('details', { class: 'install-said' }, el('summary', null, '설치할 때 나눈 말'), el('p', null, w.said)) : null;
    const first = bubbleClaude(`설치와 연결이 끝났어요.${w.items ? ` 카페24에서 재고 품목 ${w.items}개를 가져왔어요.` : ''} 이렇게 말해 보세요.\n- 이번 주 뭐 팔렸어?\n- 숫자 안 맞는 거 있어?\n- 비니 검정 한 장 지인한테 팔았어`);
    log.prepend(el('div', { class: 'welcome' }, said, first));
  }
  /* 그 대화의 앞부분을 지금 보이는 것 앞에 붙인다 */
  function putOlder(messages) {
    if (!messages.length) return;
    const first = log.firstElementChild, fromBottom = log.scrollHeight - log.scrollTop;
    log.prepend(...block(messages));
    // 붙인 묶음의 마지막 날과 원래 맨 위 날짜 줄이 같은 날이면 그 줄은 지운다
    if (first?.classList.contains('day-line') && first.dataset.day === dayOf(messages.at(-1).at ?? Date.now())) first.remove();
    log.scrollTop = log.scrollHeight - fromBottom; // 보던 자리는 그대로
  }
  function empty() {
    log.replaceChildren(claude === 'out' || claude === 'signing' || claude === 'missing'
      ? el('div', { class: 'chat-hello' }, el('p', null, claude === 'missing' ? 'Claude 프로그램을 찾지 못했어요. 설치를 다시 해 주세요.' : 'Claude를 연결하면 여기서 말로 물어볼 수 있어요. 쓰던 구독 그대로 써요.'),
        claude === 'missing' ? el('button', { type: 'button', class: 'btn', onclick: () => act('/api/claude/check') }, '다시 찾기')
          : el('button', { type: 'button', class: 'btn primary', disabled: claude === 'signing', onclick: () => act('/api/claude/login') }, 'Claude 연결'))
      : el('div', { class: 'chat-hello' }, el('p', null, '재고와 판매에 대해 말로 물어보세요.'), el('p', { class: 'dim' }, '"비니 검정 한 장 지인한테 팔았어"처럼 말하면 장부에 적어 드려요.')));
  }

  // ---------- 답 받기 ----------
  function follow(turnId) {
    setRunning(true);
    let bubble = null, text = '', drawing = false;
    const status = add(el('div', { class: 'doing' }, el('i', null), el('span', null, '생각하는 중')));
    const line = (s) => { status.querySelector('span').textContent = s; };
    const draw = () => {
      drawing = false;
      const stick = atBottom();
      if (!bubble) { bubble = el('div', { class: 'msg claude' }); status.before(bubble); }
      bubble.replaceChildren(...rich(text));
      if (stick) toBottom(); else missed();
    };
    const asks = new Map();
    const before = (node) => { const stick = atBottom(); status.before(node); if (stick) toBottom(); else missed(); return node; };
    function on(e) {
      if (e.t === 'text') { text += e.s; line('쓰는 중'); if (!drawing) { drawing = true; requestAnimationFrame(draw); } } else if (e.t === 'doing') { line(e.s); } else if (e.t === 'ask') {
        line('답을 기다리는 중');
        asks.set(e.id, before(askBox(e)));
        toBottom(); // 물어보는 것은 꼭 보이게
      } else if (e.t === 'asked') { closeAsk(asks.get(e.id), e.yes); line('생각하는 중'); if (text) { draw(); bubble = null; text = ''; } } else if (e.t === 'error') {
        // 고른 대화가 없어졌다: 다시 보내면 서버가 이을 곳을 정한다
        if (e.kind === 'nosession') { cur = null; name(); }
        before(errorBox(e));
      } else if (e.t === 'stopped') before(el('p', { class: 'chat-note' }, '멈췄어요.'));
      // 이 말이 들어간 세션이 지금 대화가 된다(새 대화가 번호를 얻거나, 커진 대화가 새 세션으로 넘어간 때)
      else if (e.t === 'session') { cur = e.id; picked = true; names(); }
    }
    (async () => {
      let next = 0, ended = false;
      for (let tries = 0; !ended && tries < 5; tries++) {
        try {
          const res = await fetch(`/api/chat/turn?id=${encodeURIComponent(turnId)}&from=${next}`);
          if (!res.ok) break;
          const reader = res.body.getReader(), dec = new TextDecoder();
          let buf = '';
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            const lines = buf.split('\n');
            buf = lines.pop();
            for (const l of lines) { if (!l) continue; const e = JSON.parse(l); next = e.n; tries = 0; if (e.t === 'end') ended = true; else { on(e); if (e.t === 'ask') tell('chat:ask'); } }
          }
        } catch (err) { /* 끊겼으면 이어 받는다 */ }
        if (!ended) await new Promise((r) => setTimeout(r, 700));
      }
      if (text) draw();
      status.remove();
      setRunning(false);
      names();
      tell('chat:reply');
    })();
  }
  function askBox(e) {
    const answer = (yes) => async (ev) => {
      ev.target.parentNode.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try { await api('POST', '/api/chat/answer', { id: e.id, yes }); } catch (err) { toast(err.message, true); }
    };
    const part = (title, text, cls) => (text ? el('div', { class: 'ask-detail' + cls }, title ? el('b', null, title) : null, el('div', { tabindex: 0 }, text)) : null);
    return el('div', { class: 'ask chat-ask' }, el('p', { class: 'ask-q' }, e.q),
      part(e.removedTitle ?? '없어지는 글', e.removed, ' gone'), part(e.addedTitle ?? (e.removed ? '새로 들어가는 글' : ''), e.added, ''), e.note ? el('p', { class: 'ask-note' }, e.note) : null,
      el('div', { class: 'ask-btns' }, el('button', { type: 'button', class: 'btn primary', onclick: answer(true) }, '네'), el('button', { type: 'button', class: 'btn', onclick: answer(false) }, '아니요')));
  }
  function closeAsk(box, yes) {
    if (!box) return;
    box.classList.add('closed');
    box.querySelector('.ask-btns').replaceChildren(el('span', { class: 'dim' }, yes ? '네' : '아니요'));
  }
  function errorBox(e) {
    const again = lastText ? el('button', { type: 'button', class: 'btn', onclick: () => send(lastText) }, '다시 보내기') : null;
    const btn = e.kind === 'login' ? el('button', { type: 'button', class: 'btn primary', onclick: () => act('/api/claude/login') }, 'Claude 연결')
      : e.kind === 'missing' ? el('button', { type: 'button', class: 'btn', onclick: () => act('/api/claude/check') }, '다시 찾기') : again;
    return el('div', { class: 'chat-error' }, el('p', null, e.s), btn);
  }

  // ---------- 보내기 ----------
  async function send(raw) {
    const text = String(raw).trim();
    if (!text || running) return;
    if (claude === 'out') { act('/api/claude/login'); return; }
    const hello = log.querySelector('.chat-hello');
    if (hello) hello.remove();
    lastText = text;
    const line = today();
    const mine = add(bubbleMe(text));
    toBottom();
    setRunning(true);
    try {
      const { turn } = await api('POST', '/api/chat', cur ? { text, session: cur } : { text });
      follow(turn);
      if (input.value.trim() === text) { input.value = ''; grow(); }
    } catch (e) { mine.remove(); if (line) line.remove(); setRunning(false); input.value = text; grow(); toast(e.message, true); if (!log.children.length) empty(); }
  }
  function setRunning(on) {
    running = on;
    sendBtn.textContent = on ? '멈춤' : '보내기';
    sendBtn.classList.toggle('primary', !on);
    document.querySelectorAll('#chat-quick button').forEach((b) => { b.disabled = on; });
    name();
  }
  function grow() { input.style.height = 'auto'; input.style.height = Math.min(140, input.scrollHeight + 2) + 'px'; }

  /* 화면을 열거나 다시 이어졌을 때: 지금 대화와 받던 답을 보인다 */
  async function resume() {
    if (running) return;
    let now = { turn: null };
    try { now = await api('GET', '/api/chat/now'); } catch (e) { /* 꺼져 있다 */ }
    try { await load(); } catch (e) { if (!running) empty(); }
    // 그사이에 보낸 말은 이미 따라 받는 중이다
    if (!now.turn || running) return;
    // 받는 중인 물음부터는 새로 그린다
    const mine = [...log.querySelectorAll('.msg.me')].pop();
    if (mine && mine.textContent === now.text) { while (mine.nextSibling) mine.nextSibling.remove(); } else { const h = log.querySelector('.chat-hello'); if (h) h.remove(); today(); add(bubbleMe(now.text)); }
    lastText = now.text;
    follow(now.turn);
  }

  let onboarded = null;
  function onStatus(st) {
    const changed = claude !== st.claude;
    claude = st.claude;
    if (changed && (log.querySelector('.chat-hello') || !log.children.length)) empty();
    // 처음 준비가 막 끝났다: 대화 칸이 비어 있지 않게 첫 말을 보인다
    if (onboarded === false && st.onboarded && !running) top();
    onboarded = st.onboarded === true;
  }

  $('#chat-quick').append(...QUICK.map((q) => el('button', { type: 'button', class: 'chip', onclick: () => send(q) }, q)));
  $('#chat-form').addEventListener('submit', (ev) => { ev.preventDefault(); if (running) act('/api/chat/stop'); else send(input.value); });
  input.addEventListener('keydown', (ev) => {
    // 한글을 조합하는 중의 Enter는 보내지 않는다
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); if (!running) send(input.value); }
  });
  input.addEventListener('input', grow);
  /* 개요의 알림이 물을 말을 입력칸에 채운다. 보내지는 않는다(주인이 고쳐 보낼 수 있게) */
  function prefill(text) {
    if (typeof Dock !== 'undefined') Dock.set(true, { keep: false });
    input.value = text;
    grow();
    input.focus();
    input.setSelectionRange(text.length, text.length);
  }
  resume();
  return { onStatus, resume, send, prefill, pin };
})();
