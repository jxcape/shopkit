// Stands in for app/ in the Windows tests until it exists. Keeps only the promises in docs/local-app.md.
import { createServer } from 'node:http';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

const home = process.env.SHOPKIT_HOME ?? join(process.env.LOCALAPPDATA, 'shopkit');
const data = join(home, 'data');
const stateFile = join(data, 'server.json');
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
mkdirSync(data, { recursive: true });

// A real browser would stay open on the test machine, so opening only leaves a line.
function open() {
  if (process.argv.includes('--open')) appendFileSync(join(data, 'opened.txt'), `${process.pid}\n`);
}

async function alreadyRunning() {
  try {
    const { port } = JSON.parse(readFileSync(stateFile, 'utf8'));
    return (await (await fetch(`http://127.0.0.1:${port}/api/health`)).json()).ok === true;
  } catch {
    return false;
  }
}

if (await alreadyRunning()) {
  open();
} else {
  const server = createServer((req, res) => {
    const health = req.url === '/api/health';
    res.writeHead(health ? 200 : 403, { 'content-type': 'application/json' });
    res.end(JSON.stringify(health ? { ok: true, version } : { ok: false }));
  });
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    writeFileSync(stateFile, JSON.stringify({ port, token: randomBytes(16).toString('hex'), pid: process.pid, version }));
    console.log(`http://127.0.0.1:${port}/`);
    open();
  });
}
