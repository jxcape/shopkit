# Removes the dashboard and its icons. The shop folder under the user's profile stays.
# build.ps1 puts install.ps1 next to this file; the removing itself is in there.
& (Join-Path $PSScriptRoot 'install.ps1') -Uninstall
exit $LASTEXITCODE
