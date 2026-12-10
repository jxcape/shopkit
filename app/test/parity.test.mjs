// 파이썬 compare_stock.py와 화면의 계산(build)이 같은 자료에 같은 판매 수와 설명이 필요한 수를 내는지 본다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { csvLine, parseCsv } from '../lib/csv.mjs';
import { build, soldSince } from '../lib/dashboard.mjs';
import { COLUMNS, StockError, clean, readStock, toInt } from '../lib/stockfile.mjs';

const PY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../plugins/fashion-shop/skills/stock-check/scripts/compare_stock.py');
const python = process.platform === 'win32' ? 'python' : 'python3';
const hasPython = fs.existsSync(PY) && spawnSync(python, ['--version']).status === 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-parity-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

let n = 0;
/* 줄: [상품코드, 상품명, 품목명, 재고관리사용, 수량체크기준, 재고수량, 안전재고, 총누적판매량]. 파이썬은 앞의 여덟 칸만 본다 */
function files(last, now) {
  const d = path.join(dir, String(++n));
  fs.mkdirSync(d);
  return [['2026-03-02', last], ['2026-03-09', now]].map(([day, rows]) => {
    const p = path.join(d, `${day}_재고.csv`);
    const full = rows.map((r) => ['testmall', r[0] ? `${clean(r[0])}|${clean(r[2])}` : '', ...r]);
    fs.writeFileSync(p, '\ufeff' + [COLUMNS, ...full].map(csvLine).join(''));
    return p;
  });
}
function js(paths) {
  const snapshots = paths.map((p) => { const id = path.basename(p).slice(0, 10); return { id, date: id, mtime: 0, ...readStock(p) }; });
  const st = build({ snapshots });
  const name = (code) => code.split('|');
  const fresh = new Set([...snapshots[1].rows.keys()].filter((k) => !snapshots[0].rows.has(k)));
  return {
    sold: [...soldSince(st.records, '2026-03-02')].filter(([k, q]) => q && !fresh.has(k)).map(([k, q]) => [...name(k), q]).sort(),
    asks: st.cards.map((c) => [...name(c.code), c.qty]).sort(),
  };
}
const fromPython = (r) => ({ sold: r.팔린품목.map((i) => [i.상품코드, i.품목명, i.팔린수]).sort(), asks: r.설명필요.map((i) => [i.상품코드, i.품목명, i.설명필요수]).sort() });
/* 파이썬을 여러 번 켜면 느리니 한 번에 몰아서 셈한다 */
function python2(pairs) {
  const script = 'import importlib.util,json,sys\ns=importlib.util.spec_from_file_location("c",sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\nsys.stdin.reconfigure(encoding="utf-8")\njson.dump([m.compare(a,b) for a,b in json.load(sys.stdin)],sys.stdout)';
  const r = spawnSync(python, ['-c', script, PY], { input: JSON.stringify(pairs), encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const row = (stock, sold, { name = '코트', option = '블랙/M', code = 'P001', used = '사용함', basis = '결제기준' } = {}) => [code, name, option, used, basis, stock, '0', sold];

test('파이썬과 같다: 손으로 만든 경우', { skip: !hasPython }, () => {
  const cases = [
    [[row(10, 5)], [row(7, 8)]],
    [[row(10, 5)], [row(38, 7)]],
    [[row(10, 5)], [row(8, 5)]],
    [[row(10, 5)], [row(11, 4)]],
    [[row('1,200', '2,000')], [row('1,100.0', '−3')]],
    [[row('-', '-', { used: '사용안함' })], [row('-', '-', { used: '사용안함' })]],
    [[row(10, 5, { used: 'T' })], [row(9, 5, { used: '' })]],
    [[row(10, 5), row(3, 3), row(5, 5, { code: 'P009' })], [row(9, 5), row(4, 5, { code: 'P009' })]],
    [[row(10, 5), row(1, 1, { code: 'P002' })], [row(10, 6), row(4, 0, { code: 'P003' })]],
    [[row(10, 5), row(5, 5, { code: 'P009' })], [row('', '여섯'), row(4, 5, { code: 'P009' })]],
    [[row(10, 5, { code: '' }), row(5, 5, { code: 'P009' })], [row(10, 5), row(4, 5, { code: 'P009' })]],
    [[row(10, 5, { name: '코트, "겨울"', option: '블랙\n긴소매' })], [row(9, 5, { option: '블랙 긴소매' })]],
    [[row(10, 5, { option: '블랙'.normalize('NFD') })], [row(9, 6, { option: '블랙' })]],
  ].map((c) => files(...c));
  const py = python2(cases);
  cases.forEach((c, i) => assert.deepEqual(js(c), fromPython(py[i]), `${i}번째`));
  assert.ok(py.some((r) => r.설명필요.length) && py.some((r) => r.팔린품목.length));
});

test('파이썬과 같다: 아무 자료나 200번', { skip: !hasPython }, () => {
  let seed = 7;
  const rnd = (k) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
  const pick = (a) => a[rnd(a.length)];
  const num = () => pick([() => rnd(60), () => rnd(60), () => rnd(60), () => -rnd(5), () => `${1 + rnd(9)},${100 + rnd(900)}`, () => '-', () => ''])();
  const make = () => [row(1, 1, { code: 'P100' }), ...Array.from({ length: 1 + rnd(12) }, () => row(num(), num(), {
    code: 'P' + rnd(6), option: pick(['블랙/M', '블랙/L', '-', '그레이 / FREE', '']), name: pick(['코트', '비니', '셔츠']),
    used: pick(['사용함', '사용함', '사용함', '사용안함', 'F', '모름']), basis: pick(['결제기준', '주문기준']),
  }))];
  const pairs = Array.from({ length: 200 }, () => files(make(), make()));
  const py = python2(pairs);
  pairs.forEach((p, i) => assert.deepEqual(js(p), fromPython(py[i])));
});

test('재고 파일 읽기: 어느 쇼핑몰의 어떤 품목인지 모르면 쓰지 않는다', () => {
  const f = path.join(dir, '2026-03-02_재고.csv');
  const put = (...lines) => { fs.writeFileSync(f, '\ufeff' + lines.map(csvLine).join('')); return f; };
  const good = ['mall', 'P1A', 'P1', '코트', 'M', '사용함', '결제기준', '1', '0', '2'];
  const s = readStock(put(COLUMNS, good));
  assert.deepEqual([s.mall, [...s.rows.keys()]], ['mall', ['P1A']]);
  assert.throws(() => readStock(put(COLUMNS.slice(2), good.slice(2))), /없는 칸 몰아이디, 품목코드/);
  assert.throws(() => readStock(put(COLUMNS, good, ['other', 'P2A', ...good.slice(2)])), StockError); // 두 쇼핑몰이 섞임
  assert.throws(() => readStock(put(COLUMNS, ['', 'P1A', ...good.slice(2)])), StockError);
  assert.throws(() => readStock(put(COLUMNS)), StockError);
  assert.throws(() => readStock(put(COLUMNS, ['깨진 줄'])), StockError);
  assert.throws(() => readStock(path.join(dir, '없음.csv')), StockError);
  fs.writeFileSync(f, Buffer.from([0xb3, 0xaf, 0xff]));
  assert.throws(() => readStock(f), StockError);
});

test('숫자 읽기', () => {
  assert.equal(toInt('1,234'), 1234);
  assert.equal(toInt(' −2 '), -2);
  assert.equal(toInt('3.0'), 3);
  for (const bad of ['', '-', '1,23', '3.5', '292 (280)', 'x']) assert.equal(toInt(bad), null);
});

test('csv 되읽기', () => {
  const cells = ['a', '쉼표, 따옴표"', '줄\n바꿈', ''];
  assert.deepEqual(parseCsv(csvLine(cells)).map((r) => r.cells), [cells]);
});
