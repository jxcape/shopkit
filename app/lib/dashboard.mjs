// 받은 재고 파일들과 장부를 화면이 쓰는 모양(상품·품목·기록·물어볼 것)으로 바꾼다. 계산은 web/ledger.js가 한다.
import { isOrderBased, isUnused, keyOf, readNumbers, splitKey } from './compare.mjs';
import { KINDS } from './book.mjs';

const DAY = 86400000;
const ms = (d) => Date.parse(d + 'T00:00:00Z');
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const monday = (t) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
const SEASON_WEEKS = 12;   // 이보다 오래 남을 품목은 '판매 부진'
const MIN_DAYS = 5;        // 이만큼 지나야 주평균 판매를 셈한다

export const TYPES = [
  { name: '초도', sign: 1, source: 'cafe24', desc: '처음 만들어 들어온 수량' },
  { name: '리오더', sign: 1, desc: '추가로 만들어 들어온 수량' },
  { name: '판매', sign: -1, source: 'cafe24', desc: '쇼핑몰에서 팔린 수량(환불은 뺐어요)' },
  { name: '환불', sign: 1, source: 'cafe24', desc: '팔린 것보다 돌아온 것이 더 많았던 수량' },
  { name: '지인 판매', sign: -1, desc: '쇼핑몰 밖에서 직접 판 수량' },
  { name: '씨딩', sign: -1, desc: '인플루언서 등에게 보낸 수량' },
  { name: '반품', sign: 1, desc: '돌아와서 다시 팔 수 있게 재고에 넣은 수량' },
  { name: '반품(판매 불가)', sign: -1, desc: '돌아왔지만 다시 팔 수 없어 재고에서 뺀 수량' },
  { name: '불량', sign: -1, desc: '보관하다 오염되거나 망가진 수량' },
  { name: '기타', sign: 0, source: 'other', desc: '' },
  { name: '모름', sign: 0, source: 'other', desc: '' },
];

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
      const inRange = l.mark ? p.from >= l.mark.from && p.to <= l.mark.to : l.row.날짜 <= p.toDate;
      if (!l.qty || !inRange || !sameSign(l.qty, p.left)) continue;
      const take = Math.sign(p.left) * Math.min(Math.abs(p.left), Math.abs(l.qty));
      p.left -= take; l.qty -= take;
    }
  }
  // 판매 숫자가 늦게 바뀌어 한 번은 비고 다음에는 남은 것은 서로 지운다
  for (let i = 1; i < periods.length; i++) if (periods[i].left && periods[i].left === -periods[i - 1].left) { periods[i].left = 0; periods[i - 1].left = 0; }
  return counted;
}

/* snapshots: shop.readSnapshots()의 것, book: 장부 줄, counts: 실재고 줄, info: {name, reorderDays} */
export function build({ snapshots, book = [], counts = [], info = {} }) {
  if (!snapshots.length) return null;
  const first = snapshots[0], last = snapshots.at(-1);
  const chains = new Map(), seenKeys = new Set(), seenCodes = new Set();
  const records = [];
  const push = (key, date, type, qty, src, extra) => { if (qty) records.push({ key, date, type, qty, src, memo: '', ...extra }); };

  snapshots.forEach((snap, i) => {
    const keys = [];
    for (const [key, row] of snap.rows) {
      const [code] = splitKey(key);
      keys.push([key, code]);
      if (snap.bad.has(key) || isUnused(row)) continue;
      const [stock, total, wrong] = readNumbers('', key, row);
      if (wrong.length) continue;
      const c = chains.get(key);
      if (!c) {
        // 새로 등록한 상품이면 팔린 것이 모두 지난번 뒤의 일이다. 그 밖에는 언제 팔렸는지 모르니 시작점으로 삼는다
        const src = i > 0 && !seenCodes.has(code) ? 'cafe24' : 'base';
        push(key, snap.date, '초도', stock + total, src);
        push(key, snap.date, total > 0 ? '판매' : '환불', Math.abs(total), src);
        chains.set(key, { stock, total, id: snap.id, date: snap.date, start: snap.date, periods: [] });
        continue;
      }
      const sold = total - c.total;
      push(key, snap.date, sold > 0 ? '판매' : '환불', Math.abs(sold), 'cafe24');
      c.periods.push({ from: c.id, to: snap.id, fromDate: c.date, toDate: snap.date, explained: stock - c.stock + sold, sold, orderBased: isOrderBased(row) });
      Object.assign(c, { stock, total, id: snap.id, date: snap.date });
    }
    for (const [key, code] of keys) { seenKeys.add(key); seenCodes.add(code); }
  });

  const nameCodes = new Map();
  for (const [key, row] of last.rows) {
    if (!nameCodes.has(row.상품명)) nameCodes.set(row.상품명, new Set());
    nameCodes.get(row.상품명).add(splitKey(key)[0]);
  }
  const bookBy = new Map();
  for (const r of [...book].sort((a, b) => (a.날짜 < b.날짜 ? -1 : a.날짜 > b.날짜 ? 1 : 0))) {
    const key = keyOf(r.상품코드, r.품목명);
    if (!bookBy.has(key)) bookBy.set(key, []);
    bookBy.get(key).push(r);
  }
  const countBy = new Map(counts.map((r) => [keyOf(r.상품코드, r.품목명), r]));

  const cutoff = ms(last.date) - 28 * DAY;
  const options = [], used = new Set(), cards = [], shown = new Set();
  for (const [key, row] of last.rows) {
    const c = chains.get(key);
    if (!c || c.id !== last.id) continue;
    const [code, option] = splitKey(key);
    const name = row.상품명 || code;
    let [color, size] = splitOption(option);
    let item = nameCodes.get(row.상품명)?.size > 1 ? `${name} (${code})` : name;
    if (used.has([item, color, size].join('\u0001'))) [color, size] = [option, 'FREE'];
    while (used.has([item, color, size].join('\u0001'))) size += "'";
    used.add([item, color, size].join('\u0001'));
    shown.add(key);

    // 최근 4주에 걸친 견준 기간이 실제로 며칠인지. 자료가 짧으면 그만큼으로만 나눈다
    const recent = c.periods.filter((p) => ms(p.toDate) > cutoff);
    const rateDays = recent.length ? (ms(last.date) - ms(recent[0].fromDate)) / DAY : 0;
    const count = countBy.get(key);
    const o = {
      item, color, size, code, option, name, price: null, cost: null, category: '', image: '',
      counted: count ? count.수량 : null, counted_date: count ? count.날짜 : null,
      rate_days: rateDays >= MIN_DAYS ? rateDays : null,
    };
    options.push(o);

    for (const r of settle(c.periods, bookBy.get(key) ?? [], c.start)) {
      const { cells, ...row } = r;
      push(key, r.날짜, r.종류 in KINDS ? r.종류 : '기타', Math.abs(r.수량), 'book', { sign: Math.sign(r.수량), memo: r.메모, row });
    }
    for (const p of c.periods) {
      if (!p.left) continue;
      push(key, p.toDate, '모름', Math.abs(p.left), 'open', { sign: Math.sign(p.left) });
      cards.push({ code, option, label: labelOf(o), qty: p.left, from: p.from, to: p.to, orderBased: p.orderBased, justRead: p.to === last.id && p.left < 0 && p.left >= -2 });
    }
  }
  cards.sort((a, b) => (a.to === b.to ? Math.abs(b.qty) - Math.abs(a.qty) : a.to < b.to ? 1 : -1));

  const byKey = new Map(options.map((o) => [keyOf(o.code, o.option), o]));
  let id = 0;
  const out = records.filter((r) => shown.has(r.key)).map(({ key, ...r }) => { const o = byKey.get(key); return { id: ++id, ...r, item: o.item, color: o.color, size: o.size }; });

  // 판매 흐름 그래프: 시작점이 든 주부터, 길어도 최근 12주
  const end = ms(last.date);
  const start = Math.max(monday(ms(first.date)), monday(end) - (SEASON_WEEKS - 1) * 7 * DAY);
  const prev = snapshots.at(-2);
  const lastSold = !prev ? null : [...shown].reduce((a, key) => a + (chains.get(key).periods.at(-1)?.sold ?? 0), 0);
  return {
    example: false,
    settings: {
      title: info.name || '매장', as_of: last.date, season_start: iso(start),
      chart_weeks: Math.round((monday(end) - start) / (7 * DAY)) + 1, weeks: SEASON_WEEKS,
      reorder_weeks: info.reorderDays ? info.reorderDays / 7 : null,
      form_default_date: 'today', types: TYPES, categories: [], notice: '',
    },
    options, records: out, cards,
    start: first.date, last: { id: last.id, date: last.date, at: last.mtime }, prev: prev ? { id: prev.id, date: prev.date } : null,
    lastSold, unused: [...last.rows.values()].filter(isUnused).length, unread: [...last.rows.keys()].filter((k) => !shown.has(k) && !isUnused(last.rows.get(k))).length,
  };
}
