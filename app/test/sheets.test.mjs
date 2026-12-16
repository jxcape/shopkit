// 채팅이 구글 시트를 다루는 쪽(lib/sheets.mjs). 진짜 커넥터 대신 가짜(fake-google.mjs)를 붙여 순서와 지킬 것을 본다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ALLOWED, CONNECT_URLS, Sheets, a1, colName, idOf, likeText, privateCols } from '../lib/sheets.mjs';
import { FakeGoogle, cur, formula, newId, orderBook, urlFor } from './fake-google.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OK = new Set([...ALLOWED.sheets, ...ALLOWED.drive]);
const sheetOf = (text) => /sheet=([0-9a-f]{8})/.exec(text)?.[1];

function setup(t, { sheets = 'connected', drive = 'connected', files = null, more = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-gsheets-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = newId();
  const fake = new FakeGoogle({ sheets, drive, files: files ?? { [id]: orderBook(20, 'shopkit 시험 주문표') } });
  const seen = { opened: null, sessions: [] };
  const open = ({ servers }) => {
    seen.sessions.push(servers ? Object.keys(servers) : null);
    return { status: async () => fake.status(), call: async (tool, args) => fake.call(tool, args), close() {} };
  };
  const make = () => new Sheets({ dir, find: () => 'claude', open, launch: (u) => { seen.opened = u; }, settleMs: 300, pollMs: 5, ...more });
  return { dir, id, url: urlFor(id), fake, seen, make, g: make() };
}
const used = (fake) => [...new Set(fake.s.calls)];
const onlyAllowed = (fake) => assert.ok(fake.s.calls.every((c) => OK.has(c)), `부른 도구: ${used(fake).join(', ')}`);

test('칸 이름, 주소, 숫자 모양, 연락처 열', () => {
  assert.deepEqual([0, 25, 26, 701].map(colName), ['A', 'Z', 'AA', 'ZZ']);
  assert.equal(a1("탭's", 0, 10, 0, 3), "'탭''s'!A1:C10");
  assert.equal(idOf(`https://docs.google.com/spreadsheets/d/${'a'.repeat(44)}/edit#gid=0`), 'a'.repeat(44));
  assert.equal(idOf('https://evil.example/spreadsheets/d/aaaaaaaaaaaaaaaaaaaaaaaa/edit'), null);
  assert.equal(likeText('₩33,000', 99000), '₩99,000');
  assert.deepEqual([...privateCols(['이름', '연락처', '상품', 'E-mail', '메모'], [['a', '010-1234-5678', '비니', 'a@b.co', '서울시 강남구 테헤란로 1']])], [1, 3, 4], '주소가 든 메모 열도');
  assert.deepEqual([...privateCols(['메모'], [['010-1111-2222'], ['010-3333-4444'], ['보통 글']])], [0], '값의 3할 넘게가 전화번호면');
});

test('구글이 안 이어져 있으면 실패로 끝내지 않고 어디서 무엇을 켜는지 알려 준다', async (t) => {
  const { g, fake } = setup(t, { sheets: null, drive: null });
  const text = await g.findSheet({ name: '재고' });
  assert.match(text, /구글 시트가 이어져 있지 않다/);
  assert.match(text, /\[Claude에서 구글 시트 켜기\].*Google Sheets를 켜야.*Google Drive도 켜면/);
  assert.equal(g.view.state, 'none');
  assert.deepEqual(fake.s.calls, []);
  const p = await g.plan('change_sheet', { sheet: 'abcdef12', cells: [{ cell: 'A2', value: 1 }] });
  assert.match(p.deny, /그 시트를 모른다/);
});

test('[켜기]는 커넥터마다 그것에 가장 가까운 Claude 페이지를 연다', (t) => {
  const { g, seen } = setup(t, { sheets: null, drive: null });
  // Google Sheets는 공개 페이지가 없어 Claude 문서의 Connectors directory, Google Drive는 공개 페이지의 [Add to Claude]가 가리키는 곳(docs/google.md '켜는 안내와 주소')
  assert.deepEqual(CONNECT_URLS, { sheets: 'https://claude.ai/customize/connectors', drive: 'https://claude.ai/directory/b89f7865-a755-4f86-8062-c3bd651740ce' });
  assert.deepEqual(g.openConnectors('sheets'), { url: CONNECT_URLS.sheets });
  assert.equal(seen.opened, CONNECT_URLS.sheets);
  assert.deepEqual(g.openConnectors('drive'), { url: CONNECT_URLS.drive });
  assert.equal(seen.opened, CONNECT_URLS.drive);
  for (const bad of ['gmail', 'toString', '__proto__']) assert.throws(() => g.openConnectors(bad), /켤 수 없는/, bad);
  assert.equal(g.openConnectors().url, CONNECT_URLS.sheets, '고르지 않으면 꼭 필요한 Sheets');
});

test('찾기: 이름 검색은 구글 시트만, 여럿이면 묻고, 한 번 다룬 시트는 기억해 Drive 없이도 찾는다', async (t) => {
  const a = newId(), b = newId(), c = newId();
  const files = { [a]: orderBook(5, 'shopkit 시험 재고'), [b]: { ...orderBook(5, 'shopkit 시험 재고 12월'), modified: '2026-12-10T00:00:00Z' }, [c]: { ...orderBook(5, 'shopkit 시험 재고 문서'), mimeType: 'application/vnd.google-apps.document' } };
  const { g, fake, make } = setup(t, { files });
  const many = await g.findSheet({ name: 'shopkit 시험 재고' });
  assert.match(many, /2개다.*어느 것인지 묻는다/);
  assert.match(many, /1\. shopkit 시험 재고 /);
  assert.match(many, /shopkit 시험 재고 12월 \(마지막 고친 날 12월 10일\)/);
  assert.doesNotMatch(many, /문서/, '구글 시트가 아닌 파일은 빼고 찾는다');
  assert.match(fake.s.queries[0], /mimeType = 'application\/vnd\.google-apps\.spreadsheet'/);
  const one = await g.findSheet({ name: '12월' });
  assert.match(one, /찾았다: ‘shopkit 시험 재고 12월’ sheet=[0-9a-f]{8}/);
  assert.match(one, /탭: 주문, 요약/);
  // Drive를 끊어도 기억한 이름으로 찾는다
  fake.s.drive = null;
  const again = make();
  const known = await again.findSheet({ name: '12월' });
  assert.equal(sheetOf(known), sheetOf(one));
  assert.equal(fake.s.queries.length, 2, 'Drive 없이는 검색하지 않는다');
  // 기억한 것도 없고 Drive도 없으면 주소를 달라고 한다. 주소를 주면 그 뒤로는 이름으로 된다
  const none = await again.findSheet({ name: '없는 시트' });
  assert.match(none, /주소를 채팅에 한 번 붙여 달라고/);
  const byUrl = await again.findSheet({ url: urlFor(a) });
  assert.match(byUrl, /찾았다: ‘shopkit 시험 재고’/);
  assert.match(await make().findSheet({ name: 'shopkit 시험 재고' }), /2개다/, '기억한 두 시트');
  onlyAllowed(fake);
});

test('시험할 때는 정해 둔 이름 앞머리로만 찾는다', async (t) => {
  const files = { [newId()]: orderBook(3, 'shopkit 시험 표'), [newId()]: orderBook(3, '다른 사람의 시트 shopkit 시험') };
  const { g, fake } = setup(t, { files, more: { prefix: 'shopkit 시험' } });
  assert.match(await g.findSheet({ name: '재고' }), /‘shopkit 시험’\(으\)로 시작하는 시트만/);
  assert.equal(fake.s.queries?.length ?? 0, 0);
  const r = await g.findSheet({ name: 'shopkit 시험' });
  assert.match(r, /찾았다: ‘shopkit 시험 표’/);
  assert.doesNotMatch(r, /다른 사람/);
});

test('좁게 읽기: 5,000줄에서 하나를 물으면 제목 줄과 맞는 줄만 대화로 간다', async (t) => {
  const { g, url, fake } = setup(t, { files: { [newId()]: orderBook(5000, 'shopkit 시험 큰 표') } });
  const sheet = sheetOf(await g.findSheet({ url: urlFor(Object.keys(fake.s.files)[0]) }));
  assert.ok(url);
  const text = await g.readSheet({ sheet, tab: '주문', find: 'T-4321' });
  assert.match(text, /줄 5001개 가운데 ‘T-4321’이\(가\) 든 줄 1개/);
  assert.match(text, /^1행\(제목\): A=주문번호 \| B=주문일 .* F=금액/m);
  assert.match(text, /^3322행: A=T-4321 \| .*F=₩/m);
  assert.ok(text.length < 1200, `대화로 가는 글 ${text.length}글자`);
  const some = await g.readSheet({ sheet, tab: '주문', rows: '10-12' });
  assert.deepEqual([...some.matchAll(/^(\d+)행/gm)].map((m) => m[1]), ['1', '10', '11', '12'], '제목 줄과 고른 줄');
  const tabs = await g.readSheet({ sheet });
  assert.match(tabs, /탭 2개.*\n- 주문: 제목 줄 A 주문번호/);
  const sum = await g.readSheet({ sheet, tab: '요약' });
  assert.match(sum, /^3행: A=합계 금액 \| B=₩[\d,]+\(식\)/m, '식 칸을 알린다');
});

test('연락처처럼 보이는 열은 읽어 오지 않고 그렇게 말한다. 그 열로 찾지도, 적지도 않는다', async (t) => {
  const id = newId();
  const book = { title: 'shopkit 시험 손님', tabs: [{ id: 0, title: '주문', rowCount: 100, columnCount: 5, merges: [], rows: [['주문번호', '받는 분', '휴대폰', '상품', '수량'], ['A-1', '김가나', '010-1234-5678', '비니', 2], ['A-2', '이다라', '010-9876-5432', '장갑', 1]] }] };
  const { g, fake } = setup(t, { files: { [id]: book } });
  const sheet = sheetOf(await g.findSheet({ url: urlFor(id) }));
  const text = await g.readSheet({ sheet, tab: '주문', find: '비니' });
  assert.doesNotMatch(text, /김가나|010-1234/);
  assert.match(text, /연락처처럼 보이는 열\(B 받는 분, C 휴대폰\)은 가게 규칙대로 읽어 오지 않았다/);
  assert.match(await g.readSheet({ sheet, tab: '주문', find: '010-1234' }), /든 줄 0개/);
  assert.match((await g.plan('change_sheet', { sheet, tab: '주문', cells: [{ cell: 'C2', value: '010-0000-0000' }] })).deny, /연락처처럼 보이는 열/);
  assert.match((await g.plan('add_rows', { sheet, tab: '주문', rows: [['A-3', '박마바', '', '모자', 1]] })).deny, /연락처처럼 보이는 열/);
  assert.equal(fake.s.files[id].tabs[0].rows.length, 3);
});

test('고치기: 상자는 서버가 방금 읽은 값으로, [네] 뒤에 그 칸만 적고 다시 읽어 확인한다', async (t) => {
  const { g, id, url, fake } = setup(t);
  const sheet = sheetOf(await g.findSheet({ url }));
  const before = structuredClone(fake.s.files[id]);
  // 모델이 지금 값을 틀리게 알고 있어도 상자에는 구글의 값이 나온다
  const p = await g.plan('change_sheet', { sheet, tab: '주문', cells: [{ cell: 'f3', value: '99,000' }, { cell: 'D5', value: 7 }] });
  assert.equal(p.ask.q, '‘shopkit 시험 주문표’의 ‘주문’ 탭에서 칸 2개를 바꿀까요?');
  assert.equal(p.ask.added, 'F3 (T-1002 · 금액): ₩30,000 → ₩99,000\nD5 (T-1004 · 수량): 1 → 7');
  assert.match(p.ask.note, /원래 칸에 바로 적어요/);
  assert.deepEqual(fake.s.files[id], before, '묻기만 했을 때는 아무것도 적지 않는다');
  const done = await g.apply(p.plan);
  assert.match(done, /적고 다시 읽어 확인했다/);
  assert.match(done, /F3 \(T-1002 · 금액\): ₩30,000 → ₩99,000/);
  assert.match(done, /구글 시트에서 열기: https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+\/edit#gid=0&range=F3/);
  const after = fake.s.files[id].tabs[0].rows;
  assert.deepEqual(after[2][5], cur(99000));
  assert.equal(after[4][3], 7);
  // 그 두 칸(과 식의 결과) 말고는 그대로다
  const diff = [];
  before.tabs[0].rows.forEach((row, r) => row.forEach((v, c) => { if (JSON.stringify(v) !== JSON.stringify(after[r][c])) diff.push(`${colName(c)}${r + 1}`); }));
  assert.deepEqual(diff, ['F3', 'D5']);
  assert.deepEqual(fake.s.requests, ['updateCells', 'updateCells']);
  onlyAllowed(fake);
});

test('[네]를 누른 뒤 구글에서 값이 바뀌었으면 적지 않는다', async (t) => {
  const { g, id, url, fake } = setup(t);
  const sheet = sheetOf(await g.findSheet({ url }));
  const p = await g.plan('change_sheet', { sheet, tab: '주문', cells: [{ cell: 'F3', value: 1 }, { cell: 'F4', value: 2 }] });
  fake.s.files[id].tabs[0].rows[3][5] = cur(12345); // 누가 그사이 구글 시트에서 고쳤다
  const out = await g.apply(p.plan);
  assert.match(out, /값이 바뀐 칸이 있어 아무것도 적지 않았다: F4 ₩54,000 → 지금 ₩12,345/);
  assert.deepEqual(fake.s.files[id].tabs[0].rows[2][5], cur(30000));
  assert.equal(fake.s.requests, undefined);
});

test('구글을 부르지 못한 까닭을 바로 말한다. 세션이 죽은 글에 든 숫자를 구글의 404·403으로 읽지 않는다', async (t) => {
  const deny = async (text) => {
    let s = null;
    s = setup(t, { more: { open: () => ({ status: async () => s.fake.status(), call: async () => { throw new Error(text); }, close() {} }) } });
    return (await s.g.plan('change_sheet', { sheet: s.url, cells: [{ cell: 'F3', value: 1 }] })).deny;
  };
  // 윈도우에서 Claude Code가 죽으면 SDK는 이렇게 알린다(stderr의 끝이 붙는다)
  const crash = "Claude Code process exited with code 1. stderr: Error: EPERM: operation not permitted, rename 'C:\\Temp\\x.tmp' -> 'C:\\Temp\\x' at Object.renameSync (node:fs:1012:11) { errno: -4048, code: 'EPERM', syscall: 'rename' }";
  assert.equal(await deny(crash), '구글에서 대답을 받지 못했어요. 잠시 뒤에 다시 해 주세요.');
  assert.match(await deny('Request failed with status 404'), /그 시트를 찾지 못했다/);
  assert.match(await deny('Requested entity was not found.'), /그 시트를 찾지 못했다/);
  assert.match(await deny('HTTP 403: The caller does not have permission'), /권한을 확인하라고/);
});

test('확인이 끝나도 채팅이 부르는 중인 도구는 끊지 않는다. 다음 일은 새 세션으로 한다', async (t) => {
  // 진짜 세션처럼 닫으면 기다리던 대답이 끊긴다. 대시보드는 창에 돌아올 때나 구글을 잇는 동안 5초마다 확인한다
  let slow = 0;
  const live = [];
  const s = setup(t, { more: { open: () => {
    const waiting = new Set();
    const one = { closed: false, status: async () => s.fake.status(),
      call: (tool, args) => new Promise((ok, no) => { const w = { no }; waiting.add(w); setTimeout(() => { waiting.delete(w); ok(s.fake.call(tool, args)); }, slow); }),
      close() { one.closed = true; for (const w of waiting) w.no(new Error('Query closed before response received')); waiting.clear(); } };
    live.push(one);
    return one;
  } } });
  await s.g.check();
  slow = 300;
  const plan = s.g.plan('change_sheet', { sheet: s.url, tab: '주문', cells: [{ cell: 'F3', value: 1 }] });
  await sleep(100);
  await s.g.check(); // 구글을 부르는 중에 확인이 끝났다
  const p = await plan;
  assert.equal(p.deny, undefined, p.deny);
  assert.match(p.ask.added, /F3 .*₩30,000 → ₩1/);
  assert.deepEqual(live.map((x) => x.closed), [true, true, true, false], '확인한 두 세션과 놓은 세션은 닫히고, 새로 띄운 일하는 세션 하나만 남는다');
});

test('식이 든 칸은 기본으로 거절하고, 값으로 바꾸라고 할 때만 식을 보여 주고 받는다', async (t) => {
  const { g, id, url, fake } = setup(t);
  const sheet = sheetOf(await g.findSheet({ url }));
  const no = await g.plan('change_sheet', { sheet, tab: '요약', cells: [{ cell: 'B3', value: 1 }] });
  assert.match(no.deny, /B3에는 식\(=SUM\('주문'!F2:F21\)\)이 들어 있어 고치지 않는다/);
  const yes = await g.plan('change_sheet', { sheet, tab: '요약', cells: [{ cell: 'B3', value: 1000 }], replace_formula: true });
  assert.equal(yes.ask.removedTitle, '없어지는 식');
  assert.equal(yes.ask.removed, "B3: =SUM('주문'!F2:F21)");
  assert.match(yes.ask.note, /식은 없어지고 적은 값만 남아요/);
  await g.apply(yes.plan);
  assert.deepEqual(fake.s.files[id].tabs[1].rows[2][1], cur(1000), '식이 없어지고 값만(서식은 그대로)');
  assert.match((await g.plan('change_sheet', { sheet, tab: '주문', cells: [{ cell: 'B2', value: 3 }] })).deny, /날짜 칸/);
  assert.match((await g.plan('change_sheet', { sheet, tab: '주문', cells: [{ cell: 'A1', value: 'x' }] })).deny, /제목 줄/);
  assert.match((await g.plan('change_sheet', { sheet, tab: '주문', cells: [{ cell: 'F2:F3', value: 1 }] })).deny, /칸 이름이 아니다/);
  assert.match((await g.plan('change_sheet', { sheet, tab: '주문', cells: [{ cell: 'F2', value: '많이' }] })).deny, /숫자 칸이다/);
  assert.match((await g.plan('change_sheet', { sheet, tab: '없는 탭', cells: [{ cell: 'F2', value: 1 }] })).deny, /‘없는 탭’ 탭이 없다/);
});

test('줄 덧붙이기, 재고로 새 시트, 사본도 상자를 거친다. Drive가 없으면 그렇게 말한다', async (t) => {
  const { g, url, fake, id } = setup(t);
  const sheet = sheetOf(await g.findSheet({ url }));
  const add = await g.plan('add_rows', { sheet, tab: '주문', rows: [['T-2001', '', '모자', 2, 15000, 30000, '새 줄']] });
  assert.equal(add.ask.q, '‘shopkit 시험 주문표’의 ‘주문’ 탭 맨 아래에 줄 1개를 덧붙일까요?');
  assert.equal(add.ask.addedTitle, '덧붙일 줄 (22번째 줄부터)');
  assert.match(add.ask.added, /주문번호=T-2001 · 상품명=모자 · 수량=2/);
  assert.match(await g.apply(add.plan), /22~22번째 줄/);
  assert.equal(fake.s.files[id].tabs[0].rows[21][0], 'T-2001');

  const stock = () => ({ date: '2026-12-14', header: ['상품명', '품목명', '재고수량'], rows: [['비니', '검정', 3], ['=위험', 'x', 1]] });
  const made = await g.plan('new_sheet', { source: 'stock' }, { stock });
  assert.equal(made.ask.q, '구글 드라이브에 새 시트 ‘카페24 재고 2026-12-14’를 만들까요?');
  assert.match(made.ask.note, /있는 시트는 건드리지 않아요/);
  const files = Object.keys(fake.s.files).length;
  const out = await g.apply(made.plan);
  assert.equal(Object.keys(fake.s.files).length, files + 1);
  const newOne = fake.s.files[Object.keys(fake.s.files).at(-1)];
  assert.deepEqual(newOne.tabs[0].rows, [['상품명', '품목명', '재고수량'], ['비니', '검정', 3], ['=위험', 'x', 1]], '=로 시작하는 글은 식이 되지 않게 넣는다');
  assert.match(out, /새 구글 시트 ‘카페24 재고 2026-12-14’를 만들었다/);
  assert.match((await g.plan('new_sheet', { source: 'stock' }, { stock: () => null })).deny, /가져온 카페24 재고가 없다/);

  const copy = await g.plan('copy_sheet', { sheet });
  assert.equal(copy.ask.q, '‘shopkit 시험 주문표’의 사본을 ‘shopkit 시험 주문표 사본’(으)로 만들까요?');
  assert.match(await g.apply(copy.plan), /사본 ‘shopkit 시험 주문표 사본’를 만들었다/);
  onlyAllowed(fake);

  fake.s.drive = null;
  const half = setup(t, { drive: null });
  const s2 = sheetOf(await half.g.findSheet({ url: half.url }));
  assert.match((await half.g.plan('copy_sheet', { sheet: s2 })).deny, /Google Drive가 이어져 있지 않아 이 일은 할 수 없다/);
  assert.match((await half.g.plan('new_sheet', { source: 'stock' }, { stock })).deny, /Google Drive가 이어져 있지 않아/);
});

test('일하는 세션에는 이어진 구글 커넥터만 이름으로 넣고, 막은 도구는 한 번도 부르지 않는다', async (t) => {
  const { g, url, fake, seen } = setup(t);
  const sheet = sheetOf(await g.findSheet({ url }));
  await g.readSheet({ sheet, tab: '주문', find: 'T-1003' });
  assert.deepEqual(seen.sessions, [null, ['claude.ai Google Sheets', 'claude.ai Google Drive']], '확인할 때 한 번, 일할 때는 이름으로 넣은 세션 하나를 다시 쓴다');
  g.close();
  for (const bad of ['trash_file', 'share_file', 'update_file', 'read_file_content', 'list_recent_files', 'batch_clear_values', 'append_values', 'update_values', 'update_formulas', 'insert_dimension', 'copy_sheet_to_another_spreadsheet', 'download_file_content']) assert.ok(!fake.s.calls.includes(bad), bad);
  onlyAllowed(fake);
});

test('0.3.8이 받아 둔 시트 사본은 지우고 이름과 id만 남긴다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-gsheets-old-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const old = path.join(dir, 'sheets');
  fs.mkdirSync(path.join(old, 'k1'), { recursive: true });
  fs.writeFileSync(path.join(old, 'list.json'), JSON.stringify({ later: true, order: ['k1'], current: 'k1' }));
  fs.writeFileSync(path.join(old, 'k1', 'sheet.json'), JSON.stringify({ id: 'x'.repeat(44), title: '옛 시트', at: 1, tabs: [{ cells: [['비밀']] }] }));
  fs.writeFileSync(path.join(old, 'k1', 'edits.json'), '[]');
  const g = new Sheets({ dir, find: () => null });
  assert.ok(!fs.existsSync(old));
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'sheets.json'), 'utf8'));
  assert.deepEqual(saved, { later: true, list: [{ id: 'x'.repeat(44), title: '옛 시트', at: 1 }] });
  assert.equal(g.view.later, true);
  assert.ok(formula);
});
