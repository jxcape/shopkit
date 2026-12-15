// 시험과 가짜 Claude Code 여럿이 함께 쓰는 JSON 파일(가짜 구글 커넥터의 google.json, 가짜 크롬의 chrome-state.json).
// 진짜에서는 Claude Code 여럿이 구글 계정 하나, 크롬 하나를 함께 본다. 가짜는 그 하나를 이 파일로 흉내 내므로, 읽고 고치고 쓰는 동안 잠근다.
// 잠그지 않으면 윈도우에서 이렇게 된다(윈도우 Actions에서 봤다):
//   - 다른 프로세스가 읽느라 열어 둔 파일 위로는 이름을 바꿔 쓰지 못한다(EPERM, errno -4048). 쓰던 가짜가 죽는다.
//   - 제자리에 쓰면 그사이 읽는 쪽이 빈 파일을 읽는다. 읽던 가짜가 죽는다.
//   - 둘이 함께 읽고 고쳐 쓰면 한쪽이 고친 것이 없어진다.
import fs from 'node:fs';

const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// 잠금 파일이 이미 있거나, 막 지워지는 중이라 윈도우가 새로 만들기를 거절한 때
const TAKEN = new Set(['EEXIST', 'EPERM', 'EACCES', 'EBUSY']);

/* 잠근 채 fn()을 한다. fn은 기다리지 않는다(잠근 채 오래 두지 않게) */
function locked(file, fn) {
  const lock = `${file}.lock`;
  for (const end = Date.now() + 10000; ;) {
    try { fs.closeSync(fs.openSync(lock, 'wx')); break; } catch (e) {
      if (!TAKEN.has(e.code)) throw e;
      // 잠근 채 끝난 프로세스의 잠금(세션을 닫으면 가짜 Claude Code는 하던 일 중에 끝난다). 잠근 동안 하는 일은 몇 밀리초다
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 5000) fs.rmSync(lock, { force: true }); } catch { /* 그사이 풀렸다 */ }
      if (Date.now() > end) throw new Error(`10초 안에 잠그지 못함: ${lock}`);
      nap(5);
    }
  }
  try { return fn(); } finally { fs.rmSync(lock, { force: true }); }
}

/* fn(state)는 state를 고쳐도 된다. 고쳤으면 쓴다. 파일이 없으면 empty()로 시작한다(null이면 쓰지 않는다). fn이 돌려준 것을 돌려준다 */
export function shared(file, fn, empty = () => null) {
  return locked(file, () => {
    const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    const state = before === null ? empty() : JSON.parse(before);
    const out = fn(state);
    const after = JSON.stringify(state);
    if (state !== null && after !== before) fs.writeFileSync(file, after);
    return out;
  });
}

export const readShared = (file) => shared(file, (s) => s);
export const writeShared = (file, value) => locked(file, () => fs.writeFileSync(file, JSON.stringify(value)));
