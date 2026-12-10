// Temporary: finds out how an ordinary Edge window has to be opened and closed for its sign-in to survive.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openPlain } from '../../app/lib/plain.mjs';
import { findBrowser, openWindow } from '../../app/lib/cafe24.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const seen = [];
const server = http.createServer((q, r) => {
  seen.push(`${q.url} [${q.headers.cookie ?? ''}]`);
  r.setHeader('Content-Type', 'text/html');
  if (q.url === '/login') return r.end("<script>document.cookie='js=1;path=/'; location='/admin';</script>");
  if (q.url === '/admin') r.setHeader('Set-Cookie', ['sess=1; Path=/', 'keep=1; Path=/; Max-Age=86400']);
  r.end(`<title>${q.url}</title><p>${q.headers.cookie ?? ''}</p>`);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const ps = (script, env) => execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { env: { ...process.env, ...env }, encoding: 'utf8' }).trim();
const MAIN = 'Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:P) -and -not $_.CommandLine.Contains(\'--type=\') }';

async function run(name, { args = [], close = 'window', wait = 1000, headless = true } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'diag-'));
  seen.length = 0;
  console.log(`== ${name}`);
  const w = openPlain({ exe: findBrowser(), profile, url: `${origin}/login`, args });
  for (let i = 0; i < 200 && !seen.some((s) => s.startsWith('/admin')); i++) await sleep(100);
  await sleep(wait);
  console.log('  command', ps(`${MAIN} | ForEach-Object { $_.CommandLine }`, { P: profile }).replaceAll(profile, '<profile>').replaceAll('\r\n', ' || '));
  if (close === 'window') console.log('  close', ps(`Get-Process -Id @(${MAIN} | ForEach-Object { $_.ProcessId }) | ForEach-Object { $_.CloseMainWindow() }`, { P: profile }));
  else ps(`${MAIN} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`, { P: profile });
  for (let i = 0; i < 100 && w.state() !== 'none'; i++) await sleep(100);
  console.log('  state', w.state());
  await w.end();
  await sleep(1500);
  try {
    const copy = path.join(profile, 'copy.db');
    fs.copyFileSync(path.join(profile, 'Default', 'Network', 'Cookies'), copy);
    const db = new DatabaseSync(copy);
    console.log('  in file', JSON.stringify(db.prepare('select name, is_persistent, length(encrypted_value) n, substr(hex(encrypted_value),1,6) v from cookies').all()));
    db.close();
  } catch (e) { console.log('  in file?', e.message); }
  const b = await openWindow({ exe: findBrowser(), profile, headless });
  await sleep(2500);
  console.log('  tabs', b.urls().map((u) => u.replace(origin, '')).join(' '));
  seen.length = 0;
  const page = await b.page();
  await page.goto(`${origin}/see`);
  console.log('  sent', seen.join(' '));
  await b.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
for (const [name, o] of [
  ['window closed 1 s after', {}],
  ['window closed 40 s after', { wait: 40000 }],
  ['killed 40 s after', { wait: 40000, close: 'kill' }],
  ['no relaunch', { args: ['--do-not-de-elevate', '--edge-skip-compat-layer-relaunch'] }],
  ['window closed, read in a window', { headless: false }],
]) { try { await run(name, o); } catch (e) { console.log('  failed', e.message.split('\n')[0]); } }
process.exit(0);
