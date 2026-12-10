// 이 PC에 깔린 Claude Code를 찾고, 주인의 구독으로 연결돼 있는지 본다. 로그인 열쇠는 읽지도 저장하지도 않는다.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const isFile = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;

export function findClaude(env = process.env) {
  if (env.SHOPKIT_CLAUDE) return isFile(env.SHOPKIT_CLAUDE) ? env.SHOPKIT_CLAUDE : null;
  const win = process.platform === 'win32';
  const exe = win ? 'claude.exe' : 'claude';
  const spots = [path.join(os.homedir(), '.local', 'bin', exe)];
  for (const dir of (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean)) {
    spots.push(path.join(dir, exe));
    // npm으로 깐 것은 claude.cmd라 바로 켤 수 없다. 그 옆의 진짜 파일을 쓴다
    if (win) spots.push(path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'));
  }
  return spots.find(isFile) ?? null;
}

/* [실행할 것, 인자]. 시험용 가짜는 .mjs라 Node로 켠다 */
const command = (claude, args) => (/\.[cm]?js$/.test(claude) ? [process.execPath, [claude, ...args]] : [claude, args]);

/* 'in' 연결됨, 'out' 안 됨, 'missing' Claude Code 없음, 'unknown' 알아보지 못함 */
export function authStatus(claude, { timeout = 30000 } = {}) {
  if (!claude) return Promise.resolve('missing');
  return new Promise((ok) => {
    let out = '', done = false;
    const end = (v) => { if (!done) { done = true; clearTimeout(timer); ok(v); } };
    const [cmd, args] = command(claude, ['auth', 'status', '--json']);
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    const timer = setTimeout(() => { p.kill(); end('unknown'); }, timeout);
    p.stdout.on('data', (c) => { if (out.length < 65536) out += c; });
    p.on('error', (e) => end(e.code === 'ENOENT' || e.code === 'EACCES' ? 'missing' : 'unknown'));
    p.on('close', () => {
      let s = null;
      try { s = JSON.parse(out); } catch { return end('unknown'); }
      // 구독이 아니라 개발자용 열쇠로 들어가 있으면 쓸 때마다 돈이 나가므로 연결된 것으로 치지 않는다
      const bySubscription = !s.authMethod || s.authMethod === 'claude.ai' || Boolean(s.subscriptionType);
      end(s.loggedIn === true && bySubscription ? 'in' : 'out');
    });
  });
}

export class ClaudeLink {
  /* state: checking | in | out | missing | unknown | signing */
  constructor({ find = findClaude, onChange = () => {}, loginTimeout = 10 * 60 * 1000, pollMs = 4000 } = {}) {
    Object.assign(this, { find, onChange, loginTimeout, pollMs, state: 'checking', child: null });
  }
  set(state) { if (this.state !== state) { this.state = state; this.onChange(); } }
  async check() {
    if (this.state === 'signing') return this.state;
    const s = await authStatus(this.find());
    if (this.state !== 'signing') this.set(s);
    return this.state;
  }
  /* 뒤에서 로그인을 시작한다. 브라우저에 로그인 화면이 뜨고, 끝나면 상태가 바뀐다 */
  login() {
    if (this.child) return;
    const claude = this.find();
    if (!claude) { this.set('missing'); return; }
    const [cmd, args] = command(claude, ['auth', 'login', '--claudeai']);
    // 출력에는 로그인 주소가 들어 있다. 남기지 않고 버린다
    const p = spawn(cmd, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    this.child = p;
    this.set('signing');
    const limit = setTimeout(() => this.cancelLogin(), this.loginTimeout);
    // 로그인은 됐는데 프로그램이 안 끝나는 때가 있어 사이사이 물어본다
    let asking = false;
    const poll = setInterval(async () => {
      if (asking) return;
      asking = true;
      if ((await authStatus(claude)) === 'in') finish();
      asking = false;
    }, this.pollMs);
    let over = false;
    const finish = async () => {
      if (over) return;
      over = true;
      clearTimeout(limit); clearInterval(poll);
      this.child = null;
      p.kill();
      this.state = 'checking';
      await this.check();
      this.onChange();
    };
    p.on('error', finish);
    p.on('close', finish);
  }
  cancelLogin() { this.child?.kill(); }
}
