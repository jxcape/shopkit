// 시험용 매장 폴더 자료: 카페24에서 가져온 것과 같은 모양의 재고 파일(받은파일/날짜_재고.csv)과 상품 목록(날짜_상품.csv)을 쓴다.
// 상품과 숫자는 모두 지어낸 것이다.
import fs from 'node:fs';
import path from 'node:path';
import { csvLine } from '../lib/csv.mjs';
import { GOODS_COLUMNS } from '../lib/shop.mjs';
import { COLUMNS } from '../lib/stockfile.mjs';

const DAY = 86400000;
const iso = (t) => new Date(t).toISOString().slice(0, 10);
export const daysAgo = (n, today = iso(Date.now())) => iso(Date.parse(today) - n * DAY);
const write = (file, rows) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '﻿' + rows.map(csvLine).join('')); };

/* 상품 n개, 상품마다 품목 두 개(M, L). goods: [{name, price, supply, category, first, speed}] (없으면 지어낸다) */
export function goodsList(n) {
  const names = ['울 코트', '패딩 조끼', '옥스퍼드 셔츠', '라운드 니트', '비니', '머플러', '데님 팬츠', '카고 팬츠', '후드 티', '스웨트 셔츠', '린넨 셔츠', '가디건'];
  return Array.from({ length: n }, (_, i) => ({ code: `P00000${String(i + 10).padStart(2, '0')}`, name: names[i % names.length] + (i >= names.length ? ` ${i}` : ''), first: 30 + (i % 4) * 10, speed: Math.max(0.3, 6 - i * 0.6) }));
}

/* shop 폴더에 재고 파일을 weeks+1개(오늘까지 7일마다) 쓴다. 판매 속도는 상품마다 다르고 trend(주, 상품)로 바꿀 수 있다 */
export function writeStock(shop, { goods, weeks, today = iso(Date.now()), mall = 'testmall', trend = () => 1, safe = () => 0 }) {
  const state = goods.flatMap((g) => ['M', 'L'].map((size) => ({ g, size, code: `${g.code}000${size === 'M' ? 'A' : 'B'}`, stock: g.first, total: 0 })));
  for (let w = 0; w <= weeks; w++) {
    if (w > 0) for (const s of state) { const q = Math.min(s.stock, Math.round(s.g.speed * trend(w, s.g) * (s.size === 'M' ? 1.2 : 0.8))); s.stock -= q; s.total += q; }
    const day = daysAgo(7 * (weeks - w), today);
    write(path.join(shop, '받은파일', `${day}_재고.csv`), [COLUMNS, ...state.map((s) => [mall, s.code, s.g.code, s.g.name, `검정/${s.size}`, '사용함', '결제기준', String(s.stock), String(safe(s)), String(s.total)])]);
  }
}

/* 카페24 상품 목록에서 읽은 것처럼 받은파일에 둔다 */
export function writeGoods(shop, goods, { today = iso(Date.now()), mall = 'testmall' } = {}) {
  write(path.join(shop, '받은파일', `${today}_상품.csv`), [GOODS_COLUMNS, ...goods.map((g) => [mall, g.code, g.name, g.price ?? '', g.supply ?? '', g.category ?? '', g.image ?? ''])]);
}
