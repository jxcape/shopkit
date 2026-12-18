/* 메인 화면(개요)의 셈: 날마다 판매, 품목별 추이, 달마다 수익, 알림. ledger.js의 state(받은 것 + computed)를 받아 쓴다.
   화면이 브라우저에서 이 파일로 셈하고, 시험은 Node에서 같은 파일을 불러 쓴다. 문턱값은 RULES에 모았고 docs/overview.md의 표와 같다.

   판매는 카페24 판매(판매 − 환불)만 센다. 지인 판매와 시작점 앞의 판매는 넣지 않는다(주평균 판매와 같다).
   한 번 가져온 판매는 지난번에 가져온 날 다음 날부터 이번에 가져온 날까지 고르게 나눈다. 언제 팔렸는지 더 자세히는 모르기 때문이다.
   그래서 '최근 7일'은 마지막으로 가져온 날까지의 7일이고, 소수가 나올 수 있다(화면에는 반올림해 보인다). */
(function (root) {
  'use strict';
  const DAY = 86400000;
  const RULES = {
    // 알림
    staleDays: 8,          // 재고를 가져온 지 이만큼 지나면 알린다
    changeRatio: 0.3,      // 판매·수익 증감: 최근 7일이 그 전 7일보다 30% 넘게 다르고
    changeMinQty: 5,       //   팔린 수가 5장 넘게 다를 때
    moneyMinQty: 10,       //   매출·마진 증감은 두 7일에 팔린 수가 합쳐 10장 이상일 때만 본다
    jumpRatio: 2,          // 급상승 품목: 최근 7일이 그 전 주들 평균의 두 배 이상이고
    jumpMinQty: 5,         //   최근 7일에 5장 이상 팔렸고
    jumpMinDiff: 4,        //   4장 넘게 늘었을 때
    runOutMinQty: 2,       // 입고 전 품절 예상: 최근 4주에 2장 이상 팔린 품목만(한 장 팔린 것으로 속도를 믿지 않는다)
    // 품목별 추이
    stepMinQty: 2,         // 한 주 사이 속도가 2장 넘게, 그리고
    stepRatio: 0.25,       //   큰 쪽의 25% 넘게 바뀌어야 바뀐 것으로 본다
    slowHalf: 0.5,         // 증가세 둔화: 이번에 는 폭이 그 전에 는 폭의 절반 이하
    soonWeeks: 2,          // 2주 내 리오더 검토: 버티는 기간이 리오더 기간 + 2주 안
    stopWeeks: 12,         // 판매 감소이고 12주 넘게 버티면 '더 만들지 않기'
    sparkWeeks: 8,         // 작은 선에 그리는 주 수
    // 수익
    monthlyFrom: 28,       // 판매가 모인 날이 이만큼 되면 달마다, 모자라면 주마다
    minDays: 7,            // 이보다 짧으면 '쌓이는 중'
  };
  const BADGES = {
    rising: '판매 증가', slowing: '증가세 둔화', steady: '판매 유지', falling: '판매 감소', stopped: '판매 없음', gathering: '', // 자료가 모자라면 딱지를 달지 않는다
  };
  // 판단 한 줄. rank가 작을수록 위로
  const DECISIONS = {
    now: { text: '리오더 필요', rank: 0 },
    soldoutSelling: { text: '품절 · 리오더 검토', rank: 1 },
    soon: { text: '2주 내 리오더 검토', rank: 2 },
    askReorder: { text: '리오더 기간 미입력', rank: 3 },
    watch: { text: '추이 관찰', rank: 4 },
    wait: { text: '–', rank: 5 },
    stop: { text: '리오더 중단', rank: 6 },
    soldout: { text: '품절', rank: 7 },
  };

  const { parseDate } = root.Ledger;
  const round2 = (x) => Math.round(x * 100) / 100;
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  const keyOf = (o) => o.item + '\u0001' + o.color + '\u0001' + o.size;
  const fmt = (n) => Math.round(n).toLocaleString('ko-KR');
  const fmt1 = (n) => (Math.round(n * 10) / 10).toLocaleString('ko-KR');
  const pct = (a, b) => Math.round(((a - b) / b) * 100);

  /* 날마다 판매(옵션마다). day 0은 처음 가져온 날(시작점)이고 판매가 없다. covered: 판매를 아는 날 수(1..n-1).
     span[d]: 그날의 판매가 며칠치를 고르게 나눈 것인가(재고를 그 간격으로 가져왔다). 1이면 그날 판매 그대로 */
  function days(S) {
    const start = parseDate(S.start || S.settings.season_start), end = parseDate(S.settings.as_of);
    const n = Math.max(1, Math.round((end - start) / DAY) + 1);
    const idx = new Map(S.options.map((o, i) => [keyOf(o), i]));
    const daily = S.options.map(() => new Float64Array(n)), span = new Uint16Array(n);
    const at = (d) => Math.round((parseDate(d) - start) / DAY);
    for (const r of S.records) {
      if (r.src !== 'cafe24' || (r.type !== '판매' && r.type !== '환불')) continue;
      const i = idx.get(keyOf(r));
      if (i === undefined) continue;
      const q = (r.type === '판매' ? 1 : -1) * Number(r.qty);
      const to = Math.min(n - 1, at(r.date)), from = r.from ? Math.max(0, at(r.from)) : to;
      if (to < 1) continue;
      if (to <= from) { daily[i][to] += q; span[to] = Math.max(span[to], 1); continue; }
      for (let d = from + 1; d <= to; d++) { daily[i][d] += q / (to - from); span[d] = Math.max(span[d], to - from); }
    }
    return { start, end, n, covered: n - 1, daily, span };
  }

  /* 마지막 날까지 7일씩 거슬러 센 판매. 판매를 다 아는 구간만, 새것부터 */
  function weeks(arr, n, max = Infinity) {
    const out = [];
    for (let k = 0; k < max; k++) {
      const hi = n - 1 - 7 * k, lo = hi - 6;
      if (lo < 1) break;
      let s = 0;
      for (let d = lo; d <= hi; d++) s += arr[d];
      out.push(round2(s));
    }
    return out;
  }
  const lastDays = (arr, n, k) => { let s = 0; for (let d = Math.max(1, n - k); d < n; d++) s += arr[d]; return round2(s); };

  /* 품목(상품) 하나의 날마다 판매 */
  function itemSeries(S, D, item) {
    const out = new Float64Array(D.n);
    S.options.forEach((o, i) => { if (o.item === item) for (let d = 0; d < D.n; d++) out[d] += D.daily[i][d]; });
    return out;
  }

  /* 속도 v(새것부터, 7일씩)로 딱지를 고른다 */
  function badgeOf(v) {
    if (v.length >= 2 && v[0] === 0 && v[1] === 0) return 'stopped';
    if (v.length < 3) return 'gathering';
    const moved = (a, b) => Math.abs(a - b) > Math.max(RULES.stepMinQty, RULES.stepRatio * Math.max(a, b));
    const d1 = v[0] - v[1], d2 = v[1] - v[2];
    const up1 = d1 > 0 && moved(v[0], v[1]), down1 = d1 < 0 && moved(v[0], v[1]), up2 = d2 > 0 && moved(v[1], v[2]);
    if (up2 && !down1 && d1 <= d2 * RULES.slowHalf) return 'slowing';
    if (up1) return 'rising';
    if (down1) return 'falling';
    return 'steady';
  }

  /* 품목별 추이: [{item, v: 7일씩 판매(새것부터), spark(오래된 것부터), badge, pace, left, cover, decision, ...}] 급한 순 */
  function items(S, D = days(S)) {
    const c = S.computed, R = c.reorder_weeks;
    const out = [];
    for (const it of c.items) {
      const opts = c.options.filter((o) => o.item === it.item && !o.gone);
      if (!opts.length) continue;
      const arr = itemSeries(S, D, it.item);
      const v = weeks(arr, D.n, RULES.sparkWeeks);
      const left = sum(opts.map((o) => o.left));
      const recent = v.slice(0, 3);
      const pace = recent.length ? Math.max(recent[0], sum(recent) / recent.length) : null;
      const cover = pace > 0 && left > 0 ? left / pace : null;
      const badge = badgeOf(v);
      let d;
      if (left <= 0) d = recent.some((x) => x > 0) ? 'soldoutSelling' : 'soldout';
      else if (!recent.length) d = 'wait';
      else if (badge === 'stopped' || (badge === 'falling' && (cover == null || cover > RULES.stopWeeks))) d = 'stop';
      else if (!(pace > 0)) d = 'watch';
      else if (R == null) d = 'askReorder';
      else if (cover <= R) d = 'now';
      else if (cover <= R + RULES.soonWeeks) d = 'soon';
      else d = 'watch';
      out.push({
        item: it.item, category: opts[0].category || '', v, spark: v.slice().reverse(), badge, label: BADGES[badge],
        pace, left, cover, decision: d, decisionText: DECISIONS[d].text,
        made: it.made, sold: it.sold, out_other: it.out_other, sold_ratio: it.sold_ratio,
      });
    }
    out.sort((a, b) => DECISIONS[a.decision].rank - DECISIONS[b.decision].rank || (a.cover ?? Infinity) - (b.cover ?? Infinity) || (b.v[0] ?? 0) - (a.v[0] ?? 0));
    return out;
  }

  /* 판매가 기준 어림 수익. 달마다(판매가 모인 날이 28일 넘거나 카페24 월별 매출이 있으면), 모자라면 7일씩, 7일도 안 되면 쌓이는 중.
     카페24 월별 매출(S.monthly)이 있으면 우리가 다 세지 못한 달을 그것으로 채운다(source: 'cafe24', 순매출 = 결제합계 − 환불합계).
     우리가 다 센 달(그달 1일부터 자료가 있고 팔린 상품의 판매가를 모두 앎)은 마진까지 있는 우리 셈을 보이고, 카페24 순매출은 말풍선에만 붙인다.
     증감은 같은 셈끼리만 견준다.
     돌려주는 것: { mode: 'month'|'week'|'wait', bars: [{key, label, source, qty, revenue, margin, partial, current, change, ext}], priced, noPrice, noCost, money, hasExt } */
  const priceOpts = (S) => S.options.map((o, i) => ({ o, i, price: o.price == null ? null : Number(o.price), cost: o.cost == null ? null : Number(o.cost) }));
  /* 그날(d, 0이 시작점) 판매의 팔린 수, 판매가 기준 매출과 마진. unpriced: 판매가를 몰라 매출에 넣지 못한 수 */
  function dayValue(opts, D, d) {
    let qty = 0, revenue = 0, margin = 0, unpriced = 0;
    for (const x of opts) {
      const q = D.daily[x.i][d];
      if (!q) continue;
      qty += q;
      if (x.price != null) revenue += q * x.price; else unpriced += q;
      if (x.price != null && x.cost != null) margin += q * (x.price - x.cost);
    }
    return { qty, revenue, margin, unpriced };
  }
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const monthEnd = (key) => { const [y, m] = key.split('-').map(Number); return `${key}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };

  function profit(S, D = days(S)) {
    const opts = priceOpts(S);
    const soldEver = (i) => { for (let d = 1; d < D.n; d++) if (D.daily[i][d]) return true; return false; };
    const products = (pred) => new Set(opts.filter((x) => !x.o.gone && soldEver(x.i) && pred(x)).map((x) => x.o.product || x.o.item)).size;
    const priced = opts.some((x) => x.price != null);
    const noPrice = products((x) => x.price == null), noCost = products((x) => x.price != null && x.cost == null);
    // 카페24 월별 매출: 매출이 처음 있던 달부터
    const extAll = (S.monthly && S.monthly.rows) || [];
    const firstSale = extAll.findIndex((r) => r.net || r.paid || r.orders);
    const ext = firstSale < 0 ? [] : extAll.slice(firstSale);
    const hasExt = ext.length > 0;
    const dayVal = (d) => dayValue(opts, D, d);
    // 막대마다 그 기간의 날(first~last)과, 날마다 값이 하나라도 있는지(drill). 있으면 막대에 올리거나 눌러 일별로 본다
    const extDays = new Set(((S.daily && S.daily.rows) || []).map((r) => r.day));
    const ownFirst = iso(D.start + DAY), ownLast = iso(D.start + (D.n - 1) * DAY);
    const span = (b, first, last) => {
      b.first = first; b.last = last;
      let ext = false;
      for (const d of extDays) if (d >= first && d <= last) { ext = true; break; }
      b.drill = (D.covered > 0 && first <= ownLast && last >= ownFirst) || ext;
      return b;
    };
    const add = (bar, d) => { const v = dayVal(d); bar.qty += v.qty; bar.revenue += v.revenue; bar.margin += v.margin; };
    const base = { priced, noPrice, noCost, covered: D.covered, money: priced || hasExt, hasExt };
    if (D.covered < RULES.minDays && !hasExt) {
      const bar = { qty: 0, revenue: 0, margin: 0 };
      for (let d = 1; d < D.n; d++) add(bar, d);
      return { mode: 'wait', bars: [], sofar: bar, ...base };
    }
    const date = (d) => new Date(D.start + d * DAY);
    if (D.covered < RULES.monthlyFrom && !hasExt) {
      const bars = [];
      for (let k = Math.floor(D.covered / 7) - 1; k >= 0; k--) {
        const hi = D.n - 1 - 7 * k, lo = hi - 6, bar = { key: 'w' + k, source: 'own', qty: 0, revenue: 0, margin: 0, partial: false, current: false, from: date(lo), to: date(hi) };
        for (let d = lo; d <= hi; d++) add(bar, d);
        bar.label = `${bar.from.getUTCMonth() + 1}/${bar.from.getUTCDate()}~${bar.to.getUTCMonth() + 1}/${bar.to.getUTCDate()}`;
        bars.push(span(bar, iso(bar.from), iso(bar.to)));
      }
      bars.forEach((b, i) => { b.change = i ? changeOf(b, bars[i - 1]) : null; });
      return { mode: 'week', bars, ...base };
    }
    // 우리 셈의 달. 판매를 아는 첫날이 1일이 아니면 그달은 '일부'. 마지막 달이 그달 끝까지 차지 않았으면 '진행 중'
    const endOf = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
    const own = new Map();
    for (let d = 1; d < D.n; d++) {
      const t = date(d), key = `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`;
      if (!own.has(key)) own.set(key, { key, label: `${t.getUTCMonth() + 1}월`, year: t.getUTCFullYear(), source: 'own', qty: 0, revenue: 0, margin: 0, unpriced: 0, firstDay: t.getUTCDate(), lastDay: t.getUTCDate(), daily: [] });
      const m = own.get(key);
      m.lastDay = t.getUTCDate();
      const v = dayVal(d);
      m.qty += v.qty; m.revenue += v.revenue; m.margin += v.margin; m.unpriced += v.unpriced;
      m.daily[t.getUTCDate()] = v;
    }
    for (const m of own.values()) { m.partial = m.firstDay > 1; m.current = m.lastDay < endOf(m.year, Number(m.key.slice(5))); }
    // 카페24의 달. 읽은 날이 든 달은 그날까지라 '진행 중'
    const read = S.monthly && S.monthly.date ? S.monthly.date : null;
    const extBy = new Map(ext.map((r) => {
      const [y, mo] = r.month.split('-').map(Number);
      const upTo = read && read.slice(0, 7) === r.month ? Number(read.slice(8, 10)) : null;
      return [r.month, { key: r.month, label: `${mo}월`, year: y, source: 'cafe24', qty: null, revenue: r.net, margin: null, partial: false, current: upTo != null && upTo < endOf(y, mo), firstDay: 1, lastDay: upTo ?? endOf(y, mo), cafe24: r }];
    }));
    const keys = [...new Set([...own.keys(), ...extBy.keys()])].sort();
    const bars = keys.map((key) => {
      const o = own.get(key), e = extBy.get(key);
      const whole = o && !o.partial && priced && o.unpriced === 0;
      if (o && (whole || !e)) { o.ext = e ? e.cafe24 : null; return o; }
      return e;
    }).slice(-12);
    bars.forEach((m, i) => {
      const p = bars[i - 1];
      m.change = null;
      if (!p || p.partial || m.partial) return;
      if (p.source !== m.source) { m.crossSource = true; return; }
      if (m.source === 'cafe24') { if (!m.current) m.change = { qty: null, revenue: p.revenue ? (m.revenue - p.revenue) / p.revenue : null, margin: null }; return; }
      if (!m.current) { m.change = changeOf(m, p); return; }
      // 진행 중인 달은 지난달의 같은 날짜까지와 견준다
      const same = { qty: 0, revenue: 0, margin: 0 };
      for (let day = 1; day <= Math.min(m.lastDay, endOf(p.year, Number(p.key.slice(5)))); day++) { const v = p.daily[day]; if (v) { same.qty += v.qty; same.revenue += v.revenue; same.margin += v.margin; } }
      m.change = { ...changeOf(m, same), sameDays: m.lastDay };
    });
    for (const m of bars) { delete m.daily; delete m.unpriced; span(m, `${m.key}-01`, monthEnd(m.key)); }
    return { mode: 'month', bars, ...base };
  }
  /* 막대 하나(달이나 7일)의 날마다 값. 수익 변화에서 막대에 올리거나 누르면 그 기간의 일별 막대로 바뀐다.
     source: 그 막대와 같은 셈('own' 판매가 기준 어림, 'cafe24' 카페24 일별 매출). 그 셈에 그 기간의 날이 하나도 없으면 다른 셈. 둘 다 없으면 null.
     이번 달은 오늘(today, 'YYYY-MM-DD')까지만 센다. 일별 막대의 합이 달 막대와 같게, 날마다 값은 한 셈의 것만 쓴다.
     돌려주는 것: { source, days: [{ date, own: {qty, revenue, margin, span} | null, cafe24: {net, paid, …} | null }] }. null은 그날 자료가 없음(0원과 다르다) */
  function dayBars(S, D, bar, today) {
    const opts = priceOpts(S), ext = new Map(((S.daily && S.daily.rows) || []).map((r) => [r.day, r]));
    const last = today && bar.last > today ? today : bar.last, out = [];
    for (let t = parseDate(bar.first); iso(t) <= last; t += DAY) {
      const date = iso(t), d = Math.round((t - D.start) / DAY);
      const own = d >= 1 && d < D.n ? { ...dayValue(opts, D, d), span: D.span[d] || 1 } : null;
      out.push({ date, own, cafe24: ext.get(date) || null });
    }
    const has = (k) => out.some((x) => x[k]);
    const source = bar.source === 'cafe24' ? (has('cafe24') ? 'cafe24' : has('own') ? 'own' : null) : (has('own') ? 'own' : has('cafe24') ? 'cafe24' : null);
    return { source, days: out };
  }

  /* 고른 기간(달, 7일, 날)이 앞 기간과 얼마나 다른지와, 그 차이를 품목마다 나눈 것. 수익 그래프에서 기간을 고르면 그 아래에 보인다(흐름 후보 1).
     자료로 셀 수 있는 것만 낸다: 두 기간의 매출(판매가를 모르면 팔린 수)과 마진, 품목마다의 차이. 왜 달라졌는지는 이 자료로 알 수 없다.
     앞 기간: 달은 지난달(진행 중인 달이면 지난달의 같은 날까지), 7일은 그 전 7일, 날은 한 주 전 같은 요일.
     span: { kind: 'month'|'week'|'day', first, last(오늘까지로 자른 끝), source(막대의 셈) }.
     돌려주는 것: { kind, now: {from, to, qty, revenue, margin}, before: {...}|null, money, delta: {qty, revenue, margin}|null, ratio: {...}|null,
       items: [{ item, now, before, delta }] 차이가 큰 순(우리 셈일 때만), limits: [{ kind, … }] 한계, ext: 카페24 집계로만 견줬나 } */
  function explain(S, D, span) {
    const opts = priceOpts(S), priced = opts.some((x) => x.price != null);
    const at = (date) => Math.round((parseDate(date) - D.start) / DAY);
    const shift = (date, days) => iso(parseDate(date) + days * DAY);
    const monthEndOf = (date) => monthEnd(date.slice(0, 7));
    let from = span.first, to = span.last, bFrom, bTo;
    if (span.kind === 'month') {
      const prev = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10);
      bFrom = prev;
      // 다 찬 달은 지난달 전체와, 진행 중인 달은 지난달의 같은 날까지와(수익 변화의 증감과 같다)
      const len = to === monthEndOf(from) ? 31 : Number(to.slice(8, 10));
      bTo = `${prev.slice(0, 8)}${String(Math.min(len, Number(monthEndOf(prev).slice(8, 10)))).padStart(2, '0')}`;
    } else if (span.kind === 'week') { bFrom = shift(from, -7); bTo = shift(to, -7); } else { bFrom = shift(from, -7); bTo = shift(to, -7); }
    const days = (a, b) => { const out = []; for (let t = parseDate(a); t <= parseDate(b); t += DAY) out.push(at(iso(t))); return out; };
    const covered = (list) => list.filter((d) => d >= 1 && d < D.n);
    const P = days(from, to), Q = days(bFrom, bTo), Pc = covered(P), Qc = covered(Q);
    const sumOf = (list) => {
      const tot = { qty: 0, revenue: 0, margin: 0 }, by = new Map(), unpriced = new Set(), uncost = new Set();
      for (const x of opts) {
        let q = 0;
        for (const d of list) q += D.daily[x.i][d];
        if (!q) continue;
        const name = x.o.item, it = by.get(name) ?? { qty: 0, revenue: 0, margin: 0 };
        it.qty += q; tot.qty += q;
        if (x.price != null) { it.revenue += q * x.price; tot.revenue += q * x.price; } else unpriced.add(name);
        if (x.price != null && x.cost != null) { it.margin += q * (x.price - x.cost); tot.margin += q * (x.price - x.cost); } else if (x.price != null) uncost.add(name);
        by.set(name, it);
      }
      return { tot, by, unpriced, uncost };
    };
    const limits = [], money = priced;
    const key = money ? 'revenue' : 'qty';
    // 카페24 집계 막대이고 우리 자료가 그 기간을 다 담지 못하면, 카페24 월별 매출의 합계만 견준다(품목별 숫자는 없다)
    const ownWhole = Pc.length === P.length && P.length > 0;
    if (span.source === 'cafe24' && !ownWhole && span.kind === 'month') {
      const rows = (S.monthly && S.monthly.rows) || [], m = rows.find((r) => r.month === from.slice(0, 7)), b = rows.find((r) => r.month === bFrom.slice(0, 7));
      const partial = to < monthEndOf(from);
      limits.push({ kind: 'noItems' });
      if (partial) limits.push({ kind: 'running' });
      const now = { from, to, qty: null, revenue: m ? m.net : 0, margin: null };
      if (!b || partial) return { kind: span.kind, now, before: null, money: true, delta: null, ratio: null, items: [], limits: b ? limits : [...limits, { kind: 'noBase' }], ext: true };
      const before = { from: bFrom, to: monthEndOf(bFrom), qty: null, revenue: b.net, margin: null };
      return { kind: span.kind, now, before, money: true, delta: { qty: null, revenue: now.revenue - before.revenue, margin: null }, ratio: { qty: null, revenue: before.revenue ? (now.revenue - before.revenue) / before.revenue : null, margin: null }, items: [], limits, ext: true };
    }
    const a = sumOf(Pc), b = sumOf(Qc);
    const now = { from, to, ...a.tot };
    if (Pc.length < P.length) limits.push({ kind: 'partNow', have: Pc.length, need: P.length });
    if (Qc.length < Q.length) {
      limits.push({ kind: 'short', from: bFrom, to: bTo, have: Qc.length, need: Q.length });
      return { kind: span.kind, now, before: null, money, delta: null, ratio: null, items: [], limits, ext: false };
    }
    const before = { from: bFrom, to: bTo, ...b.tot };
    const delta = { qty: now.qty - before.qty, revenue: now.revenue - before.revenue, margin: now.margin - before.margin };
    const ratio = { qty: before.qty ? delta.qty / before.qty : null, revenue: before.revenue ? delta.revenue / before.revenue : null, margin: before.margin ? delta.margin / before.margin : null };
    const names = new Set([...a.by.keys(), ...b.by.keys()]);
    const items = [...names].map((item) => {
      const n = a.by.get(item) ?? { qty: 0, revenue: 0, margin: 0 }, p = b.by.get(item) ?? { qty: 0, revenue: 0, margin: 0 };
      return { item, now: n[key], before: p[key], delta: n[key] - p[key] };
    }).filter((x) => Math.abs(x.delta) > 1e-9).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta) || (x.item < y.item ? -1 : 1));
    const uncost = [...new Set([...a.uncost, ...b.uncost])], unpriced = [...new Set([...a.unpriced, ...b.unpriced])];
    if (money && unpriced.length) limits.push({ kind: 'noPrice', items: unpriced });
    if (money && uncost.length) limits.push({ kind: 'noCost', items: uncost });
    if (now.qty + before.qty < RULES.moneyMinQty) limits.push({ kind: 'few', qty: now.qty + before.qty });
    const spread = Math.max(0, ...P.filter((d) => d >= 1 && d < D.n).map((d) => D.span[d] || 1));
    if (span.kind === 'day' && spread > 1) limits.push({ kind: 'spread', days: spread });
    return { kind: span.kind, now, before, money, delta, ratio, items, limits, ext: false };
  }

  const changeOf = (a, b) => ({ qty: b.qty ? (a.qty - b.qty) / b.qty : null, revenue: b.revenue ? (a.revenue - b.revenue) / b.revenue : null, margin: b.margin ? (a.margin - b.margin) / b.margin : null });

  /* 알림: [{kind, level, text, action}] 급한 순(level이 클수록 위). today: 'YYYY-MM-DD'(이 PC의 오늘).
     action: {type:'item', item} 그 품목 줄로 / {type:'chat', text} 채팅 입력칸에 / {type:'ask', card} 사유 고르기 / {type:'fetch'} 재고 가져오기 */
  function alerts(S, today, D = days(S), list = items(S, D)) {
    const c = S.computed, out = [];
    const push = (kind, level, text, action) => out.push({ kind, level, text, action });
    // 재고 위험: 상품마다 종류별로 한 줄
    const byItem = new Map();
    c.options.forEach((o, i) => {
      if (o.gone) return;
      const recent28 = lastDays(D.daily[i], D.n, 28);
      const name = [o.color === '기본' ? '' : o.color, o.size === 'FREE' ? '' : o.size].filter(Boolean).join(' ');
      const safe = S.options[i].safe;
      let kind = null, note = '';
      if (o.left <= 0 && o.made > 0) { if (D.covered < RULES.minDays || recent28 > 0) kind = 'soldout'; }
      else if (o.alert_kind === 'reorder' && recent28 >= RULES.runOutMinQty) { kind = 'runout'; note = `재고 ${fmt(o.left)}장 · 주평균 판매 ${fmt1(o.rate4)}장`; }
      else if (safe > 0 && o.left > 0 && o.left <= safe) { kind = 'safe'; note = `재고 ${fmt(o.left)}장 · 안전재고 ${fmt(safe)}장`; }
      if (!kind) return;
      const k = o.item + '\u0001' + kind;
      if (!byItem.has(k)) byItem.set(k, { item: o.item, kind, opts: [] });
      byItem.get(k).opts.push({ name, note });
    });
    const LV = { soldout: 100, runout: 90, safe: 80 };
    const WHAT = { soldout: '품절', runout: '입고 전 품절 예상', safe: '안전재고 미달' };
    for (const g of byItem.values()) {
      const one = g.opts.length === 1, o = g.opts[0];
      const who = one ? [g.item, o.name].filter(Boolean).join(' ') : g.item;
      const text = one ? `${who} ${WHAT[g.kind]}${o.note ? ` · ${o.note}` : ''}` : `${who} ${g.opts.length}개 ${WHAT[g.kind]} · ${g.opts.map((x) => x.name || '기본').slice(0, 4).join(', ')}${g.opts.length > 4 ? ' …' : ''}`;
      push(g.kind, LV[g.kind], text, { type: 'item', item: g.item });
    }
    // 판매·수익 증감: 최근 7일과 그 전 7일
    if (D.covered >= 14) {
      const tot = (from, to) => {
        const t = { qty: 0, revenue: 0, margin: 0 };
        S.options.forEach((o, i) => {
          let q = 0;
          for (let d = Math.max(1, D.n - to); d < D.n - from; d++) q += D.daily[i][d];
          t.qty += q;
          if (o.price != null) t.revenue += q * Number(o.price);
          if (o.price != null && o.cost != null) t.margin += q * (Number(o.price) - Number(o.cost));
        });
        return t;
      };
      const a = tot(0, 7), b = tot(7, 14);
      const big = (x, y) => Math.abs(x - y) > RULES.changeRatio * Math.abs(y) && (y !== 0 || x !== 0);
      const qtyMoved = Math.abs(a.qty - b.qty) > RULES.changeMinQty && big(a.qty, b.qty);
      const money = a.qty + b.qty >= RULES.moneyMinQty;
      const revMoved = money && b.revenue > 0 && big(a.revenue, b.revenue);
      const marMoved = money && b.margin > 0 && big(a.margin, b.margin);
      if (qtyMoved || revMoved || marMoved) {
        const up = qtyMoved ? a.qty > b.qty : revMoved ? a.revenue > b.revenue : a.margin > b.margin;
        const part = (label, x, y, unit) => `${label} ${fmt(y)}${unit} → ${fmt(x)}${unit}${y ? ` (${pct(x, y) > 0 ? '+' : ''}${pct(x, y)}%)` : ''}`;
        const parts = [part('판매량', a.qty, b.qty, '장'), revMoved || (qtyMoved && b.revenue > 0) ? part('매출', a.revenue, b.revenue, '원') : null, marMoved ? part('마진', a.margin, b.margin, '원') : null].filter(Boolean);
        push(up ? 'up' : 'down', up ? 50 : 70, `최근 7일 판매 ${up ? '증가' : '감소'} (직전 7일 대비) · ${parts.join(', ')}`, { type: 'chat', text: up ? '최근 7일에 뭐가 많이 팔렸어?' : '최근 7일에 판매가 왜 줄었는지 품목별로 봐 줘' });
      }
      // 급상승 품목
      for (const x of list) {
        if (x.v.length < 2) continue;
        const before = x.v.slice(1, 3), base = sum(before) / before.length;
        if (x.v[0] >= RULES.jumpMinQty && x.v[0] >= RULES.jumpRatio * base && x.v[0] - base > RULES.jumpMinDiff) {
          push('jump', 60, `${x.item} 판매 급증 · 최근 7일 ${fmt(x.v[0])}장 (직전 ${before.length === 1 ? '7일' : `${before.length}주 평균`} ${fmt(base)}장)`, { type: 'item', item: x.item });
        }
      }
    }
    // 이력에 문제가 될 것
    const daysOld = today && S.last ? Math.round((parseDate(today) - parseDate(S.last.date)) / DAY) : 0;
    if (!S.example && daysOld >= RULES.staleDays) push('stale', 85, `마지막 재고 가져오기 ${daysOld}일 전 · 이후 판매 미반영`, { type: 'fetch' });
    // 직접 센 재고가 카페24와 다르거나 재고가 0보다 적은 품목(재고 탭의 '재고 불일치' 보기와 같은 품목)
    const mismatch = (c.options || []).filter((o) => !o.gone && (o.alert_kind === 'count' || o.alert_kind === 'negative')).length;
    if (mismatch) push('mismatch', 50, `재고 불일치 품목 ${mismatch}개`, { type: 'view', view: 'check' });
    for (const card of S.cards || []) push('unexplained', 45, `${card.label} 재고 ${fmt(Math.abs(card.qty))}장 ${card.qty > 0 ? '증가' : '감소'} · 사유 미확인`, { type: 'ask', card });
    if (!S.example) {
      const pr = profit(S, D);
      if (pr.noPrice) push('noprice', 32, `판매가 미등록 상품 ${pr.noPrice}개 · 매출에서 제외`, { type: 'chat', text: '판매가를 모르는 상품 알려 줘' });
      if (pr.noCost) push('nocost', 30, `원가 미등록 상품 ${pr.noCost}개 · 마진에서 제외`, { type: 'chat', text: '원가를 모르는 상품 알려 줘' });
      if (c.reorder_weeks == null && list.some((x) => x.pace > 0)) push('noreorder', 25, '리오더 기간 미입력 · 품절 예상 계산 불가', { type: 'chat', text: '리오더는 보통 ' });
      if (S.unused) push('unused', 20, `재고관리 미사용 품목 ${S.unused}개 · 계산에서 제외${S.unusedNames && S.unusedNames.length ? ` · ${S.unusedNames.slice(0, 3).join(', ')}${S.unused > 3 ? ' …' : ''}` : ''}`, { type: 'chat', text: '재고관리를 안 쓰는 품목은 어떻게 켜?' });
    }
    out.sort((a, b) => b.level - a.level);
    return out;
  }

  /* 점들을 둥글게 잇는 길(SVG path). 두 점 사이에서 오르거나 내리는 방향을 지키는 곡선(단조 3차 보간, Fritsch–Carlson)이라
     값 사이를 부풀리지 않고, 값이 모두 0 이상이면 0 아래로 내려가지 않는다. pts: [[x, y]] (x는 커지는 순) */
  function curve(pts) {
    const n = pts.length, f = (v) => v.toFixed(1);
    if (!n) return '';
    if (n < 3) return pts.map((p, i) => (i ? 'L' : 'M') + f(p[0]) + ' ' + f(p[1])).join(' ');
    const dx = [], m = [];
    for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = dx[i] ? (pts[i + 1][1] - pts[i][1]) / dx[i] : 0; }
    const t = [m[0]];
    for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
    t[n - 1] = m[n - 2];
    for (let i = 0; i < n - 1; i++) {
      if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
      const a = t[i] / m[i], b = t[i + 1] / m[i], h = a * a + b * b;
      if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
    }
    let d = 'M' + f(pts[0][0]) + ' ' + f(pts[0][1]);
    for (let i = 0; i < n - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], h = dx[i] / 3;
      d += ` C${f(x0 + h)} ${f(y0 + t[i] * h)} ${f(x1 - h)} ${f(y1 - t[i + 1] * h)} ${f(x1)} ${f(y1)}`;
    }
    return d;
  }

  root.Insight = { RULES, BADGES, DECISIONS, days, weeks, items, profit, dayBars, explain, alerts, badgeOf, curve };
})(typeof globalThis !== 'undefined' ? globalThis : this);
