// Puts the dashboard's icon where the owner looks for it: cscript.exe //nologo //E:JScript icon.js [desktop] [start]
// Prints where each one is, as JSON. Something else under the same name is left alone.
// Keep this file plain ASCII: Windows Script Host reads it in the code page of the PC.

var shell = new ActiveXObject("WScript.Shell");
var files = new ActiveXObject("Scripting.FileSystemObject");
var explorer = new ActiveXObject("Shell.Application");

var home = files.GetParentFolderName(files.GetParentFolderName(WScript.ScriptFullName));
var script = home + "\\windows\\start.js";
var made = home + "\\data\\icon.lnk";
var name = "\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC";    // Shop dashboard
var places = { desktop: "Desktop", start: "Programs" };

// WScript.Shell cannot store names outside the code page of the PC, so Explorer's own part reads and writes links.
function link(file) {
  return explorer.NameSpace(files.GetParentFolderName(file)).ParseName(files.GetFileName(file)).GetLink;
}

function ours(file) {
  try { return link(file).Arguments.toLowerCase().indexOf(script.toLowerCase()) >= 0; } catch (e) { return false; }
}

// Built elsewhere and copied when complete: Explorer shows a blank picture for a half-made one.
function make() {
  files.CreateTextFile(made, true).Close();
  var icon = link(made);
  icon.Path = shell.ExpandEnvironmentStrings("%SystemRoot%\\System32\\wscript.exe");
  icon.Arguments = '//nologo //E:JScript "' + script + '"';
  icon.WorkingDirectory = home;
  icon.SetIconLocation(home + "\\windows\\shopkit.ico", 0);
  icon.Save(made);
}

function put(folder) {
  if (!files.FolderExists(folder)) files.CreateFolder(folder);
  var file, n = 1;
  do {
    file = folder + "\\" + name + (n > 1 ? " " + n : "") + ".lnk";
    n++;
  } while (files.FileExists(file) && !ours(file));
  files.CopyFile(made, file, true);
  return file;
}

function json(text) {
  return '"' + String(text).replace(/[^ !#-\[\]-~]/g, function (c) {
    return "\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4);
  }) + '"';
}

var out = [], error = null;
for (var i = 0; i < WScript.Arguments.length; i++) {
  var place = WScript.Arguments(i);
  try {
    make();
    out.push(json(place) + ":" + json(put(shell.SpecialFolders(places[place]))));
  } catch (e) {
    error = e.message;
  }
}
if (error !== null) out.push('"error":' + json(error));
// Some people hide every icon on the desktop.
try {
  if (shell.RegRead("HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced\\HideIcons") === 1) out.push('"hidden":true');
} catch (e) {}
WScript.StdOut.Write("{" + out.join(",") + "}");
