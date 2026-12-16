// 자료가 없을 때 보이는 예시. 상품과 숫자는 모두 지어낸 것이다. 진짜 자료와 같은 길(build)로 만든다.
import { build } from './dashboard.mjs';

const DAY = 86400000;
// trend: 주마다(1~11주) 판매 속도에 곱하는 수. 메인 화면의 품목별 추이 딱지가 골고루 나오게 정했다
const FLAT = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
const GOODS = [
  { name: '울 코트', category: '아우터', price: 189000, cost: 74000, colors: ['검정', '베이지'], sizes: ['S', 'M', 'L'], first: 20, speed: 2.1, reorder: 6, trend: FLAT },
  { name: '패딩 조끼', category: '아우터', price: 98000, cost: 39000, colors: ['카키'], sizes: ['M', 'L'], first: 60, speed: 3.5, trend: [1, 1, 1, 1, 1, 1, 1, 1, 1, 0.7, 0.2] },
  { name: '옥스퍼드 셔츠', category: '상의', price: 59000, cost: 21000, colors: ['흰색', '하늘'], sizes: ['M', 'L'], first: 40, speed: 1.6, reorder: 6, safe: { '하늘/L': 30 }, trend: [1, 1, 1, 1, 1, 1, 1, 1, 1.6, 2.6, 2.9] },
  { name: '라운드 니트', category: '상의', price: 72000, cost: 28000, colors: ['회색', '남색'], sizes: ['M', 'L'], first: 26, speed: 1.6, trend: FLAT },
  { name: '비니', category: '잡화', price: 32000, cost: 9000, colors: ['검정', '회색', '밤색'], sizes: ['FREE'], first: 60, firstOf: { 밤색: 16 }, speed: 3.4, trend: [1, 1, 1, 1, 1, 1, 1, 1, 1.1, 1.3, 3.2] },
  // 원가를 모르는 상품: 수익 덩어리에 '원가를 모르는 상품 1개'가 보인다
  { name: '머플러', category: '잡화', price: 45000, cost: null, colors: ['빨강'], sizes: ['FREE'], first: 40, speed: 1.2, trend: [1, 1, 1, 1, 1, 1, 1, 0.8, 0.5, 0, 0] },
];
const WEEKS = 11;

export function example(today) {
  let seed = 20260302;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const end = Date.parse(today + 'T00:00:00Z');
  const day = (i) => new Date(end - (WEEKS - i) * 7 * DAY).toISOString().slice(0, 10);

  const goods = GOODS.flatMap((g, gi) => g.colors.flatMap((c, ci) => g.sizes.map((s, si) => ({
    ...g, product: 'EX' + (gi + 1), code: `EX${gi + 1}-${ci}${si}`, option: s === 'FREE' ? c : `${c}/${s}`,
    pace: g.speed * [1, 0.72, 0.5][ci] * (g.sizes.length === 1 ? 1 : s === 'M' ? 1.25 : 0.85), stock: g.firstOf?.[c] ?? g.first, total: 0, si,
    safe: g.safe?.[s === 'FREE' ? c : `${c}/${s}`] ?? 0,
  }))));
  const book = [];
  const snapshots = [];
  for (let i = 0; i <= WEEKS; i++) {
    const rows = new Map();
    for (const o of goods) {
      if (i > 0) {
        const q = Math.min(o.stock, Math.max(0, Math.round(o.pace * o.trend[i - 1] * (0.75 + rnd() * 0.5))));
        o.stock -= q; o.total += q;
        const note = (kind, qty) => { o.stock += qty; book.push({ 날짜: day(i), 품목코드: o.code, 종류: kind, 수량: qty, 메모: `${day(i - 1)}~${day(i)}` }); };
        if (o.reorder === i && o.option.endsWith('M')) note('리오더', 30);
        if (i === 4 && o.name === '비니' && o.option === '회색') note('씨딩', -4);
        if (i === 8 && o.name === '라운드 니트' && o.option === '남색/M') note('지인 판매', -2);
        if (i === 9 && o.name === '옥스퍼드 셔츠' && o.option === '흰색/L') note('불량', -1);
        if (i === 10 && o.name === '울 코트' && o.option === '베이지/S') note('반품', 1);
      }
      rows.set(o.code, { 품목코드: o.code, 상품코드: o.product, 상품명: o.name, 품목명: o.option, 재고관리사용: '사용함', 수량체크기준: '결제기준', 재고수량: String(o.stock), 안전재고: String(o.safe), 총누적판매량: String(o.total) });
    }
    snapshots.push({ id: day(i), date: day(i), mtime: 0, rows, bad: new Set() });
  }
  const info = new Map(GOODS.map((g, gi) => ['EX' + (gi + 1), { price: g.price, cost: g.cost, category: g.category }]));
  const st = build({ snapshots, book, counts: [], info: { name: '매장', reorderDays: 21 }, goods: info });
  st.settings.categories = [...new Set(GOODS.map((g) => g.category))];
  st.monthly = { date: today, rows: monthly(st, today) };
  st.daily = { date: today, rows: daily(st.monthly.rows, today) };
  st.settings.notice = '지금 보이는 상품과 숫자는 모두 예시예요. 위의 [재고 가져오기]를 누르면 우리 가게 숫자로 바뀌어요.';
  return { ...st, example: true, cards: [] };
}

/* 카페24 월별 매출(예시): 이번 달까지 일곱 달. 예시 판매가 있는 달은 판매가 기준 어림의 92%쯤(할인·쿠폰), 그 앞 달들은 지어낸 숫자 */
function monthly(st, today) {
  const price = new Map(GOODS.map((g, gi) => ['EX' + (gi + 1), g.price]));
  // 화면의 수익 셈처럼 판매를 지난번 다음 날부터 그날까지 고르게 나눠 달마다 모은다
  const own = new Map();
  for (const r of st.records) {
    if (r.src !== 'cafe24' || (r.type !== '판매' && r.type !== '환불') || !r.from) continue;
    const won = (r.type === '판매' ? 1 : -1) * r.qty * price.get(r.code.split('-')[0]);
    const from = Date.parse(r.from), to = Date.parse(r.date), n = Math.round((to - from) / DAY);
    for (let i = 1; i <= n; i++) { const k = new Date(from + i * DAY).toISOString().slice(0, 7); own.set(k, (own.get(k) ?? 0) + won / n); }
  }
  const [y, m] = today.split('-').map(Number);
  const base = Math.max(...own.values());
  return Array.from({ length: 7 }, (_, k) => {
    const d = new Date(Date.UTC(y, m - 1 - (6 - k), 1)), month = d.toISOString().slice(0, 7);
    const net = Math.round(((own.get(month) ?? 0) > base * 0.5 ? own.get(month) * 0.92 : base * [0.55, 0.62, 0.7, 0.78, 0.85, 0.9, 0.95][k]) / 1000) * 1000;
    const refund = Math.round(net * 0.03 / 1000) * 1000, goods = Math.round(net * 1.07 / 1000) * 1000;
    return { month, orders: Math.round(net / 85000), items: Math.round(net / 60000), goods, shipping: Math.round(net / 85000) * 3000, discount: Math.round(goods * 0.05 / 1000) * 1000, coupon: Math.round(goods * 0.02 / 1000) * 1000, paid: net + refund, refund, net };
  });
}
/* 카페24 일별 매출(예시): 달마다 순매출을 그달 오늘까지의 날에 나눈다. 주말에 조금 더 팔리고 날마다 들쭉날쭉하다. 합은 그달 순매출과 같다 */
function daily(months, today) {
  let seed = 20261216;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const out = [];
  for (const m of months) {
    const [y, mo] = m.month.split('-').map(Number), end = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const days = [];
    for (let d = 1; d <= end; d++) {
      const day = `${m.month}-${String(d).padStart(2, '0')}`;
      if (day > today) break;
      const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
      days.push({ day, w: (dow === 0 || dow === 6 ? 1.4 : 1) * (rnd() < 0.12 ? 0 : 0.4 + rnd()) });
    }
    const sum = days.reduce((a, x) => a + x.w, 0) || 1;
    let left = m.net;
    days.forEach((x, i) => {
      const net = i === days.length - 1 ? left : Math.round((m.net * x.w) / sum / 1000) * 1000;
      left -= net;
      const orders = net > 0 ? Math.max(1, Math.round(net / 85000)) : 0;
      out.push({ day: x.day, orders, items: orders, goods: net, shipping: 0, discount: 0, coupon: 0, paid: net, refund: 0, net });
    });
  }
  return out;
}
