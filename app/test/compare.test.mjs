// 파이썬 compare_stock.py와 JS compare.mjs가 같은 자료에 같은 답을 내는지 본다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { COLUMNS, StockError, compare, toInt } from '../lib/compare.mjs';
import { csvLine, parseCsv } from '../lib/csv.mjs';

const PY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../plugins/fashion-shop/skills/stock-check/scripts/compare_stock.py');
const python = process.platform === 'win32' ? 'python' : 'python3';
const hasPython = spawnSync(python, ['--version']).status === 0 && fs.existsSync(PY);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-compare-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

let n = 0;
function files(last, now, { lastName = '2026-03-02_재고.csv', nowName = '2026-03-09_재고.csv', header = COLUMNS, bom = true } = {}) {
  const d = path.join(dir, String(++n));
  fs.mkdirSync(d);
  return [[lastName, last], [nowName, now]].map(([name, rows]) => {
    const p = path.join(d, name);
    const text = typeof rows === 'string' ? rows : [header, ...rows].map(csvLine).join('');
    fs.writeFileSync(p, (bom ? '﻿' : '') + text);
    return p;
  });
}
function both(paths, days = null) {
  const r = spawnSync(python, [PY, ...paths, ...(days == null ? [] : ['--reorder-days', String(days)])], { encoding: 'utf8' });
  let js;
  try { js = compare(...paths, days); } catch (e) { assert.ok(e instanceof StockError, String(e?.stack)); js = null; }
  if (r.status === 2) { assert.equal(js, null, '파이썬은 멈췄는데 JS는 셈했다'); return null; }
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(js, JSON.parse(r.stdout));
  return js;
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
    [[row(10, 5, { used: 'T' })], [row(10, 5, { used: '' })]],
    [[row(10, 5), row(3, 3)], [row(10, 5)]],
    [[row(10, 5), row(1, 1, { code: 'P002' })], [row(10, 6), row(4, 0, { code: 'P003' })]],
    [[row(10, 5)], [row('', '여섯')]],
    [[row(10, 5, { code: '' })], [row(10, 5)]],
    [[row(10, 5, { basis: '주문 기준' })], [row(9, 5, { basis: '결제기준' })]],
    [[row(10, 5, { name: '코트, "겨울"', option: '블랙\n긴소매' })], [row(9, 5, { option: '블랙 긴소매' })]],
    [[row(10, 5, { name: '코트'.normalize('NFD') })], [row(9, 6)]],
    ['상품코드,상품명\r\n', [row(1, 1)]],
    ['', [row(1, 1)]],
    [COLUMNS.join(',') + '\n', [row(1, 1)]],
    [COLUMNS.join(',') + '\nP1,코트,M,사용함,결제기준,1\n\n,,\nP2,코트,"M",사용함,결제기준,1,0,2,\nP3,코트,M,사용함,결제기준,1,0,2,남음\n', [row(1, 1), row(5, 1, { code: 'P2', option: 'M' })]],
  ];
  for (const [a, b] of cases) both(files(a, b));
  both(files([row(10, 5)], [row(7, 8)], { bom: false }));
  both(files([row(10, 5)], [row(7, 8)], { lastName: '2026-03-10_재고.csv' }));
  both(files([row(10, 5)], [row(7, 8)], { lastName: '지난.csv' }));
  both(files([row(10, 5)], [row(7, 8)], { lastName: '2026-02-30_재고.csv' }));
});

test('파이썬과 같다: 리오더', { skip: !hasPython }, () => {
  const many = (f) => Array.from({ length: 12 }, (_, i) => f(i));
  const r = both(files(many((i) => row(40, 5, { code: 'P' + i })), many((i) => row(40 - i * 3, 5 + i * 2, { code: 'P' + i }))), 21);
  assert.ok(r.리오더볼품목.length > 0);
  both(files([row(10, 5)], [row(7, 8)], { lastName: '지난.csv' }), 21);
  both(files([row(10, 5)], [row(1, 28)], { lastName: '2026-03-04_재고.csv', nowName: '2026-03-09_재고_1530.csv' }), 21); // 5*1/23
  both(files([row(10, 0)], [row(1, 4)], { lastName: '2026-03-08_재고.csv' }), 21); // 0.25: 딱 가운데
  both(files([row(10, 0)], [row(3, 4)], { lastName: '2026-03-08_재고.csv' }), 21); // 0.75
});

test('파이썬과 같다: 아무 자료나 200번', { skip: !hasPython }, () => {
  let seed = 7;
  const rnd = (k) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
  const pick = (a) => a[rnd(a.length)];
  const num = () => pick([() => rnd(60), () => rnd(60), () => rnd(60), () => -rnd(5), () => `${1 + rnd(9)},${100 + rnd(900)}`, () => '-', () => ''])();
  const make = () => Array.from({ length: 1 + rnd(12) }, () => row(num(), num(), {
    code: 'P' + rnd(6), option: pick(['블랙/M', '블랙/L', '-', '그레이 / FREE', '']), name: pick(['코트', '비니', '셔츠']),
    used: pick(['사용함', '사용함', '사용함', '사용안함', 'F', '모름']), basis: pick(['결제기준', '주문기준']),
  }));
  // 파이썬을 200번 켜면 느리니 한 번에 몰아서 셈한다
  const pairs = Array.from({ length: 200 }, () => files(make(), make()));
  const script = 'import importlib.util,json,sys\ns=importlib.util.spec_from_file_location("c",sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\nout=[]\nfor a,b in json.load(sys.stdin):\n  out.append(m.compare(a,b,21))\njson.dump(out,sys.stdout)';
  const r = spawnSync(python, ['-c', script, PY], { input: JSON.stringify(pairs), encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, r.stderr);
  const py = JSON.parse(r.stdout);
  pairs.forEach((p, i) => assert.deepEqual(compare(...p, 21), py[i]));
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
