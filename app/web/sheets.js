/* 시트 탭: 구글 시트를 가져와 표로 보고, 숫자 칸을 고쳐 구글에 새 시트로 저장한다.
   일은 서버가 Claude 계정의 구글 커넥터로 한다(모델을 부르지 않는다). 표는 화면에 보이는 줄만 그린다.
   app.js보다 먼저 읽히지만, 쓰는 도우미($, el, api, toast, stBtn)는 부를 때 찾는다. */
'use strict';
const SheetsView = (() => {
  const RH = 34; // 표 한 줄의 높이(px). sheets.css와 같아야 한다
  let link = null; // 연결 상태(서버의 st.sheets)
  let list = null; // GET /api/sheets
  let cur = null, tabId = null, view = null; // 지금 보는 시트, 탭, 그 탭의 칸
  let waitTimer = null, waitUntil = 0, lastCheck = 0, saved = null, ask = null, openForm = false, editor = null, linkWas = null;
  const on = () => location.hash === '#sheets';
  const tidy = (n) => new Intl.NumberFormat('ko-KR').format(n);

  /* ---------- 연결 ---------- */
  async function check(force) {
    if (!force && Date.now() - lastCheck < 3000) return;
    lastCheck = Date.now();
    try { const st = await api('POST', '/api/sheets/check', {}); setStatus(st); } catch (e) { /* 다음에 다시 */ }
  }
  /* [구글 연결 열기]: 평소 브라우저에 claude.ai의 커넥터 화면을 열고, 이어질 때까지 사이사이 확인한다 */
  async function connect() {
    try { await api('POST', '/api/sheets/connect', {}); } catch (e) { toast(e.message, true); return; }
    toast('브라우저에 Claude의 커넥터 화면을 열었어요. Google Sheets와 Google Drive를 이어 주세요.', false, undefined, 8000);
    waitUntil = Date.now() + 15 * 60 * 1000;
    clearInterval(waitTimer);
    waitTimer = setInterval(() => {
      if (Date.now() > waitUntil || link?.state === 'ready') { clearInterval(waitTimer); waitTimer = null; return; }
      if (!document.hidden) check(true);
    }, 5000);
    renderLink();
  }
  window.addEventListener('focus', () => { if (link && link.state !== 'ready' && (on() || waitTimer)) check(); });

  /* ---------- 서버가 알려 올 때 ---------- */
  function onStatus(st) {
    link = st.sheets ?? null;
    const was = linkWas;
    linkWas = link?.state ?? null;
    if (was && was !== 'ready' && link?.state === 'ready') { toast('구글 시트와 이어졌어요.'); if (on()) refresh(); }
    if (!on()) return;
    if (link?.state === 'unknown' && st.claude === 'in') check();
    renderLink();
    renderJob();
    renderEdit();
  }
  /* 시트를 가져오거나 저장한 뒤 */
  function onData(d) {
    if (d?.saved) saved = d.saved;
    if (d?.key) cur = d.key;
    if (on()) refresh(); else list = null;
  }
  function show() {
    if (link?.state === 'unknown' && STATUS_NOW?.claude === 'in') check();
    refresh();
  }
  async function refresh() {
    try { list = await api('GET', '/api/sheets'); } catch (e) { toast(e.message, true); return; }
    if (!list.sheets.some((s) => s.key === cur)) { cur = list.current; tabId = null; view = null; }
    renderAll();
    await loadTab();
  }
  const sheet = () => list?.sheets.find((s) => s.key === cur) ?? null;

  async function loadTab() {
    const s = sheet();
    if (!s) { view = null; drawGrid(); return; }
    if (!s.tabs.some((t) => t.id === tabId)) tabId = s.tabs[0]?.id ?? null;
    try { view = await api('GET', `/api/sheets/tab?key=${encodeURIComponent(cur)}&tab=${tabId}`); } catch (e) { toast(e.message, true); view = null; }
    renderTabs();
    renderEdit();
    drawGrid();
  }

  /* ---------- 위쪽 ---------- */
  function renderAll() { renderLink(); renderJob(); renderHead(); renderEdit(); renderTabs(); }

  function renderLink() {
    const box = $('#sh-link');
    const claudeIn = STATUS_NOW?.claude === 'in', s = link?.state ?? 'unknown', has = Boolean(list?.sheets.length);
    let body = null;
    if (!claudeIn) body = [el('p', { class: 'sh-link-text' }, '먼저 위쪽의 [Claude 연결]로 Claude에 연결해 주세요. 구글 시트 연결은 Claude 계정에 붙어요.')];
    else if (s === 'unknown' || s === 'off') body = [el('p', { class: 'sh-link-text' }, s === 'off' ? '구글 연결을 확인하지 못했어요.' : '구글 연결을 확인하는 중이에요.'), s === 'off' ? stBtn('다시 확인', () => check(true), 'ghost') : null];
    else if (s === 'none') {
      const left = [link.sheets !== 'connected' ? 'Google Sheets' : null, link.drive !== 'connected' ? 'Google Drive' : null].filter(Boolean).join('와 ');
      body = [
        el('h2', null, '구글 시트를 여기서 보고 고쳐요'),
        el('p', { class: 'sh-link-text' }, waitTimer ? `열린 브라우저의 커넥터 화면에서 ${left}를 이어 주세요. 다 잇고 이 화면으로 돌아오면 저절로 넘어가요.`
          : `Claude의 커넥터 화면에서 ${left}를 한 번 이어 주세요. 다 잇고 이 화면으로 돌아오면 저절로 넘어가요.`),
        el('div', { class: 'sh-link-btns' }, stBtn('구글 연결 열기', connect, 'on big'), el('button', { type: 'button', class: 'steps-skip', onclick: () => check(true) }, '다 이었어요')),
      ];
    } else if (s === 'partial') {
      body = [el('p', { class: 'sh-link-text small' }, 'Google Drive가 아직이에요. 시트를 보고 고칠 수는 있지만, 새 시트로 저장하려면 Google Drive도 이어야 해요.'), stBtn('구글 연결 열기', connect, 'ghost')];
    }
    box.hidden = !body;
    box.className = 'sh-link' + (s === 'partial' && claudeIn ? ' small' : '');
    if (body) box.replaceChildren(...body.filter(Boolean));
    const ready = claudeIn && ['ready', 'partial'].includes(s);
    $('#sh-head').hidden = !ready && !has;
  }

  const PHASE = {
    start: '구글에 연결하는 중이에요.', info: '구글 시트를 여는 중이에요.', check: '구글에서 원래 시트가 그대로인지 보는 중이에요.',
    copy: '구글 드라이브에 새 시트를 만드는 중이에요.', write: '새 시트에 고친 칸을 적는 중이에요.', verify: '새 시트를 다시 읽어 맞는지 보는 중이에요.',
  };
  function renderJob() {
    const box = $('#sh-job'), j = link?.job;
    if (j) {
      const reading = j.phase === 'read' || (j.kind === 'save' && j.phase === 'verify');
      const text = j.phase === 'read' ? `${j.kind === 'save' ? '새 시트를 다시 읽는 중이에요' : '시트를 받는 중이에요'}${j.done ? ` (지금까지 ${tidy(j.done)}줄)` : ''}.` : PHASE[j.phase] ?? '구글 시트를 다루는 중이에요.';
      box.className = 'sh-job';
      box.replaceChildren(el('i', { class: reading ? 'pulse' : 'pulse' }), el('span', null, j.title ? `‘${j.title}’ ${text}` : text));
      box.hidden = false;
      return;
    }
    if (saved && sheet()?.url === saved.url) {
      box.className = 'sh-job done';
      box.replaceChildren(el('span', null, `저장했어요. 지금 보는 시트가 새로 만든 ‘${saved.title}’예요.${saved.other ? ` 고치지 않은 칸 ${saved.other}개가 다르게 보여요. 구글에서 열어 확인해 주세요.` : ''}`),
        el('span', { class: 'btns' }, el('a', { class: 'btn on', href: saved.url, target: '_blank', rel: 'noopener noreferrer' }, '구글에서 열기'), stBtn('닫기', () => { saved = null; renderJob(); }, 'ghost')));
      box.hidden = false;
      return;
    }
    box.hidden = true;
  }

  /* 주소 칸은 한 번 만들어 두고 다시 쓴다. 다시 그릴 때 새로 만들면 치던 주소가 지워진다 */
  const forms = {};
  function openFormEl(big) {
    const kind = big ? 'big' : 'small';
    if (forms[kind]) { forms[kind].querySelector('.sh-cancel')?.toggleAttribute('hidden', big || !list?.sheets.length); return forms[kind]; }
    const input = el('input', { type: 'url', name: 'url', inputmode: 'url', autocomplete: 'off', required: true, placeholder: 'https://docs.google.com/spreadsheets/d/…', 'aria-label': '구글 시트 주소' });
    const form = el('form', { class: 'sh-open' + (big ? ' big' : ''), onsubmit: async (ev) => {
      ev.preventDefault();
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/sheets/open', { url: input.value.trim() });
        input.value = '';
        openForm = false;
        if (r.already) { cur = r.key; toast('이미 연 시트예요. 그 시트를 보여 드려요.'); refresh(); }
      } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
    } }, big ? el('p', { class: 'sh-open-text' }, '구글 시트의 주소를 붙여 넣고 [가져오기]를 눌러 주세요. 한 번 연 시트는 여기 남아서 다음에는 고르기만 하면 돼요.') : null,
    el('div', { class: 'sh-open-row' }, input, el('button', { type: 'submit', class: 'btn on' }, '가져오기'), big ? null : Object.assign(stBtn('그만두기', () => { openForm = false; renderHead(); }, 'ghost sh-cancel'), { hidden: !list?.sheets.length })));
    forms[kind] = form;
    return form;
  }
  function renderHead() {
    const box = $('#sh-head');
    const all = list?.sheets ?? [], s = sheet(), busy = Boolean(link?.job);
    // 주소 칸은 이미 제자리에 있으면 건드리지 않는다. 떼었다 붙이면 치던 글자와 커서를 잃는다
    if (!all.length) { const f = openFormEl(true); if (box.firstChild !== f || box.childNodes.length !== 1) box.replaceChildren(f); return; }
    const pick = el('select', { class: 'sh-pick', 'aria-label': '시트 고르기', onchange: async (ev) => {
      cur = ev.target.value; tabId = null; saved = null;
      try { await api('POST', '/api/sheets/current', { key: cur }); } catch (e) { /* 다음에 다시 */ }
      renderAll(); loadTab();
    } }, all.map((x) => el('option', { value: x.key, selected: x.key === cur }, `${x.title}${x.edits ? ` · 고친 칸 ${x.edits}` : ''}${x.loading ? ' · 받는 중' : ''}`)));
    const row = el('div', { class: 'sh-head-row' }, pick,
        el('span', { class: 'sh-meta' }, s ? `${s.tabs.reduce((n, t) => n + t.rows, 0).toLocaleString('ko-KR')}줄 · ${when(s.at)}에 가져옴` : ''),
        el('span', { class: 'btns' },
          stBtn('다시 가져오기', () => reload(), 'ghost'),
          s ? el('a', { class: 'btn ghost', href: s.url, target: '_blank', rel: 'noopener noreferrer' }, '구글에서 열기') : null,
          stBtn('시트 닫기', () => closeSheet(), 'ghost'),
          openForm ? null : stBtn('다른 시트 열기', () => { openForm = true; renderHead(); $('#sh-head input')?.focus(); }, 'ghost')));
    const old = box.querySelector(':scope > .sh-head-row');
    if (old) old.replaceWith(row); else box.replaceChildren(row);
    const f = openFormEl(false);
    if (openForm && f.parentNode !== box) box.append(f);
    if (!openForm) f.remove();
    for (const n of [...box.children]) if (n !== row && n !== f) n.remove(); // 큰 주소 칸이 남아 있으면 뺀다
    for (const b of row.querySelectorAll('.btn')) if (b.tagName === 'BUTTON' && b.textContent !== '다른 시트 열기') b.disabled = busy;
  }
  function when(at) {
    const d = new Date(at), p = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}월 ${d.getDate()}일 ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function renderTabs() {
    const box = $('#sh-tabs'), s = sheet();
    box.hidden = !s || s.tabs.length < 2;
    if (box.hidden) return;
    box.replaceChildren(...s.tabs.map((t) => el('button', { type: 'button', role: 'tab', 'aria-selected': t.id === tabId ? 'true' : 'false', onclick: () => { if (t.id !== tabId) { tabId = t.id; closeEditor(); loadTab(); } } }, t.title)));
  }

  /* 고친 칸 줄. 물어볼 것이 있으면(다시 가져오기, 닫기) 그 물음이 이 자리에 뜬다 */
  function renderEdit() {
    const box = $('#sh-edit'), s = sheet();
    if (!s) { box.hidden = true; return; }
    box.hidden = false;
    if (ask) { box.className = 'sh-edit ask'; box.replaceChildren(el('span', null, ask.text), el('span', { class: 'btns' }, ...ask.btns)); return; }
    const n = s.edits, busy = Boolean(link?.job);
    if (!n) {
      box.className = 'sh-edit quiet';
      box.replaceChildren(el('span', null, s.loading ? '나머지 줄을 받는 중이에요. 받은 데까지 먼저 보여 드려요.' : '숫자 칸을 누르면 고칠 수 있어요. 식이 든 칸은 잠겨 있어요.'));
      return;
    }
    box.className = 'sh-edit';
    box.replaceChildren(el('span', null, el('b', null, `고친 칸 ${n}개`), ' · 아직 구글에 저장하지 않았어요'),
      el('span', { class: 'btns' }, stBtn('모두 되돌리기', revertAll, 'ghost'), Object.assign(stBtn('구글에 새 시트로 저장', save, 'on'), { disabled: busy || link?.state !== 'ready', title: link?.state === 'ready' ? '원래 시트를 복사한 새 시트에 고친 칸만 적어요' : 'Google Drive를 이어야 저장할 수 있어요' })));
  }
  function setAsk(text, btns) { ask = { text, btns }; renderEdit(); }
  const endAsk = () => { ask = null; renderEdit(); };

  async function reload() {
    const s = sheet();
    if (!s) return;
    const go = async (keep) => {
      endAsk();
      try { await api('POST', '/api/sheets/reload', { key: s.key, ...(keep === undefined ? {} : { keep }) }); } catch (e) { toast(e.message, true); }
    };
    if (!s.edits) return go();
    setAsk(`아직 저장하지 않은 고친 칸이 ${s.edits}개 있어요. 새로 받을 때 어떻게 할까요?`, [stBtn('고친 칸 두고 새로 받기', () => go(true), 'on'), stBtn('고친 칸 버리고 새로 받기', () => go(false), 'ghost'), stBtn('그만두기', endAsk, 'ghost')]);
  }
  function closeSheet() {
    const s = sheet();
    if (!s) return;
    const go = async () => {
      endAsk();
      try { await api('POST', '/api/sheets/close', { key: s.key, force: true }); cur = null; saved = null; refresh(); } catch (e) { toast(e.message, true); }
    };
    setAsk(s.edits ? `‘${s.title}’을 닫으면 저장하지 않은 고친 칸 ${s.edits}개가 없어져요. 구글의 시트는 그대로예요.` : `‘${s.title}’을 목록에서 뺄까요? 구글의 시트는 그대로예요.`,
      [stBtn(s.edits ? '닫기' : '빼기', go, 'on'), stBtn('그만두기', endAsk, 'ghost')]);
  }
  async function revertAll() {
    const s = sheet();
    try { await api('POST', '/api/sheets/revert', { key: s.key }); s.edits = 0; view.edits = []; renderAll(); paint(true); toast('고친 칸을 모두 되돌렸어요.'); } catch (e) { toast(e.message, true); }
  }
  async function save() {
    const s = sheet();
    closeEditor();
    try { await api('POST', '/api/sheets/save', { key: s.key }); saved = null; } catch (e) { toast(e.message, true); }
  }

  /* ---------- 표 ---------- */
  let box = null, tbody = null, t = null, edits = new Map(), span = new Map(), covered = new Set(), ncol = 0, a0 = -1, b0 = -1;
  /* 열 폭: 앞쪽 줄들의 글자 길이로 어림한다. 한글은 두 칸으로 세고, 식 칸은 앞의 ƒ 자리를 더한다 */
  function widths() {
    const w = new Array(ncol).fill(0);
    for (let r = 0; r < Math.min(t.rows, 300); r++) (t.cells[r] ?? []).forEach((c, i) => { if (c && i < ncol) w[i] = Math.max(w[i], [...c.t].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? 2 : 1.1), 0) + (c.f ? 2.5 : 0)); });
    return w.map((n) => Math.round(Math.min(280, Math.max(56, n * 7.6 + 24))));
  }
  function drawGrid() {
    box = $('#sh-grid');
    closeEditor();
    t = view?.tab ?? null;
    a0 = b0 = -1;
    if (!t) { box.replaceChildren(); box.hidden = true; return; }
    box.hidden = false;
    if (!t.rows) { box.replaceChildren(el('p', { class: 'empty' }, '빈 탭이에요.')); return; }
    ncol = Math.max(1, t.cols);
    edits = new Map(view.edits.map((e) => [`${e.r}/${e.c}`, e]));
    span = new Map(); covered = new Set();
    for (const m of t.merges) {
      if (m.r1 - m.r0 < 1 || m.c1 - m.c0 < 1) continue;
      // 맨 윗줄에서 시작한 합친 칸은 옆으로만 합친다(그 줄은 위에 붙어 있다)
      const r1 = m.r0 === 0 ? 1 : m.r1;
      span.set(`${m.r0}/${m.c0}`, { ...m, r1 });
      for (let r = m.r0; r < r1; r++) for (let c = m.c0; c < m.c1; c++) if (r !== m.r0 || c !== m.c0) covered.add(`${r}/${c}`);
    }
    const w = widths();
    tbody = el('tbody');
    const head = el('tr', null, el('th', { class: 'rn', scope: 'col' }, '1'));
    for (let c = 0; c < ncol; c++) if (!covered.has(`0/${c}`)) head.append(cellEl('th', 0, c));
    const table = el('table', { class: 'sh-table' },
      el('colgroup', null, el('col', { style: 'width:46px' }), w.map((x) => el('col', { style: `width:${x}px` }))),
      el('thead', null, head), tbody);
    box.replaceChildren(table);
    box.scrollTop = 0;
    box.scrollLeft = 0;
    paint(true);
  }
  function cellEl(tag, r, c) {
    const cell = t.cells[r]?.[c] ?? null, e = edits.get(`${r}/${c}`), m = span.get(`${r}/${c}`);
    const cls = [];
    if (c === 0) cls.push('c0');
    if (cell?.n != null) cls.push('num');
    if (cell?.f) cls.push('formula');
    else if (cell?.k === 'num') cls.push('can');
    if (e) cls.push('edited');
    const text = e ? e.toText : cell?.t ?? '';
    const rows = m ? Math.min(m.r1, b0 > 0 ? b0 : m.r1) - r : 1;
    return el(tag, { class: cls.join(' ') || null, 'data-r': r, 'data-c': c, title: text.length > 10 ? text : null, rowspan: rows > 1 ? rows : null, colspan: m && m.c1 - m.c0 > 1 ? m.c1 - m.c0 : null }, text);
  }
  const gap = (h) => { const tr = el('tr', { class: 'gap', 'aria-hidden': 'true' }); tr.append(el('td', { colspan: ncol + 1, style: `height:${h}px` })); return tr; };
  /* 보이는 줄(과 위아래 몇 줄)만 그린다 */
  function paint(force) {
    if (!t || !tbody || !t.rows) return;
    const top = box.scrollTop, h = box.clientHeight || 600;
    let a = Math.max(1, Math.floor(top / RH) - 12);
    const b = Math.min(t.rows, Math.ceil((top + h) / RH) + 12);
    for (const m of span.values()) if (m.r0 >= 1 && m.r0 < a && m.r1 > a) a = m.r0; // 창 위에서 시작한 합친 칸은 그 줄부터
    if (!force && a === a0 && b === b0) return;
    a0 = a; b0 = b;
    const rows = [];
    if (a > 1) rows.push(gap((a - 1) * RH));
    for (let r = a; r < b; r++) {
      const tr = el('tr', null, el('th', { class: 'rn', scope: 'row' }, String(r + 1)));
      for (let c = 0; c < ncol; c++) if (!covered.has(`${r}/${c}`)) tr.append(cellEl('td', r, c));
      rows.push(tr);
    }
    if (b < t.rows) rows.push(gap((t.rows - b) * RH));
    tbody.replaceChildren(...rows);
  }

  /* 칸을 눌렀을 때 */
  function onCell(node) {
    const r = Number(node.dataset.r), c = Number(node.dataset.c), cell = t?.cells[r]?.[c];
    if (!cell) return;
    if (cell.f) return toast(`이 칸은 식(${cell.f})으로 계산돼요. 여기서는 고칠 수 없고, 저장하면 구글이 다시 계산해요.`, false, undefined, 6000);
    if (cell.k === 'date') return toast('날짜는 아직 여기서 고칠 수 없어요. 숫자와 금액 칸만 고쳐요.');
    if (cell.k !== 'num') return toast('숫자와 금액 칸만 고칠 수 있어요.');
    if (link?.job && link.job.key === cur && link.job.kind !== 'open') return toast('저장하는 중이에요. 끝나면 고쳐 주세요.');
    openEditor(node, r, c, cell);
  }
  function openEditor(node, r, c, cell) {
    closeEditor();
    const e = edits.get(`${r}/${c}`);
    const input = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': '새 숫자' });
    input.value = String(e ? e.to : cell.n);
    const done = async (to) => {
      if (to !== null) {
        const raw = input.value.replace(/[₩$원,\s]/g, '');
        to = /^[-+]?(\d+\.?\d*|\.\d+)$/.test(raw) ? Number(raw) : NaN;
        if (!Number.isFinite(to)) { toast('숫자로 적어 주세요.', true); input.focus(); return; }
      }
      try {
        const res = await api('POST', '/api/sheets/edit', { key: cur, tab: tabId, r, c, to });
        view.edits = res.edits;
        const s = sheet();
        if (s) s.edits = res.count;
        edits = new Map(view.edits.map((x) => [`${x.r}/${x.c}`, x]));
        closeEditor();
        paint(true);
        renderEdit();
        renderHead();
      } catch (err) { toast(err.message, true); }
    };
    const pop = el('div', { class: 'sh-editor', role: 'dialog', 'aria-label': `${r + 1}번째 줄 칸 고치기` },
      el('p', null, '원래 ', el('b', null, cell.t)),
      input,
      el('div', { class: 'btns' }, stBtn('확인', () => done(0), 'on'), e ? stBtn('원래대로', () => done(null), 'ghost') : null, stBtn('닫기', closeEditor, 'ghost')));
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); done(0); } if (ev.key === 'Escape') closeEditor(); });
    document.body.append(pop);
    const rect = node.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - pw - 8));
    const top = rect.bottom + ph + 8 < window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - ph - 4);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    node.classList.add('picked');
    editor = { pop, node };
    input.focus();
    input.select();
  }
  function closeEditor() {
    if (!editor) return;
    editor.pop.remove();
    editor.node.classList.remove('picked');
    editor = null;
  }
  document.addEventListener('click', (ev) => {
    if (editor && !editor.pop.contains(ev.target) && ev.target !== editor.node) closeEditor();
    const cell = ev.target.closest?.('#sh-grid [data-r]');
    if (cell && !editor) onCell(cell);
  });
  document.addEventListener('scroll', (ev) => { if (ev.target?.id === 'sh-grid') { closeEditor(); paint(false); } }, true);
  window.addEventListener('resize', () => { closeEditor(); paint(true); });

  return { show, onStatus, onData, connect, check, refresh };
})();
