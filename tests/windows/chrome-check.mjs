// Claude in Chrome on a PC with no Claude sign-in and no extension: what the dashboard can learn, and that it falls back.
// The extension itself, and a signed-in Claude, are only on the owner's PC (docs/test.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { SITE } from '../../app/lib/cafe24.mjs';
import { ChromeLink, openSession } from '../../app/lib/chrome.mjs';

const claude = process.argv[2];
// Every request for the model comes here, so a count of 0 shows the browser work asks the model nothing.
let modelCalls = 0;
const api = http.createServer((req, res) => {
  if (req.url.includes('/messages')) modelCalls++;
  res.writeHead(401, { 'content-type': 'application/json' });
  res.end('{"type":"error","error":{"type":"authentication_error","message":"none"}}');
});
await new Promise((r) => api.listen(0, '127.0.0.1', r));
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${api.address().port}`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-chrome-'));
const s = openSession({ claude, cwd: dir });
const dialog = await s.dialog();
s.close();
console.log('get_chrome_dialog:', JSON.stringify(dialog));
for (const k of ['allowed', 'subscriber', 'installed', 'connected']) assert.equal(typeof dialog[k], 'boolean', `${k} is told`);
assert.equal(dialog.subscriber, false, 'no sign-in here');
assert.equal(dialog.installed, false, 'no extension here');

const link = new ChromeLink({ dir, site: SITE, find: () => claude });
assert.equal(await link.check(), 'off', 'not usable before Claude is connected');
assert.equal(await link.fetchStock('testmall'), null, 'the dashboard takes the other way');
link.state = 'ready'; // as if it had been linked before
assert.equal(await link.fetchStock('testmall'), null, 'and when the link is gone');
assert.equal(link.state, 'installed');
assert.equal(modelCalls, 0, 'the model was asked nothing');
api.close();
console.log('all passed');
