// 카페24 창을 띄울 브라우저를 고른다. 이 PC의 기본 브라우저가 크롬 계열이면 그것, 아니면 크롬, 그다음 엣지.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/* 우리가 다룰 줄 아는 브라우저. folder는 카페24 로그인을 두는 우리 전용 자리(data 안)로, 평소 쓰는 프로필이 아니다.
   한 브라우저가 만든 자리를 다른 브라우저가 열면 깨지므로 따로 둔다. 엣지의 것은 엣지만 쓰던 때의 이름 그대로다 */
const KNOWN = {
  chrome: { label: '크롬', folder: 'browser-chrome', names: ['chrome.exe', 'google chrome', 'google chrome for testing', 'google-chrome'] },
  edge: { label: '엣지', folder: 'browser', names: ['msedge.exe', 'microsoft edge'] },
  whale: { label: '웨일', folder: 'browser-whale', names: ['whale.exe', 'naver whale'] },
  brave: { label: '브레이브', folder: 'browser-brave', names: ['brave.exe', 'brave browser'] },
};

/* 실행 파일이 무슨 브라우저인지. { kind, label, folder, exe }, 모르는 것이면 null */
export function browserAt(exe) {
  if (typeof exe !== 'string') return null;
  const name = exe.split(/[\\/]/).at(-1).toLowerCase();
  const hit = Object.entries(KNOWN).find(([, b]) => b.names.includes(name));
  return hit ? { kind: hit[0], label: hit[1].label, folder: hit[1].folder, exe } : null;
}

/* 실제로 켤 파일. 웨일의 whale.exe는 옆의 판 번호 폴더에 든 진짜 whale.exe를 켜 주고 바로 꺼진다. 그러면 앱과의 통로가 끊기므로 진짜를 바로 켠다 */
export function runnable({ kind, exe }) {
  if (kind !== 'whale') return exe;
  const dir = path.dirname(exe), name = path.basename(exe);
  let versions = [];
  try { versions = fs.readdirSync(dir).filter((n) => /^\d+(\.\d+)+$/.test(n)); } catch { /* 폴더를 못 보면 그대로 켠다 */ }
  const newest = versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((v) => path.join(dir, v, name)).find(isFile);
  return newest ?? exe;
}

export const POWERSHELL = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/* 레지스트리에 묻는다. ids: https를 여는 프로그램의 이름. 최근 윈도우 11은 UserChoiceLatest에 적고 UserChoice를 무시하기도 하므로 앞에 둔다.
   commands: 그 이름의 실행 명령, paths: 크롬과 엣지가 깔린 자리 */
const ASK = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
function Value($key, $name) { [Microsoft.Win32.Registry]::GetValue($key, $name, $null) }
$https = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https'
$ids = @(@((Value "$https\\UserChoiceLatest\\ProgId" 'ProgId'), (Value "$https\\UserChoice" 'ProgId')) | Where-Object { $_ })
$commands = @{}
$ids | ForEach-Object { $commands[$_] = Value "HKEY_CLASSES_ROOT\\$_\\shell\\open\\command" '' }
$paths = @{}
foreach ($exe in 'chrome.exe', 'msedge.exe') {
  foreach ($root in 'HKEY_CURRENT_USER', 'HKEY_LOCAL_MACHINE') { if (-not $paths[$exe]) { $paths[$exe] = Value "$root\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\$exe" '' } }
}
@{ ids = $ids; commands = $commands; paths = $paths } | ConvertTo-Json -Compress`;

export function askRegistry() {
  return new Promise((ok) => {
    execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ASK, 'utf16le').toString('base64')], { windowsHide: true, timeout: 15000, encoding: 'utf8' }, (e, out) => {
      try { ok(JSON.parse(out)); } catch { ok({}); }
    });
  });
}

/* 실행 명령에서 실행 파일만: "C:\\…\\chrome.exe" --single-argument %1 */
const exeIn = (command) => { const c = String(command ?? '').trim(); return /^"([^"]+)"/.exec(c)?.[1] ?? /^(.+?\.exe)(?=\s|$)/i.exec(c)?.[1] ?? null; };
const isFile = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isFile() ?? false;

/* 레지스트리의 답으로 쓸 순서를 정한다: 기본 브라우저, 크롬, 엣지. 깔려 있지 않은 것과 모르는 것은 뺀다 */
export function rank({ ids, commands, paths } = {}, { env = process.env, exists = isFile } = {}) {
  const under = (dirs, ...parts) => dirs.filter(Boolean).map((d) => path.win32.join(d, ...parts));
  const programs = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA];
  const exes = [
    exeIn(commands?.[ids?.[0]]),
    exeIn(paths?.['chrome.exe']), ...under(programs, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    exeIn(paths?.['msedge.exe']), ...under(programs, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  return unique(exes.filter((p) => p && exists(p)).map(browserAt).filter(Boolean));
}
const unique = (list) => list.filter((b, i) => list.findIndex((x) => x.kind === b.kind) === i);

/* 카페24 창에 쓸 브라우저들. 앞의 것부터 써 본다 */
export async function listBrowsers() {
  const set = process.env.SHOPKIT_BROWSER;
  if (set) return [browserAt(set) ?? { ...browserAt('chrome.exe'), exe: set }];
  if (process.platform === 'win32') return rank(await askRegistry());
  return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].filter(isFile).map(browserAt);
}
