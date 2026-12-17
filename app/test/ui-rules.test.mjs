// 화면 기준(docs/ui)에서 정한 것을 어긴 변경을 잡는다. 보기 좋은지는 보지 않는다.
// - 용어집의 '쓰지 않는 말'이 화면에 보이는 글(화면 파일, 서버가 화면에 보내는 글, 설치 글)에 없다. 주석은 보지 않는다.
// - 스타일이 쓰는 값(var(--이름))은 모두 style.css 맨 위에 있다. 화면 기준의 값 표에 적힌 이름도 모두 있다.
// - 부품 모음(app/preview/parts.html)이 쓰는 클래스는 모두 화면의 스타일에 있다(부품을 지우거나 이름을 바꾸면 모음도 같이 고친다).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(APP, '..');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const files = (dir, ext) => fs.readdirSync(dir).filter((n) => ext.some((e) => n.endsWith(e))).map((n) => path.join(dir, n));

/* 주석을 뺀 글. 문자열 안의 '//'(주소)는 지우지 않게 앞 글자를 본다 */
function code(file) {
  const src = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.html')) return src.replace(/<!--[\s\S]*?-->/g, '');
  if (file.endsWith('.ps1')) return src.replace(/<#[\s\S]*?#>/g, '').replace(/^\s*#.*$/gm, '');
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{}(,])\/\/.*$/gm, '$1');
}
/* 마크다운 표의 첫 칸들(머리 줄과 줄긋기는 뺀다). heading 아래 첫 표 */
function firstColumn(md, heading) {
  const at = md.indexOf(`## ${heading}`);
  assert.ok(at >= 0, `'${heading}' 절이 없음`);
  const rows = md.slice(at).split('\n').slice(1);
  const start = rows.findIndex((l) => l.startsWith('|'));
  const out = [];
  for (const l of rows.slice(start)) {
    if (!l.startsWith('|')) break;
    out.push(l.split('|')[1].trim());
  }
  return out.slice(2);
}

test('용어집의 쓰지 않는 말이 화면에 보이는 글에 없다', () => {
  const banned = firstColumn(read(ROOT, 'docs', 'ui', 'glossary.md'), '쓰지 않는 말');
  assert.ok(banned.includes('저절로'), `용어집에서 읽은 말: ${banned.join(', ')}`);
  const shown = [...files(path.join(APP, 'web'), ['.js', '.html']), ...files(path.join(APP, 'lib'), ['.mjs']), path.join(APP, 'server.mjs'),
    ...files(path.join(ROOT, 'windows'), ['.js', '.ps1']), path.join(ROOT, 'install.ps1')];
  const hits = [];
  for (const f of shown) {
    const lines = code(f).split('\n');
    for (const word of banned) lines.forEach((l, i) => { if (l.includes(word)) hits.push(`${path.relative(ROOT, f)}:${i + 1} "${word}" ${l.trim().slice(0, 80)}`); });
  }
  assert.deepEqual(hits, []);
});

test('스타일이 쓰는 값은 모두 정해 둔 값이고, 화면 기준의 값 표와 맞는다', () => {
  const style = read(APP, 'web', 'style.css');
  const root = /:root\s*\{([\s\S]*?)\n\}/.exec(style)[1];
  const defined = new Set([...root.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  // 화면이 스스로 정하는 값(폭, 높이)은 쓰는 곳에서 정한다
  const local = new Set(['--chat', '--side', '--update-h', '--pv-h']);
  const missing = [];
  for (const f of [...files(path.join(APP, 'web'), ['.css']), ...files(path.join(APP, 'preview'), ['.css']), ...files(path.join(APP, 'preview', 'looks'), ['.css'])]) {
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/var\((--[a-z0-9-]+)/g)) if (!defined.has(m[1]) && !local.has(m[1])) missing.push(`${path.relative(ROOT, f)} ${m[1]}`);
  }
  assert.deepEqual([...new Set(missing)], []);
  const listed = firstColumn(read(ROOT, 'docs', 'ui', 'README.md'), '값').flatMap((cell) => [...cell.matchAll(/`(--[a-z0-9-]+)`/g)].map((m) => m[1]));
  assert.deepEqual(listed.filter((n) => !defined.has(n)), [], '값 표에만 있는 이름');
  assert.deepEqual([...defined].filter((n) => !listed.includes(n)), [], '값 표에 없는 이름');
});

test('부품 모음이 쓰는 클래스는 모두 화면의 스타일에 있다', () => {
  const css = [read(APP, 'web', 'style.css'), read(APP, 'web', 'shell.css'), read(APP, 'preview', 'parts.css')].join('\n');
  const known = new Set([...css.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)].map((m) => m[1]));
  const used = new Set([...read(APP, 'preview', 'parts.html').matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)));
  assert.ok(used.size > 40, `부품 모음의 클래스 ${used.size}개`);
  assert.deepEqual([...used].filter((c) => !known.has(c)), []);
});
