// 받은 재고 파일들과 장부를 화면이 쓰는 모양(상품·품목·기록·물어볼 것)으로 바꾼다. 계산은 web/ledger.js가 한다.
import { KINDS, kindOf } from './book.mjs';
import { isOrderBased, isUnused, readNumbers, toInt } from './stockfile.mjs';

const DAY = 86400000;
const ms = (d) => Date.parse(d + 'T00:00:00Z');
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const monday = (t) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
const SEASON_WEEKS = 12;   // 이보다 오래 남을 품목은 '판매 부진'
const MIN_DAYS = 5;        // 이만큼 지나야 주평균 판매를 셈한다

export const TYPES = [
  { name: '초도', sign: 1, source: 'cafe24', desc: '처음 만들어 들어온 수량' },
  { name: '리오더', sign: 1, desc: '추가로 만들어 들어온 수량' },
  { name: '판매', sign: -1, source: 'cafe24', desc: '쇼핑몰에서 판매된 수량(환불은 뺐어요)' },
  { name: '환불', sign: 1, source: 'cafe24', desc: '팔린 것보다 돌아온 것이 더 많았던 수량' },
  { name: '지인 판매', sign: -1, desc: '쇼핑몰 밖에서 직접 판 수량' },
  { name: '씨딩', sign: -1, desc: '인플루언서 등에게 보낸 수량' },
  { name: '반품', sign: 1, desc: '돌아와서 다시 팔 수 있게 재고에 넣은 수량' },
  { name: '반품(판매 불가)', sign: -1, desc: '돌아왔지만 다시 팔 수 없어 재고에서 뺀 수량' },
  { name: '불량', sign: -1, desc: '보관하다 오염되거나 망가진 수량' },
  { name: '기타', sign: 0, source: 'other', desc: '' },
  { name: '미확인', sign: 0, source: 'other', desc: '' },
  { name: '빠짐', sign: 0, source: 'other', desc: '카페24 목록에서 없어진 품목의 남은 재고' },
];
const SIGN = Object.fromEntries(TYPES.map((t) => [t.name, t.sign]));

const SIZE = /^(x{0,4}[sl]|m|free|f|one ?size|os|\d{2,3}|\d(호|xl)?)$/i;
/* 품목명을 색상과 사이즈로 나눈다: '블랙/M' → ['블랙', 'M'] */
export function splitOption(option) {
  const parts = option.split(/\s*[/,]\s*/).map((p) => p.replace(/^[^=:]*[=:]\s*/, '').trim()).filter((p) => p && p !== '-');
  if (!parts.length) return ['기본', 'FREE'];
  if (parts.length === 1) return SIZE.test(parts[0]) ? ['기본', parts[0]] : [parts[0], 'FREE'];
  if (SIZE.test(parts[0]) && !SIZE.test(parts[1])) parts.splice(0, 2, parts[1], parts[0]);
  return [parts[0], parts.slice(1).join(' ')];
}

/* 사람에게 보일 이름: '코트 검정 M' */
export const labelOf = (o) => [o.item, o.color === '기본' ? '' : o.color, o.size === 'FREE' ? '' : o.size].filter(Boolean).join(' ');

/* 메모 앞의 견준 기간 '2026-03-02~2026-03-09 1530' */
function periodOf(memo) {
  const m = /(\d{4}-\d{2}-\d{2}(?: \d{4}(?:\d{2})?)?)\s*~\s*(\d{4}-\d{2}-\d{2}(?: \d{4}(?:\d{2})?)?)/.exec(memo);
  return m ? { from: m[1], to: m[2] } : null;
}
const sameSign = (a, b) => (a > 0) === (b > 0);

/* 품목 하나의 견준 기간들에서 이미 적은 것을 빼고 남은 수를 구한다.
   periods: [{from, to, toDate, explained}] (left를 채운다), rows: 장부 줄(날짜순). 돌려주는 것: 재고 셈에 넣을 줄 */
function settle(periods, rows, startDate) {
  for (const p of periods) p.left = p.explained;
  const loose = [], counted = [];
  for (const row of rows) {
    const mark = periodOf(row.메모);
    const exact = mark && periods.find((p) => p.from === mark.from && p.to === mark.to);
    if (exact) { exact.left -= row.수량; counted.push(row); continue; }
    if (row.날짜 < startDate) continue; // 시작점보다 앞의 일은 시작점 재고에 이미 들어 있다
    counted.push(row);
    loose.push({ row, qty: row.수량, mark });
  }
  // 말로 먼저 적어 둔 것("지인한테 1장")은 그 뒤 카페24 재고가 줄어든 것과 같은 일로 본다. 다시 묻지 않는다.
  // 카페24 재고를 안 고쳤으면 짝이 없이 남고, 대시보드의 재고가 카페24보다 그만큼 적게 보인다(실제로 나간 것이므로)
  for (const p of periods) {
    for (const l of loose) {
      if (!p.left) break;
      const inRange = l.mark ? p.from < l.mark.to && p.to > l.mark.from : l.row.날짜 <= p.toDate;
      if (!l.qty || !inRange || !sameSign(l.qty, p.left)) continue;
      const take = Math.sign(p.left) * Math.min(Math.abs(p.left), Math.abs(l.qty));
      p.left -= take; l.qty -= take;
    }
  }
  // 판매 숫자가 늦게 바뀌어 한 번은 비고 다음에는 남은 것은 서로 지운다
  for (let i = 1; i < periods.length; i++) if (periods[i].left && periods[i].left === -periods[i - 1].left) { periods[i].left = 0; periods[i - 1].left = 0; }
  return counted;
}

/* 견줄 지난 재고: 마지막 재고와 다른 날 가운데, 그날의 마지막 것들. 오래된 것부터 */
export function pastDays(snapshots) {
  const days = new Map();
  for (const s of snapshots) if (s.date < snapshots.at(-1).date) days.set(s.date, s);
  return [...days.values()];
}
/* 그 재고를 가져온 뒤에 팔린 것: Map(품목코드 → 수). 화면의 숫자와 채팅의 답이 모두 이것을 쓴다 */
export function soldSince(records, id) {
  const out = new Map();
  for (const r of records) {
    if (r.src !== 'cafe24' || r.at <= id || (r.type !== '판매' && r.type !== '환불')) continue;
    out.set(r.code, (out.get(r.code) ?? 0) + (r.type === '판매' ? r.qty : -r.qty));
  }
  return out;
}

/* snapshots: shop.readSnapshots()의 것, book: 장부 줄, counts: 실재고 줄, info: {name, reorderDays},
   goods: Map(상품코드 → {price, cost, category}) 판매가·원가·분류(goods.mjs가 합친 것),
   monthly: 카페24 월별 매출 { date: 읽은 날, rows } (shop.readMonthlyFile의 것, 없으면 null)
   daily: 카페24 일별 매출 { date: 읽은 날, rows: [{day, …}] } (shop.readDailyFile의 것, 없으면 null) */
export function build({ snapshots, book = [], counts = [], info = {}, goods = new Map(), monthly = null, daily = null }) {
  if (!snapshots.length) return null;
  const first = snapshots[0], last = snapshots.at(-1);
  const chains = new Map(), seen = new Set();
  const records = [], stockOf = new Map();
  const push = (code, date, type, qty, src, extra = {}) => {
    if (!qty) return;
    records.push({ code, date, type, qty, src, memo: '', ...extra });
    stockOf.set(code, (stockOf.get(code) ?? 0) + (extra.sign ?? SIGN[type]) * qty);
  };

  snapshots.forEach((snap, i) => {
    for (const [code, row] of snap.rows) {
      if (snap.bad.has(code) || isUnused(row)) continue;
      const [stock, total] = readNumbers(row);
      if (stock === null || total === null) continue;
      const c = chains.get(code);
      const now = { row, stock, total, at: i, id: snap.id, date: snap.date };
      if (!c) {
        // 새로 등록한 품목이면 팔린 것이 모두 지난번 뒤의 일이다. 그 밖에는 언제 팔렸는지 모르니 시작점으로 삼는다
        const src = i > 0 && !seen.has(code) ? 'cafe24' : 'base';
        push(code, snap.date, '초도', stock + total, src, { at: snap.id });
        push(code, snap.date, total > 0 ? '판매' : '환불', Math.abs(total), src, { at: snap.id, ...(src === 'cafe24' ? { from: snapshots[i - 1].date } : {}) });
        chains.set(code, { ...now, start: snap.date, periods: [] });
        continue;
      }
      const sold = total - c.total;
      // from: 이 판매가 일어난 기간의 시작(지난번에 가져온 날). 품목별 추이와 수익은 이 기간에 고르게 나눠 센다
      push(code, snap.date, sold > 0 ? '판매' : '환불', Math.abs(sold), 'cafe24', { at: snap.id, from: c.date });
      c.periods.push({ from: c.id, to: snap.id, fromDate: c.date, toDate: snap.date, explained: stock - c.stock + sold, orderBased: isOrderBased(row) });
      Object.assign(c, now);
    }
    for (const code of snap.rows.keys()) seen.add(code);
  });

  // 지금 있는 품목을 카페24에 나온 순서대로, 그 뒤에 없어진 품목(지웠거나 재고관리를 끈 것). 없어진 품목도 지난 판매는 남는다
  const here = [...last.rows.keys()].filter((code) => chains.get(code)?.id === last.id);
  const gone = new Set([...chains.keys()].filter((code) => chains.get(code).id !== last.id));
  const products = new Map();   // 상품명 → 상품코드들
  const alive = new Set(here.map((code) => chains.get(code).row.상품코드));
  for (const code of here) { const { row } = chains.get(code); products.set(row.상품명, (products.get(row.상품명) ?? new Set()).add(row.상품코드)); }

  const bookBy = new Map();
  for (const r of [...book].sort((a, b) => (a.날짜 < b.날짜 ? -1 : a.날짜 > b.날짜 ? 1 : 0))) {
    if (!bookBy.has(r.품목코드)) bookBy.set(r.품목코드, []);
    bookBy.get(r.품목코드).push(r);
  }
  const countBy = new Map(counts.map((r) => [r.품목코드, r]));

  const cutoff = ms(last.date) - 28 * DAY;
  const options = [], used = new Set(), cards = [];
  for (const code of [...here, ...gone]) {
    const c = chains.get(code), { row } = c, isGone = gone.has(code);
    const name = row.상품명 || row.상품코드;
    const item = name + (!isGone && products.get(row.상품명).size > 1 ? ` (${row.상품코드})` : '') + (alive.has(row.상품코드) ? '' : ' (삭제된 품목)');
    let [color, size] = splitOption(row.품목명);
    const taken = () => used.has([item, color, size].join('\u0001'));
    if (taken()) [color, size] = [row.품목명, 'FREE'];
    while (taken()) size += "'";
    used.add([item, color, size].join('\u0001'));

    // 최근 4주에 걸친 견준 기간이 실제로 며칠인지. 자료가 짧으면 그만큼으로만 나눈다
    const recent = c.periods.filter((p) => ms(p.toDate) > cutoff);
    const rateDays = recent.length ? (ms(last.date) - ms(recent[0].fromDate)) / DAY : 0;
    const count = isGone ? null : countBy.get(code);
    const g = goods.get(row.상품코드) ?? {};
    const o = {
      code, item, color, size, product: row.상품코드, name, option: row.품목명, gone: isGone, price: g.price ?? null, cost: g.cost ?? null, category: g.category ?? '', image: g.image ?? '',
      safe: isGone ? null : toInt(row.안전재고 ?? '') ?? null,
      counted: count ? count.수량 : null, counted_date: count ? count.날짜 : null,
      rate_days: !isGone && rateDays >= MIN_DAYS ? rateDays : null,
    };
    options.push(o);

    for (const r of settle(c.periods, bookBy.get(code) ?? [], c.start)) {
      const { cells, ...row } = r;
      push(code, r.날짜, kindOf(r.종류) in KINDS ? kindOf(r.종류) : '기타', Math.abs(r.수량), 'book', { sign: Math.sign(r.수량), memo: r.메모, row });
    }
    for (const p of c.periods) {
      if (!p.left) continue;
      push(code, p.toDate, '미확인', Math.abs(p.left), 'open', { sign: Math.sign(p.left) });
      if (!isGone) cards.push({ code, label: labelOf(o), qty: p.left, from: p.from, to: p.to, orderBased: p.orderBased, justRead: p.to === last.id && p.left < 0 && p.left >= -2 });
    }
    // 없어진 품목의 재고는 없어진 날 0으로 만든다
    const rest = stockOf.get(code) ?? 0;
    if (isGone) push(code, snapshots[c.at + 1].date, '빠짐', Math.abs(rest), 'gone', { sign: -Math.sign(rest) });
  }
  cards.sort((a, b) => (a.to === b.to ? Math.abs(b.qty) - Math.abs(a.qty) : a.to < b.to ? 1 : -1));

  const byCode = new Map(options.map((o) => [o.code, o]));
  records.forEach((r, i) => { const { item, color, size } = byCode.get(r.code); Object.assign(r, { id: i + 1, item, color, size }); });

  // 판매 흐름 그래프: 시작점이 든 주부터, 길어도 최근 12주
  const end = ms(last.date);
  const start = Math.max(monday(ms(first.date)), monday(end) - (SEASON_WEEKS - 1) * 7 * DAY);
  const prev = pastDays(snapshots).at(-1) ?? null;
  return {
    example: false,
    settings: {
      title: info.name || '매장', as_of: last.date, season_start: iso(start),
      chart_weeks: Math.round((monday(end) - start) / (7 * DAY)) + 1, weeks: SEASON_WEEKS,
      reorder_weeks: info.reorderDays ? info.reorderDays / 7 : null,
      types: TYPES, categories: [], notice: '',
    },
    options, records, cards,
    start: first.date, last: { id: last.id, date: last.date, at: last.mtime }, prev: prev && { id: prev.id, date: prev.date },
    lastSold: prev && [...soldSince(records, prev.id).values()].reduce((a, b) => a + b, 0),
    monthly, daily,
    unused: [...last.rows.values()].filter(isUnused).length,
    unusedNames: [...new Set([...last.rows.values()].filter(isUnused).map((r) => labelOf({ item: r.상품명 || r.상품코드, ...Object.fromEntries(['color', 'size'].map((k, i) => [k, splitOption(r.품목명)[i]])) })))].slice(0, 10),
    unread: [...last.rows].filter(([code, row]) => chains.get(code)?.id !== last.id && !isUnused(row)).length,
  };
}
