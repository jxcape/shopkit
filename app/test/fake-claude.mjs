// 시험용 가짜 Claude Code. FAKE_DIR의 파일을 보고 흉내 낸다: login(있으면 연결됨), mode(대답하는 방식),
// tool.json(mode가 tool일 때 쓸 도구: { name, input, call } — call은 허락받은 뒤 실제로 보낼 입력).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const dir = process.env.FAKE_DIR;
const at = (n) => path.join(dir, n);
const args = process.argv.slice(2);
fs.appendFileSync(at('calls.txt'), JSON.stringify({ args, env: Object.keys(process.env).filter((k) => /^(ANTHROPIC|CLAUDE)/.test(k)) }) + '\n');
const say = (o) => process.stdout.write(JSON.stringify(o) + '\n');

if (args[0] === 'auth' && args[1] === 'status') {
  const raw = fs.existsSync(at('login')) ? fs.readFileSync(at('login'), 'utf8') : '';
  say(raw ? JSON.parse(raw) : { loggedIn: false });
  process.exit(raw ? 0 : 1);
} else if (args[0] === 'auth' && args[1] === 'login') {
  console.log('Open https://example.invalid/oauth?code=SECRET-CODE');
  setTimeout(() => { fs.writeFileSync(at('login'), JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0); }, 300);
} else {
  const sid = '11111111-2222-4333-8444-555555555555';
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
    if (m.type === 'control_request') return say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], agents: [], models: [], account: {} } } });
    if (m.type !== 'user') return;
    fs.appendFileSync(at('prompts.txt'), JSON.stringify(m) + '\n');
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
      result(false, '안녕하세요');
    }
  }).on('close', () => process.exit(0));
}
