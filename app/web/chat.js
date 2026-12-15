/* 채팅. Claude의 답은 글자로만 넣는다(HTML로 넣지 않는다). */
'use strict';
const Chat = (() => {
  const QUICK = ['이번 주 뭐 팔렸어?', '숫자 안 맞는 거 있어?', '리오더 볼 거 있어?'];
  const KEEP = 'shopkit.chat.v1';
  let session = null;   // 지금 보고 있는 대화
  let running = false;  // 답을 받는 중
  let claude = 'checking';
  let lastText = '';

  const log = $('#chat-log'), input = $('#chat-text'), sendBtn = $('#chat-send');
  const keep = (id) => { session = id; try { if (id) localStorage.setItem(KEEP, id); else localStorage.removeItem(KEEP); } catch (e) { /* 무시 */ } };
  const kept = () => { try { return localStorage.getItem(KEEP); } catch (e) { return null; } };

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
  function add(node) { const stick = atBottom(); log.append(node); if (stick) toBottom(); return node; }
  const bubbleMe = (text) => el('div', { class: 'msg me' }, text);
  const bubbleClaude = (text) => el('div', { class: 'msg claude' }, ...rich(text));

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
      if (stick) toBottom();
    };
    const asks = new Map();
    const before = (node) => { const stick = atBottom(); status.before(node); if (stick) toBottom(); return node; };
    function on(e) {
      if (e.t === 'session') keep(e.id);
      else if (e.t === 'text') { text += e.s; line('쓰는 중'); if (!drawing) { drawing = true; requestAnimationFrame(draw); } } else if (e.t === 'doing') { line(e.s); } else if (e.t === 'ask') {
        line('답을 기다리는 중');
        asks.set(e.id, before(askBox(e)));
        toBottom(); // 물어보는 것은 꼭 보이게
      } else if (e.t === 'asked') { closeAsk(asks.get(e.id), e.yes); line('생각하는 중'); if (text) { draw(); bubble = null; text = ''; } } else if (e.t === 'error') before(errorBox(e));
      else if (e.t === 'stopped') before(el('p', { class: 'chat-note' }, '멈췄어요.'));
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
            for (const l of lines) { if (!l) continue; const e = JSON.parse(l); next = e.n; tries = 0; if (e.t === 'end') ended = true; else on(e); }
          }
        } catch (err) { /* 끊겼으면 이어 받는다 */ }
        if (!ended) await new Promise((r) => setTimeout(r, 700));
      }
      if (text) draw();
      status.remove();
      setRunning(false);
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
      : e.kind === 'missing' ? el('button', { type: 'button', class: 'btn', onclick: () => act('/api/claude/check') }, '다시 찾기')
        : e.kind === 'gone' ? el('button', { type: 'button', class: 'btn', onclick: fresh }, '새 대화') : again;
    return el('div', { class: 'chat-error' }, el('p', null, e.s), btn);
  }

  // ---------- 보내기 ----------
  async function send(raw) {
    const text = String(raw).trim();
    if (!text || running) return;
    if (claude === 'out') { act('/api/claude/login'); return; }
    $('#chat-list').hidden = true;
    const hello = log.querySelector('.chat-hello');
    if (hello) hello.remove();
    lastText = text;
    const mine = add(bubbleMe(text));
    toBottom();
    setRunning(true);
    try {
      const { turn } = await api('POST', '/api/chat', { text, session });
      follow(turn);
      if (input.value.trim() === text) { input.value = ''; grow(); }
    } catch (e) { mine.remove(); setRunning(false); input.value = text; grow(); toast(e.message, true); if (!log.children.length) empty(); }
  }
  function setRunning(on) {
    running = on;
    sendBtn.textContent = on ? '멈춤' : '보내기';
    sendBtn.classList.toggle('primary', !on);
    document.querySelectorAll('#chat-quick button').forEach((b) => { b.disabled = on; });
  }
  function grow() { input.style.height = 'auto'; input.style.height = Math.min(140, input.scrollHeight + 2) + 'px'; }

  // ---------- 지난 대화 ----------
  async function open(id, quiet) {
    try {
      const { messages } = await api('GET', `/api/chats/one?id=${encodeURIComponent(id)}`);
      if (!messages.length) throw new Error('지난 대화를 찾지 못했어요.');
      keep(id);
      log.replaceChildren(...messages.map((m) => (m.who === 'me' ? bubbleMe(m.text) : bubbleClaude(m.text))));
      toBottom();
      return messages;
    } catch (e) { if (!quiet) toast(e.message, true); keep(null); empty(); return []; }
  }
  function fresh() { if (running) { toast('대답이 끝난 뒤에 눌러 주세요', true); return; } keep(null); $('#chat-list').hidden = true; empty(); input.focus(); }
  async function past() {
    const box = $('#chat-list');
    if (!box.hidden) { box.hidden = true; return; }
    if (running) { toast('대답이 끝난 뒤에 눌러 주세요', true); return; }
    try {
      const { chats } = await api('GET', '/api/chats');
      const day = (ms) => { const d = new Date(ms); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
      box.replaceChildren(...(chats.length ? chats.map((c) => el('button', { type: 'button', class: 'past' + (c.id === session ? ' on' : ''), onclick: () => { box.hidden = true; open(c.id); } }, el('span', null, c.title), el('small', null, day(c.at)))) : [el('p', { class: 'empty' }, '아직 나눈 대화가 없어요.')]));
      box.hidden = false;
    } catch (e) { toast(e.message, true); }
  }

  /* 화면을 열거나 다시 이어졌을 때: 하던 대화와 받던 답을 이어 보인다 */
  async function resume() {
    if (running) return;
    let now = { turn: null };
    try { now = await api('GET', '/api/chat/now'); } catch (e) { /* 꺼져 있다 */ }
    const id = now.turn ? now.session : kept();
    if (id) await open(id, true); else empty();
    if (!now.turn) return;
    // 받는 중인 물음부터는 새로 그린다
    const mine = [...log.querySelectorAll('.msg.me')].pop();
    if (mine && mine.textContent === now.text) { while (mine.nextSibling) mine.nextSibling.remove(); } else { const h = log.querySelector('.chat-hello'); if (h) h.remove(); add(bubbleMe(now.text)); }
    lastText = now.text;
    follow(now.turn);
  }

  function onStatus(st) {
    const changed = claude !== st.claude;
    claude = st.claude;
    if (changed && (log.querySelector('.chat-hello') || !log.children.length)) empty();
  }
  function drawer(on) { document.body.classList.toggle('chat-on', on); $('#chat-back').hidden = !on; if (on) input.focus(); }

  $('#chat-quick').append(...QUICK.map((q) => el('button', { type: 'button', class: 'chip', onclick: () => send(q) }, q)));
  $('#chat-form').addEventListener('submit', (ev) => { ev.preventDefault(); if (running) act('/api/chat/stop'); else send(input.value); });
  input.addEventListener('keydown', (ev) => {
    // 한글을 조합하는 중의 Enter는 보내지 않는다
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); if (!running) send(input.value); }
  });
  input.addEventListener('input', grow);
  $('#chat-new').addEventListener('click', fresh);
  $('#chat-past').addEventListener('click', past);
  $('#chat-open').addEventListener('click', () => drawer(true));
  $('#chat-close').addEventListener('click', () => drawer(false));
  $('#chat-back').addEventListener('click', () => drawer(false));
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') drawer(false); });
  resume();
  return { onStatus, resume, send };
})();
