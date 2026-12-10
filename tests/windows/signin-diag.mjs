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

async function run(name, { args = [], close = 'window', wait = 1000, headless = true, pref = null } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'diag-'));
  seen.length = 0;
  console.log(`== ${name}`);
  if (pref === 'page') {
    const { chromium } = await import('../../app/node_modules/playwright-core/index.mjs');
    const ctx = await chromium.launchPersistentContext(profile, { executablePath: findBrowser(), headless: true, viewport: null, chromiumSandbox: true, ignoreDefaultArgs: ['--enable-automation'] });
    const p = await ctx.newPage();
    for (const url of ['edge://settings/', 'chrome://settings/']) {
      try {
        await p.goto(url);
        console.log('  pref', p.url(), await p.evaluate(() => new Promise((r) => { const a = globalThis.chrome?.settingsPrivate; if (!a) return r('no settingsPrivate'); a.getPref('session.restore_on_startup', (v) => { const before = JSON.stringify(v); a.setPref('session.restore_on_startup', 1, '', (ok) => a.getPref('session.restore_on_startup', (w) => r(`${before} -> ${ok} ${JSON.stringify(w)}`))); }); setTimeout(() => r('no answer'), 5000); })));
      } catch (e) { console.log('  pref failed', url, e.message.split('\n')[0]); }
    }
    await ctx.close();
  }
  if (pref === 'file') { fs.mkdirSync(path.join(profile, 'Default'), { recursive: true }); fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ session: { restore_on_startup: 1 } })); }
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
  ['setting by page, window closed', { pref: 'page' }],
  ['setting by file, window closed', { pref: 'file' }],
  ['killed 5 s after', { wait: 5000, close: 'kill' }],
]) { try { await run(name, o); } catch (e) { console.log('  failed', e.message.split('\n')[0]); } }
process.exit(0);
