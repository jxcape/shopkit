// 매장 대시보드. 켜기: node server.mjs --open
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { APP_DIR, VERSION, paths, readJson, scrubEnv, writeFileSafe } from './lib/env.mjs';
import { createServer } from './lib/http.mjs';

scrubEnv();
const P = paths();
const PORT = 47811;
const IDLE_MS = Number(process.env.SHOPKIT_IDLE_MS) || 10 * 60 * 1000;

const pageUrl = (s) => `http://127.0.0.1:${s.port}/?token=${s.token}`;
function openPage(s) {
  if (process.env.SHOPKIT_NO_BROWSER) { console.log(`열 주소: http://127.0.0.1:${s.port}/`); return; }
  const [cmd, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', pageUrl(s)]]
    : process.platform === 'darwin' ? ['open', [pageUrl(s)]] : ['xdg-open', [pageUrl(s)]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => console.error('브라우저를 열지 못했습니다'));
  child.unref();
}

/* 켜져 있는 서버가 있으면 그 정보를 준다 */
async function running() {
  const s = readJson(P.serverFile);
  if (!s || !Number.isInteger(s.port) || typeof s.token !== 'string') return null;
  try {
    const r = await fetch(`http://127.0.0.1:${s.port}/api/health`, { signal: AbortSignal.timeout(2000) });
    const h = await r.json();
    return h.ok === true ? { ...s, version: h.version } : null;
  } catch { return null; }
}
async function askQuit(s) {
  const origin = `http://127.0.0.1:${s.port}`;
  try {
    await fetch(`${origin}/api/quit`, { method: 'POST', headers: { Origin: origin, 'X-Shopkit': '1', Cookie: `shopkit_${s.port}=${s.token}` }, signal: AbortSignal.timeout(3000) });
  } catch { /* 이미 꺼졌을 수 있다 */ }
  for (let i = 0; i < 25; i++) { if (!(await running())) return; await new Promise((r) => setTimeout(r, 200)); }
}

async function main() {
  const wantOpen = process.argv.includes('--open');
  const old = await running();
  if (old && old.version === VERSION) { if (wantOpen) openPage(old); return; }
  if (old) await askQuit(old); // 새 판을 깔았으면 옛 판을 끄고 새로 켠다

  const token = crypto.randomBytes(32).toString('hex');
  let quitting = false;
  const quit = () => {
    if (quitting) return;
    quitting = true;
    const s = readJson(P.serverFile);
    if (s && s.pid === process.pid) { try { fs.unlinkSync(P.serverFile); } catch { /* 없으면 그만 */ } }
    app.server.close();
    setTimeout(() => process.exit(0), 300);
  };
  const routes = {
    'POST /api/quit': () => { setTimeout(quit, 50); return { ok: true }; },
  };
  const app = createServer({ token, webDir: path.join(APP_DIR, 'web'), version: VERSION, routes });
  const port = await app.listen(PORT);
  const me = { port, token, pid: process.pid, version: VERSION };
  writeFileSafe(P.serverFile, JSON.stringify(me), 0o600);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, quit);
  console.log(`켜졌습니다: http://127.0.0.1:${port}/`);
  if (wantOpen) openPage(me);
}

main().catch((e) => { console.error('켜지 못했습니다:', e?.stack || e); process.exit(1); });
