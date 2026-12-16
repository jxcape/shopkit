// 미리 보기의 가짜 Claude Code. 진짜 Claude를 부르지 않는다. 로그인돼 있고 구글 시트·드라이브가 이어진 것처럼 대답하고,
// 채팅에는 물음의 낱말을 보고 정해 둔 답을 조금씩 흘려 보낸다. 대화 기록은 집 폴더(미리 보기의 임시 폴더) 안에만 남는다.
// 시험용 가짜(test/fake-claude.mjs)와 같은 말을 주고받는다.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const say = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = process.argv.slice(2);

export const ANSWERS = [
  [/팔렸|판매|매출/, '최근 7일에 34장이 팔렸어요. 많이 팔린 것은 비니 12장, 와이드 팬츠 8장, 패딩 조끼 6장이에요. 그 전 7일(29장)보다 5장 늘었어요.'],
  [/리오더|바닥|품절/, '지금 리오더를 볼 품목은 둘이에요.\n- 패딩 조끼 카키 M: 9장 남음, 한 주에 3장꼴이라 3주치예요.\n- 비니 밤색: 품절이에요. 최근 4주에 6장 팔렸어요.'],
  [/원가|판매가|마진/, '원가를 모르는 상품은 머플러 하나예요. 원가를 알려 주면 장부에 적기 전에 한 번 보여 드릴게요.'],
  [/시트|구글/, '미리 보기라 구글 시트는 열지 않아요. 진짜 대시보드에서는 시트 이름으로 찾아 필요한 줄만 읽어요.'],
];
const DEFAULT = "미리 보기라 정해 둔 답만 해요. '이번 주 뭐 팔렸어?', '리오더 볼 거 있어?', '원가 모르는 상품 있어?'를 물어보세요.";
export const answerFor = (text) => (ANSWERS.find(([re]) => re.test(text)) ?? [null, DEFAULT])[1];

/* 진짜 Claude Code처럼 세션 기록을 남긴다. 집 폴더가 임시 폴더일 때만(미리 보기가 그렇게 켠다) */
export function sessionFile(home, cwd, sid) { return path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sid}.jsonl`); }
export function keepLine(file, sid, cwd, type, message, parent) {
  const uuid = randomUUID();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ type, uuid, parentUuid: parent, sessionId: sid, timestamp: new Date().toISOString(), cwd, isSidechain: false, userType: 'external', version: '2.1.330', message }) + '\n');
  return uuid;
}

function main() {
  if (args[0] === 'auth' && args[1] === 'status') { say({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'pro' }); return; }
  if (args[0] === 'auth') return; // 로그인과 로그아웃은 하지 않는다
  const r = args.findIndex((a) => a === '--resume' || a.startsWith('--resume='));
  const resumeId = r < 0 ? null : args[r].includes('=') ? args[r].split('=')[1] : args[r + 1];
  const keeps = Boolean(process.env.SHOPKIT_PREVIEW_ROOT) && path.resolve(os.homedir()).startsWith(path.resolve(process.env.SHOPKIT_PREVIEW_ROOT) + path.sep);
  const sid = resumeId ?? randomUUID(), cwd = process.cwd(), file = sessionFile(os.homedir(), cwd, sid);
  let parent = null;
  if (keeps && fs.existsSync(file)) parent = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1)).uuid;
  const keep = (type, message) => { if (keeps) parent = keepLine(file, sid, cwd, type, message, parent); };
  const base = { uuid: sid, session_id: sid, parent_tool_use_id: null };
  const connected = (name, host) => ({ name, status: 'connected', scope: 'claudeai', source: 'claudeai', config: { type: 'claudeai-proxy', url: `https://${host}.googleapis.com/mcp/v1`, id: `preview-${host}` } });
  readline.createInterface({ input: process.stdin }).on('line', async (line) => {
    const m = JSON.parse(line);
    const reply = (response) => say({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    if (m.type === 'control_request' && m.request?.subtype === 'mcp_status') return reply({ mcpServers: [connected('claude.ai Google Sheets', 'sheetsmcp'), connected('claude.ai Google Drive', 'drivemcp')] });
    if (m.type === 'control_request' && m.request?.subtype === 'mcp_call') return say({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: '미리 보기에서는 구글을 부르지 않아요' } });
    if (m.type === 'control_request') return reply({ commands: [], agents: [], models: [], account: {} });
    if (m.type !== 'user') return;
    keep('user', m.message);
    const asked = typeof m.message?.content === 'string' ? m.message.content : (m.message?.content ?? []).map((c) => c.text ?? '').join(' ');
    const text = answerFor(asked);
    say({ type: 'system', subtype: 'init', ...base, apiKeySource: 'none', cwd, tools: [], mcp_servers: [], model: 'preview', permissionMode: 'default', slash_commands: [], output_style: 'default', skills: [], plugins: [], claude_code_version: '2.1.330' });
    const ev = (event) => say({ type: 'stream_event', ...base, event });
    ev({ type: 'message_start', message: {} });
    ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    await sleep(500);
    for (const piece of text.match(/[\s\S]{1,6}/g)) { ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } }); await sleep(35); }
    say({ type: 'assistant', ...base, message: { id: randomUUID(), role: 'assistant', model: 'preview', content: [{ type: 'text', text }], usage: {} } });
    keep('assistant', { id: randomUUID(), role: 'assistant', model: 'preview', content: [{ type: 'text', text }] });
    say({ type: 'result', subtype: 'success', ...base, is_error: false, result: text, duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [] });
  }).on('close', () => process.exit(0));
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
