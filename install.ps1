# shopkit installer for Windows. Downloads the dashboard, puts its icon on the desktop and opens it.
#
#   irm https://raw.githubusercontent.com/jxcape/shopkit/main/install.ps1 | iex
#
# Keep this file plain ASCII without a BOM: Windows PowerShell 5.1 reads it through "irm | iex".
# Korean text is written as \uXXXX; the English beside it says what it means.
#
# For tests: SHOPKIT_ZIP (a file or an address) replaces the release, SHOPKIT_HOME moves the program.

param([switch]$Uninstall)

$shopkit = {
    param([bool]$Uninstall, [string]$Source)

    Set-StrictMode -Off
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'

    $relay = $env:SHOPKIT_RELAY
    $base = if ($env:SHOPKIT_HOME) { $env:SHOPKIT_HOME } else { Join-Path $env:LOCALAPPDATA 'shopkit' }
    $data = Join-Path $base 'data'
    $new = Join-Path $base '.new'
    $old = Join-Path $base '.old'
    $trash = Join-Path $base '.trash'
    $zip = Join-Path $base '.download.zip'
    $parts = 'node', 'app', 'windows'
    $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'

    function K([string]$escaped) { [regex]::Unescape($escaped) }

    $name = K '\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC'                                  # "Shop dashboard"
    $cannot = K '\uC124\uCE58\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4. '                         # "Could not install. "
    $icons = 'DesktopDirectory', 'Programs' | ForEach-Object {
        Join-Path ([Environment]::GetFolderPath($_, 'Create')) "$name.lnk"
    }

    function Say([string]$line) {
        Write-Host $line
        if ($relay) { Retry { [IO.File]::AppendAllText("$relay\out.txt", "$line`n") } }
    }

    # Virus scanners hold new files open for a moment.
    function Retry([scriptblock]$action) {
        for ($i = 0; ; $i++) {
            try { [void](& $action); return } catch { if ($i -ge 30) { throw } }
            Start-Sleep -Milliseconds 500
        }
    }

    function Remove-Tree([string]$path) {
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
    }

    # The Claude app is an MSIX package. Windows moves what its sessions write under AppData into a
    # private folder of the app, where the icon would point at files nobody else can see.
    function Test-Redirected {
        $probe = 'shopkit-' + [guid]::NewGuid().ToString('N')
        $file = Join-Path $env:LOCALAPPDATA $probe
        [IO.File]::WriteAllText($file, '')
        $moved = Test-Path "$env:LOCALAPPDATA\Packages\*\LocalCache\Local\$probe"
        Remove-Item -LiteralPath $file -Force
        $moved
    }

    # Windows itself starts the process, so it is neither inside the Claude app nor closed with it.
    function Start-Outside([string]$command) {
        $hidden = New-CimInstance -CimClass (Get-CimClass Win32_ProcessStartup) -ClientOnly -Property @{ ShowWindow = [uint16]0 }
        $made = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
            CommandLine = $command; CurrentDirectory = $env:USERPROFILE; ProcessStartupInformation = $hidden
        }
        if ($made.ReturnValue -ne 0) { throw "Win32_Process.Create returned $($made.ReturnValue)" }
        $made.ProcessId
    }

    # Runs this same script outside the Claude app and repeats what it says. Returns its exit code.
    function Invoke-Outside {
        $dir = Join-Path $env:USERPROFILE ('.shopkit-' + [guid]::NewGuid().ToString('N'))
        [void](New-Item -ItemType Directory -Path $dir)
        try {
            $script = @(Get-ChildItem Env:SHOPKIT_* | ForEach-Object { "`$env:$($_.Name) = '$($_.Value.Replace("'", "''"))'" })
            $script += "`$env:SHOPKIT_RELAY = '$($dir.Replace("'", "''"))'"
            $script += '$run = {', $Source, '}'
            $script += "`$code = @(& `$run `$$Uninstall '')[-1]"
            $script += '[IO.File]::WriteAllText("$env:SHOPKIT_RELAY\code.tmp", "$code")'
            $script += 'Move-Item "$env:SHOPKIT_RELAY\code.tmp" "$env:SHOPKIT_RELAY\code.txt"'
            [IO.File]::WriteAllText("$dir\run.ps1", ($script -join "`r`n"), (New-Object Text.UTF8Encoding $true))
            $id = Start-Outside "`"$powershell`" -NoProfile -ExecutionPolicy Bypass -File `"$dir\run.ps1`""
            $shown = 0
            do {
                Start-Sleep -Milliseconds 500
                $running = Get-Process -Id $id -ErrorAction SilentlyContinue
                $lines = @(Get-Content -LiteralPath "$dir\out.txt" -Encoding UTF8 -ErrorAction SilentlyContinue)
                for (; $shown -lt $lines.Count; $shown++) { Write-Host $lines[$shown] }
            } while ($running)
            [int](Get-Content -LiteralPath "$dir\code.txt")
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    function Stop-App {
        $node = Join-Path $base 'node\node.exe'
        Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $node } | ForEach-Object {
            Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
            Wait-Process -Id $_.Id -Timeout 10 -ErrorAction SilentlyContinue
        }
        Remove-Item -LiteralPath "$data\server.json" -Force -ErrorAction SilentlyContinue
    }

    function Start-App {
        $run = "//nologo //E:JScript `"$base\windows\start.js`" quiet"
        try { [void](Start-Outside "`"$wscript`" $run") } catch { Start-Process -FilePath $wscript -ArgumentList $run }
    }

    function Test-App {
        $until = (Get-Date).AddSeconds(60)
        while ((Get-Date) -lt $until) {
            Start-Sleep -Milliseconds 500
            try {
                $port = (Get-Content -LiteralPath "$data\server.json" -Raw -Encoding UTF8 | ConvertFrom-Json).port
                $web = New-Object Net.WebClient
                $web.Proxy = $null
                if (($web.DownloadString("http://127.0.0.1:$port/api/health") | ConvertFrom-Json).ok) { return $true }
            } catch { }
        }
        $false
    }

    function Find-Claude {
        if ($env:SHOPKIT_CLAUDE) { return $env:SHOPKIT_CLAUDE }
        $own = Join-Path $env:USERPROFILE '.local\bin\claude.exe'
        if (Test-Path -LiteralPath $own) { return $own }
        Get-Command claude.exe -CommandType Application -ErrorAction SilentlyContinue |
            Where-Object { $_.Source -notlike '*\WindowsApps\*' } | Select-Object -First 1 -ExpandProperty Source
    }

    # The official installer ends with "exit", so it gets a process of its own.
    function Install-Claude {
        $ErrorActionPreference = 'Continue'
        $shell = (Get-Process -Id $PID).Path
        if ((Split-Path $shell -Leaf) -notmatch '^(powershell|pwsh)\.exe$') { $shell = $powershell }
        & $shell -NoProfile -ExecutionPolicy Bypass -Command 'irm https://claude.ai/install.ps1 | iex' 2>&1 |
            ForEach-Object { "$_" } | Set-Content -LiteralPath "$data\logs\claude-install.log" -Encoding UTF8
    }

    # WScript.Shell cannot store names outside the code page of the PC, so the shell writes the link.
    function New-Icon([string]$link) {
        [IO.File]::WriteAllBytes($link, (New-Object byte[] 0))
        $folder = (New-Object -ComObject Shell.Application).NameSpace([string](Split-Path $link))
        $item = $folder.ParseName([string](Split-Path $link -Leaf)).GetLink
        $item.Path = $wscript
        $item.Arguments = "//nologo //E:JScript `"$base\windows\start.js`""
        $item.WorkingDirectory = $base
        $item.Description = $name
        $item.SetIconLocation("$base\windows\shopkit.ico", 0)
        $item.Save($link)
    }

    function Restore-Old {
        foreach ($part in $parts) {
            if (Test-Path -LiteralPath "$old\$part") {
                Retry {
                    Remove-Tree "$base\$part"
                    [IO.Directory]::Move("$old\$part", "$base\$part")
                }
            }
        }
        Remove-Tree $old
    }

    function Uninstall-App {
        Set-Location -LiteralPath $env:USERPROFILE
        Stop-App
        # The Edge window opened for Cafe24 keeps its folder under data in use.
        Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe'" |
            Where-Object { "$($_.CommandLine)".Contains($data) } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        $icons | Where-Object { Test-Path -LiteralPath $_ } | ForEach-Object { Remove-Item -LiteralPath $_ -Force }
        Retry {
            $parts + 'data', '.new', '.old', '.trash', '.download.zip' | ForEach-Object { Remove-Tree "$base\$_" }
        }
        # Only when empty, so a wrong SHOPKIT_HOME cannot take other files along.
        if ((Test-Path -LiteralPath $base) -and -not (Get-ChildItem -LiteralPath $base -Force)) { Retry { Remove-Item -LiteralPath $base -Force } }
    }

    $encoding = $null
    try { $encoding = [Console]::OutputEncoding; [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }

    $had = $false        # is there an older copy to go back to
    $touched = $false    # has that copy been stopped or moved yet
    $swapped = @()
    $why = $cannot
    try {
        # "Open PowerShell from the Start menu and paste this line."
        $why = $cannot + (K '\uC2DC\uC791 \uBA54\uB274\uC5D0\uC11C PowerShell\uC744 \uC5F4\uACE0 \uC774 \uD55C \uC904\uC744 \uBD99\uC5EC \uB123\uC5B4 \uC8FC\uC138\uC694: ') +
            'irm https://raw.githubusercontent.com/jxcape/shopkit/main/install.ps1 | iex'
        if (-not $relay -and (Test-Redirected)) { return (Invoke-Outside) }

        if ($Uninstall) {
            # "Not everything was removed; some files are in use. Restart the PC and try once more."
            $why = K '\uB2E4 \uC9C0\uC6B0\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4. \uC4F0\uACE0 \uC788\uB294 \uD30C\uC77C\uC774 \uC788\uC2B5\uB2C8\uB2E4. PC\uB97C \uB2E4\uC2DC \uCF1C\uACE0 \uD55C \uBC88 \uB354 \uD574 \uC8FC\uC138\uC694.'
            Uninstall-App
            Say (K "\uC9C0\uC6E0\uC2B5\uB2C8\uB2E4. '\uB9E4\uC7A5' \uD3F4\uB354\uB294 \uADF8\uB300\uB85C \uC788\uC2B5\uB2C8\uB2E4.")          # "Removed. The shop folder is still there."
            return 0
        }

        # "Needs 64-bit Windows 10 or 11."
        $why = $cannot + (K '64\uBE44\uD2B8 \uC708\uB3C4\uC6B0 10\uC774\uB098 11\uC5D0\uC11C\uB9CC \uB429\uB2C8\uB2E4.')
        if (-not [Environment]::Is64BitOperatingSystem) { throw 'This Windows is not 64-bit.' }

        Say (K '\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC\uB97C \uC124\uCE58\uD569\uB2C8\uB2E4. \uBA87 \uBD84 \uAC78\uB9BD\uB2C8\uB2E4.')             # "Installing. Takes a few minutes."

        # "Files are in use. Restart the PC and try again."
        $inUse = $cannot + (K '\uC4F0\uACE0 \uC788\uB294 \uD30C\uC77C\uC774 \uC788\uC5B4 \uBC14\uAFC0 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. PC\uB97C \uB2E4\uC2DC \uCF1C\uACE0 \uD574 \uC8FC\uC138\uC694.')
        $why = $inUse
        [void](New-Item -ItemType Directory -Force -Path "$data\logs")
        if (Test-Path -LiteralPath $old) { Restore-Old }    # the last run was cut off halfway
        $new, $trash, $zip | ForEach-Object { Remove-Tree $_ }

        Say (K '1/3 \uD30C\uC77C\uC744 \uB0B4\uB824\uBC1B\uC2B5\uB2C8\uB2E4.')                              # "1/3 Downloading."
        # "Could not download. Check the internet connection and try again."
        $why = $cannot + (K '\uC124\uCE58 \uD30C\uC77C\uC744 \uB0B4\uB824\uBC1B\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. \uC778\uD130\uB137 \uC5F0\uACB0\uC744 \uD655\uC778\uD558\uACE0 \uB2E4\uC2DC \uD574 \uC8FC\uC138\uC694.')
        # "There is no file to download. Tell the maker."
        $missing = $cannot + (K '\uB0B4\uB824\uBC1B\uC744 \uC124\uCE58 \uD30C\uC77C\uC774 \uC5C6\uC2B5\uB2C8\uB2E4. \uB9CC\uB4E0 \uC0AC\uB78C\uC5D0\uAC8C \uC54C\uB824 \uC8FC\uC138\uC694.')
        $from = if ($env:SHOPKIT_ZIP) { $env:SHOPKIT_ZIP } else { 'https://github.com/jxcape/shopkit/releases/latest/download/shopkit-win-x64.zip' }
        if ($from -match '^https?://') {
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
            try { Invoke-WebRequest -UseBasicParsing -Uri $from -OutFile $zip } catch {
                if ([int]$_.Exception.Response.StatusCode -eq 404) { $why = $missing }
                throw
            }
        } else {
            $why = $missing
            Copy-Item -LiteralPath $from -Destination $zip
        }

        # "The file is broken or this PC blocked it. Try again."
        $why = $cannot + (K '\uBC1B\uC740 \uC124\uCE58 \uD30C\uC77C\uC774 \uAE68\uC84C\uAC70\uB098 \uC774 PC\uAC00 \uB9C9\uC558\uC2B5\uB2C8\uB2E4. \uB2E4\uC2DC \uD574 \uC8FC\uC138\uC694.')
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $new)
        Remove-Item -LiteralPath $zip -Force
        foreach ($file in 'node\node.exe', 'app\server.mjs', 'windows\start.js') {
            if (-not (Test-Path -LiteralPath "$new\$file")) { throw "The package has no $file." }
        }
        $version = & "$new\node\node.exe" --version
        if ("$version" -notmatch '^v\d') { throw 'node.exe does not run.' }

        # "Claude Code could not be installed. Check the internet connection and try again."
        $why = $cannot + (K 'Claude Code\uB97C \uAE54 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. \uC778\uD130\uB137 \uC5F0\uACB0\uC744 \uD655\uC778\uD558\uACE0 \uB2E4\uC2DC \uD574 \uC8FC\uC138\uC694.')
        if (-not (Find-Claude)) {
            Say (K '2/3 Claude Code\uB97C \uC124\uCE58\uD569\uB2C8\uB2E4.')                     # "2/3 Installing Claude Code."
            Install-Claude
            if (-not (Find-Claude)) { throw "Claude Code is missing. See $data\logs\claude-install.log" }
        }

        Say (K '3/3 \uB300\uC2DC\uBCF4\uB4DC\uB97C \uCF2D\uB2C8\uB2E4.')                                # "3/3 Opening the dashboard."
        $why = $inUse
        $had = Test-Path -LiteralPath "$base\app\server.mjs"
        $touched = $true
        Stop-App
        [void](New-Item -ItemType Directory -Force -Path $old)
        foreach ($part in $parts) {
            if (Test-Path -LiteralPath "$base\$part") { Retry { [IO.Directory]::Move("$base\$part", "$old\$part") } }
            $swapped += $part
            Retry { [IO.Directory]::Move("$new\$part", "$base\$part") }
        }

        # "The icon could not be made."
        $why = $cannot + (K '\uC544\uC774\uCF58\uC744 \uB9CC\uB4E4 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4.')
        $icons | ForEach-Object { New-Icon $_ }

        # "The dashboard does not start."
        $why = $cannot + (K '\uB300\uC2DC\uBCF4\uB4DC\uAC00 \uCF1C\uC9C0\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4.')
        Start-App
        if (-not (Test-App)) { throw "The dashboard did not answer within 60 seconds. See $data\logs" }

        # Renaming first means a cut-off here never leaves a half-deleted .old to restore from.
        Retry { [IO.Directory]::Move($old, $trash) }
        $touched = $false
        $new, $trash | ForEach-Object { try { Remove-Tree $_ } catch { } }

        Say (K "\uC124\uCE58 \uB05D. \uBC14\uD0D5\uD654\uBA74\uC758 '\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC'\uB97C \uB204\uB974\uBA74 \uC5F4\uB9BD\uB2C8\uB2E4.")    # "Done. Click the icon on the desktop."
        return 0
    } catch {
        $detail = $_
        if ($touched) {
            try {
                Stop-App
                foreach ($part in $swapped) { Retry { Remove-Tree "$base\$part" } }
                Restore-Old
                if ($had) { Start-App } else { $icons | ForEach-Object { Remove-Item -LiteralPath $_ -Force -ErrorAction SilentlyContinue } }
            } catch { }
        }
        if (-not $Uninstall) {
            $new, $zip | ForEach-Object { try { Remove-Tree $_ } catch { } }
            if (Test-Path -LiteralPath "$base\app\server.mjs") { $why += K ' \uC4F0\uB358 \uAC83\uC740 \uADF8\uB300\uB85C \uC788\uC2B5\uB2C8\uB2E4.' }    # "What you had still works."
        }
        Say "detail: $detail"
        Say $why
        return 1
    } finally {
        if ($encoding) { try { [Console]::OutputEncoding = $encoding } catch { } }
    }
}

$shopkitCode = @(& $shopkit $Uninstall $shopkit.ToString())[-1]
if ($shopkitCode -ne 0) {
    # In a window someone opened by hand, "exit" would close it before the message can be read.
    if ([Environment]::GetCommandLineArgs().Count -gt 1) { exit 1 }
    $global:LASTEXITCODE = 1
}
