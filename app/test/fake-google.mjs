// 시험용 가짜 구글 커넥터. claude.ai의 Google Sheets·Google Drive 커넥터처럼 대답한다(시험에서 본 대답 모양을 따른다).
// 상태는 평범한 객체라 JSON 파일로 두고 여러 프로세스(가짜 Claude Code)가 나눠 쓸 수 있다. 함께 쓸 때는 shared-file.mjs로 잠근다.
//   { sheets: 'connected'|'needs-auth'|null, drive: 같음, files: { id: { title, modified, tabs: [{ id, title, rowCount, columnCount, rows: [[칸]], merges: [[r0, r1, c0, c1]] }] } },
//     fail: { write: 남은 실패 수, tooBig: 이보다 많은 줄을 한 번에 달라면 끊음, lag: 새 파일이 Sheets에 보이기까지 실패할 횟수 }, calls: [부른 도구] }
// 칸: 숫자, 글, 또는 { n, t, type } (type: CURRENCY, DATE …), { f: '=SUM(…)', n, t, type }
import crypto from 'node:crypto';
import { parseCsv } from '../lib/csv.mjs';

export const cur = (n) => ({ n, t: `₩${n.toLocaleString('en-US')}`, type: 'CURRENCY' });
export const date = (n, t) => ({ n, t, type: 'DATE' });
export const formula = (f, n, t = cur(n).t) => ({ f, n, t, type: 'CURRENCY' });
export const newId = () => crypto.randomBytes(33).toString('base64url').slice(0, 44);
export const urlFor = (id) => `https://docs.google.com/spreadsheets/d/${id}/edit`;

/* 시험 시트 하나: '주문' 탭(머리줄 + n줄, 금액은 ₩, 날짜) + '요약' 탭(합친 칸, 식 한 칸) */
export function orderBook(n = 20, title = 'shopkit 시험 주문표') {
  const head = ['주문번호', '주문일', '상품명', '수량', '단가', '금액', '메모'];
  const rows = [head];
  for (let i = 0; i < n; i++) {
    const qty = (i % 3) + 1, price = 12000 + (i % 5) * 3000;
    rows.push([`T-${1001 + i}`, date(46357 + i, `2026. 12. ${1 + (i % 28)}`), ['비니', '머플러', '장갑'][i % 3], qty, cur(price), cur(qty * price), i === 3 ? '메모' : '']);
  }
  const total = rows.slice(1).reduce((a, r) => a + r[5].n, 0);
  return {
    title,
    tabs: [
      { id: 0, title: '주문', rowCount: Math.max(1000, n + 1), columnCount: 26, rows, merges: [] },
      { id: 777, title: '요약', rowCount: 1000, columnCount: 26, rows: [['12월 주문 요약'], [], ['합계 금액', formula(`=SUM('주문'!F2:F${n + 1})`, total)], ['주문 수', n]], merges: [[0, 1, 0, 3]] },
    ],
  };
}

const colIndex = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
/* "'주문'!A1:L21" → { tab, r0, r1, c0, c1 } (끝은 빼고) */
function parseRange(range) {
  const m = /^(?:'((?:[^']|'')+)'|([^!]+))!([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(range);
  if (!m) return null;
  return { tab: (m[1] ?? m[2]).replaceAll("''", "'"), r0: Number(m[4]) - 1, r1: Number(m[6]), c0: colIndex(m[3]), c1: colIndex(m[5]) + 1 };
}
function apiCell(v) {
  if (v == null || v === '') return {};
  if (typeof v === 'number') return { formattedValue: String(v), effectiveValue: { numberValue: v } };
  if (typeof v === 'string') return { formattedValue: v, effectiveValue: { stringValue: v } };
  const out = { formattedValue: v.t ?? String(v.n), effectiveValue: { numberValue: v.n } };
  if (v.type) out.effectiveFormat = { numberFormat: { type: v.type } };
  if (v.f) out.userEnteredValue = { formulaValue: v.f };
  return out;
}
const ok = (obj, wrap) => ({ content: [{ type: 'text', text: JSON.stringify(wrap ? { content: obj } : obj) }], structuredContent: wrap ? { content: obj } : obj });
const no = (text) => ({ content: [{ type: 'text', text }], isError: true });

export class FakeGoogle {
  constructor(state) {
    this.s = state;
    state.files ??= {};
    state.fail ??= {};
    state.calls ??= [];
  }
  status() {
    const list = [{ name: 'claude.ai Claude Docs', status: 'connected', scope: 'claudeai', source: 'claudeai' }];
    const config = (host) => ({ type: 'claudeai-proxy', url: `https://${host}.googleapis.com/mcp/v1`, id: `fake-${host}` });
    if (this.s.sheets) list.push({ name: 'claude.ai Google Sheets', status: this.s.sheets, scope: 'claudeai', source: 'claudeai', config: config('sheetsmcp') });
    if (this.s.drive) list.push({ name: 'claude.ai Google Drive', status: this.s.drive, scope: 'claudeai', source: 'claudeai', config: config('drivemcp') });
    return list;
  }
  /* mcp_call 하나. 서버가 연결돼 있지 않으면 던진다(진짜 Claude Code가 그렇게 대답한다) */
  call(full, args = {}) {
    const m = /^mcp__claude_ai_Google_(Sheets|Drive)__(\w+)$/.exec(full);
    if (!m) throw new Error(`MCP server not connected: ${full}`);
    const [, which, tool] = m;
    if (this.s[which.toLowerCase()] !== 'connected') throw new Error(`MCP server not connected: claude_ai_Google_${which}`);
    this.s.calls.push(tool);
    if (which === 'Drive' && tool === 'copy_file') return this.#copy(args);
    if (which === 'Drive' && tool === 'search_files') return this.#search(args);
    if (which === 'Drive' && tool === 'create_file') return this.#create(args);
    if (which === 'Sheets' && tool === 'get_spreadsheet') return this.#get(args);
    if (which === 'Sheets' && tool === 'get_values') return this.#values(args);
    if (which === 'Sheets' && tool === 'update_spreadsheet') return this.#update(args);
    return no(`이 가짜는 ${tool}을 모름`);
  }
  #file(id) {
    const f = this.s.files[id];
    if (f?.lag > 0) { f.lag--; return null; }
    return f ?? null;
  }
  #get({ spreadsheetId, ranges }) {
    const f = this.#file(spreadsheetId);
    if (!f) return no('Requested entity was not found.');
    if (!ranges?.length) {
      return ok({
        spreadsheetId, properties: { title: f.title, locale: 'ko_KR' },
        sheets: f.tabs.map((t, index) => ({
          properties: { sheetId: t.id, title: t.title, index, sheetType: 'GRID', gridProperties: { rowCount: t.rowCount, columnCount: t.columnCount } },
          ...(t.merges.length ? { merges: t.merges.map(([r0, r1, c0, c1]) => ({ sheetId: t.id, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 })) } : {}),
        })),
      }, true);
    }
    const data = [];
    let tabOf = null;
    for (const range of ranges) {
      const p = parseRange(range);
      const t = p && f.tabs.find((x) => x.title === p.tab);
      if (!t) return no(`Unable to parse range: ${range}`);
      if (this.s.fail.tooBig && p.r1 - p.r0 > this.s.fail.tooBig) throw new Error('MCP server claude_ai_Google_Sheets sent a message that was too large or could not be parsed, so Claude Code closed the connection and this mcp_call got no result.');
      tabOf = t;
      const rowData = [];
      for (let r = p.r0; r < Math.min(p.r1, t.rows.length); r++) {
        const values = (t.rows[r] ?? []).slice(p.c0, p.c1).map(apiCell);
        while (values.length && !Object.keys(values.at(-1)).length) values.pop();
        rowData.push(values.length ? { values } : {});
      }
      while (rowData.length && !rowData.at(-1).values) rowData.pop();
      data.push({ startRow: p.r0, ...(p.c0 ? { startColumn: p.c0 } : {}), ...(rowData.length ? { rowData } : {}) });
    }
    return ok({ sheets: [{ properties: { sheetId: tabOf.id, title: tabOf.title }, data }] }, true);
  }
  /* title contains '…' and mimeType = '…' and trashed = false 만 안다. 찾은 말은 queries에 남는다 */
  #search({ query }) {
    (this.s.queries ??= []).push(query);
    const words = [...String(query).matchAll(/title contains '((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));
    const mime = /mimeType = '([^']+)'/.exec(query)?.[1];
    const files = Object.entries(this.s.files).filter(([, f]) => words.every((w) => f.title.toLowerCase().includes(w.toLowerCase())) && (!mime || (f.mimeType ?? 'application/vnd.google-apps.spreadsheet') === mime))
      .map(([id, f]) => ({ id, title: f.title, mimeType: f.mimeType ?? 'application/vnd.google-apps.spreadsheet', modifiedTime: f.modified ?? '2026-12-14T03:00:00Z' }));
    return { content: [{ type: 'text', text: JSON.stringify({ files }) }], structuredContent: { files } };
  }
  /* 보이는 글자만, 끝의 빈 줄과 칸은 뺀다 */
  #values({ spreadsheetId, range }) {
    const f = this.#file(spreadsheetId);
    if (!f) return no('Requested entity was not found.');
    const p = parseRange(range) ?? (/^'((?:[^']|'')+)'$/.exec(range) && { tab: range.slice(1, -1).replaceAll("''", "'"), r0: 0, r1: 1e9, c0: 0, c1: 1e4 });
    const t = p && f.tabs.find((x) => x.title === p.tab);
    if (!t) return no(`Unable to parse range: ${range}`);
    const values = [];
    for (let r = p.r0; r < Math.min(p.r1, t.rows.length); r++) {
      const row = (t.rows[r] ?? []).slice(p.c0, p.c1).map((v) => apiCell(v).formattedValue ?? '');
      while (row.length && row.at(-1) === '') row.pop();
      values.push(row);
    }
    while (values.length && !values.at(-1).length) values.pop();
    return ok({ range, values }, true);
  }
  /* CSV를 올리면 구글 시트로 바꾼다(숫자처럼 보이는 칸은 숫자로) */
  #create({ title, textContent, contentMimeType }) {
    if (contentMimeType !== 'text/csv') return no('이 가짜는 csv만 안다');
    const id = newId();
    const rows = parseCsv(textContent ?? '').map(({ cells }) => cells.map((c) => (/^-?\d+(\.\d+)?$/.test(c) ? Number(c) : c.replace(/^'/, ''))));
    this.s.files[id] = { title, lag: this.s.fail.lag ?? 0, tabs: [{ id: 0, title: '시트1', rowCount: Math.max(1000, rows.length), columnCount: 26, rows, merges: [] }] };
    const meta = { id, title, mimeType: 'application/vnd.google-apps.spreadsheet' };
    return { content: [{ type: 'text', text: JSON.stringify(meta) }], structuredContent: meta };
  }
  #copy({ fileId, title }) {
    const f = this.#file(fileId);
    if (!f) return no('File not found: ' + fileId);
    const id = newId();
    this.s.files[id] = { ...structuredClone(f), title: title || `Copy of ${f.title}`, lag: this.s.fail.lag ?? 0 };
    const meta = { id, title: this.s.files[id].title, mimeType: 'application/vnd.google-apps.spreadsheet' };
    return { content: [{ type: 'text', text: JSON.stringify(meta) }], structuredContent: meta };
  }
  #update({ spreadsheetId, requests }) {
    const f = this.#file(spreadsheetId);
    if (!f) return no('Requested entity was not found.');
    if (this.s.fail.write > 0) { this.s.fail.write--; return no('Internal error encountered.'); }
    const put = (old, v) => (v?.numberValue != null ? (old?.type === 'CURRENCY' ? cur(v.numberValue) : v.numberValue) : v?.stringValue != null ? v.stringValue : '');
    for (const q of requests ?? []) {
      (this.s.requests ??= []).push(Object.keys(q)[0]);
      if (q.appendCells) {
        const t = f.tabs.find((x) => x.id === q.appendCells.sheetId);
        if (!t) return no(`No grid with id: ${q.appendCells.sheetId}`);
        let last = t.rows.length;
        while (last && !(t.rows[last - 1] ?? []).some((v) => v !== '' && v != null)) last--;
        t.rows.length = last;
        for (const row of q.appendCells.rows) t.rows.push((row.values ?? []).map((v) => put(null, v.userEnteredValue)));
        continue;
      }
      const u = q.updateCells;
      if (!u) return no('이 가짜는 updateCells와 appendCells만 안다');
      const t = f.tabs.find((x) => x.id === u.start.sheetId);
      if (!t) return no(`No grid with id: ${u.start.sheetId}`);
      const row = (t.rows[u.start.rowIndex] ??= []);
      row[u.start.columnIndex] = put(row[u.start.columnIndex], u.rows[0].values[0].userEnteredValue);
    }
    // 식을 다시 계산한다(SUM 하나만 안다)
    for (const t of f.tabs) for (const row of t.rows) for (const [c, v] of (row ?? []).entries()) {
      const s = v?.f && /^=SUM\('?([^'!]+)'?!([A-Z]+)(\d+):[A-Z]+(\d+)\)$/.exec(v.f);
      if (!s) continue;
      const src = f.tabs.find((x) => x.title === s[1]), col = colIndex(s[2]);
      const sum = src.rows.slice(Number(s[3]) - 1, Number(s[4])).reduce((a, r) => a + (typeof r?.[col] === 'number' ? r[col] : r?.[col]?.n ?? 0), 0);
      row[c] = formula(v.f, sum);
    }
    return ok({ spreadsheetId, replies: [] }, true);
  }
}

/* 가짜 Claude Code 세션 하나(sheets.mjs의 open 자리에 넣는다) */
export const fakeSession = (fake) => () => ({
  status: async () => fake.status(),
  call: async (tool, args) => fake.call(tool, args),
  close() {},
});
