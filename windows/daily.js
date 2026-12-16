// The hourly stock fetch in Task Scheduler: cscript.exe //nologo //E:JScript daily.js register|remove|query|run
// (Named "daily" from when it ran once a day: tasks already registered run "start.js --daily".)
// The task runs "start.js --daily" as the signed-in owner and only while they are signed in: no administrator rights, no stored password.
// When: 10 minutes after the owner signs in, and every hour on the hour. Starts missed while the PC was off or asleep run once,
// about 10 minutes after it is back (Task Scheduler's delay for late starts); the PC is never woken for it. The app itself skips a run
// when stock was read less than an hour ago or failures call for a longer wait, when the owner turned the switch off, before the
// first setup, or when the Cafe24 sign-in is gone (app/lib/auto.mjs).
// When this file asks for another schedule than a registered task has (query: every and want), the dashboard registers it again
// as it starts (app/lib/daily.mjs). So a PC that got a new version without the installer gets the new schedule too.
// Prints JSON. Keep this file plain ASCII: Windows Script Host reads it in the code page of the PC.

var shell = new ActiveXObject("WScript.Shell");
var files = new ActiveXObject("Scripting.FileSystemObject");

var home = files.GetParentFolderName(files.GetParentFolderName(WScript.ScriptFullName));
var script = home + "\\windows\\start.js";
var name = "\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC \uC7AC\uACE0 \uAC00\uC838\uC624\uAE30";    // Shop dashboard: fetch stock
var user = shell.ExpandEnvironmentStrings("%USERDOMAIN%\\%USERNAME%");

var LOGON = 9, DAILY = 2, EXEC = 0, INTERACTIVE = 3, CREATE_OR_UPDATE = 6, IGNORE_NEW = 2;
var EVERY = "PT1H";    // how often, all day long

function json(text) {
  return '"' + String(text).replace(/[^ !#-\[\]-~]/g, function (c) {
    return "\\u" + ("000" + c.charCodeAt(0).toString(16)).slice(-4);
  }) + '"';
}
function say(pairs) {
  var out = [];
  for (var k in pairs) if (pairs[k] !== null && pairs[k] !== undefined) out.push(json(k) + ":" + (typeof pairs[k] === "string" ? json(pairs[k]) : String(pairs[k])));
  WScript.StdOut.Write("{" + out.join(",") + "}");
}
function why(e) { return (e.number ? "0x" + (e.number >>> 0).toString(16) + " " : "") + e.message; }

// Ours: a task in the root folder whose action opens this folder's start.js. Another task of the same name is someone else's.
function ours(root) {
  var found = [], all = root.GetTasks(1);
  for (var i = 1; i <= all.Count; i++) {
    var task = all.Item(i);
    try {
      var actions = task.Definition.Actions;
      for (var j = 1; j <= actions.Count; j++) {
        if (String(actions.Item(j).Arguments).toLowerCase().indexOf(script.toLowerCase()) >= 0) { found.push(task); break; }
      }
    } catch (e) {}
  }
  return found;
}

function define(service, logon) {
  var task = service.NewTask(0);
  task.RegistrationInfo.Author = "\uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC";
  task.RegistrationInfo.Description = "PC\uAC00 \uCF1C\uC838 \uC788\uC73C\uBA74 1\uC2DC\uAC04\uB9C8\uB2E4 \uCE74\uD39824 \uC7AC\uACE0\uB97C \uCC3D \uC5C6\uC774 \uAC00\uC838\uC635\uB2C8\uB2E4. \uB9E4\uC7A5 \uB300\uC2DC\uBCF4\uB4DC \uC704\uCABD\uC758 '\uC790\uB3D9' \uC2A4\uC704\uCE58\uB97C \uB044\uBA74 \uC27D\uB2C8\uB2E4.";
  task.Principal.UserId = user;
  task.Principal.LogonType = INTERACTIVE;   // only while the owner is signed in, no password kept
  task.Principal.RunLevel = 0;              // no administrator rights
  var s = task.Settings;
  s.Enabled = true;
  s.StartWhenAvailable = true;              // a start missed while the PC was off or asleep runs soon after
  s.WakeToRun = false;
  s.RunOnlyIfNetworkAvailable = true;
  s.DisallowStartIfOnBatteries = false;
  s.StopIfGoingOnBatteries = false;
  s.MultipleInstances = IGNORE_NEW;
  // No time limit: if the owner opens the dashboard while this run is on, it is the same program and must not be stopped.
  // It ends by itself when the run is done, or 10 minutes after the dashboard is closed.
  s.ExecutionTimeLimit = "PT0S";
  s.IdleSettings.StopOnIdleEnd = false;
  if (logon) {
    var at = task.Triggers.Create(LOGON);
    at.UserId = user;
    at.Delay = "PT10M";
  }
  // Every day from 00:00, again every hour for a day: 00:00, 01:00, ... 23:00
  var day = task.Triggers.Create(DAILY);
  day.StartBoundary = "2026-01-01T00:00:00";
  day.DaysInterval = 1;
  day.Repetition.Interval = EVERY;
  day.Repetition.Duration = "P1D";
  day.Repetition.StopAtDurationEnd = false;
  var run = task.Actions.Create(EXEC);
  run.Path = shell.ExpandEnvironmentStrings("%SystemRoot%\\System32\\wscript.exe");
  // //B: if this folder is ever gone, Windows Script Host says nothing instead of showing a box every hour
  run.Arguments = '//B //nologo //E:JScript "' + script + '" --daily';
  run.WorkingDirectory = home;
  return task;
}

var what = WScript.Arguments.length ? WScript.Arguments(0) : "query";
try {
  var service = new ActiveXObject("Schedule.Service");
  service.Connect();
  var root = service.GetFolder("\\");
  var mine = ours(root);

  if (what === "register") {
    // Keep the name it already has. Then the plain name; another user of this PC may hold it, so then one with the user's name.
    var names = mine.length ? [mine[0].Name] : [name, name + " - " + shell.ExpandEnvironmentStrings("%USERNAME%")];
    var done = null, error = null;
    // A sign-in trigger may be refused on a locked-down PC. The daily one alone still works.
    for (var n = 0; n < names.length && !done; n++) {
      for (var logon = 1; logon >= 0 && !done; logon--) {
        try {
          root.RegisterTaskDefinition(names[n], define(service, logon === 1), CREATE_OR_UPDATE, user, null, INTERACTIVE);
          done = { name: names[n], logon: logon === 1 };
        } catch (e) { error = why(e); }
      }
    }
    for (var k = 1; k < mine.length; k++) { try { root.DeleteTask(mine[k].Name, 0); } catch (e) {} }   // only one
    if (done) say({ ok: true, name: done.name, logon: done.logon }); else say({ ok: false, error: error });
  } else if (what === "remove") {
    var gone = [], left = null;
    for (var r = 0; r < mine.length; r++) {
      try { root.DeleteTask(mine[r].Name, 0); gone.push(json(mine[r].Name)); } catch (e) { left = why(e); }
    }
    WScript.StdOut.Write('{"removed":[' + gone.join(",") + "]" + (left ? ',"error":' + json(left) : "") + "}");
  } else if (what === "run") {
    // Starts it now, as Task Scheduler would (tests use this).
    if (!mine.length) say({ ok: false }); else { mine[0].Run(null); say({ ok: true }); }
  } else {
    // What Task Scheduler keeps for it. The dashboard looks at ok, enabled, every and want; tests look at the rest.
    // every: how often the registered task repeats ("" if it does not, as before 0.3.16). want: what register would set now.
    if (!mine.length) say({ ok: false, want: EVERY });
    else {
      var t = mine[0], d = t.Definition, kinds = [], every = "";
      for (var g = 1; g <= d.Triggers.Count; g++) {
        var trigger = d.Triggers.Item(g);
        kinds.push(trigger.Type);
        if (trigger.Type === DAILY) every = String(trigger.Repetition.Interval || "");
      }
      var act = d.Actions.Item(1), s = d.Settings;
      say({
        ok: true, name: t.Name, enabled: t.Enabled, state: t.State, lastResult: t.LastTaskResult,
        triggers: kinds.join(","), every: every, want: EVERY, logonType: d.Principal.LogonType, runLevel: d.Principal.RunLevel,
        startWhenAvailable: s.StartWhenAvailable, wakeToRun: s.WakeToRun, batteries: !s.DisallowStartIfOnBatteries && !s.StopIfGoingOnBatteries,
        network: s.RunOnlyIfNetworkAvailable, path: act.Path, args: act.Arguments
      });
    }
  }
} catch (e) {
  say({ ok: false, error: why(e) });
}
