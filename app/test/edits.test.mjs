import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { diffLines, planEdit } from '../lib/edits.mjs';
import { ensureShop } from '../lib/shop.mjs';

function make(t) {
  const shop = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-edits-')), '매장');
  t.after(() => fs.rmSync(path.dirname(shop), { recursive: true, force: true }));
  ensureShop(shop);
  const at = (rel) => path.join(shop, rel);
  return { shop, at, put: (rel, text) => fs.writeFileSync(at(rel), text), plan: (tool, rel, input) => planEdit(shop, tool, input, at(rel), rel), old: () => fs.readdirSync(at('장부/지난판')).map((n) => n.normalize('NFC')) };
}

test('새 파일은 적을 글만 보여 준다', (t) => {
  const { plan, old } = make(t);
  const p = plan('Write', '보고/이번주.md', { content: '한 줄\n두 줄\n' });
  assert.deepEqual(p.ask, { q: '‘이번주’에 이렇게 적을까요?', removed: '', added: '한 줄\n두 줄', note: '' });
  p.keep();
  assert.deepEqual(old(), []);
});

test('있던 파일을 새로 쓰면 없어지는 글을 보여 주고 복사해 둔다', (t) => {
  const { put, plan, old, at } = make(t);
  put('거래처.csv', '이름,전화\r\n가나,1\r\n다라,2\r\n');
  const p = plan('Write', '거래처.csv', { content: '새 글\n' });
  assert.equal(p.ask.q, '‘거래처’에 있던 글을 바꿀까요?');
  assert.equal(p.ask.removed, '이름,전화\n가나,1\n다라,2');
  assert.equal(p.ask.added, '새 글');
  assert.match(p.ask.note, /모두 없어져요/);
  p.keep();
  assert.equal(old().length, 1);
  assert.match(old()[0], /^거래처_\d{4}-\d{2}-\d{2}_1\.csv$/);
  assert.equal(fs.readFileSync(path.join(at('장부/지난판'), fs.readdirSync(at('장부/지난판'))[0]), 'utf8'), '이름,전화\r\n가나,1\r\n다라,2\r\n');
  // 일부만 남으면 없어지는 줄만
  const q = plan('Write', '거래처.csv', { content: '이름,전화\n다라,2\n' });
  assert.deepEqual([q.ask.q, q.ask.removed, q.ask.added], ['‘거래처’에서 이 글을 지울까요?', '가나,1', '']);
  assert.doesNotMatch(q.ask.note, /모두/);
});

test('한 곳을 고칠 때: 지우기, 덧붙이기, 바꾸기', (t) => {
  const { put, plan, old } = make(t);
  put('규칙/메모.md', '# 메모\r\n- 하나\r\n- 둘\r\n');
  const edit = (from, to, more) => plan('Edit', '규칙/메모.md', { old_string: from, new_string: to, ...more }).ask;
  assert.deepEqual([edit('- 하나\n', '').q, edit('- 하나\n', '').removed, edit('- 하나\n', '').added], ['‘메모’에서 이 글을 지울까요?', '- 하나', '']);
  assert.deepEqual([edit('- 둘', '- 둘\n- 셋').q, edit('- 둘', '- 둘\n- 셋').removed, edit('- 둘', '- 둘\n- 셋').added], ['‘메모’에 이렇게 덧붙일까요?', '', '- 셋']);
  assert.deepEqual([edit('하나', '$& 열하나').removed, edit('하나', '$& 열하나').added], ['- 하나', '- $& 열하나']);
  assert.equal(plan('Edit', 'CLAUDE.md', { old_string: '- 리오더가 들어오기까지: 모름', new_string: '- 리오더가 들어오기까지: 3주' }).ask.q, '‘가게 정보’에 있던 글을 바꿀까요?');
  // 어디를 고칠지 정할 수 없으면 묻지도 않고 멈춘다
  assert.throws(() => edit('없는 글', 'x'), /찾지 못했다/);
  assert.throws(() => edit('- ', 'x'), /여러 곳/);
  assert.throws(() => edit('', 'x'), /이미 있는 파일/);
  assert.throws(() => edit('- 하나', '- 하나'), /바뀌는 것이 없다/);
  assert.equal(edit('- ', '* ', { replace_all: true }).removed, '- 하나\n- 둘');
  assert.throws(() => plan('Edit', '보고/없음.md', { old_string: 'a', new_string: 'b' }), /그런 파일이 없다/);
  plan('Edit', '규칙/메모.md', { old_string: '하나', new_string: '1' }).keep();
  assert.match(old()[0], /^규칙-메모_.*_1\.md$/);
});

test('긴 글도 다 보여 주고, 너무 길면 얼마나 남았는지 알린다', (t) => {
  const { put, plan } = make(t);
  put('보고/긴글.md', Array.from({ length: 900 }, (_, i) => `줄 ${i}`).join('\n'));
  const p = plan('Write', '보고/긴글.md', { content: '끝' });
  assert.match(p.ask.removed, /줄 899$/);
  assert.match(plan('Write', '보고/새.md', { content: '가'.repeat(25000) }).ask.added, /5,000글자가 더 있어요/);
});

test('묻는 사이에 파일이 바뀌면 고치지 않는다', (t) => {
  const { put, plan, old } = make(t);
  put('보고/a.md', '하나');
  const p = plan('Write', '보고/a.md', { content: '둘' });
  put('보고/a.md', '그새 바뀜');
  assert.throws(() => p.keep(), /바뀌었다/);
  assert.deepEqual(old(), []);
});

test('줄 견주기', () => {
  const d = (a, b) => { const r = diffLines(a, b); return [r.removed.join(), r.added.join(), r.kept]; };
  assert.deepEqual(d('a\nb\nc', 'a\nx\nc'), ['b', 'x', 2]);
  assert.deepEqual(d('a\nb\nc\nd', 'b\nd\ne'), ['a,c', 'e', 2]);
  assert.deepEqual(d('', 'a\nb'), ['', 'a,b', 0]);
  assert.deepEqual(d('a\nb\n', ''), ['a,b', '', 0]);
});
