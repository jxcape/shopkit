// csv 읽고 쓰기. 파이썬 csv 모듈의 기본 방식과 같다.

/* [{line, cells}] — line은 그 줄이 끝나는 자리(파이썬 reader.line_num과 같다) */
export function parseCsv(text) {
  const rows = [];
  let cells = [], cell = '', quoted = false, wasQuoted = false, line = 0, started = false;
  const endCell = () => { cells.push(cell); cell = ''; wasQuoted = false; };
  const endRow = () => { if (started) endCell(); rows.push({ line, cells }); cells = []; started = false; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const newline = c === '\n' || c === '\r';
    if (newline) {
      const crlf = c === '\r' && text[i + 1] === '\n';
      if (crlf) i++;
      line++;
      if (quoted) cell += crlf ? '\r\n' : c; else endRow();
      continue;
    }
    started = true;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === ',') endCell();
    else if (c === '"' && cell === '' && !wasQuoted) { quoted = true; wasQuoted = true; } else cell += c;
  }
  if (started || cells.length) { line++; endRow(); }
  return rows;
}

const quote = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
export const csvLine = (cells) => cells.map(quote).join(',') + '\r\n';
