/* 개요(메인) 화면의 덩어리 셋: A 알림, B 수익 변화, D 품목별 추이. C 판매 흐름은 app.js에 있다.
   셈은 insight.js가 하고, 그리는 도우미(el, svg, niceScale, makeTip …)와 상태(S, UI)는 app.js의 것을 쓴다.
   이 파일은 app.js보다 먼저 읽히므로 맨 바깥에서는 app.js의 것을 부르지 않는다. 규칙과 문턱값은 docs/overview.md */
'use strict';
const Overview = (() => {
  let cache = null;       // 같은 자료로는 한 번만 센다
  let askOpen = null;     // 사유를 고르는 중인 알림
  let trendsOpen = false; // 품목이 많을 때 [나머지 보기]
  const R = () => Insight.RULES;

  /* 자료(S)를 받기 전에는 null. 밖에서 부르는 render·drawProfit·gotoItem은 그때 아무것도 하지 않는다 */
  function calc() {
    if (!S) return null;
    if (!cache || cache.s !== S) {
      const D = Insight.days(S), items = Insight.items(S, D);
      cache = { s: S, D, items, profit: Insight.profit(S, D), alerts: Insight.alerts(S, todayStr(), D, items) };
    }
    return cache;
  }

  // ---------- A. 알림 ----------
  const askKey = (c) => `${c.code}|${c.from}|${c.to}`;
  /* 같은 날이면 한 번만 쓴다 */
  function askDates(c) {
    const a = DATE_KO(c.from.slice(0, 10)), b = DATE_KO(c.to.slice(0, 10));
    return a === b ? a : `${a}~${b}`;
  }
  function askButtons(c) {
    const hint = c.orderBased ? '입금 전 주문일 수 있음' : c.justRead && S.last.date === todayStr() ? '판매량 반영 전일 수 있음' : '';
    return el('div', { class: 'alert-ask' },
      el('p', { class: 'ask-hint' }, `${c.qty > 0 ? '증가' : '감소'} 사유 (${askDates(c)})`, hint ? ' · ' + hint : ''),
      el('div', { class: 'ask-btns' }, ...(c.qty > 0 ? ASK_UP : ASK_DOWN).map(([kind, text, done]) => el('button', { type: 'button', class: 'btn' + (kind === '미확인' ? ' ghost' : ''), onclick: (ev) => answerAsk(c, kind, done, ev.target) }, text))));
  }
  /* 줄마다 단추를 두지 않고 줄 자체를 누른다. 할 일이 없는 줄(예시 숫자의 채팅 줄)은 누를 수 없다 */
  function rowAction(a) {
    const t = a.action.type;
    if (t === 'item') return () => gotoItem(a.action.item);
    if (t === 'ask') return S.example ? null : () => { askOpen = askOpen === askKey(a.action.card) ? null : askKey(a.action.card); renderAlerts(); };
    if (t === 'fetch') return () => act('/api/stock/fetch');
    if (t === 'view') return () => gotoStockView(a.action.view);
    if (t === 'chat') return S.example ? null : () => Chat.prefill(a.action.text);
    return null;
  }
  function alertRow(a) {
    const tone = toneOf(a), go = rowAction(a);
    const press = go ? { role: 'button', tabindex: 0, onclick: (ev) => { if (!ev.target.closest('.alert-ask')) go(); }, onkeydown: (ev) => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === ev.currentTarget) { ev.preventDefault(); go(); } } } : {};
    const li = el('li', { class: 'alert-row ' + tone + (go ? ' act' : ''), 'data-kind': a.kind, ...press }, el('i', { class: 'alert-dot', 'aria-hidden': 'true' }), el('span', { class: 'alert-text' }, a.text));
    if (a.action.type === 'ask' && askOpen === askKey(a.action.card)) li.append(askButtons(a.action.card));
    return li;
  }
  /* 알림의 색. 급한 것(품절, 입고 전 품절 예상, 재고 갱신 지연)은 빨강, 숫자가 맞지 않는 것(사유 미확인, 재고 불일치)은 주황, 나머지는 회색 */
  const CHECK_KINDS = new Set(['unexplained', 'mismatch']);
  const toneOf = (a) => (a.level >= 80 ? 'hot' : CHECK_KINDS.has(a.kind) ? 'check' : 'calm');
  /* 급한 것은 줄로 바로 보이고(HOT_ROWS줄까지), 나머지는 종류마다 이름과 수만 한 줄에. 누르면 그 종류의 줄이 아래에 펼쳐진다 */
  const HOT_ROWS = 3;
  const KIND_NAME = { soldout: '품절', runout: '입고 전 품절 예상', stale: '재고 갱신 지연', safe: '안전재고 미달', down: '판매 감소', jump: '판매 급증', up: '판매 증가', unexplained: '사유 미확인', mismatch: '재고 불일치', noprice: '판매가 미등록', nocost: '원가 미등록', noreorder: '리오더 기간 미입력', unused: '재고관리 미사용' };
  let kindOpen = null;
  function renderTodo(alerts, list) {
    const hot = alerts.filter((a) => a.level >= 80).slice(0, HOT_ROWS), kinds = [];
    for (const a of alerts) { if (hot.includes(a)) continue; let k = kinds.find((x) => x.kind === a.kind); if (!k) kinds.push(k = { kind: a.kind, level: a.level, rows: [] }); k.rows.push(a); }
    if (kindOpen && !kinds.some((k) => k.kind === kindOpen)) kindOpen = null;
    const days = S.last ? Math.round((Date.parse(todayStr()) - Date.parse(S.last.date)) / 86400000) : 0;
    const count = (k) => (k.kind === 'stale' ? `${days}일` : ['up', 'down'].includes(k.kind) ? '' : String(k.rows.length));
    const line = !kinds.length ? null : el('li', { class: 'todo-line' }, hot.length ? el('span', { class: 'todo-label' }, '기타') : null, ...kinds.map((k) => el('button', {
      type: 'button', class: 'todo ' + toneOf(k), 'aria-expanded': kindOpen === k.kind ? 'true' : 'false', 'data-kind': k.kind,
      onclick: () => { kindOpen = kindOpen === k.kind ? null : k.kind; renderAlerts(); },
    }, KIND_NAME[k.kind] ?? k.kind, count(k) ? el('b', null, count(k)) : null)));
    const open = kinds.find((k) => k.kind === kindOpen);
    list.replaceChildren(...[...hot.map(alertRow), line, ...(open ? open.rows.map(alertRow) : [])].filter(Boolean));
  }
  function renderAlerts() {
    const { alerts } = calc(), list = $('#alerts');
    if (!alerts.length) { list.replaceChildren(el('li', { class: 'alert-none' }, '확인할 알림 없음')); return; }
    renderTodo(alerts, list);
  }

  // ---------- B. 수익 변화 ----------
  const won = (n) => fmtManWon(Math.round(n));
  const signPct = (x) => (x == null ? null : `${x > 0 ? '+' : ''}${Math.round(x * 100)}%`);
  function renderProfit() {
    const p = calc().profit, money = p.money, own = p.bars.some((b) => b.source === 'own');
    const head = $('#profit-head'), foot = [];
    const tag = $('#profit-tag');
    tag.hidden = !p.priced || p.mode === 'wait' || !own;
    // 추정이라는 풀이는 딱지에 올리면 보인다
    tag.title = '판매가 × 판매량으로 추정했어요. 할인, 쿠폰, 취소, 반품 때문에 실제 매출과 다를 수 있어요.';
    const last = p.bars.at(-1);
    if (p.mode === 'wait') {
      const so = p.sofar;
      head.replaceChildren(el('p', { class: 'plain' }, p.covered
        ? `${p.covered}일 동안 ${fmtInt(Math.round(so.qty))}장${p.priced ? ` · 매출 ${won(so.revenue)}원쯤` : ''}. 7일이 차면 그래프가 나와요.`
        : '재고를 한 번 더 가져오면 표시'));
    } else {
      const ext = last.source === 'cafe24';
      const when = p.mode === 'month' ? `${last.label}${last.current ? ` (진행 중, ${last.lastDay}일까지)` : ''}${ext ? ' · 카페24 집계' : ''}` : '최근 7일';
      head.replaceChildren(...bigHead(p, last, ext, when, money));
    }
    if (!money && p.mode !== 'wait') foot.push('판매가 미등록 · 판매량으로 표시');
    if (p.priced && p.noPrice) foot.push(`판매가 미등록 상품 ${p.noPrice}개 · 매출에서 제외`);
    if (p.priced && p.noCost) foot.push(`원가 미등록 상품 ${p.noCost}개 · 마진에서 제외`);
    const ask = !S.example && (!p.priced || p.noPrice || p.noCost) ? el('button', { type: 'button', class: 'btn', onclick: () => Chat.prefill(!p.priced || p.noPrice ? '판매가와 원가를 알려 줄게. ' : '원가를 모르는 상품 알려 줘') }, !p.priced || p.noPrice ? '판매가 입력' : '원가 입력') : null;
    $('#profit-foot').replaceChildren(...foot.filter(Boolean).map((t) => el('span', { class: 'pline' }, t)), ...(ask ? [ask] : []));
    const extTip = '카페24 월별 매출의 순매출(결제합계 − 환불합계). 할인, 쿠폰, 배송비가 들어 있어 판매가 기준 추정과 집계 방식이 달라요. 그달 처음부터 우리가 다 집계한 달은 우리 집계를 보여요';
    $('#profit-legend').replaceChildren(...(p.mode === 'wait' ? [] : [
      own ? (money ? el('span', null, el('i', { class: 'box p-rev' }), '매출(판매가 기준 추정)') : el('span', null, el('i', { class: 'box p-rev' }), '판매량')) : null,
      own && p.priced ? el('span', null, el('i', { class: 'box p-mar' }), '마진') : null,
      p.bars.some((b) => b.source === 'cafe24') ? el('span', { title: extTip }, el('i', { class: 'box p-ext' }), '카페24 집계(순매출)') : null,
      p.bars.some((b) => b.current) ? el('span', null, el('i', { class: 'box p-now' }), '진행 중') : null,
      p.bars.some((b) => b.partial) ? el('span', null, el('i', { class: 'box p-part' }), '자료가 일부인 달') : null].filter(Boolean)));
    drawProfit();
  }
  /* 나(큰 숫자): 맨 위에 금액 하나를 크게, 그 아래 지난 기간의 같은 값. 마진과 판매량은 한 줄에 작게 */
  function bigHead(p, last, ext, when, money) {
    const ch = last.change, r = money ? 'revenue' : 'qty';
    const now = money ? last.revenue : last.qty, unit = money ? '원' : '장';
    const prev = ch && ch[r] != null ? now / (1 + ch[r]) : null;
    const vs = p.mode === 'week' ? '그 전 7일' : last.current ? '지난달 같은 기간' : '지난달';
    const fmt = (v) => (money ? won(v) : fmtInt(Math.round(v)));
    const delta = ch && ch[r] != null ? el('span', { class: 'delta ' + (ch[r] > 0 ? 'up' : ch[r] < 0 ? 'down' : '') }, signPct(ch[r])) : null;
    const small = ext ? [`주문 ${fmtInt(last.cafe24.orders)}건`] : [money && last.margin != null ? `마진 ${won(last.margin)}원${ch && ch.margin != null ? ` (${signPct(ch.margin)})` : ''}` : null, money ? `판매량 ${fmtInt(Math.round(last.qty))}장` : null].filter(Boolean);
    return [el('p', { class: 'pwhen' }, `${when} ${ext ? '순매출' : money ? '매출' : '판매량'}`),
      el('p', { class: 'pbig' }, el('b', null, fmt(now)), el('small', null, unit), delta),
      el('p', { class: 'pprev' }, prev != null ? `${vs} ${fmt(prev)}${unit}` : last.crossSource ? '이전 달과 집계 방식이 달라 비교하지 않음' : '비교할 이전 기간 없음'),
      small.length ? el('p', { class: 'pmore' }, small.join(' · ')) : null].filter(Boolean);
  }
  /* 막대 → 그 기간의 일별 막대. 기본은 막대에 마우스를 잠깐(DWELL) 올려 두면 바뀐다(drillMode 'hover'). 지나가기만 해서는 바뀌지 않고,
     올려 둔 동안 막대 아래에 바뀌기까지 남은 때가 선으로 찬다. 누르면 바로 바뀐다. 'click'이면 눌러야만 바뀐다. 터치는 늘 누르면 바뀐다.
     일별에서는 왼쪽 위 [월별]이나 Esc로 돌아온다. 돌아온 뒤에는 마우스가 그래프를 한 번 벗어날 때까지 올려 두어도 다시 바뀌지 않는다(calm) */
  const DWELL = 650;
  let drill = null, drillMode = 'hover', calm = false, arm = null, pickDay = null;
  const DOW = ['일', '월', '화', '수', '목', '금', '토'];
  function setDrill(key) {
    drill = key;
    pickDay = null;
    if (!key) calm = true;
    const wrap = $('#profit-chart');
    if (wrap && wrap._hideTip) wrap._hideTip();
    drawProfit(true);
  }
  function disarm() { if (arm) { clearTimeout(arm.timer); arm.line.remove(); arm = null; } }
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && drill) setDrill(null); });

  function drawProfit(fade = false) {
    const wrap = $('#profit-chart'), p = calc()?.profit;
    if (!p || !wrap || !wrap.offsetParent && wrap.clientWidth === 0) return;
    if (!wrap._drillReady) { wrap._drillReady = true; wrap.addEventListener('pointerleave', () => { calm = false; disarm(); }); }
    disarm();
    const tip = makeTip(wrap);
    tip.hidden = true;
    wrap.querySelectorAll(':scope > svg, :scope > .empty, :scope > .drill-bar').forEach((n) => n.remove());
    $('#profit-legend').querySelector('.drill-none')?.remove();
    if (p.mode === 'wait') return;
    const bar = drill && p.bars.find((b) => b.key === drill && b.drill);
    const g = bar ? drawDays(wrap, tip, p, bar) : null;
    if (!g) { drill = null; drawBars(wrap, tip, p); } else if (fade) g.classList.add('fade-in');
    if (fade && !g) wrap.querySelector(':scope > svg')?.classList.add('fade-in');
    renderExplain(p, g ? bar : null);
  }

  /* 흐름 후보 1: 그래프 아래에 고른 기간이 앞 기간과 얼마나 다른지, 그 차이를 품목마다, 한계, 그리고 해 볼 것.
     고른 기간: 달마다 볼 때는 마지막 막대, 일별로 바꿨으면 그 달(7일), 일별에서 날을 누르면 그날. 셈은 insight.js의 explain.
     까닭은 이 자료로 알 수 없으므로 '왜'를 말하지 않는다. 해 볼 것은 품목 줄로 가기와 대화 입력칸 채우기(보내기 전에는 Claude를 쓰지 않는다) */
  const LIMIT_TEXT = {
    noItems: () => '카페24 집계에는 품목별 숫자가 없어 어느 품목에서 달라졌는지는 몰라요',
    running: () => '진행 중인 달이라 카페24 집계로는 비교하지 않음',
    noBase: () => '비교할 이전 달의 카페24 숫자 없음',
    short: (l) => (l.have ? `비교할 기간의 자료가 ${l.need}일 가운데 ${l.have}일뿐이라 비교하지 않음` : '비교할 기간의 자료가 없어 비교하지 않음'),
    partNow: (l) => `${l.need}일 중 ${l.have}일 자료로 계산`,
    noPrice: (l) => `판매가 미등록 ${names(l.items)} · 매출에서 제외`,
    noCost: (l) => `원가 미등록 ${names(l.items)} · 마진에서 제외`,
    few: (l) => `두 기간 판매량이 ${fmtInt(Math.round(l.qty))}장뿐이라 차이를 믿기 어려워요`,
    spread: (l) => `이날 판매는 ${l.days}일치를 고르게 나눈 값이라 날마다 비교하기 어려워요`,
  };
  const names = (list) => (list.length > 2 ? `${list.slice(0, 2).join(', ')} 등 ${list.length}개` : list.join(', '));
  const minDate = (...xs) => xs.filter(Boolean).reduce((a, b) => (a < b ? a : b));
  function renderExplain(p, bar) {
    let box = $('#profit-explain');
    if (!FLOW(1) || p.mode === 'wait') { if (box) box.hidden = true; return; }
    if (!box) { box = el('div', { id: 'profit-explain', class: 'explain', 'aria-live': 'polite' }); $('#profit-chart').after(box); }
    const b = bar ?? p.bars.at(-1), today = todayStr();
    const last = minDate(b.last, today, b.source === 'cafe24' ? (S.monthly && S.monthly.date) : S.settings.as_of);
    const span = pickDay && bar ? { kind: 'day', first: pickDay, last: pickDay, source: 'own' } : { kind: p.mode === 'week' ? 'week' : 'month', first: b.first, last, source: b.source };
    const e = Insight.explain(S, calc().D, span);
    const [, m1, d1] = span.first.split('-').map(Number), d2 = Number(span.last.slice(8, 10));
    const label = span.kind === 'day' ? `${m1}월 ${d1}일` : span.kind === 'week' ? b.label : `${m1}월${d2 < Number(b.last.slice(8, 10)) ? `(${d2}일까지)` : ''}`;
    const base = span.kind === 'day' ? '한 주 전 같은 요일' : span.kind === 'week' ? '그 전 7일' : last < b.last ? '지난달 같은 기간' : '지난달';
    const metric = e.ext ? '순매출' : e.money ? '매출' : '판매량';
    const amount = (v) => (e.money || e.ext ? `${fmtManWon(Math.round(Math.abs(v)))}원` : `${fmtInt(Math.round(Math.abs(v)))}장`);
    const k = e.money || e.ext ? 'revenue' : 'qty';
    const sign = (v) => (v > 0 ? '+' : v < 0 ? '−' : '');
    let head;
    if (!e.delta) head = el('p', { class: 'explain-head' }, `${label} ${metric} `, el('b', null, amount(e.now[k] ?? 0)));
    else {
      const r = e.ratio[k], d = e.delta[k], same = r != null ? Math.abs(r) < 0.03 : Math.abs(d) < 1e-9;
      head = el('p', { class: 'explain-head' }, `${label} ${metric}이 ${base}보다 `,
        same ? '비슷해요' : [el('b', { class: d > 0 ? 'up' : 'down' }, `${amount(d)}${r != null ? ` (${sign(d)}${Math.round(Math.abs(r) * 100)}%)` : ''}`), d > 0 ? ' 늘었어요' : ' 줄었어요']);
    }
    const margin = e.delta && e.money && !e.ext && e.before.margin ? el('p', { class: 'explain-margin' }, `마진 ${sign(e.delta.margin)}${amount(e.delta.margin)}${e.ratio.margin != null ? ` (${sign(e.delta.margin)}${Math.round(Math.abs(e.ratio.margin) * 100)}%)` : ''}`) : null;
    const known = new Set(calc().items.map((x) => x.item));
    const parts = e.items.length ? el('div', { class: 'explain-items' }, el('span', { class: 'explain-label' }, '품목마다'),
      ...e.items.slice(0, 4).map((x) => el('button', { type: 'button', class: 'explain-item ' + (x.delta > 0 ? 'up' : 'down'), disabled: !known.has(x.item), onclick: () => gotoItem(x.item) }, x.item, ' ', el('b', null, `${sign(x.delta)}${amount(x.delta)}`)))) : null;
    const limits = e.limits.map((l) => LIMIT_TEXT[l.kind]?.(l)).filter(Boolean);
    const top = e.items.find((x) => known.has(x.item));
    const ask = e.delta && !S.example ? `${label} ${metric}이 ${base}보다 ${e.delta[k] >= 0 ? '늘어난' : '줄어든'} 것을 품목별로 같이 봐 줘` : null;
    const todo = top || ask ? el('div', { class: 'explain-todo' }, el('span', { class: 'explain-label' }, '다음 할 일'),
      top ? el('button', { type: 'button', class: 'btn ghost', onclick: () => gotoItem(top.item) }, `${top.item} 보기`) : null,
      ask ? el('button', { type: 'button', class: 'btn ghost', onclick: () => Chat.prefill(ask) }, '채팅으로 묻기') : null) : null;
    box.hidden = false;
    box.replaceChildren(...[head, margin, parts, ...limits.map((t) => el('p', { class: 'explain-limit' }, t)), todo].filter(Boolean));
  }
  function drawBars(wrap, tip, p) {
    const money = p.money, bars = p.bars, val = (b) => (money ? b.revenue : b.qty);
    const maxV = Math.max(1, ...bars.map(val));
    const { top, step } = niceScale(maxV, money && maxV >= 10000 ? 10000 : 1);
    const fmtY = money ? fmtMan : fmtInt;
    const W = Math.max(260, wrap.clientWidth), H = 220;
    const m = { top: 18, right: 8, bottom: 40, left: Math.max(28, 8 + Math.max(fmtY(0).length, fmtY(top).length) * 7) };
    const pw = W - m.left - m.right, ph = H - m.top - m.bottom, band = pw / bars.length;
    const bw = Math.min(64, band * 0.62);
    const y = (v) => m.top + ph - (Math.max(0, v) / top) * ph;
    const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'chart bars', role: 'img', 'aria-label': `${money ? '매출과 마진' : '판매량'} 막대그래프` });
    for (let v = 0; v <= top + 1e-9; v += step) {
      g.append(svg('line', { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v), class: v === 0 ? 'axis' : 'grid' }));
      g.append(svg('text', { x: m.left - 6, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, fmtY(v)));
    }
    bars.forEach((b, i) => {
      const ext = b.source === 'cafe24';
      const cx = m.left + band * (i + 0.5), x0 = cx - bw / 2, cls = (ext ? ' ext' : '') + (b.current ? ' now' : b.partial ? ' part' : '');
      const hTop = y(val(b));
      g.append(svg('rect', { x: x0, y: hTop, width: bw, height: Math.max(0, y(0) - hTop), rx: 3, class: 'p-rev' + cls }));
      if (money && b.margin > 0) g.append(svg('rect', { x: x0, y: y(b.margin), width: bw, height: Math.max(0, y(0) - y(b.margin)), rx: 3, class: 'p-mar' + cls }));
      // 막대가 좁으면(휴대폰 폭의 1년치) 막대 위의 값과 아래의 증감은 글자가 겹쳐 그리지 않는다. 둘 다 막대에 마우스를 올리면 말풍선에 나온다
      const roomy = band >= 34;
      if (roomy) g.append(svg('text', { x: cx, y: hTop - 5, 'text-anchor': 'middle', class: 'bar-val' }, money ? fmtMan(Math.round(b.revenue)) : fmtInt(Math.round(b.qty))));
      g.append(svg('text', { x: cx, y: H - 24, 'text-anchor': 'middle', class: 'bar-label' }, b.label));
      const sub = b.current ? '진행 중' : b.partial ? '일부' : signPct(b.change && (money ? b.change.revenue : b.change.qty));
      if (sub && roomy) g.append(svg('text', { x: cx, y: H - 9, 'text-anchor': 'middle', class: 'bar-sub' + (b.change && !b.current && !b.partial ? ((money ? b.change.revenue : b.change.qty) >= 0 ? ' up' : ' down') : '') }, sub));
      const can = b.drill;
      const hit = svg('rect', { x: m.left + band * i, y: m.top, width: band, height: ph + 26, class: 'hit' + (can ? ' drillable' : ''), ...(can ? { tabindex: 0, role: 'button', 'aria-label': `${p.mode === 'week' ? b.label : `${b.year}년 ${b.label}`} 일별로 보기` } : {}) });
      const show = (ev) => {
        const r = g.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
        const c = b.cafe24 || b.ext;
        const wonRow = (color, v, name) => [color, `${fmtInt(Math.round(v))}원`, name];
        const rows = (ext ? [wonRow('#b9bdc4', c.net, '순매출(카페24)'), wonRow('', c.paid, '결제합계'), wonRow('', c.refund, '환불합계'), wonRow('', c.discount + c.coupon, '할인·쿠폰'), ['', `${fmtInt(c.orders)}건`, '주문']]
          : [money ? wonRow('#9cc0ec', b.revenue, '매출(추정)') : null, money ? wonRow('#1c5cab', b.margin, '마진') : null, ['', `${fmtInt(Math.round(b.qty))}장`, '판매량'],
            c ? wonRow('#b9bdc4', c.net, '카페24 집계 순매출') : null]).filter(Boolean);
        if (b.change && (money ? b.change.revenue : b.change.qty) != null) rows.push(['', signPct(money ? b.change.revenue : b.change.qty), p.mode === 'week' ? '그 전 7일보다' : b.current ? '지난달 같은 기간보다' : '지난달보다']);
        const title = p.mode === 'week' ? `${b.label}` : `${b.year}년 ${b.label}${b.current ? ` (진행 중, ${b.lastDay}일까지)` : b.partial ? ` (${b.firstDay}일부터)` : ''}${ext ? ' · 카페24 집계' : ''}`;
        tip.replaceChildren(el('div', { class: 't' }, title), ...rows.map(([cl, v, name]) => el('div', { class: 'row' }, cl ? el('i', { style: `background:${cl}` }) : el('i', { class: 'none' }), el('b', null, v), el('span', null, name))));
        placeTip(tip, wrap, r.left - wr.left + ((cx + bw / 2) / W) * r.width, ev.clientY - wr.top);
      };
      // 올려 둔 동안 막대 아래에 선이 차고, 다 차면 일별로 바뀐다. 다른 막대로 옮기면 처음부터
      const hold = () => {
        if (!can || drillMode !== 'hover' || calm || arm?.i === i) return;
        disarm();
        const line = svg('line', { x1: x0, x2: x0 + bw, y1: y(0) + 2.5, y2: y(0) + 2.5, class: 'arm' });
        line.style.animationDuration = `${DWELL}ms`; // CSP 때문에 style 속성으로는 넣지 못한다
        g.append(line);
        arm = { i, line, timer: setTimeout(() => { arm = null; setDrill(b.key); }, DWELL) };
      };
      hit.addEventListener('pointermove', (ev) => { show(ev); if (ev.pointerType === 'mouse') hold(); });
      hit.addEventListener('pointerdown', (ev) => { if (!can || ev.pointerType === 'mouse') show(ev); });
      hit.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') { tip.hidden = true; if (arm?.i === i) disarm(); } });
      if (can) {
        hit.addEventListener('click', () => setDrill(b.key));
        hit.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setDrill(b.key); } });
      }
      g.append(hit);
    });
    wrap._hideTip = () => { tip.hidden = true; };
    wrap.prepend(g);
    return g;
  }
  /* 막대 하나의 일별 막대. 같은 셈(판매가 기준 어림 또는 카페24 집계)으로 그린다. 자료가 없는 날은 바닥에 점선, 0원인 날은 바닥에 얇은 막대 */
  function drawDays(wrap, tip, p, bar) {
    const { source, days } = Insight.dayBars(S, calc().D, bar, todayStr());
    if (!source || !days.length) return null;
    const ext = source === 'cafe24', money = ext || p.priced;
    const val = (x) => (ext ? (x.cafe24 ? x.cafe24.net : null) : x.own ? (money ? x.own.revenue : x.own.qty) : null);
    const maxV = Math.max(1, ...days.map((x) => val(x) ?? 0));
    const { top, step } = niceScale(maxV, money && maxV >= 10000 ? 10000 : 1);
    const fmtY = money ? fmtMan : fmtInt;
    const W = Math.max(260, wrap.clientWidth), H = 220;
    const m = { top: 40, right: 8, bottom: 26, left: Math.max(28, 8 + Math.max(fmtY(0).length, fmtY(top).length) * 7) };
    const pw = W - m.left - m.right, ph = H - m.top - m.bottom, band = pw / days.length;
    const bw = Math.max(2, Math.min(22, band * 0.68));
    const y = (v) => m.top + ph - (Math.max(0, v) / top) * ph;
    const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'chart bars days', role: 'img', 'aria-label': `${p.mode === 'week' ? bar.label : `${bar.year}년 ${bar.label}`} 일별 ${money ? '매출' : '판매량'} 막대그래프` });
    for (let v = 0; v <= top + 1e-9; v += step) {
      g.append(svg('line', { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v), class: v === 0 ? 'axis' : 'grid' }));
      g.append(svg('text', { x: m.left - 6, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, fmtY(v)));
    }
    let lastLabel = -Infinity, none = false;
    days.forEach((x, i) => {
      const cx = m.left + band * (i + 0.5), x0 = cx - bw / 2, v = val(x), dd = Number(x.date.slice(8, 10));
      if (v == null) { none = true; g.append(svg('line', { x1: x0, x2: x0 + bw, y1: y(0) - 1.5, y2: y(0) - 1.5, class: 'd-none' })); }
      else if (Math.round(v) === 0) g.append(svg('rect', { x: x0, y: y(0) - 2, width: bw, height: 2, class: 'p-rev zero' + (ext ? ' ext' : '') }));
      else {
        g.append(svg('rect', { x: x0, y: y(v), width: bw, height: Math.max(0, y(0) - y(v)), rx: Math.min(3, bw / 3), class: 'p-rev' + (ext ? ' ext' : '') }));
        if (!ext && money && x.own.margin > 0) g.append(svg('rect', { x: x0, y: y(x.own.margin), width: bw, height: Math.max(0, y(0) - y(x.own.margin)), rx: Math.min(3, bw / 3), class: 'p-mar' }));
      }
      const mark = i === 0 || dd === 1 || dd % 5 === 0 || i === days.length - 1;
      if (mark && cx - lastLabel >= 22) { lastLabel = cx; g.append(svg('text', { x: cx, y: H - 8, 'text-anchor': 'middle', class: 'bar-label' }, p.mode === 'week' || dd === 1 && i ? `${Number(x.date.slice(5, 7))}/${dd}` : String(dd))); }
      const hit = svg('rect', { x: m.left + band * i, y: m.top - 6, width: band, height: ph + 22, class: 'hit' });
      const show = (ev) => {
        const r = g.getBoundingClientRect(), wr = wrap.getBoundingClientRect(), c = x.cafe24, o = x.own;
        const won = (v2) => `${fmtInt(Math.round(v2))}원`;
        const rows = v == null ? [['', '자료 없음', '']]
          : ext ? [['#b9bdc4', won(c.net), '순매출(카페24)'], ['', won(c.paid), '결제합계'], ['', won(c.refund), '환불합계'], ['', `${fmtInt(c.orders)}건`, '주문'], o && p.priced ? ['#9cc0ec', won(o.revenue), '매출(추정)'] : null]
            : [money ? ['#9cc0ec', won(o.revenue), '매출(추정)'] : null, money ? ['#1c5cab', won(o.margin), '마진'] : null, ['', `${fmtInt(Math.round(o.qty * 10) / 10)}장`, '판매량'],
              c ? ['#b9bdc4', won(c.net), '카페24 순매출'] : null, o.span > 1 ? ['', `${o.span}일치`, '판매를 나눈 값'] : null];
        const [yy, mm, d2] = x.date.split('-').map(Number);
        tip.replaceChildren(el('div', { class: 't' }, `${mm}월 ${d2}일 (${DOW[new Date(Date.UTC(yy, mm - 1, d2)).getUTCDay()]})`), ...rows.filter(Boolean).map(([cl, val2, name]) => el('div', { class: 'row' }, cl ? el('i', { style: `background:${cl}` }) : el('i', { class: 'none' }), el('b', null, val2), name ? el('span', null, name) : null)));
        placeTip(tip, wrap, r.left - wr.left + ((cx + bw / 2) / W) * r.width, ev.clientY - wr.top);
      };
      hit.addEventListener('pointermove', show);
      hit.addEventListener('pointerdown', show);
      hit.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') tip.hidden = true; });
      // 흐름 후보 1: 날을 누르면 그날을 아래에 설명한다(다시 누르면 그 달로)
      if (FLOW(1)) { hit.classList.add('pickable'); hit.addEventListener('click', () => { pickDay = pickDay === x.date ? null : x.date; g.querySelectorAll('.picked').forEach((n) => n.classList.remove('picked')); if (pickDay) hit.classList.add('picked'); renderExplain(p, bar); }); }
      if (FLOW(1) && pickDay === x.date) hit.classList.add('picked');
      g.append(hit);
    });
    // 왼쪽 위: [월별]로 돌아가기, 이 기간의 이름, 앞뒤 막대로
    const open = p.bars.filter((b) => b.drill), at = open.indexOf(bar);
    const nav = (b, text, label) => el('button', { type: 'button', class: 'btn ghost drill-nav', 'aria-label': label, disabled: !b, onclick: () => b && setDrill(b.key) }, text);
    const name = (b) => (b ? (p.mode === 'week' ? b.label : `${b.year === bar.year ? '' : `${b.year}년 `}${b.label}`) : '');
    wrap.prepend(el('div', { class: 'drill-bar', style: `left:${Math.max(0, m.left - 10)}px` },
      el('button', { type: 'button', class: 'btn drill-back', onclick: () => setDrill(null) }, p.mode === 'week' ? '‹ 주별' : '‹ 월별'),
      nav(open[at - 1], '‹', name(open[at - 1])),
      el('b', { class: 'drill-title' }, p.mode === 'week' ? bar.label : `${bar.year}년 ${bar.label}`),
      nav(open[at + 1], '›', name(open[at + 1]))));
    if (none) $('#profit-legend').append(el('span', { class: 'drill-none' }, el('i', { class: 'box p-none' }), '자료 없음'));
    wrap._hideTip = () => { tip.hidden = true; };
    wrap.prepend(g);
    return g;
  }

  // ---------- D. 품목별 추이 ----------
  let openItem = null;
  const BADGE_ORDER = ['rising', 'slowing', 'steady', 'falling', 'stopped']; // 자료 부족(gathering)은 딱지도 탭도 없다
  const r0 = (x) => fmtInt(Math.round(x));
  function coverText(c) { return c < 1 ? '1주도 안 남음' : c >= 26 ? '반년 넘게' : `${Math.round(c)}주치`; }
  function sparkSvg(values, badge) {
    const W = 96, H = 30, n = values.length;
    if (n < 2) return el('span', { class: 't-spark none' }, n ? `${r0(values[0])}장` : '–');
    const maxV = Math.max(1, ...values), x = (i) => 3 + (i * (W - 10)) / (n - 1), y = (v) => H - 4 - (v / maxV) * (H - 8);
    const pts = values.map((v, i) => [x(i), y(v)]);
    const g = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 't-spark ' + badge, 'aria-hidden': 'true' });
    g.append(svg('line', { x1: 0, x2: W, y1: y(0), y2: y(0), class: 'axis' }));
    g.append(svg('path', { d: Insight.curve(pts), class: 'sp-line' }));
    g.append(svg('circle', { cx: pts[n - 1][0], cy: pts[n - 1][1], r: 2.6, class: 'sp-dot' }));
    return g;
  }
  function trendRow(x) {
    const made = Math.max(1, x.made);
    const burn = el('div', { class: 'bar2 mini', title: `입고 ${fmtInt(x.made)}장 중 ${fmtInt(x.sold)}장 판매${x.out_other ? ` · 씨딩·불량 등 ${fmtInt(x.out_other)}장` : ''} · 재고 ${fmtInt(x.left)}장` },
      el('i', { class: 'c-sold', style: `width:${(Math.max(0, x.sold) / made) * 100}%` }), x.out_other ? el('i', { class: 'c-other', style: `width:${(x.out_other / made) * 100}%` }) : null);
    const speed = x.v.length ? [el('b', null, `주 ${r0(x.v[0])}장`), x.v.length > 1 ? el('small', null, ` (그 전 주 ${r0(x.v[1])}장)`) : null] : el('span', { class: 'dim' }, '–');
    const left = x.left <= 0 ? el('b', { class: 'neg' }, '품절') : [el('b', null, `${fmtInt(x.left)}장`), el('small', null, x.cover != null ? ` · ${coverText(x.cover)}` : x.pace === 0 ? ' · 최근 판매 없음' : '')];
    const decision = x.decision === 'askReorder' && !S.example
      ? el('button', { type: 'button', class: 'linkish', onclick: (ev) => { ev.stopPropagation(); Chat.prefill('리오더는 보통 '); } }, x.decisionText)
      : x.decisionText;
    const open = openItem === x.item;
    const row = el('div', { class: 'trow' + (open ? ' open' : ''), role: 'button', tabindex: 0, 'aria-expanded': open ? 'true' : 'false', 'data-item': x.item,
      onclick: () => toggleItem(x.item), onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggleItem(x.item); } } },
    el('div', { class: 't-name' }, thumb(S.options.find((o) => o.item === x.item && o.image), 'sm'), el('b', null, x.item), x.label ? el('span', { class: 'tbadge ' + x.badge }, x.label) : null),
    el('div', { class: 't-graph' }, sparkSvg(x.spark, x.badge)),
    el('div', { class: 't-speed' }, speed),
    el('div', { class: 't-left' }, left),
    el('div', { class: 't-dec ' + x.decision }, decision),
    el('div', { class: 't-burn' }, burn, el('small', null, `소진 ${fmtPct(x.sold_ratio)}`)));
    return row;
  }
  function renderTrends() {
    const { items } = calc(), ov = UI.overview;
    if (ov.badge && !(BADGE_ORDER.includes(ov.badge) && items.some((x) => x.badge === ov.badge))) ov.badge = '';
    const count = (b) => items.filter((x) => x.badge === b).length;
    $('#trend-filter').replaceChildren(...(items.length > 1 ? [['', `전체 ${items.length}`], ...BADGE_ORDER.filter(count).map((b) => [b, `${Insight.BADGES[b]} ${count(b)}`])] : []).map(([b, label]) =>
      el('button', { type: 'button', class: 'chip' + (b ? ' tb-' + b : ''), 'aria-pressed': (ov.badge || '') === b ? 'true' : 'false', onclick: () => { ov.badge = b; saveUI(); trendsOpen = false; renderTrends(); } }, label)));
    const list = ov.badge ? items.filter((x) => x.badge === ov.badge) : items;
    const card = $('#item-card');
    card.hidden = true;
    $('#trend-card').append(card); // 줄을 다시 그리기 전에 밖으로 빼 둔다
    if (!list.length) { $('#trend-list').replaceChildren(el('p', { class: 'empty' }, '품목 없음')); return; }
    const many = !ov.badge && list.length > 12 && !trendsOpen;
    const shown = many ? list.slice(0, 10) : list;
    $('#trend-list').replaceChildren(...shown.map(trendRow),
      ...(!ov.badge && list.length > 12 ? [el('button', { type: 'button', class: 'btn ghost trend-more', onclick: () => { trendsOpen = !trendsOpen; renderTrends(); } }, trendsOpen ? '접기' : `나머지 ${list.length - 10}개 보기`)] : []));
    placeCard();
  }
  /* 연 품목의 줄 아래에 큰 그래프를 둔다 */
  function placeCard() {
    const card = $('#item-card');
    const row = openItem && [...document.querySelectorAll('#trend-list .trow')].find((r) => r.dataset.item === openItem);
    if (!row) { card.hidden = true; return; }
    row.after(card);
    card.hidden = false;
    UI.overview.flowItem = openItem;
    renderItemFlow();
  }
  function toggleItem(item) {
    openItem = openItem === item ? null : item;
    document.querySelectorAll('#trend-list .trow').forEach((r) => { const on = r.dataset.item === openItem; r.classList.toggle('open', on); r.setAttribute('aria-expanded', on ? 'true' : 'false'); });
    placeCard();
    if (openItem) saveUI();
  }
  /* 품목 알림 줄을 눌렀을 때: 그 품목 줄을 열고 보이게 한다 */
  function gotoItem(item) {
    const ov = UI.overview, x = calc()?.items.find((i) => i.item === item);
    if (!x) return;
    if (ov.badge && ov.badge !== x.badge) { ov.badge = ''; saveUI(); }
    trendsOpen = true;
    openItem = item;
    renderTrends();
    const row = [...document.querySelectorAll('#trend-list .trow')].find((r) => r.dataset.item === item);
    if (!row) return;
    row.scrollIntoView({ block: 'start', behavior: 'smooth' });
    row.classList.add('flash');
    setTimeout(() => row.classList.remove('flash'), 1600);
    row.focus({ preventScroll: true });
  }

  /* 흐름 후보 2: 그날 대시보드를 처음 열면 대화 칸 맨 아래에 오늘의 알림 한두 줄과 이어서 물을 단추.
     이 PC에서 센 숫자로 쓰고 Claude를 부르지 않는다. 단추는 품목 줄로 가거나 대화 입력칸을 채울 뿐이라, 사람이 [보내기]를 눌러야 사용량이 든다 */
  const FIRST_KEY = 'shopkit.first.v1';
  function renderFirst() {
    if (!FLOW(2) || typeof Chat === 'undefined') return;
    const today = todayStr();
    try { if (localStorage.getItem(FIRST_KEY) === today) return; localStorage.setItem(FIRST_KEY, today); } catch (e) { /* 저장소를 못 쓰면 늘 보인다 */ }
    const { alerts, profit: p } = calc(), lines = [], chips = [];
    const hot = alerts[0];
    if (hot) lines.push(`${hot.text}${alerts.length > 1 ? ` · 기타 알림 ${alerts.length - 1}개` : ''}`);
    const last = p.mode !== 'wait' ? p.bars.at(-1) : null, r = last?.change && (p.money ? last.change.revenue : last.change.qty);
    if (r != null) lines.push(`${p.mode === 'week' ? '최근 7일' : '이번 달'} ${p.money ? '매출이' : '판매량이'} ${p.mode === 'week' ? '그 전 7일' : last.current ? '지난달 같은 기간' : '지난달'}보다 ${r > 0 ? '+' : ''}${Math.round(r * 100)}%예요.`);
    if (!lines.length) lines.push('확인할 알림 없음');
    if (hot?.action.type === 'item') chips.push([`${hot.action.item} 보기`, () => gotoItem(hot.action.item)]);
    if (!S.example && r != null) chips.push(['매출 변화 묻기', () => Chat.prefill(`${p.mode === 'week' ? '최근 7일' : '이번 달'} 매출이 앞 기간과 어떻게 다른지 품목별로 봐 줘`)]);
    if (!S.example && alerts.some((a) => a.kind === 'runout' || a.kind === 'soldout')) chips.push(['리오더 대상 묻기', () => Chat.prefill('리오더 대상 알려 줘')]);
    Chat.pin(el('div', { class: 'chat-first' }, el('p', { class: 'chat-first-title' }, '오늘의 알림'), ...lines.map((t) => el('p', null, t)),
      chips.length ? el('div', { class: 'chat-first-btns' }, ...chips.map(([t, fn]) => el('button', { type: 'button', class: 'chip', onclick: fn }, t))) : null));
  }

  function render() { if (!calc()) return; renderAlerts(); renderProfit(); renderTrends(); renderFirst(); }
  /* 막대 → 일별로 바뀌는 방식: 'hover'(기본, 올려 두면) 또는 'click'(눌러야). 미리 보기에서 견주려고 바꾼다 */
  const drillHow = (mode) => { if (mode === 'hover' || mode === 'click') { drillMode = mode; disarm(); } return drillMode; };
  return { render, drawProfit: () => drawProfit(), gotoItem, drillHow, drilled: () => drill };
})();
