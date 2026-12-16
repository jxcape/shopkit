// Stands in for GitHub in e2e.ps1's update test: /latest answers like api.github.com/repos/<repo>/releases/latest,
// /zip serves the package. node fake-release.mjs <config.json> <port file>
// The config is read on every request: { version, zip (a package on disk), mode: ok | badhash (the digest is wrong) | cut (the download stops) }
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';

const [config, portFile] = process.argv.slice(2);
const read = () => JSON.parse(fs.readFileSync(config, 'utf8').replace(/^﻿/, ''));

const server = http.createServer((req, res) => {
  const c = read();
  console.log(new Date().toISOString(), req.method, req.url, c.mode, c.version);
  if (req.url === '/latest') {
    const digest = c.mode === 'badhash' ? '0'.repeat(64) : crypto.createHash('sha256').update(fs.readFileSync(c.zip)).digest('hex');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ tag_name: `v${c.version}`, name: `v${c.version}`, draft: false, prerelease: false, body: 'e2e: a test release',
      assets: [{ name: 'shopkit-win-x64.zip', digest: `sha256:${digest}` }] }));
    return;
  }
  if (req.url === '/zip') {
    const body = fs.readFileSync(c.zip);
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': body.length });
    if (c.mode === 'cut') { res.write(body.subarray(0, Math.floor(body.length / 3))); setTimeout(() => res.destroy(), 300); return; }
    res.end(body);
    return;
  }
  res.writeHead(404);
  res.end();
});
server.listen(0, '127.0.0.1', () => fs.writeFileSync(portFile, String(server.address().port)));
