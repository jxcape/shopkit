// 상품마다 판매가, 원가, 분류. 카페24 상품 목록에서 읽은 것(받은파일의 날짜_상품.csv)과 주인이 채팅으로 알려 준 것(장부/상품정보.csv)을 합친다.
// 주인이 알려 준 것이 먼저다. 카페24의 공급가는 0보다 크고 판매가보다 작을 때만 원가로 쓴다. 판매가와 같거나 0이면 실제 원가를 넣지 않은 것으로 본다.
import { readGoodsBook } from './book.mjs';
import { readGoodsFile } from './shop.mjs';
import { Say } from './http.mjs';
import { josa } from './korean.mjs';
import { clean } from './stockfile.mjs';

const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;

/* Map(상품코드 → {price, cost, category, image, from: {price, cost, category}}). from은 'cafe24' 또는 'owner'. image는 카페24 사진 주소(없으면 '') */
export function readGoods(shop, mall) {
  const out = new Map();
  const at = (code) => out.get(code) ?? out.set(code, { price: null, cost: null, category: '', image: '', from: {} }).get(code);
  for (const [code, g] of readGoodsFile(shop, mall)) {
    const x = at(code);
    if (g.price > 0) { x.price = g.price; x.from.price = 'cafe24'; }
    if (g.supply > 0 && g.price > 0 && g.supply < g.price) { x.cost = g.supply; x.from.cost = 'cafe24'; }
    if (g.category) { x.category = g.category; x.from.category = 'cafe24'; }
    if (g.image) x.image = g.image;
  }
  for (const r of readGoodsBook(shop, mall).rows) {
    const x = at(r.상품코드);
    if (r.판매가 != null) { x.price = r.판매가; x.from.price = 'owner'; }
    if (r.원가 != null) { x.cost = r.원가; x.from.cost = 'owner'; }
    if (r.분류) { x.category = r.분류; x.from.category = 'owner'; }
  }
  return out;
}

/* 지금 있는 상품들: [{code, name, price, cost, category, from}] (화면에 나온 순서) */
export function productsOf(st) {
  const seen = new Map();
  for (const o of st.options) if (!o.gone && !seen.has(o.product)) seen.set(o.product, { code: o.product, name: o.name, price: o.price, cost: o.cost, category: o.category });
  return [...seen.values()];
}

/* 채팅이 적으려는 것을 [네]를 받을 글로 바꾼다. items: [{product: 상품코드나 이름, price?, cost?, category?}]
   돌려주는 것: { ask: {q, added, addedTitle, note}, rows: 장부에 적을 줄, done: 적은 뒤 채팅에 줄 글 } */
export function planGoods(products, goods, items, { mall, date }) {
  if (!Array.isArray(items) || !items.length) throw new Say('적을 상품이 없다.');
  if (items.length > 200) throw new Say('한 번에 200개까지만 적는다.');
  const find = (key) => {
    const k = clean(String(key ?? '')).toLowerCase();
    if (!k) throw new Say('상품을 알려 줘야 한다.');
    const exact = products.filter((p) => p.code.toLowerCase() === k || p.name.toLowerCase() === k);
    if (exact.length === 1) return exact[0];
    const part = products.filter((p) => p.name.toLowerCase().includes(k));
    if (exact.length > 1 || part.length > 1) throw new Say(`'${key}'에 맞는 상품이 여럿이다: ${(exact.length > 1 ? exact : part).slice(0, 8).map((p) => `${p.name}(${p.code})`).join(', ')}. 상품코드로 준다.`);
    if (part.length === 1) return part[0];
    throw new Say(`'${key}'라는 상품이 지금 재고에 없다. list_goods로 이름을 확인한다.`);
  };
  const money = (v, what, name) => {
    if (v == null) return null;
    if (!Number.isInteger(v) || v <= 0 || v > 1e9) throw new Say(`${name}의 ${what}는 1원 이상의 정수로 준다.`);
    return v;
  };
  const rows = [], lines = [], warn = [], seen = new Set();
  for (const it of items) {
    const p = find(it.product);
    if (seen.has(p.code)) throw new Say(`${josa(p.name, '이')} 두 번 들어 있다.`);
    seen.add(p.code);
    const price = money(it.price, '판매가', p.name), cost = money(it.cost, '원가', p.name);
    const category = it.category == null ? null : clean(String(it.category)).slice(0, 30);
    if (price == null && cost == null && !category) throw new Say(`${p.name}에 적을 값이 없다.`);
    const now = goods.get(p.code) ?? {};
    const change = (label, before, after, fmt) => (before == null || before === '' ? `${label} ${fmt(after)}` : before === after ? `${label} ${fmt(after)} (그대로)` : `${label} ${fmt(before)} → ${fmt(after)}`);
    const parts = [];
    if (price != null) parts.push(change('판매가', now.price ?? null, price, won));
    if (cost != null) parts.push(change('원가', now.cost ?? null, cost, won));
    if (category) parts.push(change('분류', now.category || null, category, (x) => x));
    lines.push(`${p.name}: ${parts.join(', ')}`);
    const sell = price ?? now.price;
    if (cost != null && sell != null && cost >= sell) warn.push(`${josa(p.name, '은')} 원가가 판매가보다 높거나 같아요.`);
    rows.push({ date, mall, code: p.code, name: p.name, price, cost, category });
  }
  const what = [...new Set(items.flatMap((it) => [it.price != null && '판매가', it.cost != null && '원가', it.category != null && '분류']).filter(Boolean))].join('·');
  return {
    ask: { q: `상품 ${rows.length}개의 ${josa(what, '을')} 이렇게 적을까요?`, added: lines.join('\n'), addedTitle: '적을 것', note: warn.join(' ') },
    rows,
    done: `상품 ${rows.length}개의 ${josa(what, '을')} 적었다. 화면의 수익과 분류에 바로 들어간다.`,
  };
}
