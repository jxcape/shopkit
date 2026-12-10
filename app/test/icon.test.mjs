// 바탕화면과 시작 메뉴 아이콘을 언제 만드는지. 실제로 만드는 것(windows/icon.js)은 tests/windows에서 본다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Icon } from '../lib/icon.mjs';

const ALL = { desktop: 'C:\\Users\\a\\OneDrive\\바탕 화면\\매장 대시보드.lnk', start: 'C:\\Users\\a\\Programs\\매장 대시보드.lnk' };
function setup(t, answer = () => ALL) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-icon-'));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const asked = [];
  let changes = 0;
  const open = () => new Icon({ root: data, data, onChange: () => { changes += 1; }, make: async (places) => { asked.push(places.join(' ')); return answer(places); } });
  return { open, asked, data, changes: () => changes };
}

test('처음 켜지면 둘 다 한 번 만들고, 다음부터는 건드리지 않는다', async (t) => {
  const s = setup(t);
  await s.open().start();
  assert.deepEqual(s.asked, ['desktop start']);
  await s.open().start(); // 사람이 지웠어도 다시 만들지 않는다
  assert.deepEqual(s.asked, ['desktop start']);
});

test('못 만든 자리만 다음에 다시 해 본다', async (t) => {
  let blocked = true;
  const s = setup(t, () => (blocked ? { start: ALL.start, error: '막힘' } : ALL));
  const first = s.open();
  await first.start();
  assert.equal(first.hint, false); // 바탕화면에 없으면 바탕화면을 보라고 하지 않는다
  blocked = false;
  const second = s.open();
  await second.start();
  assert.deepEqual(s.asked, ['desktop start', 'desktop']);
  assert.equal(second.hint, true);
});

test('만들다 실패해도 앱은 그대로 돈다', async (t) => {
  const s = setup(t, () => { throw new Error('cscript가 없음'); });
  await s.open().start();
  await assert.rejects(s.open().again(), { message: /만들지 못했어요/ });
});

test('안내는 [알겠어요]를 누를 때까지만 나온다', async (t) => {
  const s = setup(t);
  const icon = s.open();
  assert.equal(icon.hint, false);
  await icon.start();
  assert.equal(icon.hint, true);
  assert.equal(s.changes(), 1); // 화면에 알린다
  icon.seen();
  assert.equal(icon.hint, false);
  assert.equal(s.open().hint, false); // 껐다 켜도
});

test('[아이콘이 안 보여요]는 지운 것도 다시 만들고 어디 있는지 말한다', async (t) => {
  let out = ALL;
  const s = setup(t, () => out);
  const icon = s.open();
  await icon.start();
  assert.match((await icon.again()).text, /^바탕화면에 '매장 대시보드'를 다시 만들었어요\. 윈도우 키와 D를 .*'매장'이라고 치면/);
  assert.deepEqual(s.asked, ['desktop start', 'desktop start']);
  out = { ...ALL, hidden: true };
  assert.match((await icon.again()).text, /바탕화면 아이콘을 숨겨 두었어요/);
  out = { start: ALL.start };
  assert.match((await icon.again()).text, /^바탕화면에는 만들지 못했어요\. 윈도우 키를 누르고/);
  out = { ...ALL, desktop: 'C:\\Users\\a\\Desktop\\매장 대시보드 2.lnk' }; // 같은 이름을 다른 것이 쓰고 있을 때
  assert.match((await icon.again()).text, /'매장 대시보드 2'를/);
  out = {};
  await assert.rejects(icon.again(), { message: /만들지 못했어요/ });
});

test('윈도우가 아니면 아무것도 하지 않는다', async (t) => {
  const s = setup(t);
  const icon = new Icon({ root: s.data, data: s.data });
  await icon.start();
  assert.equal(icon.hint, false);
  await assert.rejects(icon.again(), { message: /만들 수 없어요/ });
});
