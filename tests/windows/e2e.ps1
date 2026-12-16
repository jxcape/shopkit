# Installs, opens, updates and removes the dashboard the way an owner's PC would, and checks each step.
# Runs in Windows PowerShell 5.1 and PowerShell 7. as-owner.ps1 starts it as a user with a Korean name.
param(
    [Parameter(Mandatory)][string]$Zip,
    [Parameter(Mandatory)][string]$Url,
    [Parameter(Mandatory)][string]$Shell
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$base = Join-Path $env:USERPROFILE 'shopkit'
$shop = Join-Path $env:USERPROFILE '매장'
# This user has no Explorer of its own to open the icon with, so the installer takes its second way.
# claude-app.ps1 covers the first.
$press = "설치 끝. 바탕화면의 '매장 대시보드'를 눌러 주세요."
$failures = 0

function Check([string]$what, $ok, $seen) {
    if ($ok) { Write-Output "  ok    $what" } else { $script:failures++; Write-Output "  FAIL  $what`n        $seen" }
}

# The same line Claude runs, in a fresh process, read the way Claude reads it.
function Invoke-Line([string]$line, [string]$from) {
    $env:SHOPKIT_ZIP = $from
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = (Get-Command $Shell -CommandType Application | Select-Object -First 1).Source
    $info.Arguments = "-NoProfile -ExecutionPolicy Bypass -Command `"$line`""
    $info.UseShellExecute = $false
    $info.RedirectStandardOutput = $true
    $info.StandardOutputEncoding = [Text.Encoding]::UTF8
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $process = [Diagnostics.Process]::Start($info)
    $text = $process.StandardOutput.ReadToEnd()
    $process.WaitForExit()
    $lines = @($text -split "`r?`n" | Where-Object { $_.Trim() })
    $lines | ForEach-Object { Write-Host "        | $_" }
    Write-Host ('        | exit {0}, {1:N0} s' -f $process.ExitCode, $clock.Elapsed.TotalSeconds)
    [pscustomobject]@{ Code = $process.ExitCode; Last = "$($lines[-1])"; Text = $text }
}
function Install([string]$from) { Invoke-Line "irm $Url | iex" $from }

function Get-Health([int]$seconds = 30) {
    $until = (Get-Date).AddSeconds($seconds)
    do {
        try {
            $state = Get-Content "$base\data\server.json" -Raw -Encoding UTF8 | ConvertFrom-Json
            $health = Invoke-RestMethod "http://127.0.0.1:$($state.port)/api/health" -UseBasicParsing -TimeoutSec 5
            if ($health.ok) { return $state }
        } catch { }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $until)
}
function Open-Icon {
    Start-Process -FilePath $icon
    Start-Sleep -Seconds 3
    Get-Health
}
# The app makes the icons a moment after it starts.
function Wait-Icon([int]$seconds = 20) {
    for ($until = (Get-Date).AddSeconds($seconds); (Get-Date) -lt $until; Start-Sleep -Milliseconds 500) {
        if ((Get-Content "$base\data\icon.json" -Raw -ErrorAction SilentlyContinue) -match '"start"') { return }
    }
}
function Restart-App {
    Get-Node | Stop-Process -Force
    Remove-Item "$base\data\server.json" -ErrorAction SilentlyContinue
    Start-Process "$env:SystemRoot\System32\wscript.exe" "//nologo //E:JScript `"$base\windows\start.js`""
    [void](Get-Health)
    Wait-Icon
    Start-Sleep -Seconds 3
}
function Get-Link([string]$file) {
    (New-Object -ComObject Shell.Application).NameSpace([string](Split-Path $file)).ParseName([string](Split-Path $file -Leaf)).GetLink
}
function Get-LinkText([string]$file) { $link = Get-Link $file; "$($link.Path) $($link.Arguments)" }
# Presses a button on the screen: the same request the page sends.
function Send-Request([string]$path) {
    $state = Get-Health
    $origin = "http://127.0.0.1:$($state.port)"
    $answer = "$env:USERPROFILE\answer.json"
    curl.exe -s -X POST -o $answer -H "Cookie: shopkit_$($state.port)=$($state.token)" -H "Origin: $origin" -H 'X-Shopkit: 1' -d '{}' "$origin$path"
    Get-Content $answer -Raw -Encoding UTF8 | ConvertFrom-Json
}
function Get-Node { @(Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$base\node\node.exe" }) }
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
function Wait-For([scriptblock]$done, [int]$seconds = 30) {
    for ($until = (Get-Date).AddSeconds($seconds); (Get-Date) -lt $until; Start-Sleep -Milliseconds 500) { if (& $done) { return $true } }
    $false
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
function Get-Marker { "$(Get-Content "$base\app\ci-marker.txt" -ErrorAction SilentlyContinue)" }
function Get-Version { (Get-Content "$base\app\package.json" -Raw -Encoding UTF8 | ConvertFrom-Json).version }
# What the page reads at the top: /api/status.
function Get-Status {
    $state = Get-Health
    if (-not $state) { return $null }
    $answer = "$env:USERPROFILE\status.json"
    curl.exe -s -o $answer -H "Cookie: shopkit_$($state.port)=$($state.token)" "http://127.0.0.1:$($state.port)/api/status"
    Get-Content $answer -Raw -Encoding UTF8 | ConvertFrom-Json
}
# What the installer printed in its last update run.
function Get-UpdateLog {
    $file = Get-ChildItem "$base\data\logs" -Filter 'update-*.log' -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1
    if ($file) { @(Get-Content -LiteralPath $file.FullName -Encoding UTF8) }
}
function Show-UpdateLog { Get-UpdateLog | Select-Object -Last 12 | ForEach-Object { Write-Output "        | $_" } }
function Wait-Update([scriptblock]$done, [int]$seconds = 120) {
    for ($until = (Get-Date).AddSeconds($seconds); (Get-Date) -lt $until; Start-Sleep -Milliseconds 700) {
        try { $update = (Get-Status).update; if ($update -and (& $done $update)) { return $update } } catch { }
    }
    $null
}

# A copy of the package with a marker in app/, and optionally an app that cannot start or another version.
function New-Variant([string]$marker, [switch]$Broken, [string]$Version) {
    $path = Join-Path $env:USERPROFILE "묶음 $marker.zip"
    Copy-Item $Zip $path -Force
    $archive = [IO.Compression.ZipFile]::Open($path, 'Update')
    $files = @{ 'app/ci-marker.txt' = $marker }
    if ($Broken) { $files['app/server.mjs'] = "console.error('broken on purpose');`nprocess.exit(1);" }
    if ($Version) {
        $reader = New-Object IO.StreamReader $archive.GetEntry('app/package.json').Open()
        $files['app/package.json'] = ([regex]'"version":\s*"[^"]+"').Replace($reader.ReadToEnd(), "`"version`": `"$Version`"", 1)
        $reader.Dispose()
    }
    foreach ($name in $files.Keys) {
        $entry = $archive.GetEntry($name)
        if ($entry) { $entry.Delete() }
        $writer = New-Object IO.StreamWriter $archive.CreateEntry($name).Open()
        $writer.Write($files[$name])
        $writer.Dispose()
    }
    $archive.Dispose()
    $path
}

Write-Output "PowerShell $($PSVersionTable.PSVersion), line runs in $Shell"
Write-Output "profile $env:USERPROFILE"
Write-Output "ANSI code page $([Globalization.CultureInfo]::CurrentCulture.TextInfo.ANSICodePage), session $([Diagnostics.Process]::GetCurrentProcess().SessionId)"
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators')
Check 'runs without administrator rights' (-not $admin) 'this user is an administrator'
Check 'profile has Korean and a space in its path' ($env:USERPROFILE -match '매장 주인') $env:USERPROFILE

# OneDrive moves the desktop by changing this value.
$desktop = Join-Path $env:USERPROFILE 'OneDrive\바탕 화면'
New-Item -ItemType Directory -Force $desktop | Out-Null
Set-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders' Desktop '%USERPROFILE%\OneDrive\바탕 화면'
$icon = "$desktop\매장 대시보드.lnk"
$startIcon = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\매장 대시보드.lnk"

New-Item -ItemType Directory -Force $shop | Out-Null
[IO.File]::WriteAllText("$shop\재고.txt", '지우면 안 되는 자료')
function Test-Shop { (Test-Path "$shop\재고.txt") -and [IO.File]::ReadAllText("$shop\재고.txt") -eq '지우면 안 되는 자료' }

$first = New-Variant 'one'
$second = New-Variant 'two'
$broken = New-Variant 'broken' -Broken

Write-Output "`n[1] fails clearly"
$cases = @(
    @{ What = 'the file is not there'; From = "$env:USERPROFILE\없는 파일.zip"; Says = '내려받을 설치 파일이 없습니다' }
    @{ What = 'the address has no file (404)'; From = 'https://github.com/jxcape/shopkit/releases/download/none/none.zip'; Says = '내려받을 설치 파일이 없습니다' }
    @{ What = 'the address is wrong'; From = 'https://shopkit.invalid/none.zip'; Says = '설치 파일을 내려받을 수 없습니다' }
)
foreach ($case in $cases) {
    $run = Install $case.From
    Check "$($case.What): exit code is not 0" ($run.Code -ne 0) $run.Code
    Check "$($case.What): last line says so" ($run.Last.Contains($case.Says)) $run.Last
    Check "$($case.What): nothing is left installed" (-not (Test-Path "$base\app")) "$base\app exists"
}

[void](New-Item -ItemType Directory -Force $base)
Remove-Item "$base\data" -Recurse
[IO.File]::WriteAllText("$base\남의 파일.txt", '')
$run = Install $first
Check 'the folder holds something else: exit code is not 0' ($run.Code -ne 0) $run.Code
Check 'the folder holds something else: last line says so' ($run.Last.Contains('다른 것이 들어 있습니다')) $run.Last
Check 'the folder holds something else: it stays as it was' ((Get-ChildItem $base -Force).Count -eq 1) "$(Get-ChildItem $base -Force -Name)"
Remove-Item $base -Recurse

Write-Output "`n[2] installs"
$run = Install $first
Check 'exit code is 0' ($run.Code -eq 0) $run.Code
Check 'last line asks for a press on the icon' ($run.Last -eq $press) $run.Last
Check 'the first package is in place' ((Get-Marker) -eq 'one') (Get-Marker)
Check 'nothing is left running' (-not (Get-Node)) "node $((Get-Node).Id)"
Check 'the app has not looked after the icons yet' (-not (Test-Path "$base\data\icon.json")) ''
$claude = "$env:USERPROFILE\.local\bin\claude.exe"
$version = if (Test-Path $claude) { & $claude --version }
Check 'Claude Code is installed and tells its version' ("$version" -match '^\d+\.\d+') "$claude says: $version"
Write-Output "        claude --version: $version"

Write-Output "`n[2b] the hourly task"
$task = Get-Daily
Check 'one task is registered by an owner with no administrator rights' ($task.ok) "$(Get-Content "$base\data\logs\scheduled-task.log" -Encoding UTF8 -ErrorAction SilentlyContinue)"
Check 'the installer tells Claude to say so' ($run.Text.Contains('1시간마다 재고를 가져와요')) ''
if ($task.ok) {
    $triggers = "$($task.triggers)" -split ','
    Write-Output "        $($task.name): triggers $($task.triggers), every $($task.every), $($task.path) $($task.args)"
    Check 'Task Scheduler shows a name the owner knows' ($task.name -eq $dailyName -and (Test-DailyName $dailyName)) $task.name
    Check 'it runs as the owner only while signed in, with no password kept' ($task.logonType -eq 3 -and $task.runLevel -eq 0) "$($task.logonType) $($task.runLevel)"
    Check 'it runs at sign-in and every day' (($triggers -contains '9') -and ($triggers -contains '2')) "$triggers"
    Check 'it repeats every hour, all day' ($task.every -eq 'PT1H' -and $task.want -eq 'PT1H') "every '$($task.every)', want '$($task.want)'"
    Check 'a missed start runs later, and the PC is never woken' ($task.startWhenAvailable -and -not $task.wakeToRun) ''
    Check 'it runs on battery too, and only with a network' ($task.batteries -and $task.network) "batteries $($task.batteries), network $($task.network)"''
    Check 'it starts start.js --daily without any window' ($task.path -eq "$env:SystemRoot\System32\wscript.exe" -and "$($task.args)".Contains('//B') -and "$($task.args)".EndsWith('--daily')) $task.args
    $action = [pscustomobject]@{ Path = $task.path; Arguments = $task.args; WorkingDirectory = $base }
    # This owner has no desktop of its own here, so Task Scheduler may not start it. claude-app.ps1 does it on a signed-in desktop.
    Write-Output "        asked Task Scheduler: $(& "$env:SystemRoot\System32\cscript.exe" //nologo //E:JScript "$base\windows\daily.js" run)"
    $byScheduler = Wait-For { Get-DailyLog } 45
    Write-Output "        started by Task Scheduler here: $byScheduler"
    [void](Wait-For { -not (Get-Node) } 60)
    # A PC that got this version without the installer keeps the task as 0.3.15 left it, until the dashboard starts once
    Set-OldSchedule
    Check 'the task can be set back to once a day' ((Get-Daily).every -eq '') "$((Get-Daily).every)"
    # What the task runs, run as this owner: nothing set up yet, so it does nothing and ends.
    Get-ChildItem "$base\data\logs" -Filter 'daily-*.log' -ErrorAction SilentlyContinue | Remove-Item
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $p = Start-Process $action.Path $action.Arguments -WorkingDirectory $action.WorkingDirectory -PassThru
    $ended = $p.WaitForExit(60000)
    $log = Get-DailyLog
    $log -split "`r?`n" | Where-Object { $_ } | ForEach-Object { Write-Output "        | $_" }
    Write-Output ('        | {0:N1} s' -f $clock.Elapsed.TotalSeconds)
    Check 'its command ends by itself' ($ended -and -not (Get-Node)) "node $((Get-Node).Id)"
    Check 'it does nothing before the first setup' ("$log".Contains('예약 작업: first')) "$log"
    Check 'it registers its task again, hourly, with no administrator rights' ((Get-Daily).every -eq 'PT1H' -and "$log".Contains('PT1H로 다시 등록 함')) "every '$((Get-Daily).every)'"
    Check 'still one task, of the same name' ((Get-Daily).name -eq $dailyName -and (Test-DailyName $dailyName)) "$((Get-Daily).name)"
    Check 'it leaves no dashboard behind' (-not (Test-Path "$base\data\server.json")) ''
}

Write-Output "`n[3] the icon"
Check "it is on the desktop: $icon" (Test-Path -LiteralPath $icon) (Get-ChildItem $desktop)
$link = Get-Link $icon
Write-Output "        $($link.Path) $($link.Arguments)"
Check 'it runs wscript.exe' ($link.Path -eq "$env:SystemRoot\System32\wscript.exe") $link.Path
$target = [regex]::Match($link.Arguments, '"([^"]+)"').Groups[1].Value
Check 'it names the start file' ($target -eq "$base\windows\start.js" -and (Test-Path -LiteralPath $target)) $target
$image = ''
[void]$link.GetIconLocation([ref]$image)
Check 'its picture exists' ($image -and (Test-Path -LiteralPath $image)) $image

Write-Output "`n[4] the icon opens the dashboard"
$state = Open-Icon
Check 'a press starts it' $state 'no answer from /api/health'
Check 'it runs on the Node that came with it' ((Get-Node).Id -contains $state.pid) "server.json pid $($state.pid), node $((Get-Node).Id)"
Check 'what it prints is kept' (Test-Path "$base\data\logs\start-*.log") "$base\data\logs"
$again = Open-Icon
Check 'a second press keeps the one running' ($again.pid -eq $state.pid -and (Get-Node).Count -eq 1) "node $((Get-Node).Id)"
$window = @(Get-Process node, cmd, wscript -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
Check 'no window shows besides the browser' (-not $window) "$($window.Name)"

Write-Output "`n[5] installs again over a running one"
[IO.File]::WriteAllText("$base\data\keep.txt", 'keep')
$run = Install $second
Check 'exit code is 0' ($run.Code -eq 0) $run.Code
Check 'last line asks for a press on the icon' ($run.Last -eq $press) $run.Last
Check 'Claude Code is not installed twice' (-not $run.Text.Contains('Claude Code')) ''
Check 'the new package is in place' ((Get-Marker) -eq 'two') (Get-Marker)
Check 'the stopped one left no message open' (-not (Get-Process wscript -ErrorAction SilentlyContinue)) 'wscript is running'
Check 'the shop folder is untouched' (Test-Shop) $shop
Check 'data is untouched' (Test-Path "$base\data\keep.txt") "$base\data"
Check 'no leftovers' (-not (Get-ChildItem $base -Force -Filter '.*')) "$(Get-ChildItem $base -Force -Name)"
Check 'still the one hourly task' ((Get-Daily).ok -and (Get-Daily).name -eq $dailyName) "$(Get-Daily | ConvertTo-Json -Compress)"
$again = Open-Icon
Check 'a press starts the new one' ($again -and $again.pid -ne $state.pid -and (Get-Node).Count -eq 1) "pid $($again.pid), node $((Get-Node).Id)"

Write-Output "`n[6] goes back when the new one does not start"
$run = Install $broken
Check 'exit code is not 0' ($run.Code -ne 0) $run.Code
Check 'last line says so' ($run.Last.Contains('대시보드가 켜지지 않습니다') -and $run.Last.Contains('쓰던 것은 그대로')) $run.Last
Check 'what went wrong is in the log' (Select-String -Path "$base\data\logs\*.log" -Pattern 'broken on purpose' -Quiet) "$base\data\logs"
Check 'the older package is back' ((Get-Marker) -eq 'two') (Get-Marker)
Check 'a press starts the older one' (Open-Icon) 'no answer'
Check 'the shop folder is untouched' (Test-Shop) $shop

Write-Output "`n[6b] updates itself when the owner presses [update], from a release that stands in for GitHub's"
$now = Get-Version
$v = $now.Split('.')
$next = "$($v[0]).$($v[1]).$([int]$v[2] + 1)"
$newer = New-Variant 'three' -Version $next
$older = New-Variant 'old' -Version '0.0.1'
# The stand-in runs on a copy of node.exe: the one in the program folder is moved while it updates.
$releaseNode = Join-Path $env:USERPROFILE 'release-node\node.exe'
New-Item -ItemType Directory -Force (Split-Path $releaseNode) | Out-Null
Copy-Item "$base\node\node.exe" $releaseNode
$releaseConfig = Join-Path $env:USERPROFILE 'release.json'
function Set-Release([string]$version, [string]$zip, [string]$mode = 'ok') {
    [IO.File]::WriteAllText($releaseConfig, (@{ version = $version; zip = $zip; mode = $mode } | ConvertTo-Json -Compress))
}
Set-Release $now $newer
$releasePort = Join-Path $env:USERPROFILE 'release-port.txt'
$release = Start-Process $releaseNode "`"$PSScriptRoot\fake-release.mjs`" `"$releaseConfig`" `"$releasePort`"" -NoNewWindow -PassThru `
    -RedirectStandardOutput "$env:USERPROFILE\release.log" -RedirectStandardError "$env:USERPROFILE\release-error.log"
[void](Wait-For { Test-Path $releasePort } 30)
$releaseUrl = "http://127.0.0.1:$(Get-Content $releasePort)"
# The dashboard reads these; the installer it starts downloads from the stand-in too.
$env:SHOPKIT_RELEASES = "$releaseUrl/latest"
$env:SHOPKIT_ZIP = "$releaseUrl/zip"
Restart-App
$state = Get-Health
Write-Output "        dashboard $now (pid $($state.pid)), stand-in release at $releaseUrl"

$update = (Send-Request '/api/update/check').update
Check 'the same version is not offered' (-not $update.offer -and -not $update.latest) ($update | ConvertTo-Json -Compress)
$said = Send-Request '/api/update/start'
Check 'and pressing update anyway changes nothing' ("$($said.error)".Contains('최신') -and (Get-Marker) -eq 'two') "$($said | ConvertTo-Json -Compress)"
Set-Release '0.0.1' $older
$update = (Send-Request '/api/update/check').update
Check 'an older version is not offered' (-not $update.offer -and -not $update.latest) ($update | ConvertTo-Json -Compress)
$said = Send-Request '/api/update/start'
Check 'and never installed' ("$($said.error)".Contains('최신') -and (Get-Version) -eq $now) "$($said | ConvertTo-Json -Compress)"

foreach ($case in @(
    @{ Mode = 'badhash'; What = 'a package that is not the one in the release'; Says = '올린 것과 달라서' }
    # Windows PowerShell keeps a download that stopped half way as it is; then the digest does not match.
    @{ Mode = 'cut'; What = 'a download that stops half way'; Says = '받지 못했어요|올린 것과 달라서' }
)) {
    Set-Release $next $newer $case.Mode
    [void](Send-Request '/api/update/seen')
    $update = (Send-Request '/api/update/check').update
    Check "$($case.What): offered" ($update.offer -and $update.latest -eq $next -and $update.can) ($update | ConvertTo-Json -Compress)
    [void](Send-Request '/api/update/start')
    $update = Wait-Update { param($u) $u.failed } 120
    Show-UpdateLog
    Check "$($case.What): says so in one line" ("$($update.failed)" -match $case.Says -and "$($update.failed)".Contains('쓰던 판은 그대로')) "$($update.failed)"
    Check "$($case.What): the same dashboard keeps running" ((Get-Health).pid -eq $state.pid -and (Get-Node).Count -eq 1) "pid $((Get-Health).pid), node $((Get-Node).Id)"
    Check "$($case.What): nothing changed" ((Get-Marker) -eq 'two' -and (Get-Version) -eq $now) "$(Get-Marker) $(Get-Version)"
    Check "$($case.What): nothing left behind" (-not (Get-ChildItem $base -Force -Filter '.*')) "$(Get-ChildItem $base -Force -Name)"
}

# A file of the program held open while it is moved: the dashboard is off by then, so the installer puts back what it moved and starts it again.
Set-Release $next $newer
[void](Send-Request '/api/update/seen')
$lock = [IO.File]::Open("$base\app\package.json", 'Open', 'Read', 'Read')
try {
    [void](Send-Request '/api/update/start')
    $update = Wait-Update { param($u) $u.failed } 180
} finally { $lock.Dispose() }
Show-UpdateLog
$back = Get-Health
Check 'a file in use: says so in one line' ("$($update.failed)".Contains('쓰고 있는 파일')) "$($update.failed)"
Check 'a file in use: the version it had runs again' ($back -and $back.pid -ne $state.pid -and (Get-Version) -eq $now -and (Get-Marker) -eq 'two' -and (Get-Node).Count -eq 1) "pid $($back.pid), $(Get-Version) $(Get-Marker), node $((Get-Node).Id)"
Check 'a file in use: the page that was open goes on (same key)' ($back.token -eq $state.token) ''
Check 'a file in use: nothing left behind' (-not (Get-ChildItem $base -Force -Filter '.*')) "$(Get-ChildItem $base -Force -Name)"

# The one that works, with the dashboard running and its files in use.
[void](Send-Request '/api/update/seen')
$before = Get-Health
$since = Get-Date
$clock = [Diagnostics.Stopwatch]::StartNew()
$said = Send-Request '/api/update/start'
$updated = Wait-For { try { (Invoke-RestMethod "http://127.0.0.1:$($before.port)/api/health" -TimeoutSec 3).version -eq $next } catch { $false } } 180
Write-Output ('        {0} -> {1} answers in {2:N0} s' -f $now, $next, $clock.Elapsed.TotalSeconds)
# Read the one-time 'updated' word now: an open page clears it 8 s after showing it, and the installer may take longer than that to finish.
$told = if ($updated) { try { (Get-Status).update } catch { $null } } else { $null }
# After the new version answers, the installer clears what it moved away and registers the once-a-day task again.
$finished = Wait-For { "$(Get-UpdateLog)".Contains('새 판으로 바꿨습니다') } 90
Write-Output ('        the installer ended in {0:N0} s' -f $clock.Elapsed.TotalSeconds)
Check 'the installer ends' $finished ''
$after = Get-Health
Show-UpdateLog
Check 'the new version answers' ($updated -and (Get-Version) -eq $next -and (Get-Marker) -eq 'three') "$(Get-Version) $(Get-Marker) $($said | ConvertTo-Json -Compress)"
Check 'on the same address with the same key, so the open page comes back' ($after.port -eq $before.port -and $after.token -eq $before.token -and $after.pid -ne $before.pid) "$($before.port)/$($after.port)"
Check 'one dashboard, on the Node in the program folder' ((Get-Node).Count -eq 1 -and (Get-Node).Id -contains $after.pid) "node $((Get-Node).Id), pid $($after.pid)"
Check 'it says once which version it is now' ($told.done -eq $next -and -not $told.offer) ($told | ConvertTo-Json -Compress)
Check 'data is untouched' ((Test-Path "$base\data\keep.txt") -and (Test-Path "$base\data\icon.json")) "$(Get-ChildItem "$base\data" -Name)"
Check 'the shop folder is untouched' (Test-Shop) $shop
Check 'still the one once-a-day task' ((Get-Daily).ok -and (Get-Daily).name -eq $dailyName) "$(Get-Daily | ConvertTo-Json -Compress)"
Check 'no leftovers' (-not (Get-ChildItem $base -Force -Filter '.*') -and -not (Test-Path "$base\data\update-step.txt")) "$(Get-ChildItem $base -Force -Name)"
$window = @(Get-Process node, cmd, wscript, powershell, cscript, conhost -ErrorAction SilentlyContinue | Where-Object { $_.Id -ne $PID -and $_.MainWindowHandle -ne 0 -and $(try { $_.StartTime -gt $since } catch { $false }) })
Check 'no window shows' (-not $window) "$($window | ForEach-Object { "$($_.Name) $($_.Id)" })"

Stop-Process -InputObject $release -Force
Get-Content "$env:USERPROFILE\release.log" -ErrorAction SilentlyContinue | ForEach-Object { Write-Output "        release | $_" }
Remove-Item Env:SHOPKIT_RELEASES, Env:SHOPKIT_ZIP

Write-Output "`n[6c] a run that stopped half way (the PC went off while it moved the parts) is undone at the next start"
Get-Node | Stop-Process -Force
Remove-Item "$base\data\server.json" -ErrorAction SilentlyContinue
# The app it had moved away, and the mark of an installer that is gone.
Remove-Item "$base\.old" -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory "$base\.old" | Out-Null
Copy-Item "$base\app" "$base\.old\app" -Recurse
[IO.File]::WriteAllText("$base\.old\app\ci-marker.txt", 'before')
$gone = Start-Process "$env:SystemRoot\System32\cmd.exe" '/c exit' -WindowStyle Hidden -PassThru
$gone.WaitForExit()
[IO.File]::WriteAllText("$base\data\swap.txt", "$($gone.Id)")
Restart-App
Check 'what it had moved is back' ((Get-Marker) -eq 'before' -and -not (Test-Path "$base\.old") -and -not (Test-Path "$base\data\swap.txt")) "$(Get-Marker) $(Get-ChildItem $base -Force -Name)"
$update = (Get-Status).update
Check 'the dashboard opens and says the new version is not in' ("$($update.failed)".Contains('바꾸지 못했어요')) ($update | ConvertTo-Json -Compress)
[void](Send-Request '/api/update/seen')

Write-Output "`n[7] Chrome and Edge open on their own folders and answer (and stay open for [9])"
foreach ($kind in 'chrome', 'edge') {
    $said = "$env:USERPROFILE\$kind.txt"
    $browser = Start-Process "$base\node\node.exe" "`"$PSScriptRoot\browser.mjs`" `"$base`" $kind" -WorkingDirectory $env:USERPROFILE -NoNewWindow -PassThru `
        -RedirectStandardOutput $said -RedirectStandardError "$said.err"
    for ($i = 0; $i -lt 120 -and -not $browser.HasExited; $i++) {
        if ((Get-Content $said -ErrorAction SilentlyContinue) -contains 'ready') { break }
        Start-Sleep -Milliseconds 500
    }
    $seen = @(Get-Content $said -ErrorAction SilentlyContinue)
    $seen | Where-Object { $_ -ne 'ready' } | ForEach-Object { Write-Output $_ }
    Check "$kind answers" ($seen -contains 'ready') "$(Get-Content "$said.err" -ErrorAction SilentlyContinue)"
    Check "$kind opens no debugging port" ("$seen".Contains('debugging port: none')) "$seen"
}

Write-Output "`n[8] the app looks after its icons"
Check 'it added one to the Start menu' (Test-Path -LiteralPath $startIcon) $startIcon
Check 'which opens the dashboard too' ((Get-LinkText $startIcon).Contains("$base\windows\start.js")) (Get-LinkText $startIcon)
$said = Get-Content "$base\data\icon.json" -Raw -Encoding UTF8 | ConvertFrom-Json
Check 'it knows the desktop the owner sees' ($said.desktop -eq $icon) $said.desktop
Remove-Item -LiteralPath $icon, $startIcon
Restart-App
Check 'icons the owner removed stay away' (-not (Test-Path -LiteralPath $icon) -and -not (Test-Path -LiteralPath $startIcon)) ''
$said = Send-Request '/api/icon/again'
Check 'the button brings them back' ((Test-Path -LiteralPath $icon) -and (Test-Path -LiteralPath $startIcon)) "$said"
Check 'and tells where they are' ("$($said.text)".StartsWith("바탕화면에 '매장 대시보드'를 다시 만들었어요.")) "$said"
Write-Output "        $($said.text)"
$explorerSettings = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'
[void](New-Item $explorerSettings -Force)
Set-ItemProperty $explorerSettings HideIcons 1 -Type DWord
$said = Send-Request '/api/icon/again'
Check 'it notices a desktop that hides its icons' ("$($said.text)".Contains('아이콘을 숨겨 두었어요')) "$said"
Set-ItemProperty $explorerSettings HideIcons 0 -Type DWord
Check 'the line about the icon shows until it is closed' ((Send-Request '/api/icon/seen').icon -eq $false) ''
Remove-Item -LiteralPath $icon, $startIcon, "$base\data\icon.json"
Restart-App
Check 'an app that never made them makes them' ((Test-Path -LiteralPath $icon) -and (Test-Path -LiteralPath $startIcon)) "$(Get-ChildItem $desktop -Name)"
$other = Get-Link $icon
$other.Path = "$env:SystemRoot\notepad.exe"
$other.Arguments = ''
$other.Save($icon)
$said = Send-Request '/api/icon/again'
Check 'an icon of the same name that opens something else is kept' ((Get-LinkText $icon) -like '*notepad.exe*') (Get-LinkText $icon)
Check 'and ours goes beside it' ((Get-LinkText "$desktop\매장 대시보드 2.lnk").Contains("$base\windows\start.js") -and "$($said.text)".Contains('매장 대시보드 2')) "$said"

Write-Output "`n[9] removes"
$run = Invoke-Line "& '$base\windows\uninstall.ps1'" ''
Check 'exit code is 0' ($run.Code -eq 0) $run.Code
Check 'last line says so' ($run.Last.StartsWith('지웠습니다')) $run.Last
Check 'the program is gone' (-not (Test-Path $base)) "$(Get-ChildItem $base -Recurse -Force -Name -ErrorAction SilentlyContinue | Select-Object -First 5)"
Check 'the icons are gone' (-not (Test-Path -LiteralPath "$desktop\매장 대시보드 2.lnk") -and -not (Test-Path -LiteralPath $startIcon)) "$(Get-ChildItem $desktop -Name)"
Check 'the icon that is not ours stays' (Test-Path -LiteralPath $icon) "$(Get-ChildItem $desktop -Name)"
Check 'the dashboard is off' (-not (Get-Node)) ''
Check 'the hourly task is gone' (-not (Test-DailyName $dailyName)) ''
Check 'its browser windows are closed' (-not (Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'chrome.exe', 'msedge.exe' -and "$($_.CommandLine)".Contains("$base\data") })) ''
Check 'the shop folder stays' (Test-Shop) $shop

Write-Output "`n$(if ($failures) { "$failures FAILED" } else { 'all passed' })"
exit [int]($failures -gt 0)
