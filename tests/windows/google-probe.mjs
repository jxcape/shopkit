// Temporary: what Google's sign-in shows after a made-up address, in a window the app is attached to and in an ordinary one.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listBrowsers, runnable } from '../../app/lib/browser.mjs';
import { openWindow } from '../../app/lib/cafe24.mjs';
import { openPlain } from '../../app/lib/plain.mjs';

const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const URL = 'https://accounts.google.com/signin';
const made = () => `shopkit.probe.${crypto.randomBytes(6).toString('hex')}@gmail.com`; // made up, belongs to nobody
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = (script, env) => execFileSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: { ...process.env, ...env }, encoding: 'utf8' }).trim();
const WIN = `Add-Type -AssemblyName System.Drawing
Add-Type -Namespace P -Name W -MemberDefinition '[DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f); [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); public struct RECT { public int Left, Top, Right, Bottom; }'
$h = (Get-CimInstance Win32_Process -Filter "Name='$($env:E)'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:P) -and -not $_.CommandLine.Contains('--type=') } | ForEach-Object { Get-Process -Id $_.ProcessId } | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1).MainWindowHandle
if (-not $h) { 'no window'; exit }
`;
for (const b of (await listBrowsers()).filter((x) => ['chrome', 'edge'].includes(x.kind))) {
  const exe = runnable(b);
  // 0.3.3: the window the app is attached to
  {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'g-'));
    const w = await openWindow({ exe, profile });
    const page = await w.page();
    await page.goto(URL);
    await sleep(6000);
    await page.screenshot({ path: path.join(out, `${b.kind}-attached-first.png`) });
    console.log(`${b.kind} attached first: ${page.url().split('?')[0]} | ${(await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 200)}`);
    const box = page.locator('input[type=email], #identifierId').first();
    if (await box.count()) { await box.fill(made()); await page.keyboard.press('Enter'); } else console.log('  no address box');
    await sleep(8000);
    await page.screenshot({ path: path.join(out, `${b.kind}-attached.png`) });
    console.log(`${b.kind} attached: webdriver ${await page.evaluate(() => navigator.webdriver)}, ${page.url().split('?')[0]}, ${(await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 300)}`);
    await w.close();
  }
  // now: an ordinary window, typed into the way a person would
  {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'g-'));
    const w = openPlain({ exe, profile, url: URL });
    for (let i = 0; i < 40 && w.state() !== 'open'; i++) await sleep(500);
    await sleep(8000);
    const env = { E: path.basename(exe), P: profile, T: made(), F: path.join(out, `${b.kind}-plain.png`) };
    console.log(`${b.kind} plain: ${w.state()} ` + ps(WIN + `[void][P.W]::ShowWindow($h, 9); [void][P.W]::SetForegroundWindow($h); Start-Sleep 1
$s = New-Object -ComObject WScript.Shell; $s.SendKeys($env:T); Start-Sleep 1; $s.SendKeys('{ENTER}'); Start-Sleep 8
$r = New-Object P.W+RECT; [void][P.W]::GetWindowRect($h, [ref]$r)
$bmp = New-Object Drawing.Bitmap ($r.Right - $r.Left), ($r.Bottom - $r.Top)
$g = [Drawing.Graphics]::FromImage($bmp); $dc = $g.GetHdc(); $ok = [P.W]::PrintWindow($h, $dc, 2); $g.ReleaseHdc($dc); $g.Dispose()
$bmp.Save($env:F); "printed $ok $($r.Right - $r.Left)x$($r.Bottom - $r.Top)"
$g2 = New-Object Drawing.Bitmap ($r.Right - $r.Left), ($r.Bottom - $r.Top); $gg = [Drawing.Graphics]::FromImage($g2); $gg.CopyFromScreen($r.Left, $r.Top, 0, 0, $g2.Size); $g2.Save($env:F.Replace('.png', '-screen.png'))`, env));
    await w.end();
  }
}
for (const b of (await listBrowsers()).filter((x) => ['chrome', 'edge'].includes(x.kind))) {
  for (const headless of [false, true]) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'c-'));
    const w = await openWindow({ exe: runnable(b), profile, headless });
    const page = await w.page();
    const res = await page.goto('https://eclogin.cafe24.com/Shop/', { waitUntil: 'load', timeout: 60000 }).catch((e) => ({ status: () => e.message.split('\n')[0] }));
    await sleep(3000);
    const look = await page.evaluate(() => ({ title: document.title, inputs: document.querySelectorAll('input').length, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 160), ua: navigator.userAgent }));
    console.log(`cafe24 ${b.kind} headless=${headless}: status ${res?.status?.()} ${page.url().split('?')[0]} | ${JSON.stringify(look)}`);
    await page.screenshot({ path: path.join(out, `cafe24-${b.kind}-${headless ? 'headless' : 'window'}.png`) });
    await w.close();
  }
}
process.exit(0);
