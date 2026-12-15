// 화면과 채팅이 함께 쓰는 가게 일: 재고 가져오기, 견주기, 장부 적기, 화면 자료 만들기.
import '../web/ledger.js';
import { addCount, addRecord, KINDS, readBook, readCounts, removeRecord } from './book.mjs';
import { build, labelOf, pastDays, soldSince } from './dashboard.mjs';
import { localDate } from './env.mjs';
import { example } from './example.mjs';
import { Say } from './http.mjs';
import { clock, ro } from './korean.mjs';
import { readSnapshots, saveStock, shopInfo } from './shop.mjs';
import { clean, toInt } from './stockfile.mjs';
import { toStockCells } from './stockpage.mjs';

const DAY = 86400000;
const { Ledger } = globalThis;

export class Office {
  constructor({ shop, cafe24, onChange = () => {} }) { Object.assign(this, { shop, cafe24, onChange }); }

  /* 지금 보는 쇼핑몰의 재고 파일들. 카페24에 연결한 적이 없으면 가장 최근 파일의 쇼핑몰 */
  #files() { return readSnapshots(this.shop, this.cafe24?.mall ?? null); }
  /* 마지막으로 쓴 쇼핑몰. 파일만 남고 연결 정보가 지워졌어도 파일에서 알아낸다 */
  lastMall() { return this.#files().mall; }
  #build() {
    const { mall, snapshots, others, uncounted } = this.#files();
    const book = readBook(this.shop, mall), counts = readCounts(this.shop, mall);
    const st = build({ snapshots, book: book.rows, counts: counts.rows, info: shopInfo(this.shop) });
    const note = { uncounted, skipped: book.skipped + counts.skipped };
    return { st: st && { ...st, ...note }, mall, snapshots, others, note };
  }
  state() {
    const { st, others, note } = this.#build();
    if (st) return st;
    const ex = { ...example(localDate()), ...note };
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

  async fetchStock() {
    const { mall, rows } = await this.cafe24.fetchStock();
    if (!rows.length) throw new Say('카페24에 등록된 품목이 없어요.');
    if (!rows.some((r) => r.use === '사용함')) throw new Say('재고관리를 쓰는 품목이 하나도 없어서 저장하지 않았어요. 카페24에서 상품의 재고관리를 "사용함"으로 바꿔 주세요.');
    saveStock(this.shop, rows.map((r) => toStockCells(r, mall)));
    this.onChange();
    return rows.length;
  }

  /* 채팅 도구가 쓰는 글 */
  async fetchStockForChat() { const n = await this.fetchStock(); return `${clock(Date.now())}에 품목 ${n}개를 새로 가져왔다. 견준 결과는 compare_stock으로 본다.`; }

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
