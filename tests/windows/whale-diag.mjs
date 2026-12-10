// Temporary: what stays open after Whale's window is closed?
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { openPlain } from '../../app/lib/plain.mjs';
import { openWindow } from '../../app/lib/cafe24.mjs';
import { browserAt, runnable } from '../../app/lib/browser.mjs';
const exe = runnable(browserAt(process.argv[2]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WINDOWS = `
Add-Type @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class W { delegate bool F(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l); [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p); [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
public static List<string> All(uint pid) { var r = new List<string>(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid) { var t = new StringBuilder(200); var c = new StringBuilder(200); GetWindowText(h, t, 200); GetClassName(h, c, 200); if (IsWindowVisible(h)) r.Add(h + " owner " + GetWindow(h, 4) + " [" + c + "] " + t); } return true; }, IntPtr.Zero); return r; } }
'@
Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'whale' -and $_.CommandLine -and $_.CommandLine.Contains($env:P) -and -not $_.CommandLine.Contains('--type=') } | ForEach-Object { $q = Get-Process -Id $_.ProcessId; "pid $($_.ProcessId) main $($q.MainWindowHandle) '$($q.MainWindowTitle)'"; [W]::All($_.ProcessId) | ForEach-Object { "    $_" } }`;
const ps = (script, env) => { try { return execFileSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from('[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false\n' + script, 'utf16le').toString('base64')], { env: { ...process.env, ...env }, encoding: 'utf8' }).trim(); } catch (e) { return `?? ${e.message.slice(0, 300)}`; } };
const CLOSE = `$ids = Get-CimInstance Win32_Process -Filter "Name='whale.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:P) -and -not $_.CommandLine.Contains('--type=') } | ForEach-Object { $_.ProcessId }; Get-Process -Id $ids | ForEach-Object { "$($_.Id) $($_.CloseMainWindow())" }`;
const server = http.createServer((q, r) => { r.setHeader('Content-Type', 'text/html'); r.end('<title>login page</title><p>hi'); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
for (const keep of [false, true]) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-'));
  console.log(`== keep ${keep}`);
  if (keep) { const w = await openWindow({ exe, profile, headless: true }); console.log('  setting', await w.keepSignIn()); await w.close(); await sleep(1500); }
  const p = openPlain({ exe, profile, url: `http://127.0.0.1:${server.address().port}/login` });
  await sleep(9000);
  console.log('  opened', p.state(), '\n' + ps(WINDOWS, { P: profile }));
  for (let i = 0; i < 4; i++) {
    console.log('  close', ps(CLOSE, { P: profile }));
    for (let k = 0; k < 3; k++) { await sleep(3000); console.log('  then', p.state()); }
    const now = ps(WINDOWS, { P: profile });
    console.log(now);
    if (!now) break;
  }
  await p.end();
  console.log('  ended', p.state(), ps(WINDOWS, { P: profile }));
}
process.exit(0);
