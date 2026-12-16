// Starts the update the owner asked for in the dashboard (app/lib/update.mjs): wscript.exe //B //E:JScript update.js
// It runs install.ps1 in update mode as the icon runs the dashboard (start.js): in a hidden console, so neither it nor what it runs
// shows a window, with what it prints kept in data\logs. This ends at once; the installer goes on after the dashboard has ended.
// What to run comes in the environment: SHOPKIT_UPDATE_SCRIPT (the copy of install.ps1 in data), SHOPKIT_UPDATE_LOG.
// The script is read and run as text, as the install line does (irm | iex), so a PC that blocks script files still updates.
// Keep this file plain ASCII: Windows Script Host reads it in the code page of the PC.

var shell = new ActiveXObject("WScript.Shell");
var env = shell.Environment("PROCESS");
var ps = shell.ExpandEnvironmentStrings("%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
var run = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "iex ([IO.File]::ReadAllText($env:SHOPKIT_UPDATE_SCRIPT))"';
shell.CurrentDirectory = shell.ExpandEnvironmentStrings("%SystemRoot%");
shell.Run('cmd.exe /d /s /c ""' + ps + '" ' + run + ' > "' + env("SHOPKIT_UPDATE_LOG") + '" 2>&1"', 0, false);
