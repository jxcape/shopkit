# Runs chrome-probe.mjs and shows what Claude Code left in the browser settings of this PC.
$ErrorActionPreference = 'Continue'
irm https://claude.ai/install.ps1 | iex
$claude = "$env:USERPROFILE\.local\bin\claude.exe"
& $claude --version
Push-Location app; npm ci --omit=optional --no-audit --no-fund; Pop-Location
Copy-Item tests/windows/chrome-probe.mjs app/
node app/chrome-probe.mjs $claude
foreach ($key in 'HKCU:\Software\Google\Chrome\NativeMessagingHosts', 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts', 'HKCU:\Software\Naver\Naver Whale\NativeMessagingHosts') {
    "--- $key"
    Get-ChildItem $key -ErrorAction SilentlyContinue | ForEach-Object { "$($_.PSChildName) = $((Get-ItemProperty $_.PSPath).'(default)')" }
}
Get-ChildItem "$env:USERPROFILE\.claude" -Recurse -Filter '*native*' -ErrorAction SilentlyContinue | ForEach-Object { "--- $($_.FullName)"; Get-Content $_.FullName -ErrorAction SilentlyContinue | Select-Object -First 20 }
Get-ChildItem "$env:APPDATA\Claude Code" -Recurse -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName
"--- .claude.json chrome keys"; Select-String -Path "$env:USERPROFILE\.claude.json" -Pattern 'Chrome' -ErrorAction SilentlyContinue | ForEach-Object Line
"--- Chrome on the runner: $(Test-Path "${env:ProgramFiles}\Google\Chrome\Application\chrome.exe")"
exit 0
