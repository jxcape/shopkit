// 시험용 가짜 설치. 대시보드(lib/update.mjs)가 SHOPKIT_INSTALLER로 띄운다. windows/install.ps1의 바꾸기 모드와 같은 차례로
// 낱말(data/update-step.txt)을 남긴다: get → (받아서 SHA-256과 판 번호를 본다) → ready → (대시보드가 꺼지기를 기다린다) → swap → new <판> | fail <까닭>.
// 받는 곳은 SHOPKIT_ZIP(가짜 릴리스 서버). 받은 것은 JSON { version, marker } 한 덩어리다.
// 바꾸기는 app/package.json의 판 번호와 app/ci-marker.txt를 새것으로 쓰는 것으로 흉내 낸다. data와 매장 폴더는 건드리지 않는다.
// FAKE_INSTALL_MODE: inUse면 바꾸다 실패한 것처럼 쓰던 판을 다시 켠다
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = process.env.SHOPKIT_HOME, data = path.join(root, 'data');
const want = process.env.SHOPKIT_UPDATE, sha = process.env.SHOPKIT_SHA256, pid = Number(process.env.SHOPKIT_UPDATE_PID);
const env = { ...process.env };
for (const k of ['SHOPKIT_UPDATE', 'SHOPKIT_SHA256', 'SHOPKIT_UPDATE_PID']) delete env[k];
const step = (word) => { fs.writeFileSync(path.join(data, 'update-step.txt'), word); console.log('step', word); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (id) => { try { process.kill(id, 0); return true; } catch { return false; } };
const pkgFile = path.join(root, 'app', 'package.json');
const start = () => spawn(process.execPath, [path.join(root, 'app', 'server.mjs'), '--open'], { cwd: root, env, detached: true, stdio: 'ignore' }).unref();
let stopped = false;
const fail = (why) => { step(`fail ${why}`); if (stopped) start(); process.exit(1); };

step('get');
let body;
try {
  const r = await fetch(process.env.SHOPKIT_ZIP);
  if (r.status === 404) fail('noFile');
  body = Buffer.from(await r.arrayBuffer());
} catch { fail('noNet'); }
if (crypto.createHash('sha256').update(body).digest('hex') !== sha) fail('noHash');
let pkg;
try { pkg = JSON.parse(body); } catch { fail('noZip'); }
const have = JSON.parse(fs.readFileSync(pkgFile, 'utf8')).version;
const num = (v) => v.split('.').map(Number);
const gt = (a, b) => { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
if (pkg.version !== want || !gt(pkg.version, have)) fail('noVersion');

step('ready');
for (let i = 0; alive(pid); i++) { if (i > 1200) fail('busy'); await sleep(50); }
stopped = true;
step('swap');
await sleep(300);
if (process.env.FAKE_INSTALL_MODE === 'inUse') fail('inUse');
fs.writeFileSync(pkgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(pkgFile, 'utf8')), version: pkg.version }, null, 2));
fs.writeFileSync(path.join(root, 'app', 'ci-marker.txt'), pkg.marker ?? '');
step(`new ${pkg.version}`);
start();
console.log('started', pkg.version);
