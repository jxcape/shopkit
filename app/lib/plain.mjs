// 아무것도 붙이지 않은 보통 브라우저 창. 사람이 로그인하고 닫거나 [로그인 다 했어요]를 누른다. 앱은 창이 닫혔는지 보고, 닫아 달라고 할 뿐이다.
// 명령줄에도 자동화나 원격 조종에 쓰는 것을 넣지 않는다. 그래서 구글이 이 창의 로그인을 막지 않는다.
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { POWERSHELL } from './browser.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 우리 자리(profile)로 켜진 브라우저의 본체 프로세스를 0.25초마다 보고 "open 1234"처럼 알린다.
   open 창이 있다, hidden 창은 없는데 뒤에서 돈다, none 꺼졌다. 이 앱이 꺼지면 같이 끝난다.
   켜지면서 스스로 다시 켜지는 브라우저도 있어서(엣지), 처음 띄운 프로세스만 보아서는 알 수 없다.
   본체를 명령줄로 찾는 것은 무거워서, 알던 것이 꺼졌을 때와 2초마다만 다시 찾는다 */
const WATCH = `
$ErrorActionPreference = 'SilentlyContinue'
$last = ''; $ids = @(); $n = 0
while (Get-Process -Id $env:SHOPKIT_WATCHER) {
  $alive = @(if ($ids) { Get-Process -Id $ids })
  if (-not $ids -or $alive.Count -ne $ids.Count -or $n % 8 -eq 0) {
    $ids = @(Get-CimInstance Win32_Process -Filter "Name='$($env:SHOPKIT_EXE)'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:SHOPKIT_PROFILE) -and -not $_.CommandLine.Contains('--type=') } | ForEach-Object { $_.ProcessId })
    $alive = @(if ($ids) { Get-Process -Id $ids })
  }
  $now = if (-not $alive) { 'none' } elseif (@($alive | Where-Object { $_.MainWindowHandle -ne 0 })) { 'open' } else { 'hidden' }
  $now = ("$now " + (@($alive | ForEach-Object { $_.Id }) -join ' ')).Trim()
  if ($now -ne $last) { [Console]::Out.WriteLine($now); $last = $now }
  $n++
  Start-Sleep -Milliseconds 250
}`;

function watch(exe, profile, tell) {
  if (process.platform === 'win32') {
    const p = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WATCH, 'utf16le').toString('base64')],
      { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, SHOPKIT_WATCHER: String(process.pid), SHOPKIT_EXE: path.basename(exe), SHOPKIT_PROFILE: profile } });
    let buf = '';
    p.stdout.setEncoding('utf8').on('data', (c) => { const lines = (buf + c).split(/\r?\n/); buf = lines.pop(); for (const l of lines) if (l.trim()) tell(l.trim()); });
    p.on('error', () => {});
    p.unref(); p.stdout.unref(); // 이 앱이 꺼지는 것을 막지 않는다. 지켜보는 쪽은 이 앱이 꺼지면 따라 끝난다
    return () => p.kill();
  }
  // 만드는 사람의 PC(맥): 꺼졌는지만 안다
  const look = () => execFile('ps', ['-axo', 'pid=,command='], { maxBuffer: 1 << 24 }, (e, out) => {
    if (e) return;
    const ids = out.split('\n').filter((l) => l.includes(`--user-data-dir=${profile}`) && !l.includes('--type=')).map((l) => parseInt(l, 10));
    tell(ids.length ? `open ${ids.join(' ')}` : 'none');
  });
  const timer = setInterval(look, 500);
  timer.unref();
  return () => clearInterval(timer);
}

/* 우리 자리(profile)로 켜진 브라우저 본체의 프로세스 번호들. 지켜보는 쪽(WATCH)과 같은 것을 센다.
   크롬 계열은 같은 자리로 새로 켜면 이미 도는 본체에 넘기고 스스로 끝난다. 그 본체가 화면 없이 띄운 우리 창이면 새 창은 화면에 뜨지 않는다 */
const HOLDERS = `
$ErrorActionPreference = 'SilentlyContinue'
@(Get-CimInstance Win32_Process -Filter "Name='$($env:SHOPKIT_EXE)'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:SHOPKIT_PROFILE) -and -not $_.CommandLine.Contains('--type=') } | ForEach-Object { $_.ProcessId }) -join ' '`;
export function holders(exe, profile) {
  return new Promise((ok) => {
    if (process.platform === 'win32') {
      execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(HOLDERS, 'utf16le').toString('base64')],
        { windowsHide: true, timeout: 20000, env: { ...process.env, SHOPKIT_EXE: path.basename(exe), SHOPKIT_PROFILE: profile } },
        (e, out) => ok(String(out ?? '').trim().split(/\s+/).filter(Boolean).map(Number)));
      return;
    }
    execFile('ps', ['-axo', 'pid=,command='], { maxBuffer: 1 << 24 }, (e, out) => ok(e ? [] : String(out).split('\n').filter((l) => l.includes(`--user-data-dir=${profile}`) && !l.includes('--type=')).map((l) => parseInt(l, 10))));
  });
}
/* 닫아 달라고 하거나(force가 아니면. 창이 있으면 사람이 X를 누른 것과 같다) 바로 끝낸다 */
export function endProcesses(ids, force) {
  for (const id of ids) {
    if (process.platform === 'win32') execFile('taskkill', force ? ['/F', '/PID', String(id)] : ['/PID', String(id)], { windowsHide: true }, () => {});
    else try { process.kill(id, force ? 'SIGKILL' : 'SIGTERM'); } catch { /* 이미 꺼졌다 */ }
  }
}

/* 숨은 창을 앞으로 부른다: 내렸다가 다시 올린다. 윈도우는 뒤에 있는 프로그램이 창을 앞으로 가져오는 것을 막지만, 내렸던 창을 되살리면 앞으로 온다.
   우리 자리로 켜진 브라우저의 창을 그때그때 찾는다(엣지는 켜지면서 프로세스가 바뀐다). 바쁜 브라우저를 기다리지 않도록 Async로 부탁만 한다 */
const FRONT = `
Add-Type -Namespace ShopKit -Name Win -MemberDefinition @'
public delegate bool Each(IntPtr h, IntPtr l);
[DllImport("user32.dll")] public static extern bool EnumWindows(Each f, IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
[DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int c);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
public static System.Collections.Generic.List<IntPtr> Of(uint[] ids) {
  var found = new System.Collections.Generic.List<IntPtr>();
  EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (Array.IndexOf(ids, p) >= 0 && IsWindowVisible(h) && GetWindow(h, 4) == IntPtr.Zero && GetWindowTextLength(h) > 0) found.Add(h); return true; }, IntPtr.Zero);
  return found;
}
'@
$ids = [uint32[]]@(Get-CimInstance Win32_Process -Filter "Name='$($env:SHOPKIT_EXE)'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:SHOPKIT_PROFILE) } | ForEach-Object { $_.ProcessId })
$wins = if ($ids) { [ShopKit.Win]::Of($ids) } else { @() }
foreach ($h in $wins) { if (-not [ShopKit.Win]::IsIconic($h)) { [void][ShopKit.Win]::ShowWindowAsync($h, 6) } }
if ($wins) { Start-Sleep -Milliseconds 300 }
foreach ($h in $wins) { [void][ShopKit.Win]::ShowWindowAsync($h, 9); [void][ShopKit.Win]::SetForegroundWindow($h); 'ok' }
if (-not $wins) { "no window: $($ids -join ' ')" }`;

/* 창을 띄운다. { state(): 'start'|'open'|'hidden'|'none', front(): 앞으로 부른다, close(): 닫아 달라고 한다, end(): 남은 것을 끝낸다 } */
export function openPlain({ exe, profile, url, args = [] }) {
  let state = 'start', ids = [], last = '';
  const stop = watch(exe, profile, (line) => {
    const [now, ...rest] = line.split(' ');
    // 켜지기 전의 'none'은 아직 안 켜진 것이다
    if (now !== 'none' || ids.length) state = now;
    ids = rest.map(Number);
  });
  const child = spawn(exe, [`--user-data-dir=${profile}`, '--restore-last-session', '--no-first-run', '--no-default-browser-check', ...args, url], { stdio: 'ignore' });
  child.on('error', () => { state = 'none'; });
  child.unref();
  const kill = (force) => endProcesses(ids, force);
  return {
    state: () => state,
    async front() {
      if (process.platform !== 'win32') return false;
      for (let i = 0; i < 2; i++) {
        const out = await new Promise((ok) => execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(FRONT, 'utf16le').toString('base64')],
          { windowsHide: true, timeout: 20000, env: { ...process.env, SHOPKIT_EXE: path.basename(exe), SHOPKIT_PROFILE: profile } }, (e, out, err) => ok(`${out ?? ''}${err ?? ''}`)));
        if (/^ok/m.test(out)) return true;
        last = out.trim();
        await sleep(1000);
      }
      return false;
    },
    tried: () => last,
    /* 사람이 X를 누른 것처럼 창을 닫아 달라고만 한다. 그래야 브라우저가 로그인을 저장하고 끝난다 */
    close: () => kill(false),
    async end() {
      // 먼저 창을 닫아 달라고 하고(그래야 로그인이 저장된다), 그래도 남아 있으면 끝낸다
      for (const force of [false, true]) {
        if (!ids.length) break;
        kill(force);
        for (let i = 0; i < 50 && ids.length; i++) await sleep(100);
      }
      stop();
    },
  };
}
