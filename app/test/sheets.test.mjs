// 구글 시트 한 바퀴. 진짜 커넥터 대신 가짜(fake-google.mjs)를 붙여 순서와 지킬 것을 본다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Sheets, a1, colName, idOf, likeText } from '../lib/sheets.mjs';
import { FakeGoogle, cur, fakeSession, newId, orderBook, urlFor } from './fake-google.mjs';

const ALLOWED = new Set(['get_spreadsheet', 'update_spreadsheet', 'copy_file']);

function setup(t, { sheets = 'connected', drive = 'connected', book = orderBook(), more = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-sheets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = newId();
  const fake = new FakeGoogle({ sheets, drive, files: { [id]: book } });
  const seen = { data: [], changes: 0 };
  const make = () => new Sheets({ dir, find: () => 'claude', open: fakeSession(fake), launch: (u) => { seen.opened = u; }, onChange: () => { seen.changes++; }, onData: (d) => seen.data.push(d), settleMs: 300, pollMs: 5, copyWaitMs: 2000, ...more });
  return { dir, id, url: urlFor(id), fake, seen, make, sh: make() };
}
const tabOf = (sh, key, title) => { const s = sh.list().sheets.find((x) => x.key === key); return sh.tab(key, s.tabs.find((x) => x.title === title).id); };

test('주소, 칸 이름, 고친 숫자의 모양', () => {
  const id = 'a'.repeat(44);
  assert.equal(idOf(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`), id);
  assert.equal(idOf(`https://docs.google.com/spreadsheets/u/1/d/${id}/edit`), id);
  for (const bad of [`http://docs.google.com/spreadsheets/d/${id}/edit`, `https://docs.google.com.evil.example/spreadsheets/d/${id}/edit`, `https://docs.google.com/document/d/${id}/edit`, 'https://docs.google.com/spreadsheets/d/e/2PACX-1/pubhtml', id, '', 'javascript:alert(1)']) assert.equal(idOf(bad), null, bad);
  assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(colName), ['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
  assert.equal(a1("탭's", 0, 1000, 0, 12), "'탭''s'!A1:L1000");
  assert.equal(likeText('₩33,000', 99000), '₩99,000');
  assert.equal(likeText('33000', 1234), '1234');
  assert.equal(likeText('33,000원', 1234.5), '1,234.5원');
  assert.equal(likeText('12.50', 3), '3.00');
  assert.equal(likeText('₩1,000', -500), '-₩500');
});

test('커넥터가 없으면 연결 안내, 하나만 있으면 무엇이 남았는지', async (t) => {
  const none = setup(t, { sheets: null, drive: null });
  assert.equal((await none.sh.check()).state, 'none');
  await assert.rejects(none.sh.open(none.url), /구글 시트가 아직 이어지지 않았어요/);
  assert.deepEqual(none.sh.list().sheets, []);
  none.sh.openConnectors();
  assert.equal(none.seen.opened, 'https://claude.ai/customize/connectors');

  const auth = setup(t, { sheets: 'needs-auth', drive: 'connected' });
  const v = await auth.sh.check();
  assert.deepEqual([v.state, v.sheets, v.drive], ['none', 'needs-auth', 'connected']);

  const half = setup(t, { drive: null });
  const h = await half.sh.check();
  assert.deepEqual([h.state, h.sheets, h.drive], ['partial', 'connected', 'missing']);
  const { key } = await half.sh.open(half.url); // 시트만 있어도 열고 고칠 수는 있다
  half.sh.edit({ key, tab: 0, r: 2, c: 5, to: 99000 });
  await assert.rejects(half.sh.save(key), /Google Drive도 이어야 해요/);
  assert.equal(half.sh.edits(key).length, 1, '고친 칸은 남는다');
});

test('주소로 열기: 탭 여럿, 날짜·금액·식·합친 칸', async (t) => {
  const { sh, url, seen, fake } = setup(t);
  await assert.rejects(sh.open('https://example.com/spreadsheets/d/x'), /구글 시트 주소를 붙여 넣어 주세요/);
  await assert.rejects(sh.open(urlFor(newId())), /그 시트를 찾지 못했어요/);
  const { key, title, rows } = await sh.open(url);
  assert.equal(title, 'shopkit 시험 주문표');
  assert.equal(rows, 21 + 4);
  assert.equal(seen.data[0].key, key, '첫 덩어리를 받자마자 목록에 올린다');
  const l = sh.list();
  assert.equal(l.current, key);
  assert.deepEqual(l.sheets[0].tabs.map((x) => [x.title, x.rows, x.cols]), [['주문', 21, 7], ['요약', 4, 3]]);
  const o = tabOf(sh, key, '주문').tab;
  assert.deepEqual(o.cells[1][1], { t: '2026. 12. 1', n: 46357, k: 'date' });
  assert.deepEqual(o.cells[1][5], { t: '₩12,000', n: 12000, k: 'num' });
  assert.deepEqual(o.cells[1][0], { t: 'T-1001', k: 'text' });
  const s = tabOf(sh, key, '요약').tab;
  assert.equal(s.cells[2][1].f, "=SUM('주문'!F2:F21)");
  assert.deepEqual(s.merges, [{ r0: 0, r1: 1, c0: 0, c1: 3 }]);
  assert.equal(s.cells[1], null, '빈 줄');
  // 같은 주소를 다시 넣으면 새로 받지 않고 고른다
  assert.deepEqual(await sh.open(url), { key, title, already: true });
  assert.ok(fake.s.calls.every((c) => ALLOWED.has(c)), fake.s.calls.join());
});

test('식·날짜·글 칸은 잠겨 있고, 숫자 칸은 고치고 되돌린다. 껐다 켜도 남는다', async (t) => {
  const { url, make, sh } = setup(t);
  const { key } = await sh.open(url);
  assert.throws(() => sh.edit({ key, tab: 777, r: 2, c: 1, to: 1 }), /식으로 계산되는 칸이라/);
  assert.throws(() => sh.edit({ key, tab: 0, r: 1, c: 1, to: 1 }), /숫자 칸만/);
  assert.throws(() => sh.edit({ key, tab: 0, r: 1, c: 0, to: 1 }), /숫자 칸만/);
  assert.throws(() => sh.edit({ key, tab: 0, r: 500, c: 0, to: 1 }), /그 칸을 찾지 못했어요/);
  assert.throws(() => sh.edit({ key, tab: 0, r: 2, c: 5, to: 'a' }), /숫자로/);
  sh.edit({ key, tab: 0, r: 2, c: 5, to: 99000 });
  const r = sh.edit({ key, tab: 0, r: 5, c: 3, to: 7 });
  assert.equal(r.count, 2);
  assert.deepEqual(r.edits.map((e) => [e.r, e.c, e.fromText, e.toText]), [[2, 5, '₩30,000', '₩99,000'], [5, 3, '2', '7']]);
  assert.equal(sh.edit({ key, tab: 0, r: 5, c: 3, to: 2 }).count, 1, '원래 숫자로 돌리면 고친 칸이 아니다');
  sh.edit({ key, tab: 0, r: 5, c: 3, to: 7 });
  assert.equal(sh.edit({ key, tab: 0, r: 5, c: 3, to: null }).count, 1, '칸 하나 되돌리기');
  // 껐다 켠다
  const again = make();
  assert.equal(again.list().sheets[0].edits, 1);
  assert.equal(again.tab(key, 0).edits[0].toText, '₩99,000');
  again.revert(key);
  assert.equal(again.edits(key).length, 0, '모두 되돌리기');
});

test('저장: 복사 → 고친 칸만 적기 → 다시 읽기, 새 시트가 지금 보는 시트가 된다', async (t) => {
  const { url, id, sh, fake } = setup(t);
  const { key } = await sh.open(url);
  sh.edit({ key, tab: 0, r: 2, c: 5, to: 99000 });
  sh.edit({ key, tab: 0, r: 4, c: 3, to: 7 });
  const before = structuredClone(fake.s.files[id]);
  const out = await sh.save(key);
  assert.equal(out.count, 2);
  assert.equal(out.other, 0, '고치지 않은 칸은 같다');
  assert.match(out.title, /^shopkit 시험 주문표 \(대시보드에서 고침 \d+월 \d+일 \d\d:\d\d\)$/);
  assert.deepEqual(fake.s.files[id], before, '원래 시트는 그대로');
  const copy = Object.keys(fake.s.files).find((x) => x !== id);
  assert.equal(out.url, urlFor(copy));
  assert.deepEqual(fake.s.files[copy].tabs[0].rows[2][5], cur(99000));
  assert.equal(fake.s.files[copy].tabs[0].rows[4][3], 7);
  const l = sh.list();
  assert.equal(l.current, out.key);
  assert.deepEqual(l.sheets.map((x) => [x.title === out.title, x.edits]), [[true, 0], [false, 0]], '새 시트가 앞에, 고친 표시는 비운다');
  const sum = tabOf(sh, out.key, '요약').tab.cells[2][1];
  assert.equal(sum.n, before.tabs[1].rows[2][1].n - 30000 + 99000, '식의 결과는 구글이 다시 계산한 것');
  assert.ok(fake.s.calls.every((c) => ALLOWED.has(c)), fake.s.calls.join());
  assert.equal(fake.s.calls.filter((c) => c === 'copy_file').length, 1);
  assert.ok(!fs.existsSync(path.join(sh.dir, key, 'save.json')));
});

test('적다가 멈추면 다시 눌렀을 때 같은 새 시트에서 이어 간다', async (t) => {
  const { url, sh, fake, make } = setup(t);
  const { key } = await sh.open(url);
  sh.edit({ key, tab: 0, r: 2, c: 5, to: 99000 });
  sh.edit({ key, tab: 0, r: 3, c: 5, to: 5 });
  fake.s.fail.write = 1;
  await assert.rejects(sh.save(key), /구글에서 대답을 받지 못했어요/);
  assert.equal(Object.keys(fake.s.files).length, 2, '복사는 했다');
  assert.equal(sh.edits(key).length, 2, '고친 칸은 남는다');
  // 그사이 한 칸을 되돌리고, 껐다 켠 뒤 다시 누른다
  const again = make();
  again.edit({ key, tab: 0, r: 3, c: 5, to: null });
  const out = await again.save(key);
  assert.equal(Object.keys(fake.s.files).length, 2, '새 시트가 둘 생기지 않는다');
  assert.equal(fake.s.calls.filter((c) => c === 'copy_file').length, 1);
  const copy = fake.s.files[Object.keys(fake.s.files)[1]];
  assert.deepEqual(copy.tabs[0].rows[2][5], cur(99000));
  assert.equal(out.count, 1);
});

test('적은 뒤에 멈춰도, 그사이 되돌린 칸은 원래 숫자로 돌려 적는다', async (t) => {
  const { url, sh, fake, id } = setup(t);
  const { key } = await sh.open(url);
  sh.edit({ key, tab: 0, r: 2, c: 5, to: 99000 });
  sh.edit({ key, tab: 0, r: 3, c: 5, to: 5 });
  // 다시 읽기에서 멈추게 한다: 복사본을 다시 읽을 때 대답이 끊긴다
  fake.s.fail.tooBig = 1;
  await assert.rejects(sh.save(key));
  fake.s.fail.tooBig = 0;
  const copyId = Object.keys(fake.s.files).find((x) => x !== id);
  assert.equal(fake.s.files[copyId].tabs[0].rows[3][5].n, 5, '두 칸 모두 적힌 채 멈췄다');
  sh.edit({ key, tab: 0, r: 3, c: 5, to: null });
  await sh.save(key);
  assert.deepEqual(fake.s.files[copyId].tabs[0].rows[3][5], fake.s.files[id].tabs[0].rows[3][5], '되돌린 칸은 원래대로');
  assert.deepEqual(fake.s.files[copyId].tabs[0].rows[2][5], cur(99000));
});

test('줄이 밀렸거나 고친 칸이 구글에서 바뀌었으면 저장하지 않는다', async (t) => {
  const { url, id, sh, fake } = setup(t);
  const { key } = await sh.open(url);
  sh.edit({ key, tab: 0, r: 5, c: 5, to: 1 });
  fake.s.files[id].tabs[0].rows.splice(2, 0, ['T-0000', '', '', 1, cur(1), cur(1), '']); // 누가 위에 줄을 넣었다
  await assert.rejects(sh.save(key), /고친 칸이 어느 줄인지 확실하지 않아요/);
  assert.equal(Object.keys(fake.s.files).length, 1, '복사하지 않았다');
  assert.equal(sh.edits(key).length, 1);
  // 다시 가져오기: 줄이 그대로인 고친 칸만 남긴다
  const r = await sh.reload(key, true);
  assert.deepEqual([r.kept, r.dropped], [0, 1]);

  const two = setup(t);
  const k2 = (await two.sh.open(two.url)).key;
  two.sh.edit({ key: k2, tab: 0, r: 5, c: 5, to: 1 });
  two.sh.edit({ key: k2, tab: 0, r: 6, c: 3, to: 9 });
  two.fake.s.files[two.id].tabs[0].rows[6][3] = 99; // 고친 칸 자체가 구글에서 바뀌었다
  await assert.rejects(two.sh.save(k2), /어느 줄인지 확실하지 않아요/);
  await assert.rejects(two.sh.reload(k2), /아직 저장하지 않은 고친 칸이 2개/, '고친 칸을 어떻게 할지 정해야 한다');
  const kept = await two.sh.reload(k2, true);
  assert.deepEqual([kept.kept, kept.dropped], [1, 1]);
  await two.sh.save(k2);
});

test('줄이 많으면 앞부분부터 보이고, 대답이 너무 크면 나눠 받는다', async (t) => {
  const { url, sh, fake, seen } = setup(t, { book: orderBook(2600, 'shopkit 시험 큰 표') });
  fake.s.fail.tooBig = 600;
  let firstSeen = null;
  seen.data.push = function (d) { firstSeen ??= sh.list().sheets[0]?.tabs[0].rows; return Array.prototype.push.call(this, d); };
  const { key, rows } = await sh.open(url);
  assert.equal(rows, 2601 + 4);
  assert.ok(firstSeen > 0 && firstSeen < 2601, `처음 보인 줄 ${firstSeen}`);
  const o = tabOf(sh, key, '주문').tab;
  assert.equal(o.rows, 2601);
  assert.equal(o.cells[2600][0].t, 'T-3600');
  assert.ok(fake.s.calls.length > 6, '여러 번 나눠 받았다');
});

test('시트 닫기는 사본을 지우고, 저장하지 않은 고친 칸이 있으면 먼저 묻는다', async (t) => {
  const { url, sh } = setup(t);
  const { key } = await sh.open(url);
  sh.edit({ key, tab: 0, r: 2, c: 5, to: 1 });
  assert.throws(() => sh.close(key), /아직 저장하지 않은 고친 칸이 1개/);
  sh.close(key, true);
  assert.deepEqual(sh.list(), { link: sh.view, sheets: [], current: null });
  assert.ok(!fs.existsSync(path.join(sh.dir, key)));
});

test('채팅은 가져온 사본을 읽는다', async (t) => {
  const { url, sh } = setup(t);
  assert.match(sh.forChat({}), /가져온 구글 시트가 없다/);
  const { key } = await sh.open(url);
  sh.edit({ key, tab: 0, r: 2, c: 5, to: 99000 });
  assert.match(sh.forChat({}), /shopkit 시험 주문표 .*고친 칸 1개.*주문 21줄, 요약 4줄/);
  const text = sh.forChat({ sheet: '주문표', tab: '주문', from_row: 2, rows: 2 });
  assert.match(text, /21줄 가운데 2~3줄/);
  assert.match(text, /^3\tT-1002\t.*₩99,000\(고침, 아직 구글에 저장 안 함\. 원래 ₩30,000\)/m);
  assert.match(sh.forChat({ sheet: '없는' }), /가져온 적이 없다/);
});
