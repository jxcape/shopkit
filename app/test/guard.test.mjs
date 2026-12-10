import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkTool, shopPath } from '../lib/guard.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-guard-'));
const shop = path.join(root, '매장');
for (const d of ['받은파일', '장부/지난판', '보고', '규칙', '.claude']) fs.mkdirSync(path.join(shop, d), { recursive: true });
fs.mkdirSync(path.join(root, '매장비밀'));
fs.writeFileSync(path.join(root, '비밀.txt'), '비밀');
fs.writeFileSync(path.join(shop, '규칙/용어.md'), '용어');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const link = (to, from, type) => { try { fs.symlinkSync(to, path.join(shop, from), type); return true; } catch { return false; } };
const canLink = link(root, '바깥', 'junction') && link(path.join(root, '비밀.txt'), '링크.txt', 'file') && link(path.join(root, '아직없음.txt'), '끊긴링크.txt', 'file');
const real = fs.realpathSync.native(shop);

test('매장 안은 된다', () => {
  assert.equal(shopPath(shop, '규칙/용어.md'), path.join(real, '규칙/용어.md'));
  assert.equal(shopPath(shop, path.join(shop, '규칙/용어.md')), path.join(real, '규칙/용어.md'));
  assert.equal(shopPath(shop, '보고/새 글.md'), path.join(real, '보고/새 글.md'));
  assert.equal(shopPath(shop, '.'), real);
});

test('매장 밖은 막는다', () => {
  for (const p of ['..', '../비밀.txt', '규칙/../../비밀.txt', path.join(root, '비밀.txt'), path.join(root, '매장비밀/x.txt'), '/etc/passwd',
    '~/.ssh/id_rsa', '~', 'C:\\Windows\\win.ini', 'C:비밀.txt', '\\\\server\\share\\x', '//server/share', '\\\\?\\C:\\x', '규칙/용어.md:숨김', '규칙\\..\\..\\비밀.txt', '장부./기록.csv', '장부 /기록.csv', '보고/이름.md.', '보고/이름.md ', '규칙\\용어.md .', '', null, undefined, 3, '규칙\0']) {
    assert.equal(shopPath(shop, p), null, String(p));
  }
});

test('링크로 빠져나가는 길을 막는다', { skip: !canLink }, () => {
  for (const p of ['바깥', '바깥/비밀.txt', '바깥/새파일.txt', '링크.txt', '끊긴링크.txt']) assert.equal(shopPath(shop, p), null, p);
  assert.ok(checkTool(shop, 'Write', { file_path: '바깥/새파일.md' }).deny);
});

test('읽기와 찾기', () => {
  assert.equal(checkTool(shop, 'Read', { file_path: '규칙/용어.md' }).input.file_path, path.join(real, '규칙/용어.md'));
  assert.ok(checkTool(shop, 'Read', { file_path: '/etc/passwd' }).deny);
  assert.equal(checkTool(shop, 'Glob', { pattern: '**/*.csv' }).input.path, real);
  assert.ok(checkTool(shop, 'Glob', { pattern: '../**' }).deny);
  assert.ok(checkTool(shop, 'Glob', { pattern: '/etc/*' }).deny);
  assert.ok(checkTool(shop, 'Glob', { pattern: '~/*' }).deny);
  assert.ok(checkTool(shop, 'Glob', { pattern: '{규칙,..}/*' }).deny);
  assert.ok(checkTool(shop, 'Glob', { pattern: 'C:/Users/*' }).deny);
  assert.ok(checkTool(shop, 'Glob', { pattern: '*', path: root }).deny);
  assert.ok(checkTool(shop, 'Grep', { pattern: '비밀', path: '..' }).deny);
  assert.ok(!checkTool(shop, 'Grep', { pattern: '\\.\\./비밀' }).deny);
});

test('적기: 보고와 규칙만', () => {
  assert.equal(checkTool(shop, 'Write', { file_path: '보고/이번주.md', content: 'x' }).write, '보고/이번주.md');
  assert.equal(checkTool(shop, 'Edit', { file_path: '규칙/고친것.md'.normalize('NFD') }).write, '규칙/고친것.md');
  assert.equal(checkTool(shop, 'Edit', { file_path: 'CLAUDE.md' }).write, 'CLAUDE.md');
  for (const f of ['받은파일/2026-03-02_재고.csv', '받은파일/2026-03-02_재고.csv'.normalize('NFD'), '장부/기록.csv', '장부/지난판/기록_1.csv', '.claude/settings.json', '.CLAUDE/settings.json', '.mcp.json', '보고/.claude/settings.json', '보고/열기.bat', '보고/표.html', '보고/이름', '장부./기록.csv', '받은파일 /2026-03-02_재고.csv']) {
    assert.ok(checkTool(shop, 'Write', { file_path: f }).deny, f);
  }
});

test('다른 도구는 모두 막는다', () => {
  for (const t of ['Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Agent', 'NotebookEdit', 'Skill', 'mcp__other__get_stock', 'mcp__shop__delete']) assert.ok(checkTool(shop, t, {}).deny, t);
  assert.ok(!checkTool(shop, 'mcp__shop__get_stock', {}).deny);
});
