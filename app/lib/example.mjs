// 자료가 없을 때 보이는 예시. 상품과 숫자는 모두 지어낸 것이다. 진짜 자료와 같은 길(build)로 만든다.
import { keyOf } from './compare.mjs';
import { build } from './dashboard.mjs';

const DAY = 86400000;
const GOODS = [
  { name: '울 코트', category: '아우터', price: 189000, cost: 74000, colors: ['검정', '베이지'], sizes: ['S', 'M', 'L'], first: 36, speed: 2.1, reorder: 7 },
  { name: '패딩 조끼', category: '아우터', price: 98000, cost: 39000, colors: ['카키'], sizes: ['M', 'L'], first: 30, speed: 1.0 },
  { name: '옥스퍼드 셔츠', category: '상의', price: 59000, cost: 21000, colors: ['흰색', '하늘'], sizes: ['M', 'L'], first: 40, speed: 2.6, reorder: 6 },
  { name: '라운드 니트', category: '상의', price: 72000, cost: 28000, colors: ['회색', '남색'], sizes: ['M', 'L'], first: 34, speed: 1.6 },
  { name: '비니', category: '잡화', price: 32000, cost: 9000, colors: ['검정', '회색', '밤색'], sizes: ['FREE'], first: 60, speed: 3.4 },
  { name: '머플러', category: '잡화', price: 45000, cost: 15000, colors: ['빨강'], sizes: ['FREE'], first: 40, speed: 0.8 },
];
const WEEKS = 11;

export function example(today) {
  let seed = 20260302;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const end = Date.parse(today + 'T00:00:00Z');
  const day = (i) => new Date(end - (WEEKS - i) * 7 * DAY).toISOString().slice(0, 10);

  const goods = GOODS.flatMap((g, gi) => g.colors.flatMap((c, ci) => g.sizes.map((s, si) => ({
    ...g, code: 'EX' + (gi + 1), option: s === 'FREE' ? c : `${c}/${s}`,
    pace: g.speed * [1, 0.72, 0.5][ci] * (g.sizes.length === 1 ? 1 : s === 'M' ? 1.25 : 0.85), stock: g.first, total: 0, si,
  }))));
  const book = [];
  const snapshots = [];
  for (let i = 0; i <= WEEKS; i++) {
    const rows = new Map();
    for (const o of goods) {
      if (i > 0) {
        const q = Math.min(o.stock, Math.max(0, Math.round(o.pace * (0.5 + rnd() + (i > 6 ? 0.35 : 0)))));
        o.stock -= q; o.total += q;
        const note = (kind, qty) => { o.stock += qty; book.push({ 날짜: day(i), 상품코드: o.code, 상품명: o.name, 품목명: o.option, 종류: kind, 수량: qty, 메모: `${day(i - 1)}~${day(i)}` }); };
        if (o.reorder === i && o.option.endsWith('M')) note('리오더', 30);
        if (i === 4 && o.name === '비니' && o.option === '회색') note('씨딩', -4);
        if (i === 8 && o.name === '라운드 니트' && o.option === '남색/M') note('지인 판매', -2);
        if (i === 9 && o.name === '옥스퍼드 셔츠' && o.option === '흰색/L') note('불량', -1);
        if (i === 10 && o.name === '울 코트' && o.option === '베이지/S') note('반품', 1);
      }
      rows.set(keyOf(o.code, o.option), { 상품코드: o.code, 상품명: o.name, 품목명: o.option, 재고관리사용: '사용함', 수량체크기준: '결제기준', 재고수량: String(o.stock), 안전재고: '0', 총누적판매량: String(o.total) });
    }
    snapshots.push({ id: day(i), date: day(i), mtime: 0, rows, bad: new Set(), problems: [] });
  }
  const st = build({ snapshots, book, counts: [], info: { name: '매장', reorderDays: 21 } });
  const by = new Map(GOODS.map((g) => [g.name, g]));
  for (const o of st.options) { const g = by.get(o.name); o.price = g.price; o.cost = g.cost; o.category = g.category; }
  st.settings.categories = [...new Set(GOODS.map((g) => g.category))];
  st.settings.notice = '지금 보이는 상품과 숫자는 모두 예시예요. 위의 [재고 가져오기]를 누르면 우리 가게 숫자로 바뀌어요.';
  return { ...st, example: true, cards: [] };
}
