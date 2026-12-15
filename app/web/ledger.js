/* 재고 계산. 화면이 브라우저에서 이 파일로 셈하고, 시험은 Node에서 같은 파일을 불러 쓴다.

   기록 한 줄의 src는 어디서 왔는지다.
   - base:   시작점. 처음 가져온 재고와 그때까지 팔린 수. 재고와 소진율에는 들어가고, 판매 흐름과 주평균 판매에는 들어가지 않는다
   - cafe24: 두 번 가져온 재고를 견주어 나온 판매·환불
   - book:   장부(기록.csv)에 적은 것
   - open:   아직 까닭을 모르는 차이. 재고가 카페24와 맞도록 셈에만 넣고 목록에는 보이지 않는다
   sign이 있으면 종류의 sign 대신 쓴다 */
(function (root) {
  'use strict';
  // 계산식이 직접 참조하는 종류 이름. settings의 types에 반드시 있어야 한다
  // 판매는 카페24의 총 누적 판매량(환불을 뺀 수)이 늘어난 만큼, 환불은 줄어든 만큼이다. 그래서 장부의 '반품'은 재고만 바꾼다
  const T_FIRST = '초도', T_REORDER = '리오더', T_SALE = '판매', T_DIRECT = '지인 판매', T_REFUND = '환불';
  const REQUIRED_TYPES = [T_FIRST, T_REORDER, T_SALE, T_DIRECT, T_REFUND];
  const DAY = 86400000;

  const key = (o) => o.item + '\u0001' + o.color + '\u0001' + o.size;
  const toInt = (v) => Math.trunc(Number(v));
  // 한 장의 마진. 판매가나 원가를 모르면 0(마진에 넣지 않는다). 모르는 원가를 0으로 셈하면 매출이 모두 마진이 된다
  const unitMargin = (o) => (o.price == null || o.price === '' || o.cost == null || o.cost === '' ? 0 : toInt(o.price) - toInt(o.cost));
  const pad = (n) => String(n).padStart(2, '0');

  /* 'YYYY-MM-DD' → UTC 자정 ms. 틀린 날짜면 NaN. 시간대 영향을 받지 않도록 UTC로만 센다 */
  function parseDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s).trim());
    if (!m) return NaN;
    const y = +m[1], mo = +m[2], d = +m[3];
    const ms = Date.UTC(y, mo - 1, d);
    const dt = new Date(ms);
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return NaN;
    return ms;
  }
  function fmtDate(ms) {
    const d = new Date(ms);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  function compute(settings, options, records) {
    const types = settings.types.map((t) => t.name);
    const sign = {};
    for (const t of settings.types) sign[t.name] = toInt(t.sign);
    const missing = REQUIRED_TYPES.filter((t) => !(t in sign));
    if (missing.length) throw new Error('settings의 types에 ' + missing.join(', ') + ' 이(가) 없습니다');
    const signOf = (r) => (r.sign != null ? r.sign : sign[r.type] || 0);
    const reorderWeeks = settings.reorder_weeks == null ? null : Number(settings.reorder_weeks); // 모르면 null: 리오더 알림을 내지 않는다
    const seasonWeeks = toInt(settings.weeks == null ? 12 : settings.weeks);
    const dated = records.map((r) => {
      const ms = parseDate(r.date);
      if (Number.isNaN(ms)) throw new Error('날짜가 틀린 기록이 있습니다: ' + r.date);
      return [ms, r];
    });
    // 기준일: 마지막으로 재고를 가져온 날
    const end = parseDate(settings.as_of);
    const cutoff = end - 28 * DAY;

    const byKey = new Map();
    for (const x of dated) { const k = key(x[1]); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(x); }

    const outOptions = [];
    for (const o of options) {
      const k = key(o);
      const mine = byKey.get(k) || [];
      const totals = {};
      for (const t of types) totals[t] = 0;
      for (const [, r] of mine) totals[r.type] = (totals[r.type] || 0) + toInt(r.qty);
      let left = 0, outOther = 0;
      for (const [, r] of mine) {
        const move = signOf(r) * toInt(r.qty);
        left += move;
        if (move < 0 && r.src === 'book' && r.type !== T_DIRECT) outOther -= move;
      }
      const made = totals[T_FIRST] + totals[T_REORDER];
      const sold = totals[T_SALE] + totals[T_DIRECT] - totals[T_REFUND];
      const soldRatio = made > 0 ? sold / made : null;
      // 주평균 판매: 최근 4주 판매를 그 판매가 모인 날수로 나눈다. 자료가 모자라면(rate_days 없음) 아직 모른다
      const known = o.rate_days > 0;
      let rate4 = 0;
      if (known) {
        let s = 0;
        for (const [d, r] of mine) if (r.type === T_SALE && r.src !== 'base' && d > cutoff) s += toInt(r.qty);
        rate4 = s / (o.rate_days / 7);
      }
      const weeksLeft = rate4 ? left / rate4 : null;
      const counted = o.counted != null && o.counted !== '' ? toInt(o.counted) : null;
      // 실재고는 조사일까지의 재고와 비교한다
      const countedDate = o.counted_date || null;
      let leftAtCount = left;
      if (countedDate) {
        const cd = parseDate(countedDate);
        if (Number.isNaN(cd)) throw new Error('조사일이 틀렸습니다: ' + countedDate);
        leftAtCount = 0;
        for (const [d, r] of mine) if (d <= cd) leftAtCount += signOf(r) * toInt(r.qty);
      }
      const diff = counted != null ? counted - leftAtCount : null;
      let alert, alertKind;
      if (o.gone) { alert = ''; alertKind = ''; } // 카페24에서 없어진 품목
      else if (left < 0) { alert = '재고가 0보다 적어요'; alertKind = 'negative'; }
      else if (counted != null && counted !== leftAtCount) { alert = '센 수와 ' + Math.abs(counted - leftAtCount) + '장 달라요'; alertKind = 'count'; }
      else if (reorderWeeks != null && rate4 > 0 && left <= rate4 * reorderWeeks) { alert = '리오더 검토'; alertKind = 'reorder'; }
      else { alert = ''; alertKind = ''; }
      // 상태: 소진 예상 기준
      let status;
      if (o.gone) status = 'gone';
      else if (left <= 0 && made > 0) status = 'soldout';
      else if (!known) status = 'unknown';
      else if (rate4 === 0 || weeksLeft > seasonWeeks) status = 'stale';
      else if (reorderWeeks == null) status = 'unknown'; // 리오더가 며칠 걸리는지 모르면 넉넉한지 말할 수 없다
      else if (weeksLeft <= reorderWeeks) status = 'urgent';
      else if (weeksLeft <= reorderWeeks * 2) status = 'thin';
      else status = 'ok';
      const netSales = totals[T_SALE] - totals[T_REFUND];
      const price = toInt(o.price), cost = toInt(o.cost);
      outOptions.push({
        item: o.item, color: o.color, size: o.size, price: o.price == null ? null : price, cost: o.cost == null ? null : cost, counted, counted_date: countedDate, left_at_count: counted != null ? leftAtCount : null,
        totals, left, diff,
        reorders: mine.filter((x) => x[1].type === T_REORDER).length,
        made, first: totals[T_FIRST], sold, out_other: outOther,
        sold_ratio: soldRatio, rate4, weeks_left: weeksLeft,
        alert, alert_kind: alertKind, status,
        revenue: netSales * price,
        margin: netSales * unitMargin(o),
        code: o.code, option: o.option, gone: !!o.gone, category: o.category || '', image: o.image || '', known,
        soldout: !o.gone && made > 0 && left <= 0,
      });
    }

    // 품목 합계: options에 나온 순서대로
    const items = [];
    const itemNames = [];
    for (const o of options) if (!itemNames.includes(o.item)) itemNames.push(o.item);
    for (const name of itemNames) {
      const rows = outOptions.filter((x) => x.item === name);
      const sum = (f) => rows.reduce((a, x) => a + x[f], 0);
      const made = sum('made'), sold = sum('sold'), revenue = sum('revenue'), margin = sum('margin');
      items.push({
        item: name, made, first: sum('first'), sold, left: sum('left'), out_other: sum('out_other'),
        sold_ratio: made > 0 ? sold / made : null,
        revenue, margin,
        cost_ratio: revenue ? (revenue - margin) / revenue : null,
        options: rows.length,
        reorder_alerts: rows.filter((x) => x.alert_kind === 'reorder').length,
        check_alerts: rows.filter((x) => x.alert_kind === 'negative' || x.alert_kind === 'count').length,
      });
    }

    // 카테고리별 집계 (기획 카드). 순서는 settings.categories, 없으면 나온 순서
    const catOrder = [];
    for (const c of (settings.categories || [])) if (c && !catOrder.includes(c)) catOrder.push(c);
    for (const x of outOptions) if (x.category && !catOrder.includes(x.category)) catOrder.push(x.category);
    const categories = [];
    for (const cat of catOrder) {
      const rows = outOptions.filter((x) => x.category === cat);
      if (!rows.length) continue;
      const sum = (f) => rows.reduce((a, x) => a + x[f], 0);
      const made = sum('made'), sold = sum('sold'), revenue = sum('revenue'), margin = sum('margin');
      const names = [];
      for (const x of rows) if (!names.includes(x.item)) names.push(x.item);
      categories.push({
        category: cat, sku_count: rows.length, soldout_count: rows.filter((x) => x.soldout).length,
        made, first: sum('first'), sold, left: sum('left'), out_other: sum('out_other'),
        sold_ratio: made > 0 ? sold / made : null, revenue, margin,
        cost_ratio: revenue ? (revenue - margin) / revenue : null,
        items: names,
      });
    }

    // 주별: 시즌 시작 월요일부터 weeks주, [월요일, 다음 월요일) 구간
    const start = parseDate(settings.season_start);
    if (Number.isNaN(start)) throw new Error('settings의 season_start가 틀렸습니다');
    const idxOf = {};
    options.forEach((o, i) => { idxOf[key(o)] = i; });
    const weeks = [];
    const nWeeks = toInt(settings.chart_weeks == null ? seasonWeeks : settings.chart_weeks);
    for (let w = 0; w < nWeeks; w++) {
      const a = start + 7 * w * DAY, b = a + 7 * DAY;
      const sales = {};
      for (const n of itemNames) sales[n] = 0;
      const optSales = options.map(() => 0), optReturns = options.map(() => 0);
      for (const [d, r] of dated) {
        if (!(a <= d && d < b) || r.src === 'base' || !(key(r) in idxOf)) continue;
        if (r.type === T_SALE) { sales[r.item] += toInt(r.qty); optSales[idxOf[key(r)]] += toInt(r.qty); }
        else if (r.type === T_REFUND) optReturns[idxOf[key(r)]] += toInt(r.qty);
      }
      const opts = options.map((o, i) => {
        const net = optSales[i] - optReturns[i];
        return { sales: optSales[i], revenue: net * toInt(o.price), margin: net * unitMargin(o) };
      });
      const byItem = {};
      for (const n of itemNames) byItem[n] = { sales: 0, revenue: 0, margin: 0 };
      const byCat = {};
      for (const c of categories) byCat[c.category] = { sales: 0, revenue: 0, margin: 0 };
      options.forEach((o, i) => {
        for (const f of ['sales', 'revenue', 'margin']) {
          byItem[o.item][f] += opts[i][f];
          if ((o.category || '') in byCat) byCat[o.category || ''][f] += opts[i][f];
        }
      });
      const ad = new Date(a);
      weeks.push({ start: fmtDate(a), label: (ad.getUTCMonth() + 1) + '/' + ad.getUTCDate(), sales, items: byItem, categories: byCat, options: opts });
    }

    const totalMade = items.reduce((s, it) => s + it.made, 0);
    const totalSold = items.reduce((s, it) => s + it.sold, 0);
    const summary = {
      revenue: items.reduce((s, it) => s + it.revenue, 0),
      margin: items.reduce((s, it) => s + it.margin, 0),
      made: totalMade, sold: totalSold, left: items.reduce((s, it) => s + it.left, 0),
      sold_ratio: totalMade > 0 ? totalSold / totalMade : null,
      reorder_alerts: outOptions.filter((x) => x.alert_kind === 'reorder').length,
      check_alerts: outOptions.filter((x) => x.alert_kind === 'negative' || x.alert_kind === 'count').length,
      status_counts: { soldout: 0, urgent: 0, thin: 0, ok: 0, stale: 0, unknown: 0, gone: 0 },
    };
    for (const x of outOptions) summary.status_counts[x.status] += 1;

    const first = dated.length ? Math.min(...dated.map((x) => x[0])) : null;
    return {
      start_date: first != null ? fmtDate(first) : null,
      end_date: fmtDate(end),
      reorder_weeks: reorderWeeks,
      types,
      options: outOptions,
      items,
      categories,
      summary,
      weekly: { start: fmtDate(start), weeks },
    };
  }

  /* 하루 단위 판매 흐름 (개요 '판매 흐름'의 일별·누적). 규칙은 주별(compute의 weekly)과 같고, 기준일까지만 그린다.
     돌려주는 것: { start, days: [{date, label, dow}], options: [{sales: [..], revenue: [..], margin: [..]}] } (options 순서 그대로) */
  function daily(settings, options, records) {
    const start = parseDate(settings.season_start);
    if (Number.isNaN(start)) throw new Error('settings의 season_start가 틀렸습니다');
    const n = Math.max(1, Math.round((parseDate(settings.as_of) - start) / DAY) + 1);
    const idxOf = {};
    options.forEach((o, i) => { idxOf[key(o)] = i; });
    const zeros = () => new Array(n).fill(0);
    const sales = options.map(zeros), returns = options.map(zeros);
    for (const r of records) {
      const isSale = r.type === T_SALE, isReturn = r.type === T_REFUND;
      if (!(isSale || isReturn) || r.src === 'base' || !(key(r) in idxOf)) continue;
      const d = Math.round((parseDate(r.date) - start) / DAY);
      if (!(d >= 0 && d < n)) continue;
      (isSale ? sales : returns)[idxOf[key(r)]][d] += toInt(r.qty);
    }
    const days = [];
    for (let d = 0; d < n; d++) {
      const dt = new Date(start + d * DAY);
      days.push({ date: fmtDate(start + d * DAY), label: (dt.getUTCMonth() + 1) + '/' + dt.getUTCDate(), dow: dt.getUTCDay() });
    }
    const opts = options.map((o, i) => {
      const price = toInt(o.price), unit = unitMargin(o);
      return {
        sales: sales[i],
        revenue: sales[i].map((q, d) => (q - returns[i][d]) * price),
        margin: sales[i].map((q, d) => (q - returns[i][d]) * unit),
      };
    });
    return { start: fmtDate(start), days, options: opts };
  }

  /* 한 상품(색상·사이즈 합계)의 하루 단위 흐름 (개요 '만든 것과 판매 추이'). 상품의 첫 기록 날부터 마지막 날까지.
     sold: 그날 판매(판매 + 지인 판매 − 환불, 시작점은 빼고), cum: 누적 판매(시작점까지 팔린 수에서 시작),
     stock: 그날 끝의 재고, ceiling: 누적 입고(초도 + 리오더).
     steps: 입고가 있던 날·종류마다 하나 {i, date, kind: '시작점'|'초도'|'리오더', n(리오더 순번, 날짜 순), qty}.
     마지막 날의 cum·stock·ceiling은 compute의 상품 sold·left·made와 같다 */
  function itemFlow(settings, options, records, item) {
    const sign = {};
    for (const t of settings.types) sign[t.name] = toInt(t.sign);
    const mine = new Set(options.filter((o) => o.item === item).map(key));
    const rows = records.filter((r) => mine.has(key(r))).map((r) => [parseDate(r.date), r]).filter((x) => !Number.isNaN(x[0]));
    if (!rows.length) return { days: [], sold: [], cum: [], stock: [], ceiling: [], steps: [] };
    const start = Math.min(...rows.map((x) => x[0])), end = Math.max(parseDate(settings.as_of), ...rows.map((x) => x[0]));
    const n = Math.round((end - start) / DAY) + 1;
    const zeros = () => new Array(n).fill(0);
    const soldD = zeros(), baseD = zeros(), stockD = zeros(), inD = zeros();
    const stepAt = {};
    for (const [d, r] of rows) {
      const i = Math.round((d - start) / DAY), q = toInt(r.qty);
      stockD[i] += (r.sign != null ? r.sign : sign[r.type] || 0) * q;
      const soldAt = r.src === 'base' ? baseD : soldD;
      if (r.type === T_SALE || r.type === T_DIRECT) soldAt[i] += q;
      else if (r.type === T_REFUND) soldAt[i] -= q;
      if (r.type === T_FIRST || r.type === T_REORDER) {
        inD[i] += q;
        const kind = r.src === 'base' ? '시작점' : r.type;
        const sk = i + kind;
        const st = stepAt[sk] || (stepAt[sk] = { i, date: fmtDate(d), kind, n: 0, qty: 0 });
        st.qty += q;
      }
    }
    // 날짜 순, 같은 날이면 초도가 먼저
    const steps = Object.values(stepAt).sort((a, b) => a.i - b.i || (a.kind === T_REORDER ? 1 : -1));
    let k = 0;
    for (const st of steps) if (st.kind === T_REORDER) st.n = ++k;
    const days = [], cum = [], stock = [], ceiling = [];
    let c = 0, s = 0, h = 0;
    for (let i = 0; i < n; i++) {
      c += soldD[i] + baseD[i]; s += stockD[i]; h += inD[i];
      cum.push(c); stock.push(s); ceiling.push(h);
      const dt = new Date(start + i * DAY);
      days.push({ date: fmtDate(start + i * DAY), label: (dt.getUTCMonth() + 1) + '/' + dt.getUTCDate(), dow: dt.getUTCDay() });
    }
    return { days, sold: soldD, cum, stock, ceiling, steps };
  }

  /* 화면이 쓰는 전부: 받은 것 + 계산 결과. 기록은 최근이 위 */
  function state(data) {
    const recs = data.records.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
    return Object.assign({}, data, { records: recs, computed: compute(data.settings, data.options, data.records) });
  }

  root.Ledger = { compute, daily, itemFlow, state, parseDate, fmtDate };
})(typeof globalThis !== 'undefined' ? globalThis : this);
