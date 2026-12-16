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
# The hourly task that opens this folder's start.js (windows\daily.js), as Task Scheduler keeps it,
# read by the same windows\daily.js the dashboard uses.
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
# Asks Task Scheduler to run it now, waits until it has ended, and gives what it printed,
# with what showed on the screen and what the run cost meanwhile (screen.ps1).
function Invoke-Daily {
    Get-ChildItem "$base\data\logs" -Filter 'daily-*.log' -ErrorAction SilentlyContinue | Remove-Item
    Start-Watch
    Write-Host "        asked Task Scheduler: $(& "$env:SystemRoot\System32\cscript.exe" //nologo //E:JScript "$base\windows\daily.js" run)"
    $ran = Wait-Until { "$(Get-DailyLog)".Contains('예약 작업: ') } 90
    $ended = Wait-Until { (Get-Daily).state -ne 4 } 120    # 4: running
    Start-Sleep -Seconds 2    # a browser may take a moment to close all of its windows
    $seen = Stop-Watch
    $log = Get-DailyLog
    $log -split "`r?`n" | Where-Object { $_ } | ForEach-Object { Write-Host "        | $_" }
    Show-Watch $seen | ForEach-Object { Write-Host $_ }
    [pscustomobject]@{ Ran = $ran; Ended = $ended; Log = "$log"; Result = (Get-Daily).lastResult; Seen = $seen }
}
# The task as 0.3.15 left it: once a day at 12:00, no repeating. Changed with Task Scheduler's own objects, as daily.js uses them.
function Set-OldSchedule {
    $service = New-Object -ComObject Schedule.Service
    $service.Connect()
    $folder = $service.GetFolder('\')
    $old = $folder.GetTask((Get-Daily).name)
    $definition = $old.Definition
    foreach ($trigger in @($definition.Triggers)) {
        if ($trigger.Type -eq 2) { $trigger.StartBoundary = '2026-01-01T12:00:00'; $trigger.Repetition.Duration = ''; $trigger.Repetition.Interval = '' }
    }
    [void]$folder.RegisterTaskDefinition($old.Name, $definition, 6, "$env:USERDOMAIN\$env:USERNAME", $null, 3)
}
. "$PSScriptRoot\screen.ps1"
$shop = Join-Path $env:USERPROFILE '매장'
# A shop that answers as Cafe24 would, on this PC (fake-cafe24.mjs): 100 items, 20 a page as Cafe24 starts with, 0.3 s a page
function Start-FakeShop {
    $portFile = "$work\fake-port.txt"
    Remove-Item $portFile -ErrorAction SilentlyContinue
    $process = Start-Process "$base\node\node.exe" "`"$PSScriptRoot\fake-cafe24.mjs`" `"$portFile`" 100 20 300" -NoNewWindow -PassThru `
        -RedirectStandardOutput "$work\fake.log" -RedirectStandardError "$work\fake-error.log"
    [void](Wait-Until { Test-Path $portFile } 30)
    [pscustomobject]@{ Process = $process; Port = [int](Get-Content $portFile) }
}
function Get-FakeCounts([int]$port) { Invoke-RestMethod "http://127.0.0.1:$port/counts" -TimeoutSec 5 }
function Get-Received { @(Get-ChildItem "$shop\받은파일" -Filter '*.csv' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }) }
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

Write-Output "`n[2b] the hourly task, from inside the app and run by Task Scheduler"
$task = Get-Daily
Check 'one task is registered' ($task.ok -and $task.name -eq $dailyName) "$(Get-Content "$base\data\logs\scheduled-task.log" -Encoding UTF8 -ErrorAction SilentlyContinue)"
if ($task.ok) {
    Write-Output "        $($task.name): triggers $($task.triggers), every $($task.every), $($task.args)"
    Check 'it repeats every hour' ($task.every -eq 'PT1H' -and $task.want -eq 'PT1H') "every '$($task.every)', want '$($task.want)'"
    $run = Invoke-Daily
    Check 'Task Scheduler runs it while the dashboard is on' $run.Ran $run.Log
    Check 'it hands the run to the dashboard and ends' ($run.Ended -and $run.Log.Contains('켜져 있는 대시보드에 맡김')) "$($run.Log) result $($run.Result)"
    Check 'no window shows while it runs' ($run.Seen.Procs.Count -and -not $run.Seen.Ours) "$($run.Seen.Procs.Count) processes, $(@($run.Seen.Ours | ForEach-Object { "$($_.Name) $($_.Class) '$($_.Title)'" }) -join ', ')"
    Check 'the dashboard still answers' (Test-Dashboard) 'no answer'
    $pid0 = (Get-Content "$base\data\server.json" -Raw | ConvertFrom-Json).pid
    Stop-Process -Id $pid0 -Force
    Remove-Item "$base\data\server.json" -ErrorAction SilentlyContinue
    # A PC that got this version without the installer keeps the task as 0.3.15 left it, until the dashboard starts once
    Set-OldSchedule
    Check 'the task can be set back to once a day' ((Get-Daily).every -eq '') "$((Get-Daily).every)"
    $run = Invoke-Daily
    Check 'Task Scheduler runs it while the dashboard is off' $run.Ran "result $($run.Result)"
    Check 'it starts no browser and ends by itself' ($run.Ended -and $run.Log.Contains('예약 작업: first') -and $run.Log.Contains('예약 작업: 끝') -and -not $run.Log.Contains('열 주소')) "$($run.Log) result $($run.Result)"
    Check 'Task Scheduler sees it end well' ($run.Result -eq 0) $run.Result
    Check 'the run registers its own task again, hourly' ((Get-Daily).every -eq 'PT1H' -and $run.Log.Contains('PT1H로 다시 등록 함')) "every '$((Get-Daily).every)'"
    Check 'still one task, of the same name' ((Get-Daily).name -eq $dailyName) "$((Get-Daily).name)"
    Check 'no window shows while it runs' ($run.Seen.Procs.Count -and -not $run.Seen.Ours) "$($run.Seen.Procs.Count) processes, $(@($run.Seen.Ours | ForEach-Object { "$($_.Name) $($_.Class) '$($_.Title)'" }) -join ', ')"
    Check 'no dashboard is left on' (-not (Test-Dashboard)) ''

    # Runs that read, for an owner who has finished the first setup: the installed app reads the fake shop instead of Cafe24.
    # The rest is as on an owner's PC: Task Scheduler, wscript, cmd, node, the hidden browser of this PC, the files in the shop folder.
    Write-Output "        runs that read stock from a fake shop: the first of the day, then an ordinary hour"
    $fake = Start-FakeShop
    $lib = "$base\app\lib\cafe24.mjs"
    $original = [IO.File]::ReadAllText($lib)
    $real = 'https://${mall}.cafe24.com/'
    $patched = $original.Replace($real, 'http://127.0.0.1:' + $fake.Port + '/${mall}/')
    # stock, product list, monthly and daily sales
    $aimed = $fake.Port -and ([regex]::Matches($original, [regex]::Escape($real))).Count -eq 4 -and -not $patched.Contains('cafe24.com/disp')
    Check 'the app is pointed at the fake shop, never at Cafe24' $aimed "port $($fake.Port)"
    $kept = @{}
    foreach ($name in 'onboard.json', 'cafe24.json', 'auto.json', 'checked.json') {
        $file = "$base\data\$name"
        $kept[$name] = if (Test-Path $file) { [IO.File]::ReadAllText($file) } else { $null }
    }
    $utf8 = New-Object Text.UTF8Encoding $false
    $had = Get-Received
    if ($aimed) {
        [IO.File]::WriteAllText($lib, $patched, $utf8)
        [IO.File]::WriteAllText("$base\data\onboard.json", '{"done":true}', $utf8)
        [IO.File]::WriteAllText("$base\data\cafe24.json", '{"mall":"shopkit-ci","out":false}', $utf8)
        [IO.File]::WriteAllText("$base\data\auto.json", '{"on":true}', $utf8)
        Remove-Item "$base\data\checked.json" -ErrorAction SilentlyContinue
        foreach ($round in 'first of the day', 'an ordinary hour') {
            $asked = Get-FakeCounts $fake.Port
            $run = Invoke-Daily
            $now = Get-FakeCounts $fake.Port
            $new = @(Get-Received | Where-Object { $had -notcontains $_ })
            Write-Output ("        {0}: the shop was asked for {1} stock pages, {2} product list pages, {3} monthly sales pages, {4} daily sales pages, {5} other; new files: {6}" -f $round,
                ($now.stock - $asked.stock), ($now.goods - $asked.goods), ($now.monthly - $asked.monthly), ($now.daily - $asked.daily), ($now.other - $asked.other), ($new -join ', '))
            Check "$($round): it reads and ends by itself" ($run.Ended -and $run.Log.Contains('예약 작업: started') -and $run.Log.Contains('예약 작업: 끝 (이어진 실패 0)')) "$($run.Log)"
            Check "$($round): the stock is in the shop folder" (@($new | Where-Object { $_ -like '*_재고*' }).Count -eq 1) "$new"
            Check "$($round): 100 items, 20 a page: 5 stock pages" (($now.stock - $asked.stock) -eq 5) "$($now.stock - $asked.stock)"
            if ($round -eq 'first of the day') { Check "$($round): it reads the product list and monthly sales too" (($now.goods - $asked.goods) -gt 0 -and ($now.monthly - $asked.monthly) -gt 0) '' }
            else { Check "$($round): not the product list and monthly and daily sales again" (($now.goods - $asked.goods) -eq 0 -and ($now.monthly - $asked.monthly) -eq 0 -and ($now.daily - $asked.daily) -eq 0) '' }
            Check "$($round): no window shows while it runs" ($run.Seen.Procs.Count -and -not $run.Seen.Ours) "$($run.Seen.Procs.Count) processes, $(@($run.Seen.Ours | ForEach-Object { "$($_.Name) $($_.Class) '$($_.Title)'" }) -join ', ')"
            # The next round is due at once: as if an hour had passed with other numbers in the shop
            $new | Where-Object { $_ -like '*_재고*' } | ForEach-Object { Remove-Item -LiteralPath "$shop\받은파일\$_" }
            Remove-Item "$base\data\checked.json" -ErrorAction SilentlyContinue
            [IO.File]::WriteAllText("$base\data\auto.json", '{"on":true}', $utf8)
        }
    }
    [IO.File]::WriteAllText($lib, $original, $utf8)
    foreach ($name in $kept.Keys) {
        $file = "$base\data\$name"
        if ($null -eq $kept[$name]) { Remove-Item $file -ErrorAction SilentlyContinue } else { [IO.File]::WriteAllText($file, $kept[$name], $utf8) }
    }
    Get-Received | Where-Object { $had -notcontains $_ } | ForEach-Object { Remove-Item -LiteralPath "$shop\받은파일\$_" }
    Stop-Process -InputObject $fake.Process -Force -ErrorAction SilentlyContinue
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
Check 'the hourly task is gone' (-not (Test-DailyName $dailyName)) ''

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
Check 'the hourly task is back' ((Get-Daily).ok) ''

Write-Output "`n[5] outlives the app"
Remove-AppxPackage $package.PackageFullName
Start-Sleep -Seconds 5
Check 'the app is gone' (-not (Get-AppxPackage Claude)) ''
Check 'the dashboard still answers' (Test-Dashboard) 'no answer'

Write-Output "`n$(if ($failures) { "$failures FAILED" } else { 'all passed' })"
exit [int]($failures -gt 0)
