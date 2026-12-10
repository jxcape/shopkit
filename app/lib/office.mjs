// 화면과 채팅이 함께 쓰는 가게 일: 재고 가져오기, 견주기, 장부 적기, 화면 자료 만들기.
import '../web/ledger.js';
import { addCount, addRecord, KINDS, readBook, readCounts, removeRecord } from './book.mjs';
import { clean, compare, keyOf } from './compare.mjs';
import { build, labelOf } from './dashboard.mjs';
import { localDate } from './env.mjs';
import { example } from './example.mjs';
import { Say } from './http.mjs';
import { clock, ro } from './korean.mjs';
import { readSnapshots, saveStock, shopInfo, stockFiles } from './shop.mjs';
import { toStockCells } from './stockpage.mjs';

const DAY = 86400000;
const { Ledger } = globalThis;

export class Office {
  constructor({ shop, cafe24, onChange = () => {} }) { Object.assign(this, { shop, cafe24, onChange }); }

  #build() {
    const { snapshots, broken } = readSnapshots(this.shop);
    const st = build({ snapshots, book: readBook(this.shop), counts: readCounts(this.shop), info: shopInfo(this.shop) });
    return st && { ...st, broken };
  }
  state() { return this.#build() ?? { ...example(localDate()), broken: readSnapshots(this.shop).broken }; }
  #real() {
    const st = this.#build();
    if (!st) throw new Say('아직 가져온 재고가 없어요. 먼저 [재고 가져오기]를 눌러 주세요.', 409);
    return st;
  }
  last() { const f = stockFiles(this.shop).at(-1); return f ? { date: f.date, at: f.mtime } : null; }

  async fetchStock() {
    const rows = await this.cafe24.fetchStock();
    if (!rows.length) throw new Say('카페24에 등록된 품목이 없어요.');
    saveStock(this.shop, rows.map(toStockCells));
    this.onChange();
    return rows.length;
  }

  /* 채팅 도구가 쓰는 글 */
  async fetchStockForChat() { const n = await this.fetchStock(); return `${clock(Date.now())}에 품목 ${n}개를 새로 가져왔다. 견준 결과는 compare_stock으로 본다.`; }

  compareForChat(since) {
    const files = stockFiles(this.shop);
    if (!files.length) return '아직 가져온 재고가 없다. 화면에는 예시 숫자가 보이고 있다. 주인에게 위의 [재고 가져오기]를 눌러 달라고 한다.';
    const st = this.#real();
    const now = files.at(-1);
    const common = { 리오더기간: st.settings.reorder_weeks ? `${Math.round(st.settings.reorder_weeks * 7)}일` : '모름', 재고관리를안쓰는품목수: st.unused };
    if (files.length === 1) return { 알림: `${now.date}에 처음 가져온 재고가 시작점이다. 다음에 가져온 뒤부터 견줄 수 있다.`, ...common };
    const days = { week: 7, month: 28 }[since];
    const target = days ? Date.parse(now.date) - days * DAY : null;
    const past = files.slice(0, -1);
    const last = target === null ? past.at(-1) : past.reduce((a, b) => (Math.abs(Date.parse(b.date) - target) <= Math.abs(Date.parse(a.date) - target) ? b : a));
    let r;
    try { r = compare(last.file, now.file); } catch { throw new Say('재고 파일을 읽지 못했다. 파일이 바뀌었거나 깨진 것 같다.'); }
    const by = new Map(st.options.map((o) => [keyOf(o.code, o.option), o]));
    const name = (i) => { const o = by.get(keyOf(i.상품코드, i.품목명)); return { 품목: o ? labelOf(o) : `${i.상품명} ${i.품목명}`, 상품코드: i.상품코드, 품목명: i.품목명 }; };
    const computed = Ledger.compute(st.settings, st.options, st.records);
    return {
      지난재고날짜: last.date, 이번재고날짜: now.date, 사이일수: r.사이일수,
      팔린수합계: r.팔린수합계, 팔린품목수: r.팔린품목.length,
      팔린품목: r.팔린품목.slice(0, 15).map((i) => ({ ...name(i), 팔린수: i.팔린수, 남은재고: i.이번재고 })),
      물어볼품목수: st.cards.length,
      물어볼품목: st.cards.slice(0, 15).map((c) => ({ 품목: c.label, 상품코드: c.code, 품목명: c.option, 어떻게: c.qty > 0 ? `${c.qty}장 더 있음` : `${-c.qty}장 빔`, 기간: `${c.from}~${c.to}`, ...(c.orderBased ? { 참고: '입금 전 주문 때문일 수 있음' } : {}), ...(c.justRead ? { 참고: '방금 팔려서 판매 숫자가 아직 안 바뀐 것일 수 있음' } : {}) })),
      ...common,
      ...(st.settings.reorder_weeks ? { 리오더볼품목: computed.options.filter((o) => o.alert_kind === 'reorder').sort((a, b) => a.weeks_left - b.weeks_left).slice(0, 15).map((o) => ({ 품목: labelOf(o), 남은재고: o.left, 주평균판매: Math.round(o.rate4 * 10) / 10, 며칠뒤소진: Math.round(o.weeks_left * 7) })) } : {}),
      ...(r.새품목.length ? { 새품목수: r.새품목.length } : {}), ...(r.사라진품목.length ? { 사라진품목수: r.사라진품목.length } : {}), ...(r.확인할줄.length ? { 읽지못한줄수: r.확인할줄.length } : {}),
    };
  }

  /* 채팅에서 장부에 적으려는 것을 확인받을 글로 바꾼다 */
  plan({ product_code, option_name, kind, quantity, direction, memo }) {
    const st = this.#real();
    if (!(kind in KINDS)) throw new Say('그런 종류는 없다.');
    if (!Number.isInteger(quantity) || quantity < 1) throw new Say('수량은 1 이상의 정수여야 한다.');
    const sign = KINDS[kind] || { up: 1, down: -1 }[direction];
    if (!sign) throw new Say('재고가 늘었는지(up) 줄었는지(down) direction으로 알려 줘야 한다.');
    const code = clean(product_code ?? ''), option = clean(option_name ?? '');
    const mine = st.options.filter((o) => o.code === code);
    const o = mine.find((x) => x.option === option) ?? (mine.length === 1 ? mine[0] : null);
    if (!o) throw new Say(mine.length ? `그 상품의 품목명은 ${mine.map((x) => x.option).join(', ')} 중 하나여야 한다.` : '그 상품코드가 지금 재고에 없다. 재고 파일에서 다시 찾아야 한다.');
    const qty = sign * quantity;
    const card = st.cards.find((c) => c.code === o.code && c.option === o.option && Math.sign(c.qty) === sign);
    const note = [card ? `${card.from}~${card.to}` : '', memo ?? ''].filter(Boolean).join(' ');
    const how = KINDS[kind] ? '' : sign > 0 ? ' 늘어난 것을' : ' 줄어든 것을';
    return { q: `${labelOf(o)} ${quantity}장${how || ','} ${ro(kind)} 적을까요?`, row: { date: localDate(), code: o.code, name: o.name, option: o.option, kind, qty, memo: note }, done: `${labelOf(o)} ${quantity}장을 ${ro(kind)} 적었다.` };
  }
  record(args) {
    const p = this.plan(args);
    addRecord(this.shop, p.row);
    this.onChange();
    return p.done;
  }

  /* 화면의 '설명이 필요한 품목' 카드 */
  answer({ code, option, from, to, kind }) {
    const c = this.#real().cards.find((x) => x.code === code && x.option === option && x.from === from && x.to === to);
    if (!c) throw new Say('이미 적었거나 바뀐 품목이에요. 화면을 새로 고쳐 주세요.', 409);
    const o = this.#option(code, option);
    const row = addRecord(this.shop, { date: localDate(), code, name: o.name, option, kind: String(kind), qty: c.qty, memo: `${from}~${to}` });
    return { label: c.label, added: row };
  }
  #option(code, option) {
    const o = this.#real().options.find((x) => x.code === code && x.option === option);
    if (!o) throw new Say('그 품목이 지금 재고에 없어요.');
    return o;
  }
  add({ code, option, kind, qty, date, memo }) {
    const o = this.#option(code, option);
    if (!KINDS[kind]) throw new Say('종류를 다시 골라 주세요.');
    if (!Number.isInteger(qty) || qty < 1) throw new Say('수량은 1 이상의 숫자로 적어 주세요.');
    const row = addRecord(this.shop, { date: String(date), code, name: o.name, option, kind, qty: qty * KINDS[kind], memo: String(memo ?? '') });
    return { label: labelOf(o), added: row };
  }
  remove({ row }) { return { removed: removeRecord(this.shop, row ?? {}) && true }; }
  /* 방금 지운 줄을 되살린다 */
  restore({ row }) {
    const o = this.#option(clean(row?.상품코드 ?? ''), clean(row?.품목명 ?? ''));
    return { added: addRecord(this.shop, { date: String(row.날짜), code: o.code, name: o.name, option: o.option, kind: String(row.종류), qty: Number(row.수량), memo: String(row.메모 ?? '') }) };
  }
  count({ code, option, qty, date }) {
    const o = this.#option(code, option);
    addCount(this.shop, { date: String(date), code, name: o.name, option, qty });
    return { label: labelOf(o) };
  }
}
