# Removes the dashboard: this folder, what it keeps in data (the Cafe24 login too) and its icons on the desktop and in the Start menu.
# The shop's own files in %USERPROFILE%\매장 stay.

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }

$base = Split-Path $PSScriptRoot
$parts = 'node', 'app', 'windows', 'data', '.new', '.old', '.download.zip' | ForEach-Object { "$base\$_" }
Set-Location $env:USERPROFILE

try {
    Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$base\node\node.exe" } | Stop-Process -Force
    # The browser window opened for Cafe24 keeps its folder under data in use.
    Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'chrome.exe', 'msedge.exe', 'whale.exe', 'brave.exe' -and "$($_.CommandLine)".Contains("$base\data") } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    # Only icons that open this folder: the same name may be someone else's.
    $explorer = New-Object -ComObject Shell.Application
    $opens = [regex]::Escape("$base\windows\start.js")
    'DesktopDirectory', 'Programs' | ForEach-Object { [Environment]::GetFolderPath($_) } | Where-Object { $_ } |
        ForEach-Object { Get-ChildItem -LiteralPath $_ -Filter '매장 대시보드*.lnk' } |
        Where-Object { $explorer.NameSpace($_.DirectoryName).ParseName($_.Name).GetLink.Arguments -match $opens } | Remove-Item -Force

    for ($i = 0; ; $i++) {
        try {
            $parts | Where-Object { Test-Path -LiteralPath $_ } | ForEach-Object { Remove-Item -LiteralPath $_ -Recurse -Force }
            if (-not (Get-ChildItem -LiteralPath $base -Force)) { Remove-Item -LiteralPath $base -Force }
            break
        } catch {
            if ($i -ge 30) { throw }
            Start-Sleep -Milliseconds 500
        }
    }
    Write-Host "지웠습니다. '매장' 폴더는 그대로 있습니다."
} catch {
    Write-Host "detail: $_"
    Write-Host '다 지우지 못했습니다. 쓰고 있는 파일이 있습니다. PC를 다시 켜고 한 번 더 해 주세요.'
    exit 1
}
