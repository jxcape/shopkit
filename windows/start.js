// What the icon runs: wscript.exe //E:JScript start.js
// Starts the dashboard without a console window and keeps what it prints in data\logs.
// The once-a-day task (daily.js) runs it with --daily: no browser and no message, the run is left to the app (server.mjs --daily).
// Keep this file plain ASCII: Windows Script Host reads it in the code page of the PC.

var shell = new ActiveXObject("WScript.Shell");
var files = new ActiveXObject("Scripting.FileSystemObject");

var home = files.GetParentFolderName(files.GetParentFolderName(WScript.ScriptFullName));
var daily = false;
for (var i = 0; i < WScript.Arguments.length; i++) if (WScript.Arguments(i) === "--daily") daily = true;
var kind = daily ? "daily" : "start";
var logs = home + "\\data\\logs";
if (!files.FolderExists(home + "\\data")) files.CreateFolder(home + "\\data");
if (!files.FolderExists(logs)) files.CreateFolder(logs);

// One log for each start: the one in use cannot be written by a second start.
var old = [];
for (var all = new Enumerator(files.GetFolder(logs).Files); !all.atEnd(); all.moveNext()) {
  if (new RegExp("^" + kind + "-\\d+\\.log$").test(all.item().Name)) old.push(all.item().Path);
}
old.sort();
while (old.length > 9) {
  try { files.DeleteFile(old.shift()); } catch (e) {}
}
// While an installer moves the parts (install.ps1, also when the dashboard updates itself), data\swap.txt holds its process id.
// Wait for it. One left by an installer that is gone (the PC went off half way) means some parts are new and some old:
// put back all that it moved to .old, so the version that was there opens, and let the dashboard say the update did not happen.
var mark = home + "\\data\\swap.txt";
function mover() {
  try {
    if (!files.FileExists(mark)) return null;
    var text = files.OpenTextFile(mark, 1);
    var id = text.AtEndOfStream ? "" : text.ReadAll();
    text.Close();
    id = id.replace(/\s+/g, "");
    if (!/^\d+$/.test(id)) return false;
    var found = GetObject("winmgmts:").ExecQuery("SELECT Name FROM Win32_Process WHERE ProcessId = " + id);
    for (var all = new Enumerator(found); !all.atEnd(); all.moveNext()) {
      if (/^(powershell|pwsh)\.exe$/i.test(all.item().Name)) return true;
    }
    return false;
  } catch (e) { return null; }
}
for (var wait = 0; wait < 120 && mover() === true; wait++) WScript.Sleep(1000);
if (mover() === false) {
  // windows (where this file runs from) goes last; whatever cannot be put back now is left with the mark for the installer.
  var parts = ["node", "app", "windows"], done = true;
  for (var p = 0; p < parts.length; p++) {
    var part = home + "\\" + parts[p], kept = home + "\\.old\\" + parts[p];
    try {
      if (files.FolderExists(kept)) {
        if (files.FolderExists(part)) files.DeleteFolder(part, true);
        files.MoveFolder(kept, part);
      }
    } catch (e) { done = false; }
  }
  try {
    var left = home + "\\.old";
    if (done && files.FolderExists(left) && files.GetFolder(left).SubFolders.Count + files.GetFolder(left).Files.Count === 0) files.DeleteFolder(left, true);
    if (done) files.DeleteFile(mark, true);
    var step = files.CreateTextFile(home + "\\data\\update-step.txt", true);
    step.Write("fail other");
    step.Close();
  } catch (e) {}
}

var started = new Date().getTime();
var log = logs + "\\" + kind + "-" + started + ".log";

shell.Environment("PROCESS")("SHOPKIT_HOME") = home;
shell.CurrentDirectory = home;
var command = '""' + home + '\\node\\node.exe" app\\server.mjs ' + (daily ? "--daily" : "--open") + ' > "' + log + '" 2>&1"';
var code = shell.Run("cmd.exe /d /s /c " + command, 0, true);

shell.CurrentDirectory = shell.ExpandEnvironmentStrings("%SystemRoot%");    // lets the folder be removed

// Only a failure right at the start is worth a message. -1 means the installer ended it to update.
if (!daily && code !== 0 && code !== -1 && new Date().getTime() - started < 20000) {
  // "The dashboard could not open. Tell Claude 'the dashboard does not open'." / "Shop dashboard"
  shell.Popup("\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC\uB97C \uC5F4\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.\n" +
    "Claude\uC5D0\uAC8C '\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC\uAC00 \uC548 \uC5F4\uB824'\uB77C\uACE0 \uB9D0\uD574 \uC8FC\uC138\uC694.\n\n" + log,
    0, "\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC", 48);
}
WScript.Quit(code);
