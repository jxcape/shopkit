// Looks at what Claude Code offers for Claude in Chrome on a PC with no sign-in and no extension.
import { query } from '@anthropic-ai/claude-agent-sdk';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const claude = process.argv[2];
const show = (label, v) => console.log(`--- ${label}\n${typeof v === 'string' ? v : JSON.stringify(v, null, 1)?.slice(0, 4000)}`);
let modelCalls = 0;
const api = http.createServer((req, res) => { if (req.url.includes('/messages')) modelCalls++; res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"type":"error","error":{"type":"authentication_error","message":"no"}}'); });
await new Promise((r) => api.listen(0, '127.0.0.1', r));

async function probe(label, options) {
  console.log(`\n===== ${label}`);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'));
  let release;
  const prompt = (async function* () { await new Promise((r) => { release = r; }); })();
  const q = query({ prompt, options: { cwd, pathToClaudeCodeExecutable: claude, settingSources: [], persistSession: false, stderr: (s) => process.stdout.write(`[stderr] ${s}`), env: { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${api.address().port}` }, ...options } });
  const ask = async (name, fn) => { try { show(name, await Promise.race([fn(), new Promise((_, no) => setTimeout(() => no(new Error('timeout 40s')), 40000))])); } catch (e) { show(name + ' FAILED', String(e?.message ?? e)); } };
  await ask('initializationResult (commands with chrome)', async () => { const r = await q.initializationResult(); return { keys: Object.keys(r), chrome: JSON.stringify(r).match(/.{0,80}chrome.{0,80}/gi)?.slice(0, 10) }; });
  await ask('mcpServerStatus', () => q.mcpServerStatus());
  await ask('get_chrome_dialog', async () => (await q.request({ subtype: 'get_chrome_dialog' })).response);
  await ask('get_chrome_browsers', async () => (await q.request({ subtype: 'get_chrome_browsers' })).response);
  await ask('mcp_call list_connected_browsers', async () => (await q.request({ subtype: 'mcp_call', tool: 'mcp__claude-in-chrome__list_connected_browsers', arguments: {}, result_not_for_model: true })).response);
  await ask('mcp_call tabs_context_mcp', async () => (await q.request({ subtype: 'mcp_call', tool: 'mcp__claude-in-chrome__tabs_context_mcp', arguments: {}, result_not_for_model: true })).response);
  release?.();
  q.close();
}

await probe('--chrome, strict MCP config', { extraArgs: { chrome: null }, strictMcpConfig: true, mcpServers: {} });
await probe('CLAUDE_CODE_ENABLE_CFC=1, no strict', { env: { ...process.env, CLAUDE_CODE_ENABLE_CFC: '1', ANTHROPIC_BASE_URL: `http://127.0.0.1:${api.address().port}` } });
await probe('no chrome at all', { strictMcpConfig: true, mcpServers: {} });
show('model calls seen by the fake API', modelCalls);
api.close();
