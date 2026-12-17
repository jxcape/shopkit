// 미리 보기: 대시보드를 지어낸 자료로 이 PC에서 띄운다. app 폴더에서 npm run preview → http://127.0.0.1:47820/
// 진짜 대시보드(47811)와 다른 자리를 쓰고, 자료와 상태는 임시 폴더에만 둔다(끄면 지운다). 진짜 매장 폴더와 data는 읽지도 쓰지도 않는다.
// Claude Code는 가짜(claude.mjs), 카페24도 가짜(hook.mjs)라 아무 데도 부르지 않는다. 처음 준비는 끝난 것으로 둔다.
// 서버 쪽 파일(lib, server.mjs, preview의 .mjs)을 고치면 서버를 다시 켜고, 열린 화면은 스스로 새로 고친다. 화면 파일(web)은 새로 고침만 하면 보인다.
// 켤 때 --open을 붙이면 기본 브라우저로 연다.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { paths, writeFileSafe } from '../lib/env.mjs';
import { answerFor, keepLine, sessionFile } from './claude.mjs';
import { MALL, MARK, writeScene } from './data.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.dirname(HERE);
export const PORT = Number(process.env.SHOPKIT_PREVIEW_PORT || 47820);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 임시 폴더(root)에 미리 보기의 자리를 만든다: 프로그램 자리(home), 집 폴더(user), 매장 폴더. 처음 준비는 끝났고 카페24는 이어진 것으로 둔다.
   대화 칸에는 정해 둔 물음과 답을 turns 마디 넣어 둔다(처음은 두 마디. 시험은 긴 대화를 만든다).
   설치할 때 Claude 앱에서 나눈 대화도 하나 심는다(매장 폴더가 아닌 '설치' 폴더의 세션. 대시보드가 연 것이 아니라 장부에는 넣지 않는다) */
export function prepare(root, scene = 'weeks', { turns = 2 } = {}) {
  const home = path.join(root, 'home'), user = path.join(root, 'user'), shop = path.join(root, '매장'), data = path.join(home, 'data'), install = path.join(root, '설치');
  for (const d of [data, user, shop, install]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(root, MARK), '미리 보기의 임시 폴더\n');
  const real = paths({ ...process.env, SHOPKIT_HOME: '', SHOP_DIR: '' });
  for (const [mine, theirs] of [[home, real.root], [shop, real.shop]]) if (path.resolve(mine) === path.resolve(theirs)) throw new Error('진짜 자리와 겹쳐요');
  writeFileSafe(path.join(data, 'onboard.json'), JSON.stringify({ done: true, at: Date.now() }));
  writeFileSafe(path.join(data, 'cafe24.json'), JSON.stringify({ mall: MALL }));
  writeFileSafe(path.join(data, 'preview.json'), JSON.stringify({ scene }));
  writeScene(shop, scene);
  const cwd = fs.realpathSync.native(shop), sid = crypto.randomUUID(), file = sessionFile(user, cwd, sid);
  let parent = null;
  const asks = ['이번 주 뭐 팔렸어?', '리오더 볼 거 있어?', '원가 모르는 상품 있어?', '재고 시트 열어 줘'];
  for (const q of Array.from({ length: turns }, (_, i) => asks[i % asks.length])) {
    parent = keepLine(file, sid, cwd, 'user', { role: 'user', content: q }, parent);
    parent = keepLine(file, sid, cwd, 'assistant', { id: crypto.randomUUID(), role: 'assistant', model: 'preview', content: [{ type: 'text', text: answerFor(q) }] }, parent);
  }
  writeFileSafe(path.join(data, 'chat-sessions.json'), JSON.stringify({ since: Date.now(), ids: [sid] }));
  // 설치할 때 Claude 앱에서 나눈 대화. 설치 링크가 Code를 연 폴더의 세션이라 매장 폴더 밖에 있고, 대시보드가 연 것이 아니라 장부(ids)에는 넣지 않는다
  const iCwd = fs.realpathSync.native(install), iSid = crypto.randomUUID(), iFile = sessionFile(user, iCwd, iSid);
  let iParent = null;
  for (const [who, text] of [
    ['user', '매장 대시보드를 이 PC에 설치해줘. PowerShell 명령은 irm https://raw.githubusercontent.com/jxcape/shopkit/main/install.ps1 | iex 이야.'],
    ['assistant', '설치 스크립트를 먼저 읽어 봤어요. 이상이 없어서 바로 실행할게요.'],
    ['user', '참고로 리오더는 보통 3주 걸려.'],
    ['assistant', '대시보드가 열렸어요. 이제부터는 대시보드에서 차례로 안내해 드릴게요.'],
  ]) iParent = keepLine(iFile, iSid, iCwd, who, who === 'user' ? { role: 'user', content: text } : { id: crypto.randomUUID(), role: 'assistant', model: 'preview', content: [{ type: 'text', text }] }, iParent);
  return { home, user, shop, data };
}

/* 서버에 줄 환경. 진짜 Claude의 열쇠와 설정은 넘기지 않는다 */
export function previewEnv(root, port = PORT) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC|CLAUDE)/i.test(k)));
  return {
    ...env, HOME: path.join(root, 'user'), USERPROFILE: path.join(root, 'user'),
    SHOPKIT_HOME: path.join(root, 'home'), SHOP_DIR: path.join(root, '매장'), SHOPKIT_PORT: String(port),
    SHOPKIT_PREVIEW: '1', SHOPKIT_PREVIEW_ROOT: root, SHOPKIT_CLAUDE: path.join(HERE, 'claude.mjs'), SHOPKIT_NO_BROWSER: '1',
    SHOPKIT_INSTALL_DIR: path.join(root, '설치'), // 설치할 때 Claude 앱에서 나눈 대화가 있는 폴더(진짜 윈도우에서는 공용 폴더)
    SHOPKIT_IDLE_MS: String(10 * 365 * 86400000), // 화면을 닫아도 꺼지지 않는다. 끄는 것은 Ctrl+C
  };
}

async function health(port) {
  try { const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) }); return await r.json(); } catch { return null; }
}

async function main() {
  const url = `http://127.0.0.1:${PORT}/`;
  const was = await health(PORT);
  if (was?.preview) { console.log(`미리 보기가 이미 켜져 있어요: ${url}`); return; }
  if (was) { console.error(`${PORT} 자리를 다른 대시보드가 쓰고 있어요. SHOPKIT_PREVIEW_PORT로 다른 자리를 주세요.`); process.exitCode = 1; return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-preview-'));
  prepare(root);
  const env = previewEnv(root);
  let child = null, stopping = false;
  const start = async () => {
    child = spawn(process.execPath, [path.join(APP, 'server.mjs')], { env, stdio: 'inherit' });
    const me = child;
    for (let i = 0; i < 100; i++) {
      await sleep(100);
      if (me.exitCode !== null) break;
      let s = null;
      try { s = JSON.parse(fs.readFileSync(path.join(root, 'home/data/server.json'), 'utf8')); } catch { /* 아직 */ }
      if (s?.pid === me.pid) {
        if (s.port !== PORT) { me.kill(); throw new Error(`${PORT} 자리를 누가 쓰고 있어요`); }
        return;
      }
    }
    throw new Error('미리 보기 서버가 켜지지 않았어요');
  };
  const stop = async () => { const c = child; if (!c || c.exitCode !== null) return; const gone = new Promise((r) => c.once('exit', r)); c.kill('SIGTERM'); await Promise.race([gone, sleep(8000)]); if (c.exitCode === null) c.kill('SIGKILL'); };
  const end = async () => { if (stopping) return; stopping = true; await stop(); fs.rmSync(root, { recursive: true, force: true }); process.exit(0); };
  process.on('SIGINT', end);
  process.on('SIGTERM', end);
  await start();
  console.log(`\n미리 보기: ${url}\n자료는 임시 폴더에만 있어요(끄면 지워요). 끄려면 Ctrl+C\n`);
  if (process.argv.includes('--open')) spawn(process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open', [url], { stdio: 'ignore', detached: true }).unref();

  // 서버 쪽 파일이 바뀌면 다시 켠다
  let timer = null, busy = false;
  const again = () => { clearTimeout(timer); timer = setTimeout(async () => {
    if (busy || stopping) return again();
    busy = true;
    try { console.log('서버 쪽 파일이 바뀌어 다시 켜요'); await stop(); await start(); } catch (e) { console.error(e.message); } finally { busy = false; }
  }, 300); };
  const watch = (p, opts, pick) => { try { fs.watch(p, opts, (_, name) => { if (pick(String(name ?? ''))) again(); }); } catch { /* 못 보면 손으로 다시 켠다 */ } };
  watch(path.join(APP, 'lib'), { recursive: true }, (n) => n.endsWith('.mjs'));
  watch(HERE, {}, (n) => n.endsWith('.mjs'));
  watch(APP, {}, (n) => n === 'server.mjs');
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
