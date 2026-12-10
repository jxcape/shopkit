// Opens Edge the way the app does, on a folder of its own with a debugging port, and talks to it.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const folder = process.argv[2];
const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
  .filter(Boolean)
  .map((dir) => join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  .find(existsSync);
if (!edge) throw new Error('Edge is not on this PC');

const browser = spawn(edge, ['--remote-debugging-port=0', `--user-data-dir=${folder}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
browser.on('exit', (code) => console.log(`        edge process ended: ${code}`));

let address;
for (let i = 0; i < 60 && !address; i++) {
  await sleep(500);
  try {
    const [port, path] = readFileSync(join(folder, 'DevToolsActivePort'), 'utf8').split('\n');
    address = `ws://127.0.0.1:${port}${path}`;
  } catch {}
}
if (!address) throw new Error('Edge did not open a debugging port');

const socket = new WebSocket(address);
const answer = await new Promise((resolve, reject) => {
  socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Browser.getVersion' }));
  socket.onmessage = (message) => resolve(JSON.parse(message.data).result);
  socket.onerror = () => reject(new Error('cannot connect to Edge'));
});
console.log(`        ${answer.product}`);
socket.send(JSON.stringify({ id: 2, method: 'Browser.close' }));
await sleep(2000);
process.exit(0);
