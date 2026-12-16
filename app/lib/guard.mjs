// Claude가 볼 수 있는 곳과 적을 수 있는 곳. 매장 폴더 밖은 모두 막는다.
import fs from 'node:fs';
import path from 'node:path';

const READ = new Set(['Read', 'Glob', 'Grep']);
const WRITE = new Set(['Write', 'Edit']);
export const FILE_TOOLS = [...READ, ...WRITE];
export const SHOP_TOOLS = ['get_stock', 'compare_stock', 'write_record', 'find_sheet', 'read_sheet', 'change_sheet', 'add_rows', 'new_sheet', 'copy_sheet', 'list_goods', 'write_goods', 'check_update', 'update_app'].map((t) => `mcp__shop__${t}`);

const nfc = (s) => s.normalize('NFC');
const inside = (base, p) => { const rel = path.relative(base, p); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

/* 있는 데까지 실제 자리로 바꾼다. 링크(바로 가기 폴더)로 빠져나가는 길이 여기서 드러난다 */
function realPath(p) {
  const tail = [];
  let cur = p;
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...tail); } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
      // 끊어진 링크는 어디로 갈지 알 수 없으므로 막는다
      if (fs.lstatSync(cur, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('끊어진 링크');
      const up = path.dirname(cur);
      if (up === cur) throw e;
      tail.unshift(path.basename(cur));
      cur = up;
    }
  }
}

/* 매장 폴더 안의 실제 자리를 돌려준다. 밖이면 null */
export function shopPath(shop, p) {
  if (typeof p !== 'string' || !p || p.includes('\0') || /^~/.test(p)) return null;
  // 윈도우: 다른 컴퓨터(\\서버), 장치 이름, 숨은 흐름(파일:이름)
  if (/^[\\/]{2}/.test(p) || (process.platform === 'win32' ? p.replace(/^[A-Za-z]:(?=[\\/])/, '') : p).includes(':')) return null;
  // 윈도우는 이름 끝의 점과 빈칸을 무시한다. '장부./기록.csv'가 '장부/기록.csv'로 새지 않게 막는다
  if (p.split(/[\\/]/).some((part) => part !== '.' && /[. ]$/.test(part))) return null;
  try {
    const base = fs.realpathSync.native(shop);
    const abs = path.isAbsolute(p) && inside(path.resolve(shop), path.resolve(p))
      ? path.join(base, path.relative(path.resolve(shop), path.resolve(p))) : path.resolve(base, p);
    const real = realPath(abs);
    return inside(base, real) ? real : null;
  } catch { return null; }
}

/* 매장 폴더 기준 자리 (한글은 모은 글자로): '장부/기록.csv' */
const relative = (shop, real) => nfc(path.relative(fs.realpathSync.native(shop), real)).split(path.sep).join('/');

/* 도구를 써도 되는지. { deny: 까닭 } 또는 { input: 고친 입력, write?: 적으려는 자리 } */
export function checkTool(shop, tool, input = {}) {
  if (SHOP_TOOLS.includes(tool)) return { input };
  if (!FILE_TOOLS.includes(tool)) return { deny: '이 앱에서는 쓸 수 없는 도구다. 명령 실행과 웹은 막혀 있다.' };
  const outside = { deny: '매장 폴더 밖은 볼 수도 적을 수도 없다.' };
  if (tool === 'Glob' || tool === 'Grep') {
    const pattern = tool === 'Glob' ? input.pattern : input.glob;
    if (pattern != null && (typeof pattern !== 'string' || /^[~\\/]|:|(^|[\\/{,])\.\.([\\/},]|$)/.test(pattern))) return outside;
    const where = shopPath(shop, input.path || '.');
    return where ? { input: { ...input, path: where } } : outside;
  }
  const real = shopPath(shop, input.file_path);
  if (!real) return outside;
  const next = { ...input, file_path: real };
  if (tool === 'Read') return { input: next };

  const rel = relative(shop, real);
  const low = rel.toLowerCase();
  if (low.split('/').some((s) => s.startsWith('.'))) return { deny: '설정 파일은 고칠 수 없다.' };
  if (low.startsWith('받은파일/')) return { deny: '받은 파일은 고치지 않는다.' };
  if (low.startsWith('장부/')) return { deny: '장부는 write_record(재고가 바뀐 까닭)와 write_goods(판매가·원가·분류) 도구로만 적는다.' };
  if (!/\.(md|txt|csv)$/.test(low)) return { deny: '글 파일(md, txt, csv)만 적을 수 있다.' };
  return { input: next, write: rel, file: real };
}
