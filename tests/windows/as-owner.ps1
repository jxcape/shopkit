# Runs e2e.ps1 as a new user: no administrator rights, Korean and a space in the profile path.
# For a throwaway CI machine. Needs administrator rights and PowerShell 7.
param(
    [Parameter(Mandatory)][string]$Zip,
    [Parameter(Mandatory)][string]$Url,
    [Parameter(Mandatory)][ValidateSet('powershell', 'pwsh')][string]$Shell
)

$ErrorActionPreference = 'Stop'
$user = '매장 주인'
$work = 'C:\shopkit-test'

$password = ConvertTo-SecureString "Aa1!$([guid]::NewGuid())" -AsPlainText -Force
New-LocalUser -Name $user -Password $password | Out-Null
Add-LocalGroupMember -Group Users -Member $user

New-Item -ItemType Directory -Force $work | Out-Null
Copy-Item "$PSScriptRoot\*" $work -Recurse
Copy-Item $Zip "$work\shopkit.zip"
icacls $work /grant '*S-1-5-32-545:(OI)(CI)F' /T /Q | Out-Null

$command = "try { & '$work\e2e.ps1' -Zip '$work\shopkit.zip' -Url '$Url' -Shell $Shell *> '$work\log.txt'; exit `$LASTEXITCODE } " +
    "catch { `$_ | Out-String | Set-Content '$work\error.txt' -Encoding UTF8; exit 1 }"
$process = Start-Process -FilePath (Get-Command $Shell -CommandType Application | Select-Object -First 1).Source `
    -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))) `
    -Credential ([pscredential]::new($user, $password)) -LoadUserProfile -UseNewEnvironment -WorkingDirectory $work -PassThru
$finished = $process.WaitForExit(15 * 60 * 1000)
Get-Content "$work\log.txt"
Get-Content "$work\error.txt" -ErrorAction SilentlyContinue
if (-not $finished) { throw 'The test did not end within 15 minutes.' }
exit $process.ExitCode
