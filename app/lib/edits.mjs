// Claude가 파일을 새로 쓰거나 고치려 할 때, 무엇이 없어지고 무엇이 생기는지 미리 셈한다. 있던 글은 고치기 전에 복사해 둔다.
import fs from 'node:fs';
import path from 'node:path';
import { backup } from './book.mjs';
import { Say } from './http.mjs';

const SHOW = 20000; // 물음에 보일 글의 길이

function read(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('euc-kr').decode(buf); }
}
const lf = (s) => s.replace(/\r\n?/g, '\n');

/* 고친 뒤의 글. 파일에서 바꿀 자리를 한 곳으로 정할 수 없으면 멈춘다 */
function apply(tool, input, before) {
  if (tool === 'Write') return lf(String(input.content ?? ''));
  const from = lf(String(input.old_string ?? '')), to = lf(String(input.new_string ?? ''));
  if (before === null) { if (from === '') return to; throw new Say('그런 파일이 없다.'); }
  if (from === '') { if (before === '') return to; throw new Say('이미 있는 파일이다. 바꿀 글을 정해야 한다.'); }
  const found = before.split(from).length - 1;
  if (!found) throw new Say('바꿀 글을 찾지 못했다. 파일을 다시 읽고 글자 그대로 적어야 한다.');
  if (found > 1 && !input.replace_all) throw new Say('같은 글이 여러 곳에 있다. 앞뒤 글을 더 넣어 한 곳만 가리켜야 한다.');
  return input.replace_all ? before.split(from).join(to) : before.replace(from, () => to);
}

/* 줄마다 견주어 없어지는 줄과 생기는 줄을 고른다 */
export function diffLines(a, b) {
  let x = a === '' ? [] : a.replace(/\n$/, '').split('\n'), y = b === '' ? [] : b.replace(/\n$/, '').split('\n');
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let end = 0;
  while (end < x.length - head && end < y.length - head && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const kept = head + end;
  x = x.slice(head, x.length - end); y = y.slice(head, y.length - end);
  if (x.length * y.length > 4e6) return { removed: x, added: y, kept };
  const n = x.length, m = y.length, w = m + 1;
  const len = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i * w + j] = x[i] === y[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
  const removed = [], added = [];
  let i = 0, j = 0, same = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { i++; j++; same++; } else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) removed.push(x[i++]); else added.push(y[j++]);
  }
  return { removed: removed.concat(x.slice(i)), added: added.concat(y.slice(j)), kept: kept + same };
}

const cut = (lines) => { const s = lines.join('\n'); return s.length > SHOW ? `${s.slice(0, SHOW)}\n(글이 길어서 여기까지만 보여요. ${(s.length - SHOW).toLocaleString('ko-KR')}글자가 더 있어요.)` : s; };

/* 고치기 하나를 미리 본다. file은 실제 자리, rel은 매장 폴더 기준 자리('규칙/고친것.md').
   돌려주는 것: { ask: 화면에 띄울 물음, keep(): 있던 글을 지난판에 복사한다 } */
export function planEdit(shop, tool, input, file, rel) {
  const raw = read(file);
  const before = raw === null ? null : lf(raw);
  const after = apply(tool, input, before);
  const { removed, added, kept } = diffLines(before ?? '', after);
  if (before !== null && !removed.length && !added.length) throw new Say('바뀌는 것이 없다.');
  const ext = path.posix.extname(rel), stem = path.posix.basename(rel, ext);
  const name = rel === 'CLAUDE.md' ? '가게 정보' : stem;
  const q = before === null || before.trim() === '' ? `‘${name}’에 이렇게 적을까요?`
    : !removed.length ? `‘${name}’에 이렇게 덧붙일까요?`
      : !added.length ? `‘${name}’에서 이 글을 지울까요?` : `‘${name}’에 있던 글을 바꿀까요?`;
  const note = !removed.length || before.trim() === '' ? ''
    : `${kept ? '' : '지금 있는 글이 모두 없어져요. '}지금 글은 지난판에 복사해 둘게요.`;
  return {
    ask: { q, removed: before?.trim() ? cut(removed) : '', added: cut(added), note },
    keep() {
      if (read(file) !== raw) throw new Say('그 사이에 파일이 바뀌었다. 다시 읽고 해야 한다.');
      if (raw) backup(shop, file, rel.slice(0, -ext.length).replaceAll('/', '-'), ext);
    },
  };
}
