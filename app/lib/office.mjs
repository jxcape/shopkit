// 화면과 채팅이 함께 쓰는 가게 일: 재고 가져오기, 견주기, 장부 적기, 화면 자료 만들기.
import path from 'node:path';
import '../web/ledger.js';
import { addCount, addGoods, addRecord, KINDS, readBook, readCounts, readGoodsBook, removeRecord } from './book.mjs';
import { build, labelOf, pastDays, soldSince } from './dashboard.mjs';
import { localDate, localHms, readJson, writeFileSafe } from './env.mjs';
import { example } from './example.mjs';
import { planGoods, productsOf, readGoods } from './goods.mjs';
import { Say } from './http.mjs';
import { clock, ro } from './korean.mjs';
import { readDailyFile, readGoodsFile, readMonthlyFile, readSnapshots, sameAsLast, saveDaily, saveGoods, saveMonthly, saveStock, shopInfo, signature } from './shop.mjs';
import { clean, toInt } from './stockfile.mjs';
import { toDailyCells, toGoodsCells, toMonthlyCells, toStockCells } from './stockpage.mjs';

const DAY = 86400000;
const { Ledger } = globalThis;
/* 'YYYY-MM'의 n달 전 */
const monthBefore = (month, n) => { const [y, m] = month.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 - n, 1)); return d.toISOString().slice(0, 7); };

export class Office {
  /* checkFile: 저절로 가져온 숫자가 가장 최근 파일과 같아서 새 파일을 만들지 않았을 때, 언제 확인했는지 적는 곳(data 안).
     now: 지금 시각(시험은 가짜 시계를 준다) */
  constructor({ shop, cafe24, onChange = () => {}, checkFile = null, now = () => Date.now() }) {
    Object.assign(this, { shop, cafe24, onChange, checkFile, now });
    this.checked = (checkFile && readJson(checkFile)) || null; // { file, mall, at }
  }

  /* 지금 보는 쇼핑몰의 재고 파일들. 카페24에 연결한 적이 없으면 가장 최근 파일의 쇼핑몰.
     가장 최근 파일과 같은 숫자를 그 뒤에 또 확인했으면, 그때 같은 파일을 하나 더 받은 것처럼 끝에 하나 더 둔다.
     예전처럼 같은 파일을 저장했을 때와 셈(기준 날짜, 주평균 판매, 판매량)이 같다 */
  #files() {
    const f = readSnapshots(this.shop, this.cafe24?.mall ?? null);
    const last = f.snapshots.at(-1), c = this.checked;
    if (last && c && c.file === path.basename(last.file) && c.mall === last.mall && c.at > last.mtime) {
      const d = new Date(c.at), date = localDate(d), id = `${date} ${localHms(d)}`;
      if (id > last.id) f.snapshots = [...f.snapshots, { ...last, id, date, mtime: c.at, checked: true }];
    }
    return f;
  }
  /* 마지막으로 쓴 쇼핑몰. 파일만 남고 연결 정보가 지워졌어도 파일에서 알아낸다 */
  lastMall() { return this.#files().mall; }
  /* 가장 최근 상품 목록 파일에 있는 상품코드들. 파일이 없으면 null */
  // 사진 칸이 없는 옛 파일이면 빈 Set: 모든 상품을 처음 보는 것으로 보고 그날 상품 목록을 다시 읽는다(사진을 받으러)
  knownGoods(mall) { const g = readGoodsFile(this.shop, mall); if (!g.size) return null; return [...g.values()].some((x) => x.image === null) ? new Set() : new Set(g.keys()); }
  /* 화면 자료는 받은 파일, 장부, 가게 정보가 바뀌었을 때만 다시 셈한다. 받은 파일이 천 개쯤이면 한 번 셈하는 데 0.1초가 넘는다 */
  #made = { key: null, out: null };
  #build() {
    const key = [signature(this.shop), this.cafe24?.mall ?? '', JSON.stringify(this.checked)].join('\u0002');
    if (this.#made.key === key) return this.#made.out;
    const { mall, snapshots, others, uncounted } = this.#files();
    const book = readBook(this.shop, mall), counts = readCounts(this.shop, mall);
    const goods = mall ? readGoods(this.shop, mall) : new Map();
    const st = build({ snapshots, book: book.rows, counts: counts.rows, info: shopInfo(this.shop), goods, monthly: mall ? readMonthlyFile(this.shop, mall) : null, daily: mall ? readDailyFile(this.shop, mall) : null });
    const note = { uncounted, skipped: book.skipped + counts.skipped + (mall ? readGoodsBook(this.shop, mall).skipped : 0) };
    const out = { st: st && { ...st, ...note, mall: mall ?? null }, mall, snapshots, others, note, goods }; // mall: 가게 이름을 정하지 않은 PC의 제목
    this.#made = { key, out };
    return out;
  }
  state() {
    const { st, others, note, mall } = this.#build();
    if (st) return st;
    const ex = { ...example(localDate()), ...note, mall: mall ?? null };
    if (others) ex.settings.notice = '쇼핑몰을 바꿨어요. [재고 가져오기]를 누르면 이 쇼핑몰의 숫자가 나와요. 지금 보이는 숫자는 모두 예시예요.';
    return ex;
  }
  #real() {
    const b = this.#build();
    if (!b.st) throw new Say('아직 가져온 재고가 없어요. 먼저 [재고 가져오기]를 눌러 주세요.', 409);
    return b;
  }
  last() { const s = this.#files().snapshots.at(-1); return s ? { date: s.date, at: s.mtime, items: s.rows?.size ?? s.rows?.length ?? null } : null; }
  /* 가장 최근에 가져온 재고를 표로(새 구글 시트를 만들 때). 없으면 null */
  stockTable() {
    const s = this.#files().snapshots.at(-1);
    if (!s) return null;
    const rows = [...s.rows.values()].sort((a, b) => `${a.상품명}${a.품목명}`.localeCompare(`${b.상품명}${b.품목명}`, 'ko'))
      .map((r) => [r.상품명, r.품목명, toInt(r.재고수량) ?? r.재고수량, toInt(r.안전재고) ?? r.안전재고, toInt(r.총누적판매량) ?? r.총누적판매량, r.재고관리사용, r.상품코드, r.품목코드]);
    return { date: s.date, header: ['상품명', '품목명', '재고수량', '안전재고', '총누적판매량', '재고관리', '상품코드', '품목코드'], rows };
  }

  /* 카페24에서 재고를 가져와 받은파일에 둔다. { n: 품목 수, file: 새로 만든 파일 이름 }.
     quiet: 창을 띄우지 않고 읽는다(저절로 가져오기). keep()이 거짓이고 숫자가 가장 최근 파일과 똑같으면 새 파일을 만들지 않고
     확인한 때만 적는다(file: null). 사람이 시킨 가져오기는 지금처럼 늘 저장한다. 받은파일의 파일은 지우거나 덮어쓰지 않는다.
     상품 목록(판매가·공급가·분류)은 재고와 따로 둔다. 읽혔고 가장 최근 상품 목록과 다를 때만 새 파일을 만든다.
     그래서 판매가만 바뀐 날에는 상품 목록 파일만 늘고, 재고 파일은 숫자가 같으면 늘지 않는다 */
  async fetch({ quiet = false, keep = () => true } = {}) {
    const { mall, rows, goods, monthly, daily } = await this.cafe24.fetchStock({ quiet, dailyHave: (m) => this.#dailyDone(m) });
    if (!rows.length) throw new Say('카페24에 등록된 품목이 없어요.');
    if (!rows.some((r) => r.use === '사용함')) throw new Say('재고관리를 쓰는 품목이 하나도 없어서 저장하지 않았어요. 카페24에서 상품의 재고관리를 "사용함"으로 바꿔 주세요.');
    this.#saveGoods(mall, goods);
    this.#saveMonthly(mall, monthly);
    this.#saveDaily(mall, daily);
    const cells = rows.map((r) => toStockCells(r, mall));
    const same = !keep() && sameAsLast(this.shop, cells);
    if (same && this.checkFile) {
      this.checked = { file: path.basename(same.file), mall, at: this.now() };
      writeFileSafe(this.checkFile, JSON.stringify(this.checked));
      this.onChange();
      return { n: rows.length, file: null };
    }
    const file = saveStock(this.shop, cells, new Date(this.now()));
    this.onChange();
    return { n: rows.length, file };
  }
  async fetchStock() { return (await this.fetch()).n; }
  /* 월별 매출도 상품 목록과 같다. 매출이 없는 가게면 달마다 0인 줄이 남는다 */
  #saveMonthly(mall, monthly) {
    if (!monthly?.length) return;
    const cells = monthly.map((m) => toMonthlyCells(m, mall));
    try { if (!sameAsLast(this.shop, cells, '월매출')) saveMonthly(this.shop, cells, new Date(this.now())); } catch (e) { console.error('월별 매출 저장:', e?.message ?? e); }
  }
  /* 일별 매출은 읽은 달만 온다. 앞서 읽어 둔 다른 달(최근 13달 안)과 합쳐 한 벌로 둔다. 가장 최근 것과 같으면 두지 않는다 */
  #saveDaily(mall, daily) {
    if (!daily?.rows?.length) return;
    const months = new Set(daily.months), from = monthBefore(daily.months.reduce((a, b) => (a > b ? a : b)), 12);
    const keep = (readDailyFile(this.shop, mall)?.rows ?? []).filter((r) => !months.has(r.day.slice(0, 7)) && r.day.slice(0, 7) >= from);
    const all = [...keep, ...daily.rows].sort((a, b) => (a.day < b.day ? -1 : 1));
    const cells = all.map((r) => toDailyCells(r, mall));
    try { if (!sameAsLast(this.shop, cells, '일매출')) saveDaily(this.shop, cells, new Date(this.now())); } catch (e) { console.error('일별 매출 저장:', e?.message ?? e); }
  }
  /* 일별 매출을 끝날까지 다 읽어 둔 달들 */
  #dailyDone(mall) {
    const done = new Set();
    for (const r of readDailyFile(this.shop, mall)?.rows ?? []) {
      const [y, m, d] = r.day.split('-').map(Number);
      if (d === new Date(y, m, 0).getDate()) done.add(r.day.slice(0, 7));
    }
    return done;
  }
  /* 못 읽었으면(null) 지난번 것을 그대로 쓴다. 저장하지 못해도 재고 가져오기는 그대로 끝낸다 */
  #saveGoods(mall, goods) {
    if (!goods?.length) return;
    const cells = goods.map((g) => toGoodsCells(g, mall));
    try { if (!sameAsLast(this.shop, cells, '상품')) saveGoods(this.shop, cells, new Date(this.now())); } catch (e) { console.error('상품 목록 저장:', e?.message ?? e); }
  }

  /* 채팅 도구가 쓰는 글. get: 가져오는 일(저절로 가져오는 중이면 그 일에 얹는다) */
  async fetchStockForChat(get = () => this.fetchStock()) { const n = await get(); return `${clock(Date.now())}에 품목 ${n}개를 새로 가져왔다. 견준 결과는 compare_stock으로 본다.`; }

  /* since: last=지난번(다른 날), week=일주일 전쯤, month=4주 전쯤 */
  compareForChat(since) {
    const { st, snapshots } = this.#build();
    if (!st) return '아직 가져온 재고가 없다. 화면에는 예시 숫자가 보이고 있다. 주인에게 위의 [재고 가져오기]를 눌러 달라고 한다.';
    const cards = st.cards.slice(0, 15).map((c) => ({ 품목: c.label, 품목코드: c.code, 어떻게: c.qty > 0 ? `${c.qty}장 더 있음` : `${-c.qty}장 빔`, 기간: `${c.from}~${c.to}`, ...(c.orderBased ? { 참고: '입금 전 주문 때문일 수 있음' } : {}), ...(c.justRead ? { 참고: '방금 팔려서 판매 숫자가 아직 안 바뀐 것일 수 있음' } : {}) }));
    const common = {
      물어볼품목수: st.cards.length, 물어볼품목: cards,
      리오더기간: st.settings.reorder_weeks ? `${Math.round(st.settings.reorder_weeks * 7)}일` : '모름', 재고관리를안쓰는품목수: st.unused,
    };
    const past = pastDays(snapshots);
    if (!past.length) return { 알림: `${st.start}에 처음 가져온 재고가 시작점이다. 다른 날 또 가져와야 그 사이 팔린 수를 알 수 있다.`, ...common };
    const days = { week: 7, month: 28 }[since];
    const off = (s) => Math.abs(Date.parse(st.last.date) - days * DAY - Date.parse(s.date));
    const from = days ? past.reduce((a, b) => (off(b) <= off(a) ? b : a)) : past.at(-1);
    const computed = Ledger.compute(st.settings, st.options, st.records);
    const by = new Map(computed.options.map((o) => [o.code, o]));
    const sold = [...soldSince(st.records, from.id)].filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
    return {
      지난재고날짜: from.date, 이번재고날짜: st.last.date, 사이일수: Math.round((Date.parse(st.last.date) - Date.parse(from.date)) / DAY),
      팔린수합계: sold.reduce((a, [, n]) => a + n, 0), 팔린품목수: sold.length,
      팔린품목: sold.slice(0, 15).map(([code, n]) => ({ 품목: labelOf(by.get(code)), 품목코드: code, 팔린수: n, 남은재고: by.get(code).left })),
      ...common,
      ...(st.settings.reorder_weeks ? { 리오더볼품목: computed.options.filter((o) => o.alert_kind === 'reorder').sort((a, b) => a.weeks_left - b.weeks_left).slice(0, 15).map((o) => ({ 품목: labelOf(o), 남은재고: o.left, 주평균판매: Math.round(o.rate4 * 10) / 10, 며칠뒤소진: Math.round(o.weeks_left * 7) })) } : {}),
      ...(st.unread ? { 읽지못한품목수: st.unread } : {}),
    };
  }

  /* 채팅의 list_goods: 상품마다 판매가·원가·분류와 어디서 왔는지, 최근 4주에 팔린 수 */
  goodsForChat() {
    const { st, goods } = this.#build();
    if (!st) return '아직 가져온 재고가 없다. 화면에는 예시 숫자가 보이고 있다. 주인에게 위의 [재고 가져오기]를 눌러 달라고 한다.';
    const from = (g, k) => ({ cafe24: '카페24', owner: '주인' }[g?.from?.[k]] ?? '');
    const sold = new Map();
    const since = Date.parse(st.last.date) - 28 * DAY;
    for (const r of st.records) {
      if (r.src !== 'cafe24' || Date.parse(r.date) <= since || (r.type !== '판매' && r.type !== '환불')) continue;
      const p = st.options.find((o) => o.code === r.code)?.product;
      sold.set(p, (sold.get(p) ?? 0) + (r.type === '판매' ? r.qty : -r.qty));
    }
    const list = productsOf(st).map((p) => ({
      상품: p.name, 상품코드: p.code,
      판매가: p.price ?? '모름', ...(p.price != null ? { 판매가출처: from(goods.get(p.code), 'price') } : {}),
      원가: p.cost ?? '모름', ...(p.cost != null ? { 원가출처: from(goods.get(p.code), 'cost') } : {}),
      분류: p.category || '없음', 최근4주팔린수: sold.get(p.code) ?? 0,
    }));
    return {
      상품수: list.length, 판매가모름: list.filter((x) => x.판매가 === '모름').length, 원가모름: list.filter((x) => x.원가 === '모름').length, 분류없음: list.filter((x) => x.분류 === '없음').length,
      상품: list.slice(0, 200),
      ...(list.length > 200 ? { 알림: `상품이 ${list.length}개라 앞의 200개만 보였다.` } : {}),
    };
  }
  /* 채팅의 write_goods: [네]를 받을 글 */
  planGoods({ items }) {
    const { st, mall, goods } = this.#real();
    return planGoods(productsOf(st), goods, items, { mall, date: localDate() });
  }
  saveGoods(args) {
    const p = this.planGoods(args);
    addGoods(this.shop, p.rows);
    this.onChange();
    return p.done;
  }

  /* 지금 있는 품목 하나와 그 쇼핑몰 */
  #item(code) {
    const { st, mall } = this.#real();
    const o = st.options.find((x) => x.code === code && !x.gone);
    if (!o) throw new Say('그 품목이 지금 재고에 없어요.');
    return { st, o, who: { mall, item: o.code, code: o.product, name: o.name, option: o.option } };
  }
  /* 채팅에서 장부에 적으려는 것을 확인받을 글로 바꾼다 */
  plan({ item_code, kind, quantity, direction, memo }) {
    if (!(kind in KINDS)) throw new Say('그런 종류는 없다.');
    if (!Number.isInteger(quantity) || quantity < 1) throw new Say('수량은 1 이상의 정수여야 한다.');
    const sign = KINDS[kind] || { up: 1, down: -1 }[direction];
    if (!sign) throw new Say('재고가 늘었는지(up) 줄었는지(down) direction으로 알려 줘야 한다.');
    const { st, o, who } = this.#item(clean(item_code ?? ''));
    const card = st.cards.find((c) => c.code === o.code && Math.sign(c.qty) === sign);
    const note = [card ? `${card.from}~${card.to}` : '', memo ?? ''].filter(Boolean).join(' ');
    const how = KINDS[kind] ? '' : sign > 0 ? ' 늘어난 것을' : ' 줄어든 것을';
    return { q: `${labelOf(o)} ${quantity}장${how || ','} ${ro(kind)} 적을까요?`, row: { date: localDate(), ...who, kind, qty: sign * quantity, memo: note }, done: `${labelOf(o)} ${quantity}장을 ${ro(kind)} 적었다.` };
  }
  record(args) {
    const p = this.plan(args);
    addRecord(this.shop, p.row);
    this.onChange();
    return p.done;
  }

  /* 화면의 '설명이 필요한 품목' 카드 */
  answer({ code, from, to, kind }) {
    const { st } = this.#real();
    const c = st.cards.find((x) => x.code === code && x.from === from && x.to === to);
    if (!c) throw new Say('이미 적었거나 바뀐 품목이에요. 화면을 새로 고쳐 주세요.', 409);
    return { label: c.label, added: addRecord(this.shop, { date: localDate(), ...this.#item(code).who, kind: String(kind), qty: c.qty, memo: `${from}~${to}` }) };
  }
  add({ code, kind, qty, date, memo }) {
    const { o, who } = this.#item(code);
    if (!KINDS[kind]) throw new Say('종류를 다시 골라 주세요.');
    if (!Number.isInteger(qty) || qty < 1) throw new Say('수량은 1 이상의 숫자로 적어 주세요.');
    return { label: labelOf(o), added: addRecord(this.shop, { date: String(date), ...who, kind, qty: qty * KINDS[kind], memo: String(memo ?? '') }) };
  }
  remove({ row }) { removeRecord(this.shop, row ?? {}); return { ok: true }; }
  /* 방금 지운 줄을 되살린다 */
  restore({ row }) {
    return { added: addRecord(this.shop, { date: String(row?.날짜), mall: clean(row?.몰아이디 ?? ''), item: clean(row?.품목코드 ?? ''), code: clean(row?.상품코드 ?? ''), name: clean(row?.상품명 ?? ''), option: clean(row?.품목명 ?? ''), kind: String(row?.종류), qty: Number(row?.수량), memo: String(row?.메모 ?? '') }) };
  }
  count({ code, qty, date }) {
    const { o, who } = this.#item(code);
    addCount(this.shop, { date: String(date), ...who, qty });
    return { label: labelOf(o) };
  }
}
