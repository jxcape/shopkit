// 자리(폴더)와 환경. 다른 파일은 여기서만 경로를 얻는다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const VERSION = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')).version;

/* Claude 앱 안에서 설치하면 그 앱의 열쇠와 설정이 환경으로 따라온다.
   그대로 두면 주인의 구독이 아니라 그 열쇠로 돌거나 다른 자리의 로그인을 보게 되므로 켤 때 모두 지운다. */
const KEEP = new Set(['CLAUDE_CODE_GIT_BASH_PATH']);
export function scrubEnv(env = process.env) {
  for (const k of Object.keys(env)) {
    if (/^(ANTHROPIC|CLAUDE)/i.test(k) && !KEEP.has(k.toUpperCase())) delete env[k];
  }
  return env;
}

export function paths(env = process.env) {
  const home = os.homedir();
  const base = process.platform === 'win32'
    ? (env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'))
    : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : path.join(home, '.local', 'share');
  const root = path.resolve(env.SHOPKIT_HOME || path.join(base, 'shopkit'));
  const data = path.join(root, 'data');
  return {
    root,
    data,
    serverFile: path.join(data, 'server.json'),
    linkFile: path.join(data, 'cafe24.json'),
    browserDir: path.join(data, 'browser'),
    shop: path.resolve(env.SHOP_DIR || path.join(home, '매장')),
  };
}

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

/* 쓰다가 꺼져도 반쪽 파일이 남지 않게 옆에 쓰고 이름을 바꾼다 */
export function writeFileSafe(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text, mode ? { mode } : undefined);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* 없으면 그만 */ }
    throw e;
  }
}

const pad = (n) => String(n).padStart(2, '0');
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localHm = (d = new Date()) => pad(d.getHours()) + pad(d.getMinutes());
export const localHms = (d = new Date()) => localHm(d) + pad(d.getSeconds());
