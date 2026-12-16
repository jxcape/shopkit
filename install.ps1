# Installs the shopkit dashboard for the current user: the program in %USERPROFILE%\shopkit, its icon on the desktop and in the Start menu.
# Downloads the latest release of github.com/jxcape/shopkit and, if it is missing, Claude Code with its official installer.
# Uses no administrator rights and changes no system settings. Running it again updates; the shop's own files stay as they are.
# Adds one task to Task Scheduler that fetches the stock once a day while the owner is signed in (windows\daily.js).
# To remove: run windows\uninstall.ps1 in that folder.
# The dashboard runs a copy of this file (windows\install.ps1 in the package) to update itself when the owner asks for it: see $update below.

$shopkit = {
    Set-StrictMode -Off
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'    # with the progress bar, PowerShell 5.1 downloads many times slower
    try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }

    # What the owner reads. Korean as \uXXXX, because PowerShell 5.1 garbles it in a file without a BOM.
    $say = @{
        begin   = '\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC\uB97C \uC124\uCE58\uD569\uB2C8\uB2E4. \uBA87 \uBD84 \uAC78\uB9BD\uB2C8\uB2E4.'          # Installing. Takes a few minutes.
        get     = '1/3 \uD30C\uC77C\uC744 \uB0B4\uB824\uBC1B\uC2B5\uB2C8\uB2E4.'                           # 1/3 Downloading.
        claude  = '2/3 Claude Code\uB97C \uC124\uCE58\uD569\uB2C8\uB2E4.'                     # 2/3 Installing Claude Code.
        open    = '3/3 \uB300\uC2DC\uBCF4\uB4DC\uB97C \uCF2D\uB2C8\uB2E4.'                             # 3/3 Opening the dashboard.
        done    = "\uC124\uCE58 \uB05D. \uBC14\uD0D5\uD654\uBA74\uC758 '\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC'\uB97C \uB204\uB974\uBA74 \uC5F4\uB9BD\uB2C8\uB2E4."    # Done. The icon on the desktop opens it.
        press   = "\uC124\uCE58 \uB05D. \uBC14\uD0D5\uD654\uBA74\uC758 '\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC'\uB97C \uB20C\uB7EC \uC8FC\uC138\uC694."      # Done. Please press the icon on the desktop.
        failed  = '\uC124\uCE58\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4. '                             # Could not install.
        kept    = ' \uC4F0\uB358 \uAC83\uC740 \uADF8\uB300\uB85C \uC788\uC2B5\uB2C8\uB2E4.'                        # What you had still works.
        noOs    = '64\uBE44\uD2B8 \uC708\uB3C4\uC6B0\uC5D0\uC11C\uB9CC \uB429\uB2C8\uB2E4.'                        # Needs 64-bit Windows.
        noRoom  = 'shopkit \uD3F4\uB354\uC5D0 \uB2E4\uB978 \uAC83\uC774 \uB4E4\uC5B4 \uC788\uC2B5\uB2C8\uB2E4: '            # The folder holds something else:
        noFile  = '\uB0B4\uB824\uBC1B\uC744 \uC124\uCE58 \uD30C\uC77C\uC774 \uC5C6\uC2B5\uB2C8\uB2E4. \uB9CC\uB4E0 \uC0AC\uB78C\uC5D0\uAC8C \uC54C\uB824 \uC8FC\uC138\uC694.'                  # Nothing to download. Tell the maker.
        noNet   = '\uC124\uCE58 \uD30C\uC77C\uC744 \uB0B4\uB824\uBC1B\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. \uC778\uD130\uB137 \uC5F0\uACB0\uC744 \uD655\uC778\uD558\uACE0 \uB2E4\uC2DC \uD574 \uC8FC\uC138\uC694.'     # Cannot download. Check the internet.
        noZip   = '\uBC1B\uC740 \uC124\uCE58 \uD30C\uC77C\uC774 \uAE68\uC84C\uAC70\uB098 \uC774 PC\uAC00 \uB9C9\uC558\uC2B5\uB2C8\uB2E4. \uB2E4\uC2DC \uD574 \uC8FC\uC138\uC694.'               # The download is broken or blocked.
        noCode  = 'Claude Code\uB97C \uAE54 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. \uC778\uD130\uB137 \uC5F0\uACB0\uC744 \uD655\uC778\uD558\uACE0 \uB2E4\uC2DC \uD574 \uC8FC\uC138\uC694.'       # Cannot install Claude Code.
        inUse   = '\uC4F0\uACE0 \uC788\uB294 \uD30C\uC77C\uC774 \uC788\uC5B4 \uBC14\uAFC0 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. PC\uB97C \uB2E4\uC2DC \uCF1C\uACE0 \uD574 \uC8FC\uC138\uC694.'           # Files are in use. Restart the PC.
        noIcon  = '\uC544\uC774\uCF58\uC744 \uB9CC\uB4E4 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.'                         # Cannot make the icon.
        forClaude = "Claude\uC5D0\uAC8C: \uB300\uC2DC\uBCF4\uB4DC\uAC00 \uC5F4\uB838\uACE0, \uCC98\uC74C \uC900\uBE44\uB294 \uB300\uC2DC\uBCF4\uB4DC\uAC00 \uC774\uC5B4\uC11C \uC548\uB0B4\uD574\uC694. \uC0AC\uC6A9\uC790\uC5D0\uAC8C\uB294 '\uB300\uC2DC\uBCF4\uB4DC\uAC00 \uC5F4\uB838\uC5B4\uC694. \uC774\uC81C\uBD80\uD130\uB294 \uB300\uC2DC\uBCF4\uB4DC\uC5D0\uC11C \uCC28\uB840\uB85C \uC548\uB0B4\uD574 \uB4DC\uB9B4\uAC8C\uC694.{2}'\uCC98\uB7FC \uC9E7\uAC8C \uB9D0\uD574 \uC8FC\uC138\uC694. \uADF8\uB9AC\uACE0 {1} \uC5D0 \uCABD\uC9C0\uB97C UTF-8\uB85C \uB0A8\uACA8 \uC8FC\uC138\uC694: \uCCAB \uC904 '\uD310: {0}', '## \uC8FC\uC778\uC774 \uD55C \uB9D0' \uC544\uB798\uC5D0\uB294 \uC124\uCE58 \uB9D0\uACE0 \uB530\uB85C \uD55C \uB9D0\uC744 \uADF8\uB300\uB85C, '## \uC788\uC5C8\uB358 \uC77C' \uC544\uB798\uC5D0\uB294 \uC124\uCE58 \uC911\uC5D0 \uC0DD\uAE34 \uBB38\uC81C\uC640 \uD47C \uBC29\uBC95. \uBE44\uBC00\uAC12, \uACC4\uC815, \uC0AC\uC6A9\uC790 \uC774\uB984\uC774 \uB4E0 \uACBD\uB85C\uB294 \uC801\uC9C0 \uC54A\uC544\uC694. \uD55C \uB9D0\uC774\uB098 \uC788\uC5C8\uB358 \uC77C\uC774 \uC5C6\uC73C\uBA74 '\uC5C6\uC74C'\uC774\uB77C\uACE0 \uC368\uC694."    # For Claude: say the dashboard takes over, and leave the install note.
        noStart = '\uB300\uC2DC\uBCF4\uB4DC\uAC00 \uCF1C\uC9C0\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.'                        # The dashboard does not start.
        noHash  = '\uBC1B\uC740 \uD30C\uC77C\uC774 \uC62C\uB9B0 \uAC83\uACFC \uB2EC\uB77C \uBC14\uAFB8\uC9C0 \uC54A\uC558\uC2B5\uB2C8\uB2E4.'    # The download is not the file in the release.
        noVersion = '\uBC1B\uC740 \uD30C\uC77C\uC758 \uD310 \uBC88\uD638\uAC00 \uB9DE\uC9C0 \uC54A\uC544 \uBC14\uAFB8\uC9C0 \uC54A\uC558\uC2B5\uB2C8\uB2E4.'    # The package is not the version asked for, or not newer.
        busy    = '\uD558\uB358 \uC77C\uC774 \uB05D\uB098\uC9C0 \uC54A\uC544 \uBC14\uAFB8\uC9C0 \uC54A\uC558\uC2B5\uB2C8\uB2E4.'    # The dashboard did not end its work.
        updated = '\uC0C8 \uD310\uC73C\uB85C \uBC14\uAFE8\uC2B5\uB2C8\uB2E4: '    # Updated to:
        daily   = ' PC\uAC00 \uCF1C\uC838 \uC788\uC73C\uBA74 \uB300\uC2DC\uBCF4\uB4DC\uB97C \uC5F4\uC9C0 \uC54A\uC544\uB3C4 \uD558\uB8E8 \uD55C \uBC88 \uC7AC\uACE0\uB97C \uAC00\uC838\uC640\uC694.'    # Once a day it fetches stock while the PC is on, even with the dashboard closed.
    }
    foreach ($key in @($say.Keys)) { $say[$key] = [regex]::Unescape($say[$key]) }

    # Update mode, set by the dashboard when the owner pressed [update] or said yes in its chat (app/lib/update.mjs):
    # SHOPKIT_UPDATE the version to install, SHOPKIT_SHA256 the digest GitHub keeps for that release's package,
    # SHOPKIT_UPDATE_PID the dashboard, which ends itself once its work is done. Then the package must match the digest and be newer,
    # and whatever happens the dashboard is started again (the new version, or the one it had). Nothing else changes.
    $update, $sha256, $dashboardId = $env:SHOPKIT_UPDATE, $env:SHOPKIT_SHA256, $env:SHOPKIT_UPDATE_PID
    'SHOPKIT_UPDATE', 'SHOPKIT_SHA256', 'SHOPKIT_UPDATE_PID', 'SHOPKIT_UPDATE_SCRIPT' | ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }
    # SHOPKIT_HOME and SHOPKIT_ZIP (a file or an address) are for tests. An update takes the release it was asked for, from this repository only.
    $base = if ($env:SHOPKIT_HOME) { $env:SHOPKIT_HOME } else { "$env:USERPROFILE\shopkit" }
    $from = if ($env:SHOPKIT_ZIP) { $env:SHOPKIT_ZIP }
        elseif ($update) { "https://github.com/jxcape/shopkit/releases/download/v$update/shopkit-win-x64.zip" }
        else { 'https://github.com/jxcape/shopkit/releases/latest/download/shopkit-win-x64.zip' }
    $data, $new, $old, $zip = "$base\data", "$base\.new", "$base\.old", "$base\.download.zip"
    $parts = 'node', 'app', 'windows'

    # What the dashboard reads while it waits, and when it starts again: get, ready, swap, new <version>, fail <reason>.
    function Step([string]$word) {
        if (-not $update) { return }
        for ($i = 0; $i -lt 10; $i++) {
            try { [IO.File]::WriteAllText("$data\update-step.txt", $word); return } catch { Start-Sleep -Milliseconds 200 }
        }
    }

    # While the parts are moved, data\swap.txt holds this run's process id: the icon (start.js) waits, the once-a-day run skips.
    # One left behind by a run that is gone (the PC went off) means some parts are new and some old: put all of .old back.
    $swapMark = "$data\swap.txt"
    function Restore-Old {
        if (-not (Test-Path -LiteralPath $swapMark)) { return }
        $id = "$(Get-Content -LiteralPath $swapMark -ErrorAction SilentlyContinue)".Trim()
        $runner = if ($id -match '^\d+$') { Get-Process -Id $id -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -in 'powershell', 'pwsh' } }
        if ($runner) { throw 'Another installer is moving the parts.' }
        foreach ($part in $parts) {
            if (Test-Path -LiteralPath "$old\$part") {
                Clear-Path "$base\$part"
                Move-Part "$old\$part" "$base\$part"
            }
        }
        Clear-Path $swapMark
    }

    # As the icon does (windows\start.js): no console window, and what it prints kept in data\logs.
    function Start-Dashboard {
        Start-Process "$env:SystemRoot\System32\wscript.exe" "//nologo //E:JScript `"$base\windows\start.js`"" -WorkingDirectory $base
    }

    function Clear-Path([string[]]$paths) {
        $paths | Where-Object { Test-Path -LiteralPath $_ } | ForEach-Object { Remove-Item -LiteralPath $_ -Recurse -Force }
    }

    # Virus scanners hold new files open for a moment.
    function Move-Part([string]$source, [string]$target) {
        for ($i = 0; Test-Path -LiteralPath $source; $i++) {
            try { [IO.Directory]::Move($source, $target) } catch { if ($i -ge 30) { throw } }
            Start-Sleep -Milliseconds 300
        }
    }

    function Stop-App {
        Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$base\node\node.exe" } | ForEach-Object {
            Stop-Process -InputObject $_ -Force
            [void]$_.WaitForExit(10000)
        }
        Clear-Path "$data\server.json"
    }

    # Answers within that time, and is that version when one is given.
    function Test-App([int]$seconds, [string]$version) {
        for ($until = (Get-Date).AddSeconds($seconds); (Get-Date) -lt $until; Start-Sleep -Milliseconds 500) {
            try {
                $port = (Get-Content -LiteralPath "$data\server.json" -Raw | ConvertFrom-Json).port
                $web = New-Object Net.WebClient
                $web.Proxy = $null
                $health = $web.DownloadString("http://127.0.0.1:$port/api/health") | ConvertFrom-Json
                if ($health.ok -and (-not $version -or $health.version -eq $version)) { return $true }
            } catch { }
        }
        $false
    }

    function Test-Claude {
        (Test-Path -LiteralPath "$env:USERPROFILE\.local\bin\claude.exe") -or
        (Get-Command claude.exe -CommandType Application -ErrorAction SilentlyContinue | Where-Object { $_.Source -notlike '*\WindowsApps\*' })
    }

    # The official installer ends with "exit", so it gets a process of its own.
    function Install-Claude {
        $ErrorActionPreference = 'Continue'
        $shell = (Get-Process -Id $PID).Path
        if ($shell -notmatch '\\(powershell|pwsh)\.exe$') { $shell = 'powershell.exe' }
        & $shell -NoProfile -ExecutionPolicy Bypass -Command 'irm https://claude.ai/install.ps1 | iex' > "$data\logs\claude-install.log" 2>&1
    }

    $had = $false        # is there a copy to go back to
    $swapped = $null     # the parts already replaced
    $icon = $null
    $stopped = $false    # the dashboard that asked for the update has ended
    try {
        $why = $say.noOs
        if (-not [Environment]::Is64BitOperatingSystem) { throw 'This Windows is not 64-bit.' }

        Write-Host $say.begin
        $why = $say.noRoom + $base
        if ((Test-Path -LiteralPath $base) -and -not (Test-Path -LiteralPath $data) -and (Get-ChildItem -LiteralPath $base -Force)) { throw 'Not a shopkit folder.' }
        $why = $say.inUse
        [void](New-Item -ItemType Directory -Force -Path "$data\logs")
        Restore-Old
        Clear-Path $new, $old, $zip
        $dashboard = $null
        if ($update) {
            $why = $say.noVersion
            if ($update -notmatch '^\d+\.\d+\.\d+$') { throw "Not a version: $update" }
            $why = $say.noHash
            if ($sha256 -notmatch '^[0-9a-fA-F]{64}$') { throw 'No SHA-256 to check the package against.' }
            # Held from now: an id alone could be given to another program once the dashboard has ended.
            if ($dashboardId) {
                $dashboard = Get-Process -Id $dashboardId -ErrorAction SilentlyContinue
                if ($dashboard) { try { [void]$dashboard.Handle } catch { } }
            }
            Step "get $PID"
        }

        Write-Host $say.get
        $why = $say.noNet
        if ($from -match '^https?://') {
            try { Invoke-WebRequest -UseBasicParsing -Uri $from -OutFile $zip } catch {
                if ([int]$_.Exception.Response.StatusCode -eq 404) { $why = $say.noFile }
                throw
            }
        } else {
            $why = $say.noFile
            Copy-Item -LiteralPath $from -Destination $zip
        }
        if ($update) {
            # .NET itself, not Get-FileHash: that one comes from a module a PowerShell 7 started before this one can hide.
            $why = $say.noHash
            $stream = [IO.File]::OpenRead($zip)
            try { $hash = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($stream) | ForEach-Object { $_.ToString('x2') }) } finally { $stream.Dispose() }
            if ($hash -ne $sha256) { throw "The package has SHA-256 $hash, the release says $sha256." }
        }

        $why = $say.noZip
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $new)
        Clear-Path $zip
        foreach ($file in 'node\node.exe', 'app\server.mjs', 'windows\start.js', 'windows\icon.js') {
            if (-not (Test-Path -LiteralPath "$new\$file")) { throw "The package has no $file." }
        }
        if ("$(& "$new\node\node.exe" --version)" -notmatch '^v\d') { throw 'node.exe does not run.' }
        if ($update) {
            # Never to an older version, and only to the one asked for.
            $why = $say.noVersion
            $got = (Get-Content -LiteralPath "$new\app\package.json" -Raw -Encoding UTF8 | ConvertFrom-Json).version
            $have = try { (Get-Content -LiteralPath "$base\app\package.json" -Raw -Encoding UTF8 | ConvertFrom-Json).version } catch { '0.0.0' }
            if ($got -ne $update -or [version]$got -le [version]$have) { throw "The package is $got, asked for $update over $have." }
        }

        # An update installs nothing else: the dashboard asks for Claude Code itself when it is missing.
        $why = $say.noCode
        if (-not $update -and -not (Test-Claude)) {
            Write-Host $say.claude
            Install-Claude
            if (-not (Test-Claude)) { throw "Claude Code is missing. See $data\logs\claude-install.log" }
        }

        Write-Host $say.open
        if ($update) {
            # Everything is here and checked. The dashboard sees this, finishes what it is doing (a stock fetch, a chat answer, a sign-in)
            # and ends itself. It gives up after 30 minutes and ends this run; this waits a little longer.
            Step "ready $PID"
            $why = $say.busy
            if ($dashboard -and -not $dashboard.WaitForExit(40 * 60 * 1000)) { throw 'The dashboard did not end.' }
            $stopped = $true
            Step 'swap'
        }
        $why = $say.inUse
        $had = Test-Path -LiteralPath "$base\app\server.mjs"
        [IO.File]::WriteAllText($swapMark, "$PID")
        $swapped = @()
        Stop-App
        [void](New-Item -ItemType Directory -Path $old)
        foreach ($part in $parts) {
            Move-Part "$base\$part" "$old\$part"
            $swapped += $part
            Move-Part "$new\$part" "$base\$part"
        }
        Clear-Path $swapMark

        if ($update) {
            # The dashboard looks after its own icons. Started as the icon starts it; the page that was open finds it again.
            Step "new $update"
            $why = $say.noStart
            $end = "$($say.updated)$update"
            Start-Dashboard
            # A first start of a new node.exe can wait for the virus scanner.
            if (-not (Test-App 120 $update)) { throw "The new version did not answer. See $data\logs" }
            Clear-Path "$data\handoff.json"
        } else {
            $why = $say.noIcon
            $made = & "$env:SystemRoot\System32\cscript.exe" //nologo //E:JScript "$base\windows\icon.js" desktop | ConvertFrom-Json
            $icon = $made.desktop
            if (-not $icon) { throw "icon.js: $($made.error)" }

            # Explorer opens the icon as if it had been pressed, so the dashboard does not end with this script or the Claude app.
            $why = $say.noStart
            $end = $say.done
            Start-Process explorer.exe "`"$icon`""
            if (-not (Test-App 30)) {
                # Explorer did not. Check that the dashboard can start, and leave opening it to the owner.
                $end = $say.press
                $env:SHOPKIT_HOME = $base
                Start-Process "$base\node\node.exe" 'app\server.mjs' -WorkingDirectory $base -NoNewWindow `
                    -RedirectStandardOutput "$data\logs\check.log" -RedirectStandardError "$data\logs\check-error.log"
                if (-not (Test-App 30)) { throw "The dashboard did not answer. See $data\logs" }
                Stop-App
            }
        }

        $swapped = $null
        # What was moved away may be held for a moment (a virus scanner): try a little longer, and say what stayed.
        for ($i = 1; $i -le 10; $i++) {
            try { Clear-Path $new, $old; break } catch { if ($i -eq 10) { Write-Host "left behind: $_" } else { Start-Sleep -Seconds 1 } }
        }
        # Once a day without the dashboard open: a task in Task Scheduler for this user, only while signed in (windows\daily.js).
        # A PC that refuses it still gets the dashboard, which then says it fetches only while open.
        $daily = ''
        try {
            $task = & "$env:SystemRoot\System32\cscript.exe" //nologo //E:JScript "$base\windows\daily.js" register
            Add-Content -LiteralPath "$data\logs\scheduled-task.log" -Value "$(Get-Date -Format s) register $task"
            if (($task | ConvertFrom-Json).ok) { $daily = $say.daily }
        } catch { try { Add-Content -LiteralPath "$data\logs\scheduled-task.log" -Value "$(Get-Date -Format s) register failed: $_" } catch { } }
        # Claude in the Claude app reads this, then hands over to the dashboard (data\install-note.md, see README)
        $version = try { (Get-Content -LiteralPath "$base\app\package.json" -Raw | ConvertFrom-Json).version } catch { '?' }
        if (-not $update) { Write-Host ($say.forClaude -f $version, "$data\install-note.md", $daily) }
        Write-Host $end
        return 0
    } catch {
        $detail = $_
        # For the dashboard: the reason as the key of what the owner would read, or the disk or a virus scanner when Windows says so.
        $reason = @($say.Keys | Where-Object { $say[$_] -eq $why } | Select-Object -First 1)[0]
        for ($e = $detail.Exception; $e; $e = $e.InnerException) {
            $code = $e.HResult -band 0xFFFF
            if ($code -in 0x70, 0x27) { $reason = 'disk' }          # ERROR_DISK_FULL, ERROR_HANDLE_DISK_FULL
            if ($code -in 0xE1, 0xE2) { $reason = 'virus' }         # ERROR_VIRUS_INFECTED, ERROR_VIRUS_DELETED
        }
        try {
            if ($null -ne $swapped) {
                [IO.File]::WriteAllText($swapMark, "$PID")
                Stop-App
                Clear-Path @($swapped | ForEach-Object { "$base\$_" })
                foreach ($part in $parts) { Move-Part "$old\$part" "$base\$part" }
                Clear-Path $swapMark
                if ($icon) { if ($had) { Start-Process explorer.exe "`"$icon`"" } else { Clear-Path $icon } }
            }
            Clear-Path $new, $old, $zip
        } catch { }
        if ($update) {
            Step "fail $(if ($reason) { $reason } else { 'other' })"
            # The owner pressed a button in the dashboard and is looking at it: bring back the version they had, with the same page.
            if ($stopped -and (Test-Path -LiteralPath "$base\app\server.mjs") -and -not (Test-Path -LiteralPath $swapMark)) {
                try { Start-Dashboard; [void](Test-App 60) } catch { }
            }
            Clear-Path "$data\handoff.json"
        }
        Write-Host "detail: $detail"
        Write-Host "$($say.failed)$why$(if (Test-Path -LiteralPath "$base\app\server.mjs") { $say.kept })"
        return 1
    }
}

$shopkitCode = @(& $shopkit)[-1]
if ($shopkitCode -ne 0) {
    # In a window someone opened by hand, "exit" would close it before the message can be read.
    if ([Environment]::GetCommandLineArgs().Count -gt 1) { exit 1 }
    $global:LASTEXITCODE = 1
}
