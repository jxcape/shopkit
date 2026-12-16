# Packs shopkit-win-x64.zip: the official node.exe, the app, what windows/ needs and a copy of install.ps1. Runs on Windows with PowerShell 7.
param([string]$App = 'app', [string]$Out = 'shopkit-win-x64.zip')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PSNativeCommandUseErrorActionPreference = $true

# To move to a newer LTS, take both from https://nodejs.org/dist/<version>/SHASUMS256.txt
$nodeVersion = 'v26.15.0'
$nodeHash = '833569f1bb586ea2e7547383f02b5f1fc3fb70fd9204399c40625603c3794588'

$root = Split-Path $PSScriptRoot
$stage = Join-Path ([IO.Path]::GetTempPath()) "shopkit-$([guid]::NewGuid().ToString('N'))"
'node', 'windows' | ForEach-Object { New-Item -ItemType Directory -Path "$stage/$_" | Out-Null }

Invoke-WebRequest "https://nodejs.org/dist/$nodeVersion/win-x64/node.exe" -OutFile "$stage/node/node.exe"
$hash = (Get-FileHash "$stage/node/node.exe" -Algorithm SHA256).Hash
if ($hash -ne $nodeHash) { throw "node.exe has SHA256 $hash, expected $nodeHash" }
Invoke-WebRequest "https://raw.githubusercontent.com/nodejs/node/$nodeVersion/LICENSE" -OutFile "$stage/node/LICENSE"

Copy-Item (Join-Path $root $App) "$stage/app" -Recurse
# The preview (npm run preview) is for development on the maker's PC only; the owner's package never has it.
Remove-Item "$stage/app/preview" -Recurse -Force -ErrorAction SilentlyContinue
Push-Location "$stage/app"
npm ci --omit=optional --omit=dev --no-audit --no-fund
Pop-Location

'start.js', 'icon.js', 'daily.js', 'update.js', 'uninstall.ps1', 'shopkit.ico' | ForEach-Object { Copy-Item "$PSScriptRoot/$_" "$stage/windows/" }
# The dashboard updates itself with the same installer (app/lib/update.mjs runs windows\install.ps1 in update mode).
Copy-Item (Join-Path $root 'install.ps1') "$stage/windows/install.ps1"

# Windows PowerShell 5.1 cannot unpack paths over 260 characters, and the owner's folder takes up to about 80.
$long = Get-ChildItem $stage -Recurse -File | Where-Object { $_.FullName.Length - $stage.Length -gt 170 }
if ($long) { throw "Paths too long to unpack: $($long.FullName -join ', ')" }

$Out = [IO.Path]::GetFullPath($Out, $PWD)
Remove-Item $Out -ErrorAction SilentlyContinue
[IO.Compression.ZipFile]::CreateFromDirectory($stage, $Out)
Remove-Item $stage -Recurse -Force
'{0}: {1:N1} MB' -f $Out, ((Get-Item $Out).Length / 1MB)
