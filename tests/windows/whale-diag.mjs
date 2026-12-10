// Temporary: how does Whale have to be started for the app to talk to it?
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [exe, app] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
console.log(`user ${os.userInfo().username}, ${exe}`);
async function raw(name, args, pipe = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w-'));
  const t0 = Date.now();
  const p = spawn(exe, [`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', ...args, 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe', ...(pipe ? ['pipe', 'pipe'] : [])] });
  let err = '', said = '', gone = null;
  p.stderr.on('data', (c) => { err += c; });
  p.on('exit', (code, sig) => { gone = `exit ${code} ${sig ?? ''} after ${Date.now() - t0} ms`; });
  if (pipe) {
    p.stdio[4].on('data', (c) => { said += c; }); p.stdio[3].on('error', () => {}); p.stdio[4].on('error', () => {});
    await sleep(1500);
    try { p.stdio[3].write(JSON.stringify({ id: 1, method: 'Browser.getVersion' }) + '\0'); } catch (e) { err += e.message; }
  }
  await sleep(5000);
  console.log(`== ${name}: ${gone ?? 'running'} | pipe: ${said.slice(0, 160)} | port file: ${fs.existsSync(path.join(dir, 'DevToolsActivePort'))} | folder: ${fs.readdirSync(dir).length} files | stderr: ${err.replace(/\s+/g, ' ').slice(0, 300)}`);
  p.kill();
  await sleep(1000);
}
await raw('plain window', [], false);
await raw('pipe, window', ['--remote-debugging-pipe']);
await raw('pipe, headless', ['--remote-debugging-pipe', '--headless']);
await raw('pipe, headless=new', ['--remote-debugging-pipe', '--headless=new']);
await raw('pipe, window, no de-elevate', ['--remote-debugging-pipe', '--do-not-de-elevate', '--edge-skip-compat-layer-relaunch']);
await raw('port, window', ['--remote-debugging-port=0'], false);
const { openWindow } = await import(pathToFileURL(path.join(app, 'lib', 'cafe24.mjs')));
for (const headless of [true, false]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w-'));
  try {
    const w = await openWindow({ exe, profile: dir, headless });
    const p = await w.page();
    console.log(`== app, headless ${headless}: ${await p.evaluate(() => navigator.userAgent)} webdriver ${await p.evaluate(() => navigator.webdriver)} keep ${await w.keepSignIn()}`);
    await w.close();
  } catch (e) { console.log(`== app, headless ${headless}: ${e.message.replace(/\s+/g, ' ').slice(0, 1500)}`); }
}
process.exit(0);
