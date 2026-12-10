/* 재고 장부 화면 3판. 두 가지로 돈다.
   서버 모드: 계산은 서버(ledger.py)가 하고 api/state를 읽고 쓴다. 기록은 web/data 파일에 남는다.
   정적 모드(링크): index.html 안의 #static-state 스냅숏을 읽고 브라우저(ledger.js)에서 같은 계산을 한다.
   입력한 기록은 그 기기의 localStorage에만 남고, '예시 데이터로 초기화'로 스냅숏으로 돌아간다. */
'use strict';

// 품목·옵션 색: 정해진 순서대로 쓴다 (순서가 색맹 안전 장치라 바꾸지 않는다)
const PALETTE = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
const TABS = ['overview', 'stock', 'records'];
const STATIC = !!document.getElementById('static-state');
const STORE_KEY = 'ledger.ui.v2';
const SIMPLE_COLS = ['option', 'left', 'status', 'alert', 'rate4', 'weeks_left', 'sold_ratio'];
// 상태 (소진 예상 기준, 계산 쪽이 판정). 색은 용어집 '컬러·사이즈 재고표 색'
const STATUS = {
  soldout: { label: '품절', hint: '재고 0' },
  urgent: { label: '품절 임박', hint: '소진 예상 ≤ 리오더 기간' },
  thin: { label: '재고 적음', hint: '소진 예상 ≤ 리오더 기간 × 2' },
  ok: { label: '적정', hint: '' },
  stale: { label: '판매 부진', hint: '최근 4주 판매 0, 또는 소진 예상 > 시즌 주수' },
};

let S = null;  // 전체 상태 (서버가 주거나, 정적 모드에서는 ledger.js가 계산)
let UI = loadUI();
// 정적 모드의 데이터 층
const DATA_KEY = 'ledger.static.data.v1';
let BASE = null;      // 스냅숏 (예시 데이터)
let BASE_SIG = '';    // 스냅숏이 바뀌면 저장된 것을 버리기 위한 표시
let DATA = null;      // 지금 데이터 {options, records}
let storageWarned = false;
const $ = (sel) => document.querySelector(sel);
const nf = new Intl.NumberFormat('ko-KR');

// ---------- 작은 도우미 ----------
function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  append(node, children);
  return node;
}
function append(node, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
}
function svg(tag, attrs, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
}
const fmtInt = (n) => (n == null ? '–' : nf.format(n));
const fmtWon = (n) => (n == null ? '–' : nf.format(n) + '원');
const fmtPct = (x) => (x == null ? '–' : Math.round(x * 100) + '%');
const fmt1 = (x) => (x == null ? '–' : x.toFixed(1));
const fmtMan = (n) => (Math.abs(n) >= 10000 ? nf.format(Math.round(n / 10000)) + '만' : nf.format(n));
const optLabel = (o) => `${o.item} · ${o.color} · ${o.size}`;
const optKey = (o) => `${o.item}/${o.color}/${o.size}`;
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
function defaultFormDate(settings, computed) {
  if (settings.form_default_date === 'last_record' && computed.end_date) return computed.end_date;
  return todayStr();
}
const isWide = () => window.innerWidth >= 760;
// 받침에 따라 은/는을 고른다
// 큰 금액은 만원 단위로 줄인다: 35,084,000 → 3,508만
const fmtManWon = (n) => (n == null ? '–' : Math.abs(n) >= 100000 ? nf.format(Math.round(n / 10000)) + '만' : nf.format(n));
// 비율 옆에는 늘 장수를 같이 쓴다 (용어집 원칙 3): 95% (162/170)
const soldText = (o) => `${fmtPct(o.sold_ratio)} (${fmtInt(o.sold)}/${fmtInt(o.made)})`;
// 카드·상세처럼 좁은 칸에서는 장수를 아랫줄에 작게
const soldStack = (o) => el('span', null, fmtPct(o.sold_ratio), el('small', { class: 'sub2' }, `${fmtInt(o.sold)}/${fmtInt(o.made)}장`));
const weeksText = (x) => (x == null ? '–' : fmt1(x) + '주');
// 리오더는 적은 줄 수(입고 횟수)로만 센다. 발주·생산 차수와 다를 수 있다
const reorderText = (n) => (n ? n + '회' : '없음');
let PENDING_FORM = null; // 상세·체험에서 넘어올 때 폼에 미리 고를 것 {idx, type, qty}

let toastTimer = null;
/* 토스트. action = {label, fn}을 주면 단추가 붙고 6초 동안 남는다 (삭제 되돌리기에 쓴다) */
function toast(msg, isErr, action) {
  const t = $('#toast');
  t.replaceChildren(msg);
  if (action) t.append(el('button', { type: 'button', class: 'toast-btn', onclick: () => { clearTimeout(toastTimer); t.className = 'toast'; action.fn(); } }, action.label));
  t.className = 'toast show' + (isErr ? ' err' : '') + (action ? ' act' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), action ? 6000 : isErr ? 4000 : 2200);
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method, headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `서버 오류 (${res.status})`);
  return data;
}
// 저장소 읽기·쓰기는 모두 try/catch. 못 쓰면 메모리에서만 돈다
function storageGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function storageSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
function storageDel(k) { try { localStorage.removeItem(k); } catch (e) { /* 무시 */ } }
const clone = (x) => JSON.parse(JSON.stringify(x));
function freshData() { return { options: clone(BASE.options), records: clone(BASE.records) }; }
function loadStaticData() {
  try {
    const saved = JSON.parse(storageGet(DATA_KEY) || 'null');
    if (saved && saved.sig === BASE_SIG && Array.isArray(saved.options) && Array.isArray(saved.records)) return { options: saved.options, records: saved.records };
  } catch (e) { /* 깨진 저장은 버린다 */ }
  return null;
}
function staticSave() {
  if (storageSet(DATA_KEY, JSON.stringify({ sig: BASE_SIG, options: DATA.options, records: DATA.records }))) return;
  if (!storageWarned) { storageWarned = true; setTimeout(() => toast('이 브라우저는 저장이 막혀 있어 새로 고침하면 입력한 기록이 사라집니다', true), 2400); }
}
function staticRecompute() { S = Ledger.state(BASE.settings, DATA.options, DATA.records); }
function staticReset() {
  storageDel(DATA_KEY);
  DATA = freshData();
  staticRecompute();
  closeDetail();
  renderAll();
  toast('예시 데이터로 초기화했습니다');
}

// 화면 상태(보기, 필터, 정렬, 열, 그래프 손잡이)는 localStorage에 남겨 새로 고침해도 그대로다
function emptyFilter() { return { items: [], colors: [], sizes: [], categories: [], alertOnly: false, q: '' }; }
function defaultUI() {
  return {
    stock: { view: 'all', mode: 'auto', filter: emptyFilter(), sort: { key: 'option', dir: 'asc' }, cols: SIMPLE_COLS.slice(), group: false, kinds: null },
    overview: { metric: 'sales', shape: 'daily', group: '', rev: 9, flowItem: '', itemShape: 'cum' },
  };
}
function loadUI() {
  const d = defaultUI();
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (saved && saved.stock && saved.overview) {
      const ui = { stock: { ...d.stock, ...saved.stock, filter: { ...d.stock.filter, ...(saved.stock.filter || {}) } }, overview: { ...d.overview, ...saved.overview } };
      if (!Array.isArray(ui.stock.cols)) ui.stock.cols = SIMPLE_COLS.slice();
      if (!ui.stock.sort || !ui.stock.sort.key) ui.stock.sort = { key: 'option', dir: 'asc' };
      for (const k of ['items', 'colors', 'sizes', 'categories']) if (!Array.isArray(ui.stock.filter[k])) ui.stock.filter[k] = [];
      if (typeof ui.stock.filter.q !== 'string') ui.stock.filter.q = '';
      // 9판부터 판매 흐름의 처음 모양은 일별이다. 그 전에 저장된 모양(주별·누적)은 한 번만 일별로 돌린다
      if (ui.overview.rev !== 9 || !['daily', 'weekly', 'cumulative'].includes(ui.overview.shape)) { ui.overview.shape = 'daily'; ui.overview.rev = 9; }
      return ui;
    }
  } catch (e) { /* 저장소를 못 쓰면 기본값 */ }
  return d;
}
function saveUI() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(UI)); } catch (e) { /* 무시 */ }
}

// ---------- 탭 ----------
function currentTab() {
  const h = location.hash.replace('#', '');
  return TABS.includes(h) ? h : 'overview';
}
function showTab() {
  const cur = currentTab();
  for (const id of TABS) {
    $(`#view-${id}`).hidden = id !== cur;
    $(`.tabs a[data-tab="${id}"]`).setAttribute('aria-selected', id === cur ? 'true' : 'false');
  }
  closePops();
  hideRowTip();
  if (cur === 'overview') { drawOverviewChart(); drawItemChart(); }
  if (cur === 'stock') renderStock();
  if (cur === 'records' && PENDING_FORM) applyPendingForm();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', showTab);

function renderHeader() {
  const c = S.computed;
  if (!STATIC) document.title = S.settings.title || '재고 장부';
  $('#title').textContent = S.settings.title || '재고 장부';
  // 예시 숫자 표시: notice가 있는 동안(예시 데이터) 모든 탭의 머리 아래 줄 끝에 붙는다
  $('#subtitle').textContent = c.end_date
    ? `기준일 ${c.end_date} · 리오더 기간 ${c.reorder_weeks}주 · SKU ${c.options.length}개${S.settings.notice ? ' · 예시 숫자' : ''}`
    : '기록 없음';
  $('#static-tools').hidden = !STATIC;
  // 체험 한 건: settings.try_example의 SKU가 있을 때. 기록 탭 폼 위(사진 포함)와 개요 안내 아래(한 줄 링크)
  const ex = S.settings.try_example;
  const exIdx = ex ? S.options.findIndex((o) => o.item === ex.item && o.color === ex.color && o.size === ex.size) : -1;
  const showTry = exIdx >= 0 && !!ex.label;
  $('#try-line').hidden = !showTry;
  $('#try-link').hidden = !showTry;
  if (showTry) {
    document.querySelectorAll('.try-btn').forEach((b) => { b.textContent = ex.label; b.onclick = () => openRecordForm(exIdx, ex.type, ex.qty); });
    setThumb($('#try-thumb'), S.options[exIdx]);
  }
}

function renderAll() {
  renderHeader();
  renderOverview();
  renderRecords();
  showTab();
}

// ---------- 공통 조각 ----------
function seg(options, value, onChange, extraClass) {
  // 누른 단추가 스스로 선택 표시를 옮긴다. onChange가 다시 그리지 않아도(개요의 지표·모양) 표시가 맞는다
  const box = el('div', { class: 'seg' + (extraClass ? ' ' + extraClass : ''), role: 'group' });
  for (const [v, label] of options) {
    box.append(el('button', { type: 'button', 'aria-pressed': v === value ? 'true' : 'false', onclick: (ev) => {
      for (const b of box.children) b.setAttribute('aria-pressed', b === ev.currentTarget ? 'true' : 'false');
      onChange(v);
    } }, label));
  }
  return box;
}
/* 개요 막대 줄의 장수 풀이 말풍선. 판매 흐름 그래프와 같은 검은 말풍선(제목 한 줄 + 색·장수·이름 줄)이다.
   마우스는 줄에 올리면 뜨고 벗어나면 닫힌다. 휴대폰은 줄을 누르면 뜨고, 같은 줄이나 다른 곳을 누르거나 화면을 밀면 닫힌다.
   키보드는 줄에 초점을 두고 Enter·스페이스. parts: [[색 클래스, 장수, 이름] | null] */
let rowTip = null, rowTipOwner = null, rowTipY = 0, lastPointer = 'mouse';
function tipRow(row, title, parts, label) {
  row.classList.add('has-tip');
  row.tabIndex = 0;
  row.setAttribute('role', 'button');
  row.setAttribute('aria-label', label);
  row._tip = () => [el('div', { class: 't' }, title),
    ...parts.filter(Boolean).map(([cls, q, name]) => el('div', { class: 'row' }, el('i', { class: cls || 'none' }), el('b', null, `${fmtInt(q)}장`), el('span', null, name)))];
  row.addEventListener('pointerenter', (ev) => { if (ev.pointerType === 'mouse') showRowTip(row, ev.clientX, ev.clientY); });
  row.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse') showRowTip(row, ev.clientX, ev.clientY); });
  row.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') hideRowTip(); });
  row.addEventListener('click', (ev) => {
    if (lastPointer === 'mouse') return; // 마우스는 올린 것으로 이미 보인다
    if (rowTipOwner === row) hideRowTip(); else showRowTip(row, ev.clientX, null);
  });
  row.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    ev.preventDefault();
    const r = row.getBoundingClientRect();
    if (rowTipOwner === row) hideRowTip(); else showRowTip(row, r.left + r.width / 2, null);
  });
  row.addEventListener('blur', () => { if (rowTipOwner === row) hideRowTip(); });
  return row;
}
/* y가 있으면 마우스 옆, 없으면(누름·키보드) 그 줄 막대 바로 아래(자리가 없으면 위) */
function showRowTip(row, cx, cy) {
  if (!rowTip) { rowTip = el('div', { class: 'tip float', hidden: true }); document.body.append(rowTip); }
  if (rowTipOwner !== row) {
    if (rowTipOwner) rowTipOwner.classList.remove('tipped');
    rowTip.replaceChildren(...row._tip());
    rowTipOwner = row;
    rowTipY = window.scrollY;
    row.classList.add('tipped');
  }
  rowTip.hidden = false;
  const w = rowTip.offsetWidth, h = rowTip.offsetHeight, W = document.documentElement.clientWidth, H = window.innerHeight;
  let left, top;
  if (cy != null) {
    left = cx + 14; top = cy + 16;
    if (left + w > W - 8) left = cx - w - 14;
    if (top + h > H - 8) top = cy - h - 12;
  } else {
    const r = (row.querySelector('.bar2') || row).getBoundingClientRect();
    left = cx - w / 2; top = r.bottom + 8;
    if (top + h > H - 8) top = r.top - h - 8;
  }
  rowTip.style.left = Math.round(Math.min(Math.max(8, left), W - w - 8)) + 'px';
  rowTip.style.top = Math.round(Math.max(8, top)) + 'px';
}
function hideRowTip() {
  if (rowTip) rowTip.hidden = true;
  if (rowTipOwner) rowTipOwner.classList.remove('tipped');
  rowTipOwner = null;
}
document.addEventListener('pointerdown', (ev) => {
  lastPointer = ev.pointerType || 'mouse';
  if (rowTipOwner && !rowTipOwner.contains(ev.target)) hideRowTip();
}, true);
// 화면을 실제로 밀면(4px 넘게) 닫는다. 그래프 가로 밀기처럼 그 줄과 상관없는 칸의 밀기는 무시한다
window.addEventListener('scroll', (ev) => {
  if (!rowTipOwner) return;
  if (ev.target === document ? Math.abs(window.scrollY - rowTipY) > 4 : (ev.target.contains && ev.target.contains(rowTipOwner))) hideRowTip();
}, { capture: true, passive: true });

function kv(label, value, cls) {
  return el('div', null, el('dt', null, label), el('dd', { class: cls }, value));
}
function alertBadge(o) {
  if (!o.alert) return '';
  return el('span', { class: 'badge' + (o.alert_kind === 'reorder' ? ' reorder' : '') }, o.alert);
}
function diffText(o) {
  return o.diff == null ? '–' : (o.diff > 0 ? '+' : '') + o.diff;
}
/* 상품 사진 칸. o.image가 없거나 못 읽으면 빈 회색 칸으로 남는다 */
function thumb(o, cls) {
  const box = el('span', { class: 'thumb' + (cls ? ' ' + cls : '') });
  if (o && o.image) {
    const im = el('img', { src: o.image, alt: '', loading: 'lazy' });
    im.addEventListener('error', () => { im.remove(); box.classList.add('missing'); });
    box.append(im);
  } else box.classList.add('missing');
  return box;
}
function setThumb(box, o) {
  box.replaceChildren();
  box.classList.toggle('missing', !(o && o.image));
  if (o && o.image) {
    const im = el('img', { src: o.image, alt: '', loading: 'lazy' });
    im.addEventListener('error', () => { im.remove(); box.classList.add('missing'); });
    box.append(im);
  }
}
function statusPill(o) {
  const st = STATUS[o.status] || STATUS.ok;
  return el('span', { class: 'pill ' + o.status, title: st.hint }, st.label);
}
/* 표 만들기. 칸은 문자열·노드이거나 [값, 클래스] */
function table(head, rows, rowAttrs) {
  const cell = (tag, c) => (Array.isArray(c) ? el(tag, { class: c[1] }, c[0]) : el(tag, null, c));
  return el('table', null,
    el('thead', null, el('tr', null, ...head.map((h) => cell('th', h)))),
    el('tbody', null, ...rows.map((r, i) => el('tr', rowAttrs ? rowAttrs(i) : null, ...r.map((c) => cell('td', c))))));
}

// ---------- 그래프: 선 ----------
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (currentTab() === 'stock') renderStock(); if (currentTab() === 'overview') { drawOverviewChart(); drawItemChart(); } }, 150);
});
// 그래프는 그릇의 폭이 바뀔 때마다 다시 그린다 (숨겨졌다 보일 때, 창 크기가 바뀔 때)
let chartWidth = 0;
if (window.ResizeObserver) {
  new ResizeObserver((entries) => {
    const w = Math.round(entries[0].contentRect.width);
    if (w > 0 && w !== chartWidth) { chartWidth = w; if (S && currentTab() === 'overview') { drawOverviewChart(); drawItemChart(); } }
  }).observe(document.getElementById('big-chart'));
}

/* 눈금: 1·2·5 단위로 5칸 안에 들어오게 */
function niceScale(maxV, minStep = 1) {
  if (maxV <= 0) return { top: minStep, step: minStep };
  const pow = Math.pow(10, Math.floor(Math.log10(maxV)));
  for (const m of [1, 2, 5, 10, 20, 50]) {
    const step = Math.max(minStep, m * pow / 10);
    if (maxV / step <= 5) return { top: Math.ceil(maxV / step) * step, step };
  }
  return { top: maxV, step: maxV };
}
function makeTip(wrap) {
  let tip = wrap.querySelector('.tip');
  if (!tip) { tip = el('div', { class: 'tip', hidden: true }); wrap.append(tip); }
  return tip;
}
function placeTip(tip, wrap, px, py) {
  tip.hidden = false;
  const w = tip.offsetWidth, W = wrap.clientWidth;
  let left = px + 12;
  if (left + w > W - 4) left = px - w - 12;
  if (left < 4) left = 4;
  tip.style.left = left + 'px';
  tip.style.top = Math.max(4, py - 10) + 'px';
}

/* 그래프 틀: 세로축 눈금, x축 글자, 점 크기, 가로 밀기, 말풍선. 선과 점은 돌려준 g에 그리고 mount()로 붙인다.
   n: 말풍선이 잡는 칸 수, extra: 그 뒤로 더 그릴 칸(추세 점선), top/step: 세로축 끝과 눈금 간격, right: 오른쪽 여백.
   minStep(px)을 주면 점 사이가 그보다 좁아지지 않게 그래프를 넓히고 가로로 밀어 보게 한다(세로축 글자는 왼쪽에 고정, 처음에는 가장 최근 쪽).
   labelAt(i)를 주면 그 칸에만 x축 글자를 단다(42px보다 가까우면 건너뜀).
   마우스는 올리면 값이 뜨고 벗어나면 닫힌다. 휴대폰은 누르면 뜨고 그래프 밖을 누르거나 밀면 닫힌다 */
function chartFrame(wrap, { n, extra = 0, labels, labelAt = null, top, step, fmt = fmtInt, minStep = 0, height = 250, right = 16 }) {
  const tip = makeTip(wrap);
  tip.hidden = true;
  const N = n + extra;
  const oldScroll = wrap.querySelector('.chart-scroll');
  const keep = oldScroll && wrap.dataset.points === String(N) && oldScroll.scrollLeft + oldScroll.clientWidth < oldScroll.scrollWidth - 2
    ? oldScroll.scrollLeft : null; // 같은 칸 수로 다시 그릴 때(지표·묶음만 바꿀 때)는 보던 자리를 지킨다
  wrap.querySelectorAll(':scope > svg, :scope > .empty, :scope > .chart-scroll-box').forEach((nd) => nd.remove());
  wrap.dataset.points = String(N);
  const avail = Math.max(260, wrap.clientWidth);
  const m = { top: 14, right, bottom: 28, left: Math.max(28, 8 + Math.max(fmt(0).length, fmt(top).length) * 7) };
  const ph = height - m.top - m.bottom;
  const yOf = (v) => m.top + ph - (v / top) * ph;
  const scroll = minStep > 0 && N > 1 && (avail - m.left - m.right) / (N - 1) < minStep;
  const width = scroll ? Math.ceil(m.left + m.right + (N - 1) * minStep) : avail;
  const pw = width - m.left - m.right;
  const x = (i) => m.left + (N === 1 ? pw / 2 : (i * pw) / (N - 1));
  const gap = N > 1 ? pw / (N - 1) : pw;
  const dotR = gap < 4 ? 1.2 : gap < 7 ? 1.6 : gap < 14 ? 2.4 : 3.2;
  const g = svg('svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'chart' + (scroll ? ' wide' : ''), role: 'img' });
  const ticks = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
  for (const v of ticks) {
    g.append(svg('line', { x1: m.left, x2: width - m.right, y1: yOf(v), y2: yOf(v), class: v === 0 ? 'axis' : 'grid' }));
    g.append(svg('text', { x: m.left - 6, y: yOf(v), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, fmt(v)));
  }
  if (labelAt) {
    let lastX = -Infinity;
    labels.forEach((lb, i) => {
      if (!labelAt(i) || x(i) - lastX < 42) return;
      lastX = x(i);
      g.append(svg('line', { x1: x(i), x2: x(i), y1: m.top + ph, y2: m.top + ph + 4, class: 'axis' }));
      g.append(svg('text', { x: x(i), y: height - 8, 'text-anchor': i === 0 ? 'start' : 'middle' }, lb));
    });
  } else {
    const every = Math.max(1, Math.ceil((N * 42) / pw));
    labels.forEach((lb, i) => {
      if (i % every === 0) g.append(svg('text', { x: x(i), y: height - 8, 'text-anchor': i === 0 ? 'start' : 'middle' }, lb));
    });
  }
  /* point(i) → { title, rows: [[색(#…) 또는 클래스, 값 글자, 이름]], marks: [{y, color}] } */
  const mount = (point) => {
    const cross = svg('line', { x1: 0, x2: 0, y1: m.top, y2: m.top + ph, class: 'crosshair', visibility: 'hidden' });
    const marks = svg('g', { class: 'marks', visibility: 'hidden' });
    const hit = svg('rect', { x: m.left - 10, y: m.top, width: x(n - 1) - m.left + 20, height: ph, class: 'hit' });
    g.append(cross, marks, hit);
    const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); marks.setAttribute('visibility', 'hidden'); };
    const move = (ev) => {
      const r = g.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * width;
      const i = Math.min(n - 1, Math.max(0, Math.round(((px - m.left) / pw) * (N - 1))));
      const p = point(i);
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      marks.replaceChildren(...p.marks.map((mk) => svg('circle', { cx: x(i), cy: mk.y, r: dotR + 2, fill: mk.color, class: 'mark' })));
      marks.setAttribute('visibility', 'visible');
      tip.replaceChildren(el('div', { class: 't' }, p.title),
        ...p.rows.map(([c, v, name]) => el('div', { class: 'row' }, c && c[0] === '#' ? el('i', { style: `background:${c}` }) : el('i', { class: c || 'none' }), el('b', null, v), el('span', null, name))));
      placeTip(tip, wrap, r.left - wr.left + (x(i) / width) * r.width, ev.clientY - wr.top);
    };
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerdown', move);
    hit.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') hide(); });
    wrap._hideTip = hide;
    if (!scroll) { wrap.prepend(g); return; }
    // 넓은 그래프: 가로로 미는 칸 + 왼쪽에 고정한 세로축 글자
    const box = el('div', { class: 'chart-scroll-box' });
    const sc = el('div', { class: 'chart-scroll' }, g);
    const axis = svg('svg', { width: m.left, height, viewBox: `0 0 ${m.left} ${height}`, class: 'chart' });
    for (const v of ticks) axis.append(svg('text', { x: m.left - 6, y: yOf(v), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, fmt(v)));
    box.append(sc, el('div', { class: 'chart-yaxis', style: `width:${m.left + 8}px` }, axis));
    sc.addEventListener('scroll', hide, { passive: true });
    wrap.prepend(box);
    sc.scrollLeft = keep != null ? keep : sc.scrollWidth;
  };
  return { g, x, yOf, gap, dotR, mount };
}
const linePath = (pts) => pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
/* 칸마다 점을 찍고 선으로 잇는다. 마지막 점은 크게 */
function dottedLine(f, g, values, color) {
  const pts = values.map((v, i) => [f.x(i), f.yOf(v)]);
  g.append(svg('path', { d: linePath(pts), fill: 'none', stroke: color, 'stroke-width': 1.6, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  const dots = svg('g', { fill: color, class: 'dots' });
  pts.forEach(([px, py], i) => { if (i < pts.length - 1) dots.append(svg('circle', { cx: px.toFixed(1), cy: py.toFixed(1), r: f.dotR })); });
  g.append(dots);
  const [lx, ly] = pts[pts.length - 1];
  g.append(svg('circle', { cx: lx, cy: ly, r: 6, class: 'halo' }));
  g.append(svg('circle', { cx: lx, cy: ly, r: 4, fill: color }));
  return [lx, ly];
}

/* 선 그래프. series: [{name, color, values}] , labels: x축 글자, fmt: 값 표시, tipTitle: 말풍선 제목 (틀은 chartFrame) */
function drawLineChart(wrap, { labels, series, fmt = fmtInt, tipTitle = (i) => labels[i], height = 250, minStep = 0, labelAt = null }) {
  const n = labels.length;
  if (!n || !series.length) {
    wrap.querySelectorAll(':scope > svg, :scope > .empty, :scope > .chart-scroll-box').forEach((nd) => nd.remove());
    wrap.prepend(el('p', { class: 'empty' }, '그릴 기록이 없습니다.'));
    return;
  }
  const maxV = Math.max(1, ...series.flatMap((s) => s.values));
  const { top, step } = niceScale(maxV, maxV >= 10000 ? 10000 : 1);
  // 선 끝에 이름을 붙일 자리. 겹치면 붙이지 않고 범례에 맡긴다
  const ph = height - 14 - 28;
  const lastYs = series.map((s) => ph - (s.values[n - 1] / top) * ph).sort((a, b) => a - b);
  let endLabels = series.length <= 4 && wrap.clientWidth >= 320;
  for (let i = 1; i < lastYs.length && endLabels; i++) if (lastYs[i] - lastYs[i - 1] < 14) endLabels = false;
  const right = endLabels ? Math.min(90, Math.max(...series.map((s) => s.name.length)) * 11 + 16) : 16;
  const f = chartFrame(wrap, { n, labels, labelAt, top, step, fmt, minStep, height, right });
  series.forEach((s) => {
    const [lx, ly] = dottedLine(f, f.g, s.values, s.color);
    if (endLabels) f.g.append(svg('text', { x: lx + 9, y: ly, class: 'end-label', 'dominant-baseline': 'middle' }, s.name));
  });
  // 가장 가까운 칸의 세로줄과 점을 키워 보여 주고, 모든 선의 값을 말풍선에 쓴다
  f.mount((i) => {
    const sorted = series.map((s) => ({ s, v: s.values[i] })).sort((a, b) => b.v - a.v);
    return { title: tipTitle(i), rows: sorted.map(({ s, v }) => [s.color, fmt(v), s.name]), marks: series.map((s) => ({ y: f.yOf(s.values[i]), color: s.color })) };
  });
}
// 휴대폰에서 누른 말풍선은 그래프 밖을 누르면 닫는다
document.addEventListener('pointerdown', (ev) => {
  document.querySelectorAll('.chart-wrap').forEach((w) => { if (w._hideTip && !w.contains(ev.target)) w._hideTip(); });
}, true);

/* 작은 선 그래프 (상세 시트) */
function drawSpark(wrap, values, labels) {
  wrap.replaceChildren();
  const width = Math.max(200, wrap.clientWidth - 16), height = 72, m = { top: 10, right: 30, bottom: 16, left: 6 };
  const n = values.length, maxV = Math.max(1, ...values);
  const pw = width - m.left - m.right, ph = height - m.top - m.bottom;
  const x = (i) => m.left + (n === 1 ? pw / 2 : (i * pw) / (n - 1)), y = (v) => m.top + ph - (v / maxV) * ph;
  const g = svg('svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'chart' });
  g.append(svg('line', { x1: m.left, x2: width - m.right, y1: y(0), y2: y(0), class: 'axis' }));
  const pts = values.map((v, i) => [x(i), y(v)]);
  g.append(svg('path', { d: pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ') + ` L${x(n - 1).toFixed(1)} ${y(0)} L${x(0).toFixed(1)} ${y(0)} Z`, fill: PALETTE[0], opacity: 0.1 }));
  g.append(svg('path', { d: pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' '), fill: 'none', stroke: PALETTE[0], 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  const [lx, ly] = pts[n - 1];
  g.append(svg('circle', { cx: lx, cy: ly, r: 3.5, fill: PALETTE[0] }));
  g.append(svg('text', { x: lx + 6, y: ly, class: 'end-label', 'dominant-baseline': 'middle' }, fmtInt(values[n - 1])));
  g.append(svg('text', { x: x(0), y: height - 3 }, labels[0]));
  g.append(svg('text', { x: x(n - 1), y: height - 3, 'text-anchor': 'end' }, labels[n - 1]));
  wrap.append(g);
}

// ---------- 개요 ----------
function renderOverview() {
  const c = S.computed, sm = c.summary;
  const notice = $('#notice');
  if (S.settings.notice) { notice.replaceChildren('⚠️ ', S.settings.notice); notice.hidden = false; } else notice.hidden = true;

  // 숫자 카드 넷. 누르면 재고 탭의 해당 보기로 간다
  const tile = (label, value, foot, view, cls) => el('button', { type: 'button', class: 'tile' + (cls ? ' ' + cls : ''), onclick: () => gotoStockView(view) },
    el('div', { class: 'label' }, label), el('div', { class: 'value' }, value), el('div', { class: 'foot' }, foot));
  $('#tiles').replaceChildren(
    tile('매출', el('span', null, fmtManWon(sm.revenue), el('small', null, '원')), `${fmtWon(sm.revenue)} · 자사몰 판매 기준(표시 판매가), 지인 판매 제외 · ${c.start_date || '?'} ~ ${c.end_date || '?'}`, 'grouped'),
    tile('마진', el('span', null, fmtManWon(sm.margin), el('small', null, '원')), `${fmtWon(sm.margin)} · 원가율 ${sm.revenue ? fmtPct((sm.revenue - sm.margin) / sm.revenue) : '–'} · 매출과 같은 기준·기간`, 'grouped'),
    tile('소진율', fmtPct(sm.sold_ratio), `총 생산 ${fmtInt(sm.made)}장 중 판매 ${fmtInt(sm.sold)}장 · 재고 ${fmtInt(sm.left)}장`, 'grouped'),
    tile('리오더 검토 SKU', el('span', null, fmtInt(sm.reorder_alerts), el('small', null, '개')),
      sm.check_alerts ? `재고 불일치 ${sm.check_alerts}개 더 있음` : '리오더 기간 안에 소진 예상', 'reorder', sm.reorder_alerts ? 'alert' : ''),
  );

  // 큰 그래프 손잡이 셋: 지표 / 모양 / 묶음
  const ov = UI.overview;
  const hasCats = c.categories.length > 0;
  const groupSel = el('select', { class: 'sel', 'aria-label': '묶음', onchange: (ev) => { ov.group = ev.target.value; saveUI(); drawOverviewChart(); } },
    el('option', { value: '' }, hasCats ? '카테고리별' : '품목별'),
    hasCats ? el('optgroup', { label: '카테고리 하나 → 품목별' }, ...c.categories.map((ct) => el('option', { value: 'cat:' + ct.category, selected: ov.group === 'cat:' + ct.category ? true : null }, ct.category))) : null,
    el('optgroup', { label: '품목 하나 → 컬러·사이즈별' }, ...c.items.map((it) => el('option', { value: 'item:' + it.item, selected: ov.group === 'item:' + it.item ? true : null }, it.item))));
  const wk = c.weekly.weeks;
  $('#chart-period').textContent = wk.length ? `그래프 기간 ${wk[0].start} ~ ${Ledger.fmtDate(Ledger.parseDate(wk[wk.length - 1].start) + 6 * 86400000)} · 자사몰 판매 기준, 지인 판매 제외` : '';
  $('#chart-controls').replaceChildren(
    seg([['sales', '판매 수량'], ['revenue', '매출'], ['margin', '마진']], ov.metric, (v) => { ov.metric = v; saveUI(); drawOverviewChart(); }),
    seg([['daily', '일별'], ['weekly', '주별'], ['cumulative', '누적']], ov.shape, (v) => { ov.shape = v; saveUI(); drawOverviewChart(); }),
    groupSel,
  );

  // 소진율 카드: 소진율 높은 순. 범례(판매 / 씨딩·불량 / 재고), 이름 왼쪽 + 큰 숫자 오른쪽, 막대 하나, 아래 한 줄
  // 장수 풀이(총 생산 N장 중 판매 N장 · 재고 N장)는 평소 숨기고 줄에 마우스를 올리거나 누르면 말풍선으로 보인다
  const burnRow = (it, name) => {
    const made = Math.max(1, it.made);
    return tipRow(el('div', { class: 'brow2' },
      el('div', { class: 'top' }, el('span', { class: 'name' }, name), el('b', { class: 'big' }, fmtPct(it.sold_ratio))),
      el('div', { class: 'bar2' },
        el('i', { class: 'c-sold', style: `width:${(Math.max(0, it.sold) / made) * 100}%` }),
        it.out_other ? el('i', { class: 'c-other', style: `width:${(it.out_other / made) * 100}%` }) : null)),
    `${name} · 총 생산 ${fmtInt(it.made)}장`,
    [['c-sold', it.sold, '판매'], it.out_other ? ['c-other', it.out_other, '씨딩·불량'] : null, ['c-left', it.left, '재고']],
    `${name} 소진율 ${fmtPct(it.sold_ratio)}: 총 생산 ${fmtInt(it.made)}장 중 판매 ${fmtInt(it.sold)}장 · 재고 ${fmtInt(it.left)}장${it.out_other ? ` · 씨딩·불량 ${fmtInt(it.out_other)}장` : ''}`);
  };
  const bySold = (list) => list.slice().sort((a, b) => (b.sold_ratio ?? -1) - (a.sold_ratio ?? -1));
  $('#burn-legend').replaceChildren(
    el('span', null, el('i', { class: 'box c-sold' }), '판매'),
    el('span', null, el('i', { class: 'box c-other' }), '씨딩·불량'),
    el('span', null, el('i', { class: 'box c-left' }), '재고'));
  $('#burn').replaceChildren(...(c.items.length
    ? (hasCats
      ? [...bySold(c.categories).map((ct) => burnRow(ct, ct.category)),
        el('details', { class: 'subrows' }, el('summary', null, `품목별로 보기 (${c.items.length}개)`), el('div', { class: 'rows' }, ...bySold(c.items).map((it) => burnRow(it, it.item))))]
      : bySold(c.items).map((it) => burnRow(it, it.item)))
    : [el('p', { class: 'empty' }, 'SKU 목록이 비어 있습니다.')]));

  renderItemFlow();
}

/* 판매 흐름의 칸. 일별·누적은 하루(Ledger.daily, 같은 데이터면 한 번만 센다), 주별은 한 주(computed.weekly).
   opt(i, 지표)는 SKU i(옵션 순서)의 칸별 값 */
let flowCache = null;
function flowData() {
  const ov = UI.overview;
  if (ov.shape === 'weekly') {
    const weeks = S.computed.weekly.weeks;
    return { daily: false, labels: weeks.map((w) => w.label), dates: weeks.map((w) => w.start), opt: (i, f) => weeks.map((w) => w.options[i][f]) };
  }
  if (!flowCache || flowCache.s !== S) flowCache = { s: S, d: Ledger.daily(S.settings, S.options, S.records) };
  const d = flowCache.d;
  return { daily: true, labels: d.days.map((x) => x.label), dates: d.days.map((x) => x.date), dows: d.days.map((x) => x.dow), opt: (i, f) => d.options[i][f] };
}
function overviewSeries(fd) {
  const c = S.computed, ov = UI.overview, metric = ov.metric;
  const sumOf = (pred) => {
    const acc = fd.labels.map(() => 0);
    c.options.forEach((o, i) => { if (pred(o)) fd.opt(i, metric).forEach((v, k) => { acc[k] += v; }); });
    return acc;
  };
  let series;
  const g = ov.group || '';
  const itemName = g.startsWith('item:') ? g.slice(5) : '';
  const catName = g.startsWith('cat:') ? g.slice(4) : '';
  if (itemName && c.items.some((it) => it.item === itemName)) {
    series = c.options.map((o, idx) => ({ o, idx })).filter(({ o }) => o.item === itemName)
      .map(({ o, idx }, si) => ({ name: `${o.color} ${o.size}`, color: PALETTE[si % PALETTE.length], values: fd.opt(idx, metric).slice() }));
  } else if (catName && c.categories.some((ct) => ct.category === catName)) {
    const names = c.categories.find((ct) => ct.category === catName).items;
    series = names.map((n, si) => ({ name: n, color: PALETTE[si % PALETTE.length], values: sumOf((o) => o.item === n) }));
  } else if (c.categories.length) {
    series = c.categories.map((ct, si) => ({ name: ct.category, color: PALETTE[si % PALETTE.length], values: sumOf((o) => o.category === ct.category) }));
  } else {
    series = c.items.map((it, si) => ({ name: it.item, color: PALETTE[si % PALETTE.length], values: sumOf((o) => o.item === it.item) }));
  }
  if (ov.shape === 'cumulative') series.forEach((s) => { let acc = 0; s.values = s.values.map((v) => (acc += v)); });
  return series;
}
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
function drawOverviewChart() {
  if (!S) return;
  const ov = UI.overview, fd = flowData();
  const series = overviewSeries(fd);
  const unit = ov.metric === 'sales' ? '장' : '원';
  const metricLabel = { sales: '판매 수량', revenue: '매출', margin: '마진' }[ov.metric];
  const when = (i) => (fd.daily ? `${fd.dates[i]} (${DOW[fd.dows[i]]})` : `${fd.dates[i]} 주`);
  drawLineChart($('#big-chart'), {
    labels: fd.labels, series, fmt: ov.metric === 'sales' ? fmtInt : fmtMan,
    // 일별·누적: 점 사이 10px 아래로는 줄이지 않고 가로로 민다. 날짜 글자는 월요일에만
    minStep: fd.daily ? 10 : 0,
    labelAt: fd.daily ? (i) => fd.dows[i] === 1 : null,
    tipTitle: (i) => `${when(i)}${ov.shape === 'cumulative' ? '까지 누적' : ''} · ${metricLabel}(${unit})`,
  });
  $('#big-legend').replaceChildren(...series.map((s) => el('span', null, el('i', { style: `background:${s.color}` }), s.name)));
  $('#big-table').replaceChildren(table(
    [[fd.daily ? '날짜' : '주 시작(월)', 'l'], ...series.map((s) => s.name)],
    fd.dates.map((d, i) => [[fd.daily ? when(i) : d, 'l'], ...series.map((s) => fmtInt(s.values[i]))]),
  ));
}

// ---------- 개요: 초도·리오더와 판매 추이 ----------
/* 한 품목(컬러·사이즈 합계)을 고른다. 목록은 총 생산 대비 판매가 높은 순(천장에 가까운 순), 같으면 총 생산이 많은 순.
   누적: 계단(누적 입고: 초도, 리오더 1, 2…)과 점선(누적 판매). 둘 사이는 남은 재고와 씨딩·불량처럼 팔지 않고 나간 수량이고,
   씨딩·불량은 그래프에 그리지 않고 점을 누르면 말풍선에만 보인다(11판). 재고: 남은 재고(팔리면 내려가고 입고된 날 올라감).
   추세 점선은 최근 4주 주평균 판매(소진 예상과 같은 값)로 그린다 */
const SOLD_COLOR = '#2a78d6', FIRST_COLOR = '#141413';
const STEP_COLORS = ['#eb6834', '#1baf7a', '#6250d6', '#eda100', '#008300', '#e34948'];
const stepColor = (st) => (st.kind === '초도' ? FIRST_COLOR : STEP_COLORS[(st.n - 1) % STEP_COLORS.length]);
const stepName = (st) => (st.kind === '초도' ? '초도' : `리오더 ${st.n}`);
function itemRanking() {
  return S.computed.items.filter((it) => it.made > 0).map((it) => ({ it, r: it.sold / it.made }))
    .sort((a, b) => b.r - a.r || b.it.made - a.it.made);
}
let itemFlowCache = null;
function currentItemFlow() {
  const ov = UI.overview, ranked = itemRanking();
  if (!ranked.length) return null;
  const pick = ranked.find((x) => x.it.item === ov.flowItem) || ranked[0];
  const key = pick.it.item;
  if (!itemFlowCache || itemFlowCache.s !== S || itemFlowCache.item !== key) {
    itemFlowCache = { s: S, item: key, f: Ledger.itemFlow(S.settings, S.options, S.records, key) };
  }
  const rate4 = S.computed.options.filter((o) => o.item === key).reduce((a, o) => a + o.rate4, 0);
  return { ranked, it: pick.it, f: itemFlowCache.f, rate4 };
}
function renderItemFlow() {
  const ov = UI.overview, cur = currentItemFlow();
  if (!cur) {
    $('#item-controls').replaceChildren();
    $('#item-chart').replaceChildren(el('p', { class: 'empty' }, '초도 기록이 있는 품목이 없습니다.'));
    ['#item-legend', '#item-trend', '#item-note'].forEach((q) => $(q).replaceChildren());
    return;
  }
  const sel = el('select', { class: 'sel item-sel', 'aria-label': '품목', onchange: (ev) => { ov.flowItem = ev.target.value; saveUI(); drawItemChart(); } },
    ...cur.ranked.map(({ it, r }) => el('option', { value: it.item, selected: it.item === cur.it.item ? true : null }, `${it.item} · ${fmtPct(r)}`)));
  $('#item-controls').replaceChildren(sel,
    seg([['cum', '누적'], ['stock', '재고']], ov.itemShape === 'stock' ? 'stock' : 'cum', (v) => { ov.itemShape = v; saveUI(); drawItemChart(); }));
  drawItemChart();
}
function drawItemChart() {
  if (!S || !$('#item-chart')) return;
  const cur = currentItemFlow();
  if (!cur) return;
  const { it, f, rate4 } = cur;
  const wrap = $('#item-chart');
  const n = f.days.length;
  if (!n) { wrap.replaceChildren(el('p', { class: 'empty' }, '그릴 기록이 없습니다.')); return; }
  const stockShape = UI.overview.itemShape === 'stock';
  const left = f.stock[n - 1], cum = f.cum[n - 1];
  // 추세: 최근 4주 주평균 판매로 재고가 0이 되는 날. 그래프에는 리오더 기간(3주)까지만 늘려 그린다.
  // 점선이 그 안에서 천장에 닿으면 '리오더 검토'(재고 ≤ 주평균 판매 × 리오더 기간)와 같은 뜻이다
  const perDay = rate4 / 7;
  const toZero = rate4 > 0 && left > 0 ? left / perDay : null;
  const cap = Math.round((S.computed.reorder_weeks || 3) * 7);
  const extra = toZero != null ? Math.min(Math.ceil(toZero), cap) : 0;
  const endMs = Ledger.parseDate(f.days[n - 1].date);
  const dayAt = (i) => (i < n ? f.days[i] : (() => { const d = new Date(endMs + (i - n + 1) * 86400000); return { date: Ledger.fmtDate(d.getTime()), label: (d.getUTCMonth() + 1) + '/' + d.getUTCDate(), dow: d.getUTCDay() }; })());
  const all = Array.from({ length: n + extra }, (_, i) => dayAt(i));
  const main = stockShape ? f.stock : f.cum;
  const maxV = Math.max(1, ...(stockShape ? f.stock : f.ceiling.concat(f.cum)));
  const top = maxV * 1.1;
  const step = niceScale(top).step;
  const fr = chartFrame(wrap, { n, extra, labels: all.map((d) => d.label), labelAt: (i) => all[i].dow === 1, top, step, fmt: fmtInt, minStep: 2.6, height: 260 });
  const { g, x, yOf } = fr;
  const xEnd = x(n - 1 + extra);
  if (!stockShape) {
    // 계단: 입고가 있던 날 그 장수만큼 올라가고 다음 입고까지 이어진다
    let level = 0;
    f.steps.forEach((st, k) => {
      const from = level; level += st.qty;
      const color = stepColor(st), x0 = x(st.i), x1 = k + 1 < f.steps.length ? x(f.steps[k + 1].i) : xEnd;
      if (from > 0 || st.i > 0) g.append(svg('line', { x1: x0, x2: x0, y1: yOf(from), y2: yOf(level), stroke: color, 'stroke-width': 2.4, class: 'dots' }));
      g.append(svg('line', { x1: x0, x2: x1, y1: yOf(level), y2: yOf(level), stroke: color, 'stroke-width': 2.4, 'stroke-linecap': 'round', class: 'dots' }));
    });
  } else {
    // 재고 모양: 입고가 있던 날(초도 포함)에 그 색의 가는 세로 점선
    f.steps.forEach((st) => { g.append(svg('line', { x1: x(st.i), x2: x(st.i), y1: yOf(0), y2: yOf(top) + 4, stroke: stepColor(st), 'stroke-width': 1.2, 'stroke-dasharray': '3 3', class: 'dots' })); });
  }
  if (extra > 0) {
    const endV = stockShape ? Math.max(0, left - perDay * extra) : cum + Math.min(left, perDay * extra);
    g.append(svg('line', { x1: x(n - 1), x2: x(n - 1 + extra), y1: yOf(main[n - 1]), y2: yOf(endV), stroke: SOLD_COLOR, 'stroke-width': 1.6, 'stroke-dasharray': '5 4', class: 'dots' }));
    g.append(svg('circle', { cx: x(n - 1 + extra), cy: yOf(endV), r: 3, fill: 'none', stroke: SOLD_COLOR, 'stroke-width': 1.4, class: 'dots' }));
  }
  dottedLine(fr, g, main, SOLD_COLOR);
  const stepsAt = {};
  f.steps.forEach((st) => { (stepsAt[st.i] = stepsAt[st.i] || []).push(st); });
  // 말풍선: 누적 입고 = 누적 판매 + 씨딩·불량(그날까지 팔지 않고 나간 수량, 0이면 줄 없음) + 남은 재고
  const tipColor = (st) => (!st ? '' : st.kind === '초도' ? 'first-key' : stepColor(st)); // 검은 초도 색은 검은 말풍선에서 안 보여 테두리를 단다
  fr.mount((i) => {
    const lastStep = f.steps.filter((st) => st.i <= i).pop();
    const out = f.ceiling[i] - f.stock[i] - f.cum[i];
    return {
      title: `${f.days[i].date} (${DOW[f.days[i].dow]})`,
      rows: [['', `${fmtInt(f.sold[i])}장`, '그날 판매'], [tipColor(lastStep), `${fmtInt(f.ceiling[i])}장`, '누적 입고'],
        [SOLD_COLOR, `${fmtInt(f.cum[i])}장`, '누적 판매'], out > 0 ? ['c-other', `${fmtInt(out)}장`, '씨딩·불량'] : null, ['c-left', `${fmtInt(f.stock[i])}장`, '남은 재고'],
        ...(stepsAt[i] || []).map((st) => [tipColor(st), `+${fmtInt(st.qty)}장`, `${stepName(st)} 입고`])].filter(Boolean),
      marks: [{ y: yOf(main[i]), color: SOLD_COLOR }],
    };
  });

  // 범례: 선, 초도(합), 리오더 1·2…(입고 장수)
  const firstQty = f.steps.filter((st) => st.kind === '초도').reduce((a, st) => a + st.qty, 0);
  const line = (color, label) => el('span', null, el('i', { style: `background:${color}` }), label);
  $('#item-legend').replaceChildren(...[
    line(SOLD_COLOR, stockShape ? '남은 재고' : '누적 판매'),
    line(FIRST_COLOR, `초도 ${fmtInt(firstQty)}장`),
    ...f.steps.filter((st) => st.kind !== '초도').map((st) => line(stepColor(st), `${stepName(st)} +${fmtInt(st.qty)}장`))]);
  const how = stockShape ? '남은 재고, 팔리면 내려가고 입고된 날 올라감' : '계단은 누적 입고, 선은 누적 판매, 둘 사이는 남은 재고와 씨딩·불량';
  $('#item-note').textContent = `${how} · 컬러·사이즈 합계 · ${f.days[0].date} ~ ${f.days[n - 1].date}`;
  // 추세 한 줄: 이 속도면 M월 D일쯤 재고 소진 / 최근 4주 판매 없음 / 재고 0장 · 품절. 리오더 검토 SKU가 있으면 그 표시를 붙인다
  let trend;
  if (left <= 0) trend = `재고 ${fmtInt(left)}장 · 품절`;
  else if (!(rate4 > 0)) trend = '최근 4주 판매 없음';
  else {
    const d = new Date(endMs + Math.round(toZero) * 86400000);
    const sameYear = d.getUTCFullYear() === new Date(endMs).getUTCFullYear();
    trend = `이 속도면 ${sameYear ? '' : d.getUTCFullYear() + '년 '}${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일쯤 재고 소진 · 주평균 판매 ${fmt1(rate4)}장(최근 4주)`;
  }
  $('#item-trend').replaceChildren(...[
    toZero != null ? el('i', { class: 'dash' }) : null, trend,
    it.reorder_alerts ? el('span', { class: 'badge reorder' }, `리오더 검토 SKU ${fmtInt(it.reorder_alerts)}개`) : null].filter(Boolean));
}

function gotoStockView(viewId) {
  applyView(viewId);
  if (location.hash === '#stock') showTab(); else location.hash = '#stock';
}

// ---------- 재고 ----------
const VIEWS = [
  { id: 'all', label: '전체', preset: () => ({ mode: 'auto', sort: { key: 'option', dir: 'asc' }, cols: SIMPLE_COLS.slice(), group: false, kinds: null }) },
  { id: 'reorder', label: '리오더 검토', preset: () => ({ mode: 'auto', sort: { key: 'weeks_left', dir: 'asc' }, cols: ['option', 'left', 'status', 'rate4', 'weeks_left', 'alert'], group: false, kinds: ['reorder'] }) },
  { id: 'check', label: '재고 불일치', preset: () => ({ mode: 'auto', sort: { key: 'diff', dir: 'asc' }, cols: ['option', 'left', 'counted', 'diff', 'alert'], group: false, kinds: ['negative', 'count'] }) },
  { id: 'grouped', label: '품목별', preset: () => ({ mode: 'auto', sort: { key: 'option', dir: 'asc' }, cols: SIMPLE_COLS.slice(), group: true, kinds: null }) },
];
// 컬러×사이즈는 보기(윗줄)가 아니라 모양(아랫줄)이다. 예전에 저장된 'matrix' 보기는 '전체'로 돌린다
function applyView(id) {
  const v = VIEWS.find((x) => x.id === id) || VIEWS[0];
  UI.stock = { ...UI.stock, ...v.preset(), view: v.id, filter: emptyFilter() };
  saveUI();
}
function columns() {
  const types = S.computed.types;
  const rank = { negative: 0, count: 1, reorder: 2, '': 3 };
  const srank = { soldout: 0, urgent: 1, thin: 2, ok: 3, stale: 4 };
  return [
    { key: 'option', label: 'SKU', left: true, sticky: true, always: true, val: (o) => o.idx, render: (o) => optionCell(o) },
    { key: 'left', label: '재고', val: (o) => o.left, render: (o) => fmtInt(o.left), cls: (o) => 'left-col' + (o.left < 0 ? ' neg' : '') },
    { key: 'status', label: '상태', left: true, val: (o) => srank[o.status], render: (o) => statusPill(o) },
    { key: 'alert', label: '알림', left: true, val: (o) => rank[o.alert_kind], render: (o) => alertBadge(o) },
    { key: 'rate4', label: '주평균 판매', val: (o) => o.rate4, render: (o) => fmt1(o.rate4) },
    { key: 'weeks_left', label: '소진 예상', val: (o) => o.weeks_left, render: (o) => weeksText(o.weeks_left) },
    { key: 'sold_ratio', label: '소진율', val: (o) => o.sold_ratio, render: (o) => soldText(o) },
    { key: 'counted', label: '실재고', val: (o) => o.counted, render: (o) => countInput(o) },
    { key: 'diff', label: '재고 차이', val: (o) => o.diff, render: (o) => diffText(o), cls: (o) => (o.diff ? 'neg' : 'dim') },
    { key: 'reorders', label: '리오더 입고 횟수', val: (o) => o.reorders, render: (o) => reorderText(o.reorders) },
    ...types.map((t) => ({ key: 't:' + t, label: t, val: (o) => o.totals[t] || 0, render: (o) => fmtInt(o.totals[t] || 0), cls: (o) => (o.totals[t] ? '' : 'dim') })),
    { key: 'revenue', label: '매출(원)', val: (o) => o.revenue, render: (o) => fmtInt(o.revenue) },
    { key: 'margin', label: '마진(원)', val: (o) => o.margin, render: (o) => fmtInt(o.margin) },
    { key: 'category', label: '카테고리', left: true, val: (o) => S.computed.categories.findIndex((ct) => ct.category === o.category), render: (o) => o.category || '–' },
    { key: 'released', label: '사이트 등록 월(이미지 기준)', left: true, val: (o) => o.released, render: (o) => o.released || '–' },
    { key: 'price', label: '판매가', val: (o) => o.price, render: (o) => fmtInt(o.price) },
    { key: 'cost', label: '원가', val: (o) => o.cost, render: (o) => fmtInt(o.cost) },
  ];
}
function optionCell(o) {
  return el('span', { class: 'opt-wrap' }, thumb(o, 'sm'), el('span', { class: 'opt-name' }, UI.stock.group ? `${o.color} · ${o.size}` : el('span', null, o.item, el('small', null, `${o.color} · ${o.size}`))));
}
/* 실재고 입력. 표·카드에서는 수량만 받고 조사일은 기록 날짜 기본값으로, 상세에서는 조사일도 함께 받는다 */
function countInput(o, dateInput) {
  return el('input', {
    type: 'number', min: 0, step: 1, inputmode: 'numeric', class: 'small', value: o.counted == null ? '' : o.counted,
    placeholder: '수량', 'aria-label': `${optLabel(o)} 실재고`,
    onclick: (ev) => ev.stopPropagation(), onchange: (ev) => saveCounted(o.idx, ev.target.value, dateInput ? dateInput.value : (o.counted_date || defaultFormDate(S.settings, S.computed))),
  });
}
function countDateInput(o) {
  return el('input', { type: 'date', value: o.counted_date || defaultFormDate(S.settings, S.computed), 'aria-label': `${optLabel(o)} 조사일`, onclick: (ev) => ev.stopPropagation() });
}
function allRows() { return S.computed.options.map((o, idx) => ({ ...o, idx })); }
function effectiveMode() {
  const m = UI.stock.mode;
  if (m === 'auto') return isWide() ? 'table' : 'cards';
  return m;
}
function filteredRows() {
  const st = UI.stock, f = st.filter;
  let rows = allRows();
  if (st.kinds) rows = rows.filter((o) => st.kinds.includes(o.alert_kind));
  if (f.categories.length) rows = rows.filter((o) => f.categories.includes(o.category));
  if (f.items.length) rows = rows.filter((o) => f.items.includes(o.item));
  if (f.colors.length) rows = rows.filter((o) => f.colors.includes(o.color));
  if (f.sizes.length) rows = rows.filter((o) => f.sizes.includes(o.size));
  if (f.alertOnly) rows = rows.filter((o) => o.alert);
  const q = (f.q || '').trim().toLowerCase();
  if (q) rows = rows.filter((o) => optLabel(o).toLowerCase().includes(q) || (o.alert || '').toLowerCase().includes(q) || (o.category || '').toLowerCase().includes(q));
  const col = columns().find((cl) => cl.key === st.sort.key) || columns()[0];
  const dir = st.sort.dir === 'desc' ? -1 : 1;
  rows.sort((a, b) => {
    const va = col.val(a), vb = col.val(b);
    if (va == null && vb == null) return a.idx - b.idx;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (va < vb) return -dir;
    if (va > vb) return dir;
    return a.idx - b.idx;
  });
  return rows;
}
function filterCount() {
  const f = UI.stock.filter;
  return f.categories.length + f.items.length + f.colors.length + f.sizes.length + (f.alertOnly ? 1 : 0) + (f.q.trim() ? 1 : 0);
}

let openPop = null;
function closePops() { document.querySelectorAll('.pop').forEach((p) => (p.hidden = true)); openPop = null; }
document.addEventListener('click', (ev) => { if (openPop && !openPop.contains(ev.target)) closePops(); });
function popButton(label, badge, buildPop) {
  const anchor = el('div', { class: 'pop-anchor' });
  const pop = el('div', { class: 'pop', hidden: true });
  const btn = el('button', { type: 'button', class: 'btn' + (badge ? ' on' : ''), onclick: (ev) => {
    ev.stopPropagation();
    const wasOpen = !pop.hidden;
    closePops();
    if (!wasOpen) { pop.replaceChildren(...buildPop(pop)); pop.hidden = false; openPop = anchor; }
  } }, label, badge ? el('span', { class: 'count' }, badge) : null);
  anchor.append(btn, pop);
  return anchor;
}

function renderStock() {
  if (!S) return;
  renderStockToolbar();
  renderStockBody();
}
function renderStockToolbar() {
  const st = UI.stock;
  const rows = filteredRows();
  const mode = effectiveMode();
  const uniq = (f) => [...new Set(allRows().map(f))];
  const chipRow = (vals, selected, onToggle) => el('div', { class: 'chips' }, ...vals.map((v) => el('button', { type: 'button', class: 'chip', 'aria-pressed': selected.includes(v) ? 'true' : 'false', onclick: () => onToggle(v) }, v)));
  const toggleIn = (arr, v) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const rerender = () => { saveUI(); renderStock(); };

  const filterPop = (pop) => {
    const f = st.filter;
    const rebuild = () => { saveUI(); renderStockBody(); pop.replaceChildren(...filterPop(pop)); refreshFilterBtn(); };
    return [
      el('h4', null, '검색'),
      el('input', { type: 'search', class: 'search', placeholder: '품목, 컬러, 사이즈, 카테고리, 알림', value: f.q, oninput: (ev) => { f.q = ev.target.value; saveUI(); renderStockBody(); refreshFilterBtn(); }, onclick: (ev) => ev.stopPropagation() }),
      ...(S.computed.categories.length ? [el('h4', null, '카테고리'), chipRow(S.computed.categories.map((ct) => ct.category), f.categories, (v) => { f.categories = toggleIn(f.categories, v); rebuild(); })] : []),
      el('h4', null, '품목'), chipRow(uniq((o) => o.item), f.items, (v) => { f.items = toggleIn(f.items, v); rebuild(); }),
      el('h4', null, '컬러'), chipRow(uniq((o) => o.color), f.colors, (v) => { f.colors = toggleIn(f.colors, v); rebuild(); }),
      el('h4', null, '사이즈'), chipRow(uniq((o) => o.size), f.sizes, (v) => { f.sizes = toggleIn(f.sizes, v); rebuild(); }),
      el('h4', null, '알림'),
      el('label', { class: 'ck' }, el('input', { type: 'checkbox', checked: f.alertOnly ? true : null, onchange: (ev) => { f.alertOnly = ev.target.checked; rebuild(); } }), '알림 있는 SKU만'),
      el('div', { class: 'foot' }, el('button', { type: 'button', class: 'btn ghost', onclick: () => { st.filter = emptyFilter(); rerender(); } }, '초기화'),
        el('button', { type: 'button', class: 'btn', onclick: () => closePops() }, '닫기')),
    ];
  };
  const colsPop = (pop) => {
    const cols = columns();
    const rebuild = () => { saveUI(); renderStockBody(); pop.replaceChildren(...colsPop(pop)); };
    return [
      el('div', { class: 'controls' },
        el('button', { type: 'button', class: 'btn' + (st.cols.length === SIMPLE_COLS.length && SIMPLE_COLS.every((k) => st.cols.includes(k)) ? ' on' : ''), onclick: () => { st.cols = SIMPLE_COLS.slice(); rebuild(); } }, '기본 열'),
        el('button', { type: 'button', class: 'btn' + (st.cols.length === cols.length ? ' on' : ''), onclick: () => { st.cols = cols.map((c) => c.key); rebuild(); } }, '전체 열')),
      el('h4', null, '열 선택'),
      el('div', { class: 'grid2' }, ...cols.filter((c) => !c.always).map((c) => el('label', { class: 'ck' },
        el('input', { type: 'checkbox', checked: st.cols.includes(c.key) ? true : null, onchange: (ev) => { st.cols = ev.target.checked ? [...st.cols, c.key] : st.cols.filter((k) => k !== c.key); rebuild(); } }), c.label))),
      el('div', { class: 'foot' }, el('span', { class: 'dim' }, `${st.cols.length}열`), el('button', { type: 'button', class: 'btn', onclick: () => closePops() }, '닫기')),
    ];
  };

  let filterAnchor = popButton('필터', filterCount() || null, filterPop);
  const refreshFilterBtn = () => {
    const btn = filterAnchor.querySelector('button.btn');
    btn.className = 'btn' + (filterCount() ? ' on' : '');
    btn.replaceChildren('필터', filterCount() ? el('span', { class: 'count' }, filterCount()) : null);
  };
  const viewSeg = seg(VIEWS.map((v) => [v.id, v.label]), st.view, (id) => { applyView(id); renderStock(); }, 'views scroll');
  const modeSeg = seg([['table', '표'], ['cards', '카드'], ['matrix', '컬러×사이즈']], mode, (m) => { st.mode = m; rerender(); });
  // '열 선택'은 표 모양에서만 뜻이 있다
  const left = el('div', { class: 'row' }, modeSeg, filterAnchor, mode === 'table' ? popButton('열 선택', null, colsPop) : null);
  const total = allRows().length;
  const summary = el('span', { class: 'summary' }, rows.length === total ? `SKU ${total}개` : `SKU ${total}개 중 ${rows.length}개`);
  $('#stock-toolbar').replaceChildren(el('div', { class: 'row' }, viewSeg), el('div', { class: 'row right' }, left, summary));
}
function renderStockBody() {
  const body = $('#stock-body');
  const rows = filteredRows();
  const mode = effectiveMode();
  const st = UI.stock;
  const summaryText = $('#stock-toolbar .summary');
  if (summaryText) summaryText.textContent = rows.length === allRows().length ? `SKU ${allRows().length}개` : `SKU ${allRows().length}개 중 ${rows.length}개`;
  if (!rows.length) {
    body.replaceChildren(el('div', { class: 'card' }, el('p', { class: 'empty' }, st.kinds ? '해당하는 SKU가 없습니다.' : '조건에 맞는 SKU가 없습니다.')));
    return;
  }
  if (mode === 'matrix') return body.replaceChildren(renderMatrix(rows));
  if (mode === 'cards') return body.replaceChildren(renderCards(rows));
  body.replaceChildren(renderTable(rows));
}
function groupsOf(rows) {
  const items = S.computed.items;
  const out = [];
  for (const it of items) {
    const mine = rows.filter((o) => o.item === it.item);
    if (mine.length) out.push({ item: it, rows: mine });
  }
  return out;
}
function groupSub(g) {
  const made = g.rows.reduce((a, o) => a + o.made, 0), sold = g.rows.reduce((a, o) => a + o.sold, 0);
  return `재고 ${fmtInt(g.rows.reduce((a, o) => a + o.left, 0))}장 · 소진율 ${made ? fmtPct(sold / made) : '–'} (${fmtInt(made)}장 중 ${fmtInt(sold)}장) · 매출 ${fmtWon(g.rows.reduce((a, o) => a + o.revenue, 0))}`;
}
function renderTable(rows) {
  const st = UI.stock;
  const cols = columns().filter((c) => c.always || st.cols.includes(c.key));
  const head = el('tr', null, ...cols.map((c) => {
    const sorted = st.sort.key === c.key;
    return el('th', { class: ['sortable', c.left ? 'l' : '', c.sticky ? 'sticky' : '', sorted ? 'sorted' : ''].join(' ').trim(),
      onclick: () => { st.sort = { key: c.key, dir: sorted && st.sort.dir === 'asc' ? 'desc' : 'asc' }; saveUI(); renderStock(); } },
      c.label, sorted ? el('span', { class: 'arrow' }, st.sort.dir === 'asc' ? '▲' : '▼') : null);
  }));
  const tr = (o) => el('tr', { class: 'row' + (o.alert ? ' has-alert' : ''), onclick: () => openDetail(o.idx) },
    ...cols.map((c) => el('td', { class: [c.left ? 'l' : '', c.sticky ? 'sticky' : '', c.cls ? c.cls(o) : ''].join(' ').trim() }, c.render(o))));
  const bodyRows = st.group
    ? groupsOf(rows).flatMap((g) => [el('tr', { class: 'group' }, el('td', { class: 'l sticky', colspan: cols.length }, g.item.item, el('span', { class: 'sub' }, groupSub(g)))), ...g.rows.map(tr)])
    : rows.map(tr);
  return el('div', { class: 'table-wrap' }, el('table', null, el('thead', null, head), el('tbody', null, ...bodyRows)));
}
function renderCards(rows) {
  const st = UI.stock;
  const card = (o) => el('div', { class: 'ocard' + (o.alert ? ' has-alert' : ''), role: 'button', tabindex: 0, onclick: () => openDetail(o.idx),
    onkeydown: (ev) => { if (ev.key === 'Enter') openDetail(o.idx); } },
    el('div', { class: 'head' }, thumb(o), el('div', { class: 'head-text' }, el('b', null, st.group ? `${o.color} · ${o.size}` : optLabel(o))), el('span', { class: 'big' + (o.left < 0 ? ' neg' : '') }, el('small', null, '재고'), fmtInt(o.left))),
    el('div', { class: 'pills' }, statusPill(o), o.alert ? alertBadge(o) : null),
    el('dl', { class: 'kv' }, kv('소진율', soldStack(o)), kv('주평균 판매', fmt1(o.rate4)), kv('소진 예상', weeksText(o.weeks_left)), kv('리오더 입고', reorderText(o.reorders))));
  const list = st.group
    ? groupsOf(rows).flatMap((g) => [el('div', { class: 'ghead' }, g.item.item, el('span', { class: 'sub' }, groupSub(g))), ...g.rows.map(card)])
    : rows.map(card);
  return el('div', { class: 'cards' }, ...list);
}
/* 컬러×사이즈. 칸 색은 재고 수량이 아니라 상태(소진 예상 기준)다. 칸 안에 재고를 크게, 소진 예상을 작게, 재고 차이는 점으로 */
function renderMatrix(rows) {
  const cards = groupsOf(rows).map((g) => {
    const sizes = [...new Set(g.rows.map((o) => o.size))];
    const colors = [...new Set(g.rows.map((o) => o.color))];
    const find = (c, s) => g.rows.find((o) => o.color === c && o.size === s);
    return el('div', { class: 'mcard' },
      el('div', { class: 'mhead' }, el('b', null, g.item.item), el('span', { class: 'sub' }, (g.rows[0].category ? g.rows[0].category + ' · ' : '') + groupSub(g))),
      el('table', { class: 'mtable' },
        el('thead', null, el('tr', null, el('th', { class: 'rowh' }, ''), ...sizes.map((s) => el('th', null, s)))),
        el('tbody', null, ...colors.map((c) => el('tr', null, el('th', { class: 'rowh' }, thumb(g.rows.find((o) => o.color === c), 'xs'), c), ...sizes.map((s) => {
          const o = find(c, s);
          if (!o) return el('td', null, el('span', { class: 'mcell empty' }, '·'));
          const st = STATUS[o.status] || STATUS.ok;
          const desc = `${optLabel(o)} · 재고 ${o.left}장 · 소진 예상 ${weeksText(o.weeks_left)} · ${st.label}${o.diff ? ' · 재고 차이 ' + diffText(o) : ''}${o.alert ? ' · ' + o.alert : ''}`;
          return el('td', null, el('button', { type: 'button', class: 'mcell ' + o.status + (o.diff ? ' dot' : ''), title: desc, 'aria-label': desc, onclick: () => openDetail(o.idx) },
            el('b', null, fmtInt(o.left)), el('small', null, o.status === 'soldout' ? '품절' : o.weeks_left == null ? '최근 판매 없음' : fmt1(o.weeks_left) + '주')));
        }))))));
  });
  const sw = (k) => el('span', null, el('i', { class: 'sw ' + k }), STATUS[k].label, STATUS[k].hint ? el('small', { class: 'dim' }, ` ${STATUS[k].hint}`) : null);
  const legend = el('div', { class: 'mlegend' }, sw('soldout'), sw('urgent'), sw('thin'), sw('ok'), sw('stale'),
    el('span', null, el('i', { class: 'dot' }), ' 재고 차이'), el('span', { class: 'dim' }, '칸: 재고 수량 · 소진 예상 / 누르면 상세'));
  return el('div', null, el('div', { class: 'matrix-grid' }, ...cards), legend);
}

// ---------- 상세 시트 ----------
function openDetail(idx) {
  const o = S.computed.options[idx];
  const c = S.computed;
  const sheet = $('#sheet'), back = $('#sheet-backdrop');
  const weeks = c.weekly.weeks;
  const hist = S.records.filter((r) => r.item === o.item && r.color === o.color && r.size === o.size);
  const signOf = Object.fromEntries(S.settings.types.map((t) => [t.name, t.sign]));
  const spark = el('div', { class: 'spark' });
  sheet.replaceChildren(
    el('div', { class: 'shead' },
      el('div', null, el('h3', null, optLabel(o)), el('p', { class: 'sub' }, `${o.category ? o.category + ' · ' : ''}${o.released ? '사이트 등록 월(이미지 기준) ' + o.released + ' · ' : ''}${o.reorder_mark ? '사이트 표기 ' + o.reorder_mark + ' · ' : ''}판매가 ${fmtWon(o.price)} · 원가 ${fmtWon(o.cost)} · 리오더 입고 ${reorderText(o.reorders)} · 매출 ${fmtWon(o.revenue)} · 마진 ${fmtWon(o.margin)}`)),
      el('button', { type: 'button', class: 'close', 'aria-label': '닫기', onclick: closeDetail }, '✕')),
    thumb(o, 'lg'),
    el('div', { class: 'pills', style: 'margin-top:10px' }, statusPill(o), o.alert ? alertBadge(o) : null),
    el('dl', { class: 'kv' }, kv('재고', fmtInt(o.left) + '장', o.left < 0 ? 'neg' : ''), kv('주평균 판매', fmt1(o.rate4)), kv('소진 예상', weeksText(o.weeks_left)), kv('소진율', soldStack(o))),
    el('p', { class: 'plain', style: 'margin-top:6px;font-size:13px' }, `소진율: 총 생산 ${fmtInt(o.made)}장 중 판매 ${fmtInt(o.sold)}장`),
    el('h4', null, '주별 판매 (장)'), spark,
    el('p', { class: 'plain', style: 'margin-top:10px;font-size:13px' }, ...c.types.flatMap((t, i) => [i ? ' · ' : '', `${t} `, el('b', null, fmtInt(o.totals[t] || 0))])),
    el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn primary', onclick: () => openRecordForm(idx) }, '이 SKU 기록 추가')),
    el('h4', null, '실재고'),
    (() => { const d = countDateInput({ ...o, idx }); return el('div', { class: 'count-line' }, '실재고 수량 ', countInput({ ...o, idx }, d), '조사일 ', d); })(),
    el('p', { class: 'plain', style: 'font-size:12.5px;margin-top:6px' },
      o.counted == null ? '재고 조사 기록이 없습니다. ' : `조사일 ${o.counted_date || '–'} · 실재고 ${fmtInt(o.counted)}장 · 당시 전산 재고 ${fmtInt(o.left_at_count)}장 · 차이 ${diffText(o)}. `,
      '재고 차이는 조사일 기준 전산 재고와 비교한 값입니다. 조사일 이후에 누락된 기록은 다음 재고 조사 때 확인됩니다.'),
    el('h4', null, `기록 ${hist.length}건 · 최신순`),
    el('ul', { class: 'hist' }, ...hist.map((r) => el('li', null, el('span', { class: 'd' }, r.date),
      el('span', { class: 'num' + (signOf[r.type] > 0 ? ' plus' : '') }, `${r.type} ${signText(signOf[r.type])}${fmtInt(r.qty)}`), el('span', { class: 'm' }, r.memo || '')))),
  );
  back.hidden = false; sheet.hidden = false;
  drawSpark(spark, weeks.map((w) => w.options[idx].sales), weeks.map((w) => w.label));
  sheet.querySelector('.close').focus();
}
function closeDetail() { $('#sheet').hidden = true; $('#sheet-backdrop').hidden = true; }
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { closeDetail(); closePops(); } });

const signText = (sg) => (sg > 0 ? '+' : sg < 0 ? '−' : '');
async function saveCounted(idx, raw, dateRaw) {
  try {
    const value = raw.trim() === '' ? null : Number(raw);
    if (STATIC) {
      DATA.options[idx].counted = Ledger.validateCounted(raw);
      DATA.options[idx].counted_date = value == null ? null : Ledger.validateCountedDate(dateRaw);
      staticSave();
      staticRecompute();
    } else {
      S = await api('PUT', `api/options/${idx}/counted`, { counted: value, counted_date: value == null ? null : dateRaw });
    }
    closeDetail();
    renderAll();
    toast(value == null ? '실재고를 삭제했습니다' : '실재고를 저장했습니다');
  } catch (e) { toast(e.message, true); }
}

// ---------- 기록 ----------
/* 폼의 SKU 고르기: 품목 → 컬러 → 사이즈 순으로 좁힌다 (165개를 한 목록에서 고르지 않게) */
function fillSel(sel, values, keep) {
  sel.replaceChildren(...values.map((v) => el('option', { value: v }, v)));
  if (keep && values.includes(keep)) sel.value = keep;
}
function fillColors(form) {
  const f = form.elements;
  const colors = [...new Set(S.options.filter((o) => o.item === f.product.value).map((o) => o.color))];
  fillSel(f.color, colors, f.color.value);
  fillSizes(form);
}
function fillSizes(form) {
  const f = form.elements;
  const sizes = [...new Set(S.options.filter((o) => o.item === f.product.value && o.color === f.color.value).map((o) => o.size))];
  fillSel(f.size, sizes, f.size.value);
  setThumb($('#form-thumb'), S.options.find((o) => o.item === f.product.value && o.color === f.color.value));
}
function formOptionIndex(form) {
  const f = form.elements;
  return S.options.findIndex((o) => o.item === f.product.value && o.color === f.color.value && o.size === f.size.value);
}
function setFormSku(form, o) {
  const f = form.elements;
  f.product.value = o.item; fillColors(form);
  f.color.value = o.color; fillSizes(form);
  f.size.value = o.size;
}
function applyPendingForm() {
  const form = $('#add-form'), p = PENDING_FORM;
  PENDING_FORM = null;
  if (!p) return;
  const o = S.options[p.idx];
  if (o) setFormSku(form, o);
  if (p.type && [...form.elements.type.options].some((op) => op.value === p.type)) { form.elements.type.value = p.type; typeHelp(); }
  if (p.qty) form.elements.qty.value = p.qty;
  form.scrollIntoView({ block: 'start' });
  form.elements.qty.focus();
}
/* 상세 시트의 '이 SKU 기록 추가'와 체험 줄: 그 SKU(와 종류)가 골라진 폼으로 간다 */
function openRecordForm(idx, type, qty) {
  closeDetail();
  PENDING_FORM = { idx, type, qty };
  if (currentTab() === 'records') applyPendingForm();
  else location.hash = '#records';
}
function renderRecords() {
  const form = $('#add-form');
  const f = form.elements, typeSel = f.type;
  const keepType = typeSel.value;
  const items = [...new Set(S.options.map((o) => o.item))];
  fillSel(f.product, items, f.product.value);
  fillColors(form);
  typeSel.replaceChildren(...S.settings.types.filter((t) => t.source !== 'cafe24').map((t) => el('option', { value: t.name }, t.name)));
  if (keepType && [...typeSel.options].some((op) => op.value === keepType)) typeSel.value = keepType;
  if (!form.elements.date.value) form.elements.date.value = defaultFormDate(S.settings, S.computed);
  typeHelp();

  const list = $('#rec-list');
  const signOf = Object.fromEntries(S.settings.types.map((t) => [t.name, t.sign]));
  const fromCafe = new Set(S.settings.types.filter((t) => t.source === 'cafe24').map((t) => t.name));
  $('#rec-count').textContent = `${S.records.length}건 · 최신순`;
  list.replaceChildren(...(S.records.length ? S.records.map((r) => el('li', { class: 'rec', 'data-id': r.id },
    el('span', { class: 'rec-date' }, r.date),
    el('span', { class: 'rec-opt' }, `${r.item} · ${r.color} · ${r.size}`),
    el('span', { class: 'rec-type' + (signOf[r.type] > 0 ? ' plus' : signOf[r.type] === 0 ? ' zero' : '') }, `${r.type} ${signText(signOf[r.type])}${fmtInt(r.qty)}`),
    el('span', { class: 'rec-memo' }, fromCafe.has(r.type) ? el('span', { class: 'src' }, `카페24 ${r.type} 예시`) : null, r.memo || ''),
    el('button', { type: 'button', class: 'del', onclick: () => deleteRecord(r) }, '삭제'),
  )) : [el('li', { class: 'rec rec-empty' }, el('span', { class: 'empty' }, '기록이 없습니다.'))]));
}
function typeHelp() {
  const name = $('#add-form').elements.type.value;
  const t = S.settings.types.find((x) => x.name === name);
  $('#type-help').replaceChildren(...(t ? [el('b', null, t.sign > 0 ? '재고 증가. ' : t.sign < 0 ? '재고 감소. ' : '재고 변동 없음, 판매만 취소. '), t.desc || ''] : []));
}
async function addRecord(ev) {
  ev.preventDefault();
  const form = ev.target, f = form.elements, o = S.options[formOptionIndex(form)];
  if (!o) return toast('품목·컬러·사이즈 선택이 필요합니다', true);
  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const input = { date: f.date.value, item: o.item, color: o.color, size: o.size, type: f.type.value, qty: Number(f.qty.value), memo: f.memo.value };
    let added;
    if (STATIC) {
      added = Ledger.validateRecord(input, S.settings, DATA.options);
      added.id = Ledger.nextId(DATA.records);
      DATA.records.push(added);
      staticSave();
      staticRecompute();
    } else {
      const res = await api('POST', 'api/records', input);
      S = res;
      added = res.added;
    }
    renderAll();
    f.qty.value = ''; f.memo.value = '';
    const li = document.querySelector(`.rec[data-id="${added.id}"]`);
    if (li) { li.classList.add('new'); li.scrollIntoView({ block: 'nearest' }); }
    toast(`${added.item} ${added.color} ${added.size} · ${added.type} ${added.qty}장을 기록했습니다`);
    f.qty.focus();
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; }
}
/* 삭제는 묻지 않고 바로 지우고, 토스트의 '되돌리기'로 6초 안에 살릴 수 있다 (아티팩트 안에서는 브라우저 확인창이 늘 거부되어 쓰지 않는다) */
async function deleteRecord(r) {
  try {
    if (STATIC) {
      DATA.records = DATA.records.filter((x) => x.id !== r.id);
      staticSave();
      staticRecompute();
    } else {
      S = await api('DELETE', `api/records/${r.id}`);
    }
    renderAll();
    toast(`${r.item} ${r.color} ${r.size} · ${r.type} ${r.qty}장을 삭제했습니다`, false, { label: '되돌리기', fn: () => undoDelete(r) });
  } catch (e) { toast(e.message, true); }
}
async function undoDelete(r) {
  try {
    if (STATIC) {
      DATA.records.push({ ...r });
      staticSave();
      staticRecompute();
    } else {
      S = await api('POST', 'api/records', { date: r.date, item: r.item, color: r.color, size: r.size, type: r.type, qty: r.qty, memo: r.memo });
    }
    renderAll();
    toast('되돌렸습니다');
  } catch (e) { toast(e.message, true); }
}

// ---------- 시작 ----------
async function start() {
  const form = $('#add-form');
  form.addEventListener('submit', addRecord);
  form.elements.type.addEventListener('change', typeHelp);
  form.elements.product.addEventListener('change', () => { form.elements.color.value = ''; fillColors(form); });
  form.elements.color.addEventListener('change', () => { form.elements.size.value = ''; fillSizes(form); });
  $('#sheet-backdrop').addEventListener('click', closeDetail);
  document.querySelectorAll('.static-reset').forEach((b) => b.addEventListener('click', staticReset));
  try {
    if (STATIC) {
      BASE = JSON.parse(document.getElementById('static-state').textContent);
      BASE_SIG = `${BASE.options.length}:${BASE.records.length}:${BASE.computed.end_date}:${BASE.computed.summary.revenue}`;
      DATA = loadStaticData() || freshData();
      staticRecompute();
    } else S = await api('GET', 'api/state');
    // 저장된 보기 이름이 없어졌으면 기본으로
    if (!VIEWS.some((v) => v.id === UI.stock.view)) applyView('all');
    renderAll();
  } catch (e) {
    $('#subtitle').textContent = '데이터를 불러오지 못했습니다: ' + e.message;
  }
}
start();
