// Claude 계정에 붙은 구글 커넥터(Google Sheets, Google Drive)를 대시보드와 같은 세션에서 부를 수 있는지 본다.
// 세션은 app/lib/chrome.mjs처럼 띄운다: 이 PC의 Claude Code를 Agent SDK query()로 켜고, 대화는 보내지 않고, 도구는 mcp_call로 바로 부른다.
// 'chat' 모양은 app/lib/chat.mjs의 설정(strictMcpConfig, shop 서버, 파일 도구만)을 그대로 쓴다.
//
// 시험이 만든 시트만 만들고 읽고 고친다. 검색이나 파일 목록 도구는 부르지 않는다. 계정, 파일 id, 주소는 이 파일에 적지 않는다.
// 주소는 실행할 때 넘기고, 결과는 화면에만 찍는다. 앞에 app에서 npm ci를 해 둔다.
//
//   node tests/google/connector.mjs status              네 모양의 세션에 커넥터가 들어오는지, 도구 이름
//   node tests/google/connector.mjs make [시트 주소]     시험용 주문표를 새로 만든다(이름은 'shopkit 시험'으로 시작). 주소를 주면 그 시트를 마저 꾸민다
//   node tests/google/connector.mjs peek <시트 주소>     시험 시트의 이름과 첫 줄들만 본다
//   node tests/google/connector.mjs loop <시트 주소>     주소로 열기 → 읽기 → 두 칸 고치기 → 새 시트로 저장(두 가지) → 다시 읽기
//   node tests/google/connector.mjs read <시트 주소>     다시 읽기만(껐다 켠 뒤 확인용)
//   node tests/google/connector.mjs refix <시트 주소>    탭을 옮겨 담은 시트의 깨진 식을 같은 글로 다시 적는다
//   node tests/google/connector.mjs big [줄 수]          줄이 많은 시트를 만들어 읽을 때의 크기와 시간
//   node tests/google/connector.mjs bigread <시트 주소>  줄이 많은 시트를 칸마다 읽을 때 몇 줄씩 나눠야 하는지
//   node tests/google/connector.mjs perm <시트 주소>     check_permissions로 부를 때 화면에 오는 물음
//   node tests/google/connector.mjs model <시트 주소>    모델을 거쳐 읽을 때의 사용량과 시간(Sheets 커넥터 하나만 넣은 채팅 설정)
// SHOW_RAW=1을 붙이면 도구의 날 대답을 찍는다(파일 id가 보이니 남기지 않는다).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findClaude } from '../../app/lib/claude.mjs';
import { FILE_TOOLS } from '../../app/lib/guard.mjs';

const require = createRequire(new URL('../../app/package.json', import.meta.url));
const { query, createSdkMcpServer, tool } = await import(pathToFileURL(require.resolve('@anthropic-ai/claude-agent-sdk')).href);
const { z } = await import(pathToFileURL(require.resolve('zod')).href);

const claude = process.env.SHOPKIT_CLAUDE || findClaude();
if (!claude) { console.error('Claude Code를 찾지 못함'); process.exit(2); }
const BLOCKED = ['Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'NotebookEdit', 'Agent', 'Skill', 'Workflow', 'Monitor', 'TodoWrite', 'TaskCreate'];
const SHEETS = 'Google Sheets', DRIVE = 'Google Drive';
const PREFIX = 'shopkit 시험';
const log = (...a) => console.log(...a);
const json = (v) => JSON.stringify(v);
const stamp = () => new Date().toISOString().slice(0, 16).replace('T', ' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const idOf = (url) => /\/spreadsheets\/d\/([A-Za-z0-9_-]+)/.exec(String(url))?.[1] ?? null;

/* 도구의 대답에서 글만 꺼낸다(chrome.mjs의 textOf와 같다) */
function textOf(r) {
  if (r == null) return '';
  if (typeof r === 'string') return r;
  if (Array.isArray(r)) return r.map(textOf).join('\n');
  if (r.type === 'text') return r.text ?? '';
  for (const k of ['content', 'toolResult', 'result', 'response']) if (r[k] !== undefined) return textOf(r[k]);
  return '';
}

/* 대화 없이 Claude Code를 하나 띄운다. shape: 'chrome'(chrome.mjs와 같은 설정), 'chat'(chat.mjs와 같은 설정),
   'chat-open'(chat에서 strictMcpConfig만 끔), 'chat-named'(chat 그대로 두고 커넥터 하나를 mcpServers에 이름으로 넣음) */
function openSession(shape = 'chrome', named = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-google-'));
  let release;
  const prompt = (async function* () { await new Promise((r) => { release = r; }); })();
  const asked = [], elicited = [];
  const canUseTool = async (name, input, opts) => {
    asked.push({ name, input, opts: Object.fromEntries(Object.entries(opts ?? {}).filter(([k]) => k !== 'signal')) });
    return { behavior: 'allow', updatedInput: input };
  };
  const onElicitation = async (req) => {
    elicited.push(req);
    // 주소로 여는 확인(로그인 등)은 열지 않는다. 글 상자는 비운 채 받는다
    return req.mode === 'url' ? { action: 'decline' } : { action: 'accept', content: {} };
  };
  const base = {
    cwd, pathToClaudeCodeExecutable: claude, persistSession: false, settingSources: [],
    permissionMode: 'default', canUseTool, onElicitation,
    env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }, stderr: () => {},
  };
  const shop = createSdkMcpServer({ name: 'shop', alwaysLoad: true, tools: [tool('noop', '시험용', { x: z.string().optional() }, async () => ({ content: [{ type: 'text', text: 'ok' }] }))] });
  const chat = { ...base, strictMcpConfig: true, mcpServers: { shop }, tools: FILE_TOOLS, disallowedTools: BLOCKED, settings: { cleanupPeriodDays: 3650 } };
  const options = shape === 'chat' ? chat
    : shape === 'chat-open' ? { ...chat, strictMcpConfig: false }
      : shape === 'chat-named' ? { ...chat, mcpServers: { shop, ...named } }
        : { ...base, tools: [], mcpServers: {} };
  const q = query({ prompt, options });
  return {
    q, asked, elicited,
    async status() { return q.mcpServerStatus(); },
    /* 서버 이름을 찾아 둔다. 처음 부를 때 서버가 켜지므로 잠깐 기다린다 */
    async servers(wait = 30000) {
      const t0 = Date.now(), end = t0 + wait;
      let list = [];
      while (Date.now() < end) {
        list = await q.mcpServerStatus();
        const g = list.filter((s) => /Google (Sheets|Drive)/.test(s.name));
        const settled = list.every((s) => s.status !== 'pending');
        if (settled && (g.length || Date.now() - t0 > 10000)) return list;
        await sleep(1000);
      }
      return list;
    },
    async call(server, name, args = {}, { check = false, ms = 120000 } = {}) {
      const full = `mcp__${server.replace(/[^a-zA-Z0-9_-]/g, '_')}__${name}`;
      const t0 = Date.now();
      let r;
      try {
        r = (await q.request({ subtype: 'mcp_call', tool: full, arguments: args, result_not_for_model: true, ...(check ? { check_permissions: true } : {}) })).response;
      } catch (e) {
        return { ok: false, ms: Date.now() - t0, error: String(e?.message ?? e).slice(0, 600) };
      }
      const res = r?.result ?? r;
      const text = textOf(res);
      let data = res?.structuredContent ?? null;
      if (!data) try { data = JSON.parse(text); } catch { data = null; }
      // Sheets 도구는 대답을 { content: {...} }로 한 겹 싸서 준다
      if (data?.content && typeof data.content === 'object' && !Array.isArray(data.content)) data = data.content;
      const isError = Boolean(r?.isError || res?.isError);
      if (process.env.SHOW_RAW) log(`[raw ${name}]`, JSON.stringify(r).slice(0, 2500));
      return { ok: !isError, ms: Date.now() - t0, chars: JSON.stringify(res ?? '').length, data, text: isError || !data ? text.slice(0, 1500) : undefined };
    },
    close() { release?.(); q.close(); fs.rmSync(cwd, { recursive: true, force: true }); },
  };
}

const names = (list) => ({
  sheets: list.find((s) => s.name.endsWith(SHEETS))?.name ?? null,
  drive: list.find((s) => s.name.endsWith(DRIVE))?.name ?? null,
});
const must = (r, what) => { if (!r.ok) { log(`멈춤: ${what}`, json(r)); throw new Error(what); } return r.data; };

/* ---------- 시험 시트의 내용 ---------- */
const HEAD = ['주문번호', '주문일', '상품명', '색상', '사이즈', '수량', '단가', '할인', '배송비', '결제수단', '금액', '메모'];
const ITEMS = [['비니', '검정'], ['비니', '회색'], ['머플러', '베이지'], ['장갑', '검정'], ['양말', '흰색']];
function orderRows() {
  const rows = [];
  for (let i = 0; i < 20; i++) {
    const [name, color] = ITEMS[i % ITEMS.length];
    const qty = (i % 3) + 1, price = 12000 + (i % 5) * 3000, off = i % 4 === 0 ? 1000 : 0, ship = i % 2 ? 3000 : 0;
    rows.push([`T-${1001 + i}`, `2026-12-${String(1 + i).padStart(2, '0')}`, name, color, ['S', 'M', 'L'][i % 3], qty, price, off, ship, i % 2 ? '카드' : '계좌이체', qty * price - off + ship, i === 6 ? '시험용 가짜 주문' : '']);
  }
  return rows;
}
const csv = (rows) => rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replaceAll('"', '""')}"` : c)).join(',')).join('\n');

async function sheetInfo(s, sv, id) {
  return must(await s.call(sv, 'get_spreadsheet', { spreadsheetId: id, fields: ['spreadsheetId', 'properties.title', 'properties.locale', 'properties.timeZone', 'sheets.properties.sheetId', 'sheets.properties.title', 'sheets.properties.gridProperties', 'sheets.merges'] }), 'get_spreadsheet(정보)');
}
/* 칸마다 식·값·보이는 글자·숫자 서식 */
async function grid(s, sv, id, ranges) {
  return must(await s.call(sv, 'get_spreadsheet', { spreadsheetId: id, ranges, fields: ['sheets.properties.title', 'sheets.merges', 'sheets.data.startRow', 'sheets.data.startColumn', 'sheets.data.rowData.values.userEnteredValue', 'sheets.data.rowData.values.effectiveValue', 'sheets.data.rowData.values.formattedValue', 'sheets.data.rowData.values.userEnteredFormat.numberFormat'] }), 'get_spreadsheet(칸)');
}
/* 탭별로 보이는 글자만 펼친다: { 탭: [[...]] } */
function flat(g) {
  const out = {};
  for (const sh of g.sheets ?? []) out[sh.properties.title] = (sh.data?.[0]?.rowData ?? []).map((r) => (r.values ?? []).map((v) => v.formattedValue ?? ''));
  return out;
}
function diff(a, b) {
  const d = [];
  for (const t of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[t] ?? [], y = b[t] ?? [];
    for (let r = 0; r < Math.max(x.length, y.length); r++) for (let c = 0; c < Math.max(x[r]?.length ?? 0, y[r]?.length ?? 0); c++) {
      if ((x[r]?.[c] ?? '') !== (y[r]?.[c] ?? '')) d.push(`${t}!${String.fromCharCode(65 + c)}${r + 1}: ${x[r]?.[c] ?? ''} → ${y[r]?.[c] ?? ''}`);
    }
  }
  return d;
}
const numberCell = (n) => ({ userEnteredValue: { numberValue: n } });
/* 드라이브로 만든 직후에는 Sheets가 그 파일을 아직 못 볼 때가 있다. 탭 수가 맞을 때까지 기다린다 */
async function settle(s, n, id, tabs) {
  const t0 = Date.now();
  for (;;) {
    const r = await s.call(n.sheets, 'get_spreadsheet', { spreadsheetId: id, fields: ['properties.title', 'sheets.properties.sheetId', 'sheets.properties.title', 'sheets.properties.gridProperties', 'sheets.merges'] });
    if (r.ok && r.data?.sheets?.length >= tabs) { log(`  Sheets에서 보이기까지 ${Date.now() - t0}ms`); return r.data; }
    if (Date.now() - t0 > 120000) throw new Error(`2분 안에 보이지 않음: ${r.text ?? ''}`);
    await sleep(3000);
  }
}

/* 시험이 만든 시트인지: 드라이브 이름이 'shopkit 시험'으로 시작하는지 본다(Sheets 쪽 제목은 만든 직후 'Untitled'로 나올 때가 있다) */
async function ours(s, n, id) {
  const m = await s.call(n.drive, 'get_file_metadata', { fileId: id, excludeContentSnippets: true });
  const t = m.data?.title ?? '';
  log('드라이브 이름:', json(t), 'Sheets 제목:', json((await sheetInfo(s, n.sheets, id)).properties?.title));
  if (!t.startsWith(PREFIX)) throw new Error('시험이 만든 시트가 아니라서 멈춤');
}

/* ---------- 할 일 ---------- */
const cmd = process.argv[2], arg = process.argv[3];

if (cmd === 'peek') {
  const id = idOf(arg);
  const s = openSession('chrome');
  try {
    const n = names(await s.servers());
    await ours(s, n, id);
    const info = await sheetInfo(s, n.sheets, id);
    log('정보:', json({ title: info.properties?.title, sheets: info.sheets?.map((x) => [x.properties.title, x.properties.gridProperties]) }));
    const v = await s.call(n.sheets, 'get_values', { spreadsheetId: id, range: 'A1:L3' });
    log('값:', json(v));
  } finally { s.close(); }
}

if (cmd === 'status') {
  // chrome 모양에서 커넥터의 설정(claudeai-proxy)을 얻어, chat-named 모양에 그 하나만 넣어 본다
  let named = {};
  for (const shape of ['chrome', 'chat', 'chat-open', 'chat-named']) {
    const s = openSession(shape, named);
    const t0 = Date.now();
    try {
      const first = await s.status();
      log(`\n[${shape}] 처음 상태(${Date.now() - t0}ms):`, json(first.map((x) => [x.name, x.status, x.scope ?? x.source])));
      const list = await s.servers();
      log(`[${shape}] 기다린 뒤(${Date.now() - t0}ms):`);
      for (const x of list) log(' ', json({ name: x.name, status: x.status, scope: x.scope, source: x.source, type: x.config?.type, tools: x.tools?.map((t) => `${t.name}${t.annotations?.readOnly ? '(읽기)' : ''}${t.annotations?.destructive ? '(지움)' : ''}`), error: x.error }));
      const n = names(list);
      if (shape === 'chrome') {
        const c = list.find((x) => x.name === n.sheets)?.config;
        if (c) named = { [n.sheets]: c };
        log(`[${shape}] Sheets 커넥터 설정의 모양:`, json({ type: c?.type, host: c?.url && new URL(c.url).host, keys: c && Object.keys(c) }));
      }
      if (!n.sheets) {
        // 상태에 없어도 부르면 켜지는지 본다. 없는 id라 구글의 어떤 파일도 읽지 않는다
        const r = await s.call(`claude.ai ${SHEETS}`, 'get_values', { spreadsheetId: 'shopkit-no-such-file', range: 'A1' });
        log(`[${shape}] 상태에 없는 서버를 불러 봄:`, json(r));
      }
    } finally { s.close(); }
  }
}

if (cmd === 'make') {
  const s = openSession('chrome');
  try {
    const n = names(await s.servers());
    log('서버:', json(n));
    // 주소를 넘기면 앞서 만든 시트를 마저 꾸민다(같은 이름의 시트를 또 만들지 않게)
    let id = idOf(arg);
    if (!id) {
      const title = `${PREFIX} 주문표 ${stamp()}`;
      const t0 = Date.now();
      const made = must(await s.call(n.drive, 'create_file', { title, textContent: csv([HEAD, ...orderRows()]), contentMimeType: 'text/csv' }), 'create_file');
      id = made.id ?? made.fileId;
      // 주소를 먼저 찍는다. 뒤에서 멈춰도 이 시트를 다시 열 수 있게(검색은 하지 않으므로)
      log('만든 파일:', json({ title: made.title ?? made.name, mimeType: made.mimeType, keys: Object.keys(made) }), `https://docs.google.com/spreadsheets/d/${id}/edit`);
      // 만든 직후에는 Sheets 쪽에 제목과 내용이 아직 없을 때가 있다
      for (;;) {
        const v = await s.call(n.sheets, 'get_values', { spreadsheetId: id, range: 'A1:A2' });
        if (v.data?.values?.length === 2) { log(`내용이 보이기까지 ${Date.now() - t0}ms`); break; }
        if (Date.now() - t0 > 120000) throw new Error('내용이 2분 안에 보이지 않음');
        await sleep(3000);
      }
    }
    await ours(s, n, id);
    const info = await sheetInfo(s, n.sheets, id);
    if (info.sheets.some((x) => x.properties.title === '요약')) throw new Error('이미 꾸민 시트다. 새로 만들려면 주소 없이 make');
    const first = info.sheets[0].properties.sheetId;
    const range = (r0, r1, c0, c1, sheetId = first) => ({ sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 });
    const fmt = (r, type, pattern) => ({ repeatCell: { range: r, cell: { userEnteredFormat: { numberFormat: { type, pattern } } }, fields: 'userEnteredFormat.numberFormat' } });
    const SUM = 777;
    const r = await s.call(n.sheets, 'update_spreadsheet', {
      spreadsheetId: id,
      requests: [
        { updateSheetProperties: { properties: { sheetId: first, title: '주문', gridProperties: { frozenRowCount: 1 } }, fields: 'title,gridProperties.frozenRowCount' } },
        fmt(range(1, 21, 1, 2), 'DATE', 'yyyy. m. d'),
        fmt(range(1, 21, 6, 9), 'CURRENCY', '₩#,##0'),
        fmt(range(1, 21, 10, 11), 'CURRENCY', '₩#,##0'),
        { repeatCell: { range: range(0, 1, 0, 12), cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } },
        { addSheet: { properties: { title: '요약', sheetId: SUM } } },
        { updateCells: { start: { sheetId: SUM, rowIndex: 0, columnIndex: 0 }, fields: 'userEnteredValue', rows: [
          { values: [{ userEnteredValue: { stringValue: '12월 주문 요약' } }] },
          { values: [] },
          { values: [{ userEnteredValue: { stringValue: '합계 금액' } }, { userEnteredValue: { formulaValue: '=SUM(주문!K2:K21)' } }] },
          { values: [{ userEnteredValue: { stringValue: '주문 수' } }, numberCell(20)] },
        ] } },
        { mergeCells: { range: range(0, 1, 0, 3, SUM), mergeType: 'MERGE_ALL' } },
        fmt(range(2, 3, 1, 2, SUM), 'CURRENCY', '₩#,##0'),
      ],
    });
    must(r, 'update_spreadsheet(만들기)');
    log('완성. 주소:', `https://docs.google.com/spreadsheets/d/${id}/edit`);
    log('승인 물음:', s.asked.length, '구글 쪽 확인:', json(s.elicited));
  } finally { s.close(); }
}

if (cmd === 'loop' || cmd === 'read') {
  const id = idOf(arg);
  if (!id) { console.error('시트 주소를 넘겨 주세요'); process.exit(2); }
  const s = openSession('chrome');
  const t0 = Date.now();
  try {
    const n = names(await s.servers());
    log(`서버(${Date.now() - t0}ms):`, json(n));
    // 1. 주소로 열기: Google Sheets만 쓴다
    const info = await sheetInfo(s, n.sheets, id);
    log('1. 열기:', json({ title: info.properties?.title, locale: info.properties?.locale, timeZone: info.properties?.timeZone, sheets: info.sheets.map((x) => ({ id: x.properties.sheetId, title: x.properties.title, grid: x.properties.gridProperties, merges: x.merges })) }));
    if (!String(info.properties?.title).startsWith(PREFIX)) throw new Error('시험이 만든 시트가 아니라서 멈춤');
    // 2. 읽기: 값만(get_values)과 칸마다(get_spreadsheet)
    const v = await s.call(n.sheets, 'get_values', { spreadsheetId: id, range: '주문!A1:L4' });
    log('2a. get_values 주문!A1:L4:', json({ ok: v.ok, ms: v.ms, data: v.data, text: v.text }));
    const v2 = await s.call(n.sheets, 'get_values', { spreadsheetId: id, range: '요약!A1:C4' });
    log('2b. get_values 요약!A1:C4:', json({ ok: v2.ok, data: v2.data }));
    const before = await grid(s, n.sheets, id, ['주문!A1:L21', '요약!A1:C4']);
    const g = (t, r, c) => before.sheets.find((x) => x.properties.title === t)?.data?.[0]?.rowData?.[r]?.values?.[c];
    log('2c. 칸 보기:', json({ 주문일: g('주문', 1, 1), 금액: g('주문', 1, 10), 식: g('요약', 2, 1), 합친칸: g('요약', 0, 0), merges: before.sheets.map((x) => [x.properties.title, x.merges]) }));
    if (cmd === 'read') {
      const k = await s.call(n.sheets, 'get_values', { spreadsheetId: id, range: '주문!K1:K6' });
      log('2d. get_values 주문!K1:K6:', json(k.data?.values));
      log('읽기 끝', `${Date.now() - t0}ms`);
    }
    else await loop(s, n, id, info, before, g, t0);
  } finally { s.close(); }
}

async function loop(s, n, id, info, before, g, t0) {
  {
    const orig = flat(before);
    // 3. 두 칸 고치기(내 PC 쪽): 주문!K3, 주문!K5의 금액
    const edits = [{ tab: '주문', row: 2, col: 10, to: 99000 }, { tab: '주문', row: 4, col: 10, to: 1234 }];
    log('3. 고칠 칸:', json(edits.map((e) => `${e.tab}!${String.fromCharCode(65 + e.col)}${e.row + 1} ${g(e.tab, e.row, e.col)?.formattedValue} → ${e.to}`)));
    const write = (sid, tabId) => edits.map((e) => ({ updateCells: { start: { sheetId: tabId, rowIndex: e.row, columnIndex: e.col }, rows: [{ values: [numberCell(e.to)] }], fields: 'userEnteredValue' } }));
    // 4a. Google Sheets만으로 새 시트(파일)를 만들 수 있는지: 만드는 도구가 없다
    const tools = (await s.status()).find((x) => x.name === n.sheets)?.tools?.map((t) => t.name) ?? [];
    log('4a. Sheets 도구:', json(tools), '새 파일을 만드는 도구:', tools.some((t) => /create/.test(t)) ? '있음' : '없음');
    // 4b. Drive copy_file로 통째 복사 → Sheets로 두 칸만 적기
    const tabId = (inf, t) => inf.sheets.find((x) => x.properties.title === t).properties.sheetId;
    const copy = must(await s.call(n.drive, 'copy_file', { fileId: id, title: `${info.properties.title} (고침 복사)` }), 'copy_file');
    const copyId = copy.id ?? copy.fileId;
    log('4b. 복사본 주소:', `https://docs.google.com/spreadsheets/d/${copyId}/edit`, `복사 ${copy && 'ok'}`);
    const cInfo = await settle(s, n, copyId, info.sheets.length);
    must(await s.call(n.sheets, 'update_spreadsheet', { spreadsheetId: copyId, requests: write(copyId, tabId(cInfo, '주문')) }), 'update(복사본)');
    // 4c. Drive로 빈 시트만 만들고 → Sheets copy_sheet_to_another_spreadsheet로 탭을 옮겨 담기
    const blank = must(await s.call(n.drive, 'create_file', { title: `${info.properties.title} (고침 탭옮김)`, contentMimeType: 'application/vnd.google-apps.spreadsheet' }), 'create_file(빈 시트)');
    const blankId = blank.id ?? blank.fileId;
    log('4c. 빈 시트 주소:', `https://docs.google.com/spreadsheets/d/${blankId}/edit`);
    const bInfo0 = await settle(s, n, blankId, 1);
    const moved = [];
    for (const sh of info.sheets) moved.push(must(await s.call(n.sheets, 'copy_sheet_to_another_spreadsheet', { spreadsheetId: id, sheetId: sh.properties.sheetId, destinationSpreadsheetId: blankId }), 'copy_sheet'));
    log('4c. 옮긴 탭 이름:', json(moved.map((m) => m.title ?? m.properties?.title)));
    const reqs = [{ deleteSheet: { sheetId: bInfo0.sheets[0].properties.sheetId } }];
    info.sheets.forEach((sh, i) => reqs.push({ updateSheetProperties: { properties: { sheetId: moved[i].sheetId ?? moved[i].properties?.sheetId, title: sh.properties.title, index: i }, fields: 'title,index' } }));
    must(await s.call(n.sheets, 'update_spreadsheet', { spreadsheetId: blankId, requests: reqs }), 'update(탭 정리)');
    const bInfo = await sheetInfo(s, n.sheets, blankId);
    must(await s.call(n.sheets, 'update_spreadsheet', { spreadsheetId: blankId, requests: write(blankId, tabId(bInfo, '주문')) }), 'update(탭옮김본)');
    // 5. 다시 읽어 견주기: 원본은 그대로인지, 새 시트는 두 칸(과 식의 결과)만 다른지
    for (const [what, fid] of [['원본', id], ['복사본', copyId], ['탭옮김본', blankId]]) {
      const after = await grid(s, n.sheets, fid, ['주문!A1:L21', '요약!A1:C4']);
      const formula = after.sheets.find((x) => x.properties.title === '요약')?.data?.[0]?.rowData?.[2]?.values?.[1];
      log(`5. ${what}:`, json({ 바뀐칸: diff(orig, flat(after)), 식: formula?.userEnteredValue, 식결과: formula?.formattedValue, merges: after.sheets.map((x) => [x.properties.title, x.merges]), 날짜서식: after.sheets[0]?.data?.[0]?.rowData?.[1]?.values?.[1]?.userEnteredFormat }));
    }
    log('새 시트 주소(복사본):', `https://docs.google.com/spreadsheets/d/${copyId}/edit`);
    log('새 시트 주소(탭옮김본):', `https://docs.google.com/spreadsheets/d/${blankId}/edit`);
    log('승인 물음:', s.asked.length, '구글 쪽 확인:', json(s.elicited), '걸린 시간:', `${Date.now() - t0}ms`);
  }
}

if (cmd === 'big') {
  const rows = Number(arg) || 5000;
  const s = openSession('chrome');
  try {
    const n = names(await s.servers());
    const body = [HEAD];
    const base = orderRows();
    for (let i = 0; i < rows; i++) { const r = [...base[i % 20]]; r[0] = `B-${100001 + i}`; body.push(r); }
    const t0 = Date.now();
    const made = must(await s.call(n.drive, 'create_file', { title: `${PREFIX} 큰 표 ${rows}줄 ${stamp()}`, textContent: csv(body), contentMimeType: 'text/csv' }, { ms: 600000 }), 'create_file(큰 표)');
    const id = made.id ?? made.fileId;
    log(`만들기 ${Date.now() - t0}ms, csv ${csv(body).length}글자`);
    const info = await sheetInfo(s, n.sheets, id);
    const tab = info.sheets[0].properties.title;
    log('격자:', json(info.sheets[0].properties.gridProperties));
    for (const want of [1000, rows]) {
      const r = await s.call(n.sheets, 'get_values', { spreadsheetId: id, range: `'${tab}'!A1:L${want + 1}` });
      log(`get_values ${want}줄:`, json({ ok: r.ok, ms: r.ms, chars: r.chars, 받은줄: r.data?.values?.length, text: r.text?.slice(0, 300) }));
    }
    const gr = await s.call(n.sheets, 'get_spreadsheet', { spreadsheetId: id, ranges: [`'${tab}'!A1:L${rows + 1}`], fields: ['sheets.data.rowData.values.formattedValue'] });
    log(`get_spreadsheet(보이는 글자만) ${rows}줄:`, json({ ok: gr.ok, ms: gr.ms, chars: gr.chars, 받은줄: gr.data?.sheets?.[0]?.data?.[0]?.rowData?.length, text: gr.text?.slice(0, 300) }));
    const gu = await s.call(n.sheets, 'get_spreadsheet', { spreadsheetId: id, ranges: [`'${tab}'!A1:L${rows + 1}`], fields: ['sheets.data.rowData.values.userEnteredValue', 'sheets.data.rowData.values.formattedValue', 'sheets.data.rowData.values.userEnteredFormat.numberFormat'] });
    log(`get_spreadsheet(식·글자·서식) ${rows}줄:`, json({ ok: gu.ok, ms: gu.ms, chars: gu.chars, 받은줄: gu.data?.sheets?.[0]?.data?.[0]?.rowData?.length, text: gu.text?.slice(0, 300) }));
    log('주소:', `https://docs.google.com/spreadsheets/d/${id}/edit`);
  } finally { s.close(); }
}

if (cmd === 'perm') {
  const id = idOf(arg);
  if (!id) { console.error('시트 주소를 넘겨 주세요'); process.exit(2); }
  // chat 모양은 strictMcpConfig 때문에 커넥터가 없으므로, chrome 모양에서 얻은 설정을 이름으로 넣은 chat-named로 본다
  let named = {};
  for (const shape of ['chrome', 'chat-named']) {
    const s = openSession(shape, named);
    try {
      const list = await s.servers();
      const n = names(list);
      if (shape === 'chrome') named = { [n.sheets]: list.find((x) => x.name === n.sheets).config };
      const info = await sheetInfo(s, n.sheets, id);
      if (!String(info.properties?.title).startsWith(PREFIX)) throw new Error('시험이 만든 시트가 아니라서 멈춤');
      const before = s.asked.length;
      const r = await s.call(n.sheets, 'get_values', { spreadsheetId: id, range: '요약!A1:B3' }, { check: true });
      log(`[${shape}] check_permissions 읽기:`, json({ ok: r.ok, data: r.data, text: r.text, 물음: s.asked.slice(before) }));
      const w = await s.call(n.sheets, 'update_values', { spreadsheetId: id, range: '요약!D1', values: [[`권한 시험 ${shape}`]] }, { check: true });
      log(`[${shape}] check_permissions 쓰기:`, json({ ok: w.ok, text: w.text, 물음: s.asked.slice(before + 1) }));
      log(`[${shape}] 구글 쪽 확인:`, json(s.elicited));
    } finally { s.close(); }
  }
}

if (cmd === 'model') {
  const id = idOf(arg);
  if (!id) { console.error('시트 주소를 넘겨 주세요'); process.exit(2); }
  // 대시보드에 넣을 모양: chat.mjs 설정 그대로(strictMcpConfig) 두고 Sheets 커넥터 하나만 이름으로 넣는다. Drive 등 다른 커넥터는 모델에게 보이지 않는다
  const probe = openSession('chrome');
  let named;
  try { const list = await probe.servers(); const n = names(list); named = { [n.sheets]: list.find((x) => x.name === n.sheets).config }; } finally { probe.close(); }
  const server = Object.keys(named)[0].replace(/[^a-zA-Z0-9_-]/g, '_');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-google-'));
  const asked = [];
  const t0 = Date.now();
  const shop = createSdkMcpServer({ name: 'shop', alwaysLoad: true, tools: [tool('noop', '시험용', { x: z.string().optional() }, async () => ({ content: [{ type: 'text', text: 'ok' }] }))] });
  const q = query({
    prompt: `구글 시트 ${arg} 의 '주문' 탭 A1:L6을 읽고, 3번째 줄의 금액만 숫자로 한 줄로 답해 줘.`,
    options: {
      cwd, pathToClaudeCodeExecutable: claude, persistSession: false, settingSources: [], model: process.env.SHOPKIT_MODEL || 'sonnet', maxTurns: 6,
      systemPrompt: '너는 패션 쇼핑몰 주인을 돕는다. 쉬운 한국어로 짧게 답한다. 표와 코드를 쓰지 않는다.',
      strictMcpConfig: true, mcpServers: { shop, ...named }, tools: FILE_TOOLS, disallowedTools: BLOCKED, permissionMode: 'default',
      // 읽기 도구 둘은 미리 허락해 둔다. 이 규칙이 먹으면 아래 물음이 오지 않는다
      settings: { permissions: { allow: [`mcp__${server}__get_values`, `mcp__${server}__get_spreadsheet`] } },
      env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' }, stderr: () => {},
      canUseTool: async (name, input, opts) => {
        asked.push({ name, input, opts: Object.fromEntries(Object.entries(opts ?? {}).filter(([k]) => k !== 'signal')) });
        return { behavior: 'deny', message: '시험에서는 읽기만 된다.' };
      },
    },
  });
  for await (const m of q) {
    if (m.type === 'assistant') for (const b of m.message.content) if (b.type === 'tool_use') log('도구:', b.name, json(Object.keys(b.input ?? {})));
    if (m.type === 'result') log('결과:', json({ result: m.result, ms: Date.now() - t0, duration_ms: m.duration_ms, turns: m.num_turns, usage: m.usage, cost: m.total_cost_usd, modelUsage: m.modelUsage }));
  }
  log('물음:', json(asked.map((a) => ({ name: a.name, displayName: a.opts.displayName }))));
  fs.rmSync(cwd, { recursive: true, force: true });
}

/* 탭을 옮겨 담은 시트에서 깨진 식(#REF!)을 같은 글로 다시 적으면 살아나는지 */
if (cmd === 'refix') {
  const id = idOf(arg);
  const s = openSession('chrome');
  try {
    const n = names(await s.servers());
    await ours(s, n, id);
    const before = await grid(s, n.sheets, id, ['요약!B3']);
    const cell = before.sheets.find((x) => x.properties.title === '요약')?.data?.[0]?.rowData?.[0]?.values?.[0];
    log('전:', json({ 식: cell?.userEnteredValue, 결과: cell?.formattedValue }));
    must(await s.call(n.sheets, 'update_formulas', { spreadsheetId: id, range: '요약!B3', formulas: [[cell.userEnteredValue.formulaValue]] }), 'update_formulas');
    const after = await grid(s, n.sheets, id, ['요약!B3']);
    const c2 = after.sheets.find((x) => x.properties.title === '요약')?.data?.[0]?.rowData?.[0]?.values?.[0];
    log('후:', json({ 식: c2?.userEnteredValue, 결과: c2?.formattedValue }));
  } finally { s.close(); }
}

/* 줄이 많은 시험 시트를 몇 줄씩 나눠 읽어야 하는지: 칸마다(식·글자·서식) 읽기를 덩어리 크기별로 */
if (cmd === 'bigread') {
  const id = idOf(arg);
  const s = openSession('chrome');
  try {
    const n = names(await s.servers());
    await ours(s, n, id);
    const info = await sheetInfo(s, n.sheets, id);
    const tab = info.sheets[0].properties.title;
    const fields = ['sheets.data.rowData.values.userEnteredValue', 'sheets.data.rowData.values.formattedValue', 'sheets.data.rowData.values.userEnteredFormat.numberFormat'];
    for (const rows of [1000, 2000, 5000]) {
      const r = await s.call(n.sheets, 'get_spreadsheet', { spreadsheetId: id, ranges: [`'${tab}'!A1:L${rows + 1}`], fields });
      log(`칸마다 ${rows}줄:`, json({ ok: r.ok, ms: r.ms, chars: r.chars, 받은줄: r.data?.sheets?.[0]?.data?.[0]?.rowData?.length, error: r.error?.slice(0, 400), text: r.text?.slice(0, 200) }));
    }
  } finally { s.close(); }
}
