# Installs the real Claude app and runs the installer inside its package, as its Code tab does.
# Windows moves what that package writes under AppData into a private folder; the dashboard must not end up there.
# For a throwaway CI machine. Runs in Windows PowerShell 5.1 as administrator.
param(
    [Parameter(Mandatory)][string]$Zip,
    [Parameter(Mandatory)][string]$Url
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$failures = 0
function Check([string]$what, $ok, $seen) {
    if ($ok) { Write-Output "  ok    $what" } else { $script:failures++; Write-Output "  FAIL  $what`n        $seen" }
}

$work = Join-Path $env:USERPROFILE 'claude app test'
New-Item -ItemType Directory -Force $work | Out-Null
Invoke-WebRequest -UseBasicParsing 'https://claude.ai/api/desktop/win32/x64/msix/latest/redirect' -OutFile "$work\claude.msix"
Add-AppxPackage "$work\claude.msix"
$package = Get-AppxPackage Claude
Write-Output "$($package.PackageFullName) on Windows $([Environment]::OSVersion.Version)"

function Invoke-InClaude([string]$line) {
    Remove-Item "$work\code.txt" -ErrorAction SilentlyContinue
    $script = "[Console]::OutputEncoding = [Text.Encoding]::UTF8`r`n" +
        "`$env:SHOPKIT_ZIP = '$Zip'`r`n" +
        "powershell -NoProfile -ExecutionPolicy Bypass -Command `"$line`" > '$work\out.txt'`r`n" +
        "Set-Content '$work\code.txt' `$LASTEXITCODE"
    [IO.File]::WriteAllText("$work\inside.ps1", $script, (New-Object Text.UTF8Encoding $true))
    Invoke-CommandInDesktopPackage -PackageFamilyName $package.PackageFamilyName -AppId Claude -PreventBreakaway `
        -Command "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
        -Args "-NoProfile -ExecutionPolicy Bypass -File `"$work\inside.ps1`""
    $until = (Get-Date).AddMinutes(8)
    while (-not (Test-Path "$work\code.txt")) {
        if ((Get-Date) -gt $until) { throw "No answer from inside the Claude app: $line" }
        Start-Sleep -Seconds 1
    }
    Start-Sleep -Seconds 1
    $lines = @(Get-Content "$work\out.txt")
    $lines | ForEach-Object { Write-Host "        | $_" }
    [pscustomobject]@{ Code = [int](Get-Content "$work\code.txt"); Last = "$($lines[-1])" }
}

$base = Join-Path $env:LOCALAPPDATA 'shopkit'
$private = "$env:LOCALAPPDATA\Packages\$($package.PackageFamilyName)\LocalCache\Local"
$icons = 'DesktopDirectory', 'Programs' | ForEach-Object { Join-Path ([Environment]::GetFolderPath($_)) '매장 대시보드.lnk' }

Write-Output "`n[1] the app's sessions do write somewhere else"
[void](Invoke-InClaude 'Set-Content (Join-Path $env:LOCALAPPDATA ''probe.txt'') 1; exit 0'.Replace('$', '`$'))
Check 'a file written inside is in the private folder' (Test-Path "$private\probe.txt") "$private"
Check 'and not in the real one' (-not (Test-Path "$env:LOCALAPPDATA\probe.txt")) ''

Write-Output "`n[2] installs from inside"
$run = Invoke-InClaude "irm $Url | iex"
Check 'exit code is 0' ($run.Code -eq 0) $run.Code
Check 'last line is the promised one' ($run.Last -eq "설치 끝. 바탕화면의 '매장 대시보드'를 누르면 열립니다.") $run.Last
Check 'the program is in the real folder' (Test-Path "$base\app\server.mjs") (Get-ChildItem $private -Name -ErrorAction SilentlyContinue)
Check 'nothing is in the private folder' (-not (Test-Path "$private\shopkit")) "$private\shopkit"
foreach ($icon in $icons) { Check "icon is there: $icon" (Test-Path -LiteralPath $icon) '' }
try {
    $port = (Get-Content "$base\data\server.json" -Raw | ConvertFrom-Json).port
    $health = Invoke-RestMethod "http://127.0.0.1:$port/api/health"
} catch { $health = "$_" }
Check 'the dashboard answers' ($health.ok) $health

Write-Output "`n[3] removes from inside"
$run = Invoke-InClaude "& '$base\windows\uninstall.ps1'"
Check 'exit code is 0' ($run.Code -eq 0) $run.Code
Check 'last line says so' ($run.Last.StartsWith('지웠습니다')) $run.Last
Check 'the program is gone' (-not (Test-Path $base)) ''
Check 'the icons are gone' (-not (Test-Path -LiteralPath $icons[0]) -and -not (Test-Path -LiteralPath $icons[1])) ''
Check 'no helper folder is left' (-not (Get-ChildItem $env:USERPROFILE -Force -Filter '.shopkit-*')) ''

Write-Output "`n$(if ($failures) { "$failures FAILED" } else { 'all passed' })"
exit [int]($failures -gt 0)
