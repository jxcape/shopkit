// 시험용 가짜 Claude Code. FAKE_DIR의 파일을 보고 흉내 낸다: login(있으면 연결됨), mode(대답하는 방식),
// tool.json(mode가 tool일 때 쓸 도구: { name, input, call } — call은 허락받은 뒤 실제로 보낼 입력),
// google.json(있으면 claude.ai의 구글 커넥터가 붙은 것처럼 군다. 모양은 fake-google.mjs).
// 집 폴더(HOME)가 FAKE_DIR 안에 있으면 진짜처럼 세션 기록을 집 폴더의 .claude/projects에 남기고 --resume을 따른다.
// mode가 gone이면 이어 쓰려는 세션을 찾지 못한 것처럼 군다. delay(밀리초)가 있으면 그만큼 늦게 답한다. hold 파일이 있으면 그 파일이 지워질 때까지 답하지 않는다(답하는 동안을 시간이 아니라 시험이 정할 때). 받은 시스템 프롬프트는 system.txt에 줄마다 적는다.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const dir = process.env.FAKE_DIR;
const at = (n) => path.join(dir, n);
const args = process.argv.slice(2);
fs.appendFileSync(at('calls.txt'), JSON.stringify({ args, env: Object.keys(process.env).filter((k) => /^(ANTHROPIC|CLAUDE)/.test(k)) }) + '\n');
const say = (o) => process.stdout.write(JSON.stringify(o) + '\n');

/* chrome.json이 있으면 크롬 확장과 이어진 것처럼 군다: { dialog, linked, loginAfter, mall }. 탭 하나의 주소와 로그인은 chrome-state.json에 */
async function fakeChrome(request) {
  const cfg = JSON.parse(fs.readFileSync(at('chrome.json'), 'utf8'));
  if (request.subtype === 'get_chrome_dialog') return cfg.dialog;
  if (request.subtype !== 'mcp_call') return undefined;
  if (!cfg.linked) return new Error('MCP server not connected: claude-in-chrome');
  const name = request.tool.replace('mcp__claude-in-chrome__', ''), args = request.arguments ?? {};
  const { shared } = await import('./shared-file.mjs');
  // 쪽에서 도는 글은 생김새로 가린다. lib/chrome.mjs를 읽으면 SDK까지 따라 읽혀, 바쁜 윈도우 Actions에서는 첫 대답이 20초를 넘은 적이 있다
  // (앱은 list_connected_browsers를 20초 기다린다). 글이 정확히 맞는지는 chrome.test.mjs가 진짜 브라우저로 본다
  const script = String(args.text ?? '');
  const LOOK = script.includes('JSON.stringify({ url: location.href'), GRAB = script.includes('window.__shopkit = encodeURIComponent(');
  const admin = `https://${cfg.mall}.cafe24.com/disp/admin/shop1/main/dashboard`;
  // 크롬은 하나다. 확인하는 세션과 일하는 세션이 함께 부를 수 있다
  const text = shared(at('chrome-state.json'), (st) => {
    st.tools.push(name === 'navigate' ? `navigate ${args.url}` : name);
    const html = () => (/\/ManageStockManage/.test(st.url) && st.url.includes(`${cfg.mall}.cafe24.com`) ? fs.readFileSync(new URL('./fixture/stock-page-fixture.html', import.meta.url), 'utf8') : '<p>다른 쪽</p>');
    if (name === 'list_connected_browsers') return '[{"deviceId":"d1","name":"Chrome"}]';
    if (name === 'tabs_context_mcp') return 'Tab Context:\n- Available tabs:\n  • tabId 7: "New Tab" (chrome://newtab/)';
    if (name === 'navigate') st.url = st.signedIn || args.url.startsWith('https://eclogin.') ? (st.signedIn && args.url.startsWith('https://eclogin.') ? admin : args.url) : 'https://eclogin.cafe24.com/Shop/';
    if (name === 'javascript_tool' && LOOK) {
      if (!st.signedIn && ++st.looks >= cfg.loginAfter) { st.signedIn = true; st.url = admin; }
      return `<<SK${encodeURIComponent(JSON.stringify({ url: st.url, table: html().includes('eStockManageTable') }))}KS>>`;
    }
    if (name === 'javascript_tool' && GRAB) {
      st.stored = encodeURIComponent(html());
      return `<<SK${st.stored.length}KS>>`;
    }
    if (name === 'javascript_tool') {
      const [, from, to] = /slice\((\d+), (\d+)\)/.exec(args.text);
      return `<<SK${st.stored.slice(Number(from), Number(to))}KS>>`;
    }
    return 'ok';
  }, () => ({ url: 'about:blank', looks: 0, signedIn: !cfg.loginAfter, tools: [] }));
  return { content: [{ type: 'text', text }] };
}

/* google.json이 있으면 구글 커넥터를 흉내 낸다. 구글 계정은 하나다. 확인하는 세션, 일하는 세션, 채팅 세션이 함께 본다 */
async function fakeGoogle(request) {
  if (request.subtype !== 'mcp_status' && !(request.subtype === 'mcp_call' && /^mcp__claude_ai_Google_/.test(request.tool))) return undefined;
  const { FakeGoogle } = await import('./fake-google.mjs');
  const { shared } = await import('./shared-file.mjs');
  const file = at('google.json');
  if (request.subtype === 'mcp_status') return { mcpServers: shared(file, (s) => new FakeGoogle(s).status()) };
  const slow = shared(file, (s) => s.slowMs);
  if (slow) await new Promise((r) => setTimeout(r, slow));
  return shared(file, (s) => {
    try { return new FakeGoogle(s).call(request.tool, request.arguments ?? {}); } catch (e) { return e; }
  });
}

if (args[0] === 'auth' && args[1] === 'status') {
  const raw = fs.existsSync(at('login')) ? fs.readFileSync(at('login'), 'utf8') : '';
  say(raw ? JSON.parse(raw) : { loggedIn: false });
  process.exit(raw ? 0 : 1);
} else if (args[0] === 'auth' && args[1] === 'login') {
  console.log('Open https://example.invalid/oauth?code=SECRET-CODE');
  setTimeout(() => { fs.writeFileSync(at('login'), JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0); }, 300);
} else {
  const r = args.findIndex((a) => a === '--resume' || a.startsWith('--resume='));
  const resumeId = r < 0 ? null : args[r].includes('=') ? args[r].split('=')[1] : args[r + 1];
  // 진짜 기록은 시험이 집 폴더를 FAKE_DIR 안으로 옮겼을 때만 남긴다. 이 PC의 진짜 기록에 섞이지 않게
  const keeps = path.resolve(os.homedir()).startsWith(path.resolve(dir) + path.sep);
  const sid = keeps ? resumeId ?? randomUUID() : '11111111-2222-4333-8444-555555555555';
  const file = path.join(os.homedir(), '.claude', 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'), `${sid}.jsonl`);
  let parent = null;
  if (keeps && fs.existsSync(file)) parent = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1)).uuid;
  const keep = (type, message) => {
    if (!keeps) return;
    const uuid = randomUUID();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ type, uuid, parentUuid: parent, sessionId: sid, timestamp: new Date().toISOString(), cwd: process.cwd(), isSidechain: false, userType: 'external', version: '2.1.330', message }) + '\n');
    parent = uuid;
  };
  const mode = fs.existsSync(at('mode')) ? fs.readFileSync(at('mode'), 'utf8') : 'ok';
  if (mode === 'crash') { console.error('boom'); process.exit(1); }
  const base = { uuid: sid, session_id: sid, parent_tool_use_id: null };
  const assistant = (text, error) => say({ type: 'assistant', ...base, ...(error ? { error } : {}), message: { id: 'm1', role: 'assistant', model: error ? '<synthetic>' : 'fake', content: [{ type: 'text', text }], usage: {} } });
  const result = (is_error, text) => say({ type: 'result', subtype: 'success', ...base, is_error, result: text, duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [] });
  const waiting = new Map();
  let asked = 0;
  const ask = (request) => new Promise((ok) => { const id = `fake-${++asked}`; waiting.set(id, ok); say({ type: 'control_request', request_id: id, request }); });
  readline.createInterface({ input: process.stdin }).on('line', async (line) => {
    const m = JSON.parse(line);
    if (m.type === 'control_response') { waiting.get(m.response.request_id)?.(m.response); return; }
    const reply = (r) => say({ type: 'control_response', response: { request_id: m.request_id, ...r } });
    if (m.type === 'control_request' && fs.existsSync(at('chrome.json'))) {
      const out = await fakeChrome(m.request);
      if (out !== undefined) return reply(out instanceof Error ? { subtype: 'error', error: out.message } : { subtype: 'success', response: out });
    }
    if (m.type === 'control_request' && fs.existsSync(at('google.json'))) {
      const out = await fakeGoogle(m.request);
      if (out !== undefined) return reply(out instanceof Error ? { subtype: 'error', error: out.message } : { subtype: 'success', response: out });
    }
    if (m.type === 'control_request' && m.request?.subtype === 'initialize') fs.appendFileSync(at('system.txt'), JSON.stringify(m.request.systemPrompt ?? null) + '\n');
    if (m.type === 'control_request') return say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], agents: [], models: [], account: {} } } });
    if (m.type !== 'user') return;
    fs.appendFileSync(at('prompts.txt'), JSON.stringify(m) + '\n');
    if (resumeId && (mode === 'gone' || (keeps && !fs.existsSync(file)))) {
      say({ type: 'result', subtype: 'error_during_execution', ...base, is_error: true, errors: [`No conversation found with session ID: ${resumeId}`], duration_ms: 1, duration_api_ms: 1, num_turns: 0, total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [] });
      return;
    }
    keep('user', m.message);
    if (fs.existsSync(at('delay'))) await new Promise((r) => setTimeout(r, Number(fs.readFileSync(at('delay'), 'utf8')))); // 답을 늦게 낸다
    for (let i = 0; i < 1200 && fs.existsSync(at('hold')); i++) await new Promise((r) => setTimeout(r, 50)); // hold 파일이 있는 동안 답을 붙잡아 둔다(시험이 지워서 푼다. 1분까지)
    say({ type: 'system', subtype: 'init', ...base, apiKeySource: 'none', cwd: process.cwd(), tools: [], mcp_servers: [], model: 'fake', permissionMode: 'default', slash_commands: [], output_style: 'default', skills: [], plugins: [], claude_code_version: '2.1.330' });
    if (mode === 'limit') {
      say({ type: 'rate_limit_event', ...base, rate_limit_info: { status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 3600, rateLimitType: 'five_hour' } });
      assistant("You've hit your session limit", 'rate_limit');
      result(true, "You've hit your session limit");
    } else if (mode === 'login') {
      assistant('Invalid API key · Please run /login', 'authentication_failed');
      result(true, 'Invalid API key · Please run /login');
    } else if (mode === 'offline') {
      for (let i = 1; i <= 6; i++) { say({ type: 'system', subtype: 'api_retry', ...base, attempt: i, max_retries: 10, retry_delay_ms: 10, error_status: null, error: 'unknown' }); await new Promise((r) => setTimeout(r, 60)); }
    } else if (mode === 'tool') {
      const { name, input, call } = JSON.parse(fs.readFileSync(at('tool.json'), 'utf8'));
      const { response: ok } = await ask({ subtype: 'can_use_tool', tool_name: name, input, tool_use_id: 't1', permission_suggestions: [] });
      let out = ok;
      if (ok.behavior === 'allow' && name.startsWith('mcp__shop__')) {
        const r = await ask({ subtype: 'mcp_message', server_name: 'shop', message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: name.slice('mcp__shop__'.length), arguments: call ?? input } } });
        out = r.response.mcp_response.result;
      }
      assistant(JSON.stringify(out));
      result(false, '');
    } else if (mode === 'slow') {
      // 멈춤을 누를 때까지 대답하지 않는다
    } else {
      const ev = (event) => say({ type: 'stream_event', ...base, event });
      ev({ type: 'message_start', message: {} });
      ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      for (const t of ['안녕', '하세요']) ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } });
      assistant('안녕하세요');
      keep('assistant', { id: 'm1', role: 'assistant', model: 'fake', content: [{ type: 'text', text: '안녕하세요' }] });
      result(false, '안녕하세요');
    }
  }).on('close', () => process.exit(0));
}
