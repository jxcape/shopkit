// Temporary: how does Whale have to be started for the app to talk to it?
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const [exe, app] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
console.log(`user ${os.userInfo().username}, ${exe}`);
const ps = (script, env = {}) => { try { return execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { env: { ...process.env, ...env }, encoding: 'utf8' }).trim(); } catch (e) { return `?? ${e.message.slice(0, 200)}`; } };
console.log(ps(`Get-ChildItem (Split-Path $env:W) -Recurse -Filter *.exe | ForEach-Object { "$($_.FullName) $($_.Length)" }`, { W: exe }));
async function raw(name, args, { from = exe, pipe = false, env = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w-'));
  const t0 = Date.now();
  let p;
  try { p = spawn(from, [`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', ...args, 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe', ...(pipe ? ['pipe', 'pipe'] : [])], env: { ...process.env, ...env } }); } catch (e) { return console.log(`== ${name}: ${e.message}`); }
  let err = '', said = '', gone = 'running';
  p.on('error', (e) => { gone = e.message; });
  p.stderr.on('data', (c) => { err += c; });
  p.on('exit', (code) => { gone = `exit ${code} after ${Date.now() - t0} ms`; });
  if (pipe) {
    p.stdio[4].on('data', (c) => { said += c; }); p.stdio[3].on('error', () => {}); p.stdio[4].on('error', () => {});
    await sleep(2000);
    try { p.stdio[3].write(JSON.stringify({ id: 1, method: 'Browser.getVersion' }) + '\0'); } catch (e) { err += e.message; }
  }
  await sleep(4000);
  console.log(`== ${name}: ${gone} | pid ${p.pid} | pipe: ${said.slice(0, 120)} | stderr: ${err.replace(/\s+/g, ' ').slice(0, 200)}`);
  console.log(ps(`Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'whale' -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { "   $($_.ProcessId) from $($_.ParentProcessId) $($_.ExecutablePath) | $($_.CommandLine)" }`).replaceAll(dir, '<dir>'));
  ps(`Get-Process whale* | Stop-Process -Force`);
  await sleep(1500);
}
await raw('plain', []);
await raw('pipe', ['--remote-debugging-pipe'], { pipe: true });
await raw('port', ['--remote-debugging-port=0']);
const real = ps(`Get-ChildItem (Split-Path $env:W) -Recurse -Filter whale*.exe | Where-Object { $_.FullName -ne $env:W } | ForEach-Object { $_.FullName }`, { W: exe }).split(/\r?\n/).filter(Boolean);
for (const from of real) await raw(`from ${from}`, ['--remote-debugging-pipe'], { pipe: true, from });
// the strings Whale's own launcher knows
console.log(ps(`$t = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($env:W)); [regex]::Matches($t, '[a-z][a-z0-9-]{4,40}') | ForEach-Object { $_.Value } | Where-Object { $_ -match 'relaunch|launch|elevat|pipe|wait|single|prefetch' } | Sort-Object -Unique | Select-Object -First 60`, { W: exe }).replace(/\r?\n/g, ' '));
console.log(ps(`$t = [Text.Encoding]::Unicode.GetString([IO.File]::ReadAllBytes($env:W)); [regex]::Matches($t, '[A-Za-z][A-Za-z0-9_-]{4,60}') | ForEach-Object { $_.Value } | Where-Object { $_ -match 'relaunch|launch|elevat|pipe|wait|single|compat|inherit' } | Sort-Object -Unique | Select-Object -First 60`, { W: exe }).replace(/\r?\n/g, ' '));
process.exit(0);
