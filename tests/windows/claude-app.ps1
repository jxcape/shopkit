# Installs the real Claude app and runs the installer inside its package, as its Code tab does.
# Windows hides what that package writes under AppData, and ends what still runs in it when the app goes away.
# The dashboard must be free of both.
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

# The dashboard in this copy also leaves a file under AppData, to show which view of it the dashboard has.
Copy-Item $Zip "$work\package.zip"
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::Open("$work\package.zip", 'Update')
$entry = $archive.GetEntry('app/server.mjs')
$reader = New-Object IO.StreamReader $entry.Open()
$server = $reader.ReadToEnd()
$reader.Dispose()
$entry.Delete()
$files = @{
    'app/server.mjs' = "import './ci-where.mjs';`n$server"
    'app/ci-where.mjs' = "import { writeFileSync } from 'node:fs';`nwriteFileSync(process.env.LOCALAPPDATA + '/where.txt', String(process.pid));"
}
foreach ($name in $files.Keys) {
    $writer = New-Object IO.StreamWriter $archive.CreateEntry($name).Open()
    $writer.Write($files[$name])
    $writer.Dispose()
}
$archive.Dispose()

Invoke-WebRequest -UseBasicParsing 'https://claude.ai/api/desktop/win32/x64/msix/latest/redirect' -OutFile "$work\claude.msix"
Add-AppxPackage "$work\claude.msix"
$package = Get-AppxPackage Claude
Write-Output "$($package.PackageFullName) on Windows $([Environment]::OSVersion.Version)"

function Invoke-InClaude([string]$line) {
    Remove-Item "$work\code.txt" -ErrorAction SilentlyContinue
    $script = "[Console]::OutputEncoding = [Text.Encoding]::UTF8`r`n" +
        "`$env:SHOPKIT_ZIP = '$work\package.zip'`r`n" +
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

$base = Join-Path $env:USERPROFILE 'shopkit'
$private = "$env:LOCALAPPDATA\Packages\$($package.PackageFamilyName)\LocalCache\Local"
$icon = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) '매장 대시보드.lnk'
$done = "설치 끝. 바탕화면의 '매장 대시보드'를 누르면 열립니다."

function Test-Dashboard {
    try {
        $state = Get-Content "$base\data\server.json" -Raw | ConvertFrom-Json
        (Invoke-RestMethod "http://127.0.0.1:$($state.port)/api/health" -TimeoutSec 5).ok
    } catch { $false }
}
function Show-Family {
    $id = (Get-Content "$base\data\server.json" -Raw | ConvertFrom-Json).pid
    $younger = Get-Date
    while ($p = Get-CimInstance Win32_Process -Filter "ProcessId = $id") {
        if ($p.CreationDate -gt $younger) { break }    # the parent has ended and its number went to another
        $younger = $p.CreationDate
        Write-Output "        $($p.ProcessId) $($p.Name) started $($p.CreationDate.ToString('HH:mm:ss'))"
        $id = $p.ParentProcessId
    }
}

# What Explorer itself shows, outside the app.
function Get-Desktop {
    $folder = try { (New-Object -ComObject Shell.Application).Windows().Item().Document.Folder } catch { }
    if (-not $folder) { return }
    [pscustomobject]@{ Path = $folder.Self.Path; Names = @($folder.Items() | ForEach-Object { $_.Name }) }
}
# The once-a-day task that opens this folder's start.js (windows\daily.js), as Task Scheduler keeps it.
# The once-a-day task, as Task Scheduler keeps it, read by the same windows\daily.js the dashboard uses.
# (PowerShell sees Task Scheduler's actions only as the general kind and cannot read their command, so JScript reads them.)
function Get-Daily { & "$env:SystemRoot\System32\cscript.exe" //nologo //E:JScript "$base\windows\daily.js" query | ConvertFrom-Json }
# Is a task of that name there at all. Works after the folder is gone too.
function Test-DailyName([string]$name) {
    $ErrorActionPreference = 'Continue'    # Windows PowerShell turns what schtasks says on stderr into an error
    & schtasks.exe /Query /TN $name 2>&1 | Out-Null
    $LASTEXITCODE -eq 0
}
$dailyName = '매장 대시보드 재고 가져오기'
function Get-DailyLog {
    $file = Get-ChildItem "$base\data\logs" -Filter 'daily-*.log' -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1
    if ($file) { Get-Content -LiteralPath $file.FullName -Raw -Encoding UTF8 }
}
# Asks Task Scheduler to run it now, waits until it has ended, and gives what it printed.
function Invoke-Daily {
    Get-ChildItem "$base\data\logs" -Filter 'daily-*.log' -ErrorAction SilentlyContinue | Remove-Item
    Write-Host "        asked Task Scheduler: $(& "$env:SystemRoot\System32\cscript.exe" //nologo //E:JScript "$base\windows\daily.js" run)"
    $ran = Wait-Until { "$(Get-DailyLog)".Contains('하루 한 번: ') } 90
    $ended = Wait-Until { (Get-Daily).state -ne 4 } 90    # 4: running
    $log = Get-DailyLog
    $log -split "`r?`n" | Where-Object { $_ } | ForEach-Object { Write-Host "        | $_" }
    [pscustomobject]@{ Ran = $ran; Ended = $ended; Log = "$log"; Result = (Get-Daily).lastResult }
}
function Get-StartMenu { @((New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder').Items() | ForEach-Object { $_.Name }) }
function Wait-Until([scriptblock]$done, [int]$seconds = 30) {
    for ($until = (Get-Date).AddSeconds($seconds); (Get-Date) -lt $until; Start-Sleep -Seconds 1) { if (& $done) { return $true } }
    $false
}

Write-Output "`n[1] the app's sessions do write somewhere else"
[void](Invoke-InClaude 'Set-Content (Join-Path $env:LOCALAPPDATA ''probe.txt'') 1; exit 0'.Replace('$', '`$'))
Check 'a file written inside is in the private folder' (Test-Path "$private\probe.txt") "$private"
Check 'and not in the real one' (-not (Test-Path "$env:LOCALAPPDATA\probe.txt")) ''

Write-Output "`n[2] installs from inside"
$run = Invoke-InClaude "irm $Url | iex"
Check 'exit code is 0' ($run.Code -eq 0) $run.Code
Check 'last line is the promised one' ($run.Last -eq $done) $run.Last
Check 'the program is there' (Test-Path "$base\app\server.mjs") $base
Check "the icon is there: $icon" (Test-Path -LiteralPath $icon) ''
Check 'Explorer shows it on the desktop' ((Get-Desktop).Names -contains '매장 대시보드') (Get-Desktop)
Check 'the Start menu finds it' (Wait-Until { (Get-StartMenu) -contains '매장 대시보드' }) ''
Check 'the dashboard answers after the command has ended' (Test-Dashboard) 'no answer'
Check 'it runs outside the app' ((Test-Path "$env:LOCALAPPDATA\where.txt") -and -not (Test-Path "$private\where.txt")) (Get-ChildItem $private -Name)
Show-Family

Write-Output "`n[2b] the once-a-day task, from inside the app and run by Task Scheduler"
$task = Get-Daily
Check 'one task is registered' ($task.ok -and $task.name -eq $dailyName) "$(Get-Content "$base\data\logs\scheduled-task.log" -Encoding UTF8 -ErrorAction SilentlyContinue)"
if ($task.ok) {
    Write-Output "        $($task.name): triggers $($task.triggers), $($task.args)"
    $run = Invoke-Daily
    Check 'Task Scheduler runs it while the dashboard is on' $run.Ran $run.Log
    Check 'it hands the run to the dashboard and ends' ($run.Ended -and $run.Log.Contains('켜져 있는 대시보드에 맡김')) "$($run.Log) result $($run.Result)"
    Check 'the dashboard still answers' (Test-Dashboard) 'no answer'
    $pid0 = (Get-Content "$base\data\server.json" -Raw | ConvertFrom-Json).pid
    Stop-Process -Id $pid0 -Force
    Remove-Item "$base\data\server.json" -ErrorAction SilentlyContinue
    $run = Invoke-Daily
    Check 'Task Scheduler runs it while the dashboard is off' $run.Ran "result $($run.Result)"
    Check 'it starts no browser and ends by itself' ($run.Ended -and $run.Log.Contains('하루 한 번: first') -and $run.Log.Contains('하루 한 번: 끝') -and -not $run.Log.Contains('열 주소')) "$($run.Log) result $($run.Result)"
    Check 'Task Scheduler sees it end well' ($run.Result -eq 0) $run.Result
    Check 'no dashboard is left on' (-not (Test-Dashboard)) ''
    Start-Process explorer.exe "`"$icon`""    # back on, as [3] and [5] expect
    Check 'the icon opens it again' (Wait-Until { Test-Dashboard } 30) ''
}

Write-Output "`n[3] removes from inside"
$run = Invoke-InClaude "& '$base\windows\uninstall.ps1'"
Check 'exit code is 0' ($run.Code -eq 0) $run.Code
Check 'last line says so' ($run.Last.StartsWith('지웠습니다')) $run.Last
Check 'the program is gone' (-not (Test-Path $base)) ''
Check 'the icon is gone' (-not (Test-Path -LiteralPath $icon)) ''
Check 'the Start menu has lost it too' (Wait-Until { (Get-StartMenu) -notcontains '매장 대시보드' }) ''
Check 'the once-a-day task is gone' (-not (Test-DailyName $dailyName)) ''

Write-Output "`n[4] the desktop has moved, as OneDrive moves it"
Add-Type -Namespace Win -Name Shell -MemberDefinition '[DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SHSetKnownFolderPath(ref Guid id, uint flags, IntPtr token, string path);'
$moved = Join-Path $env:USERPROFILE 'OneDrive\바탕 화면'
New-Item -ItemType Directory -Force $moved | Out-Null
$desktopId = [guid]'B4BFCC3A-DB2C-424C-B029-7FE99A87C641'
Check 'it moves' ([Win.Shell]::SHSetKnownFolderPath([ref]$desktopId, 0, [IntPtr]::Zero, $moved) -eq 0) ''
# Explorer reads the place of the desktop when it starts, as when the owner signs in.
Get-Process explorer | Stop-Process -Force
if (-not (Wait-Until { Get-Process explorer -ErrorAction SilentlyContinue } 10)) { Start-Process explorer.exe }
Check 'Explorer is back' (Wait-Until { (Get-Desktop).Path -eq $moved }) (Get-Desktop)
$run = Invoke-InClaude "irm $Url | iex"
Check 'installs again' ($run.Code -eq 0 -and $run.Last -eq $done) $run.Last
Check "the icon is there: $moved" (Test-Path -LiteralPath "$moved\매장 대시보드.lnk") (Get-ChildItem $moved -Name)
Check 'Explorer shows that folder as the desktop' ((Get-Desktop).Path -eq $moved -and (Get-Desktop).Names -contains '매장 대시보드') "$((Get-Desktop).Path): $((Get-Desktop).Names)"
Check 'the once-a-day task is back' ((Get-Daily).ok) ''

Write-Output "`n[5] outlives the app"
Remove-AppxPackage $package.PackageFullName
Start-Sleep -Seconds 5
Check 'the app is gone' (-not (Get-AppxPackage Claude)) ''
Check 'the dashboard still answers' (Test-Dashboard) 'no answer'

Write-Output "`n$(if ($failures) { "$failures FAILED" } else { 'all passed' })"
exit [int]($failures -gt 0)
