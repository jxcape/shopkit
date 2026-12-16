# What a person would see on the screen while something runs, and what that run costs. Dot-source it: . "$PSScriptRoot\screen.ps1"
#   Start-Watch; ...run it...; $seen = Stop-Watch
# Windows: every top-level window without an owner that has the visible mark, looked at every 5 ms (shorter than one frame at
# 60 Hz, so a black window that flashes for a frame is caught). It is judged as app/test/cafe24.test.mjs judges it: cloaked when DWM
# hides it (headless Chrome and Edge make their windows so), empty when it has no size, otherwise shown. Windows already shown
# when the watch starts are left out.
# Cost: the processes of the run, that is the first wscript.exe started after Start-Watch and everything started under it
# (cmd, conhost, node, cscript, the browser and its helpers). CPU time and the working set are read every 100 ms; a process that
# ends between two reads loses its last 100 ms, so CPU time is a little low.
# Keep this file plain ASCII: Windows PowerShell 5.1 reads a file without a BOM in the code page of the PC.

Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class ShopkitScreen {
    delegate bool Each(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(Each f, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int c, ref Basic b, int n, out int r);
    struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct Basic { public IntPtr Exit, Peb, Affinity, Priority, Id, Parent; }

    class Proc { public string Name; public int Parent; public double Cpu; public long Ws, Private; public long First, Last; }

    static Thread thread;
    static volatile bool stop;
    static HashSet<string> names;
    static DateTime started;
    static Stopwatch clock;
    static HashSet<IntPtr> before, reported;
    static Dictionary<IntPtr, uint> cloaked;
    static List<string> lines;
    static Dictionary<int, Proc> procs;
    static int root;
    static long peak, peakAt, peakPrivate;

    // cloaked, empty or shown, as app/test/cafe24.test.mjs; null for a window that is not a visible top-level one without an owner
    static string Kind(IntPtr h, out RECT r) {
        r = new RECT();
        if (!IsWindowVisible(h) || GetWindow(h, 4) != IntPtr.Zero) return null;
        int cloak; bool known = DwmGetWindowAttribute(h, 14, out cloak, 4) == 0;
        bool placed = GetWindowRect(h, out r);
        return known && cloak != 0 ? "cloaked" : placed && (r.R <= r.L || r.B <= r.T) ? "empty" : "shown";
    }

    static int ParentOf(Process p) {
        try { Basic b = new Basic(); int n; if (NtQueryInformationProcess(p.Handle, 0, ref b, Marshal.SizeOf(b), out n) == 0) return b.Parent.ToInt32(); } catch { }
        return 0;
    }

    static bool Ours(int pid) {
        for (int i = 0; i < 30 && pid != 0; i++) {
            if (pid == root) return true;
            Proc p; if (!procs.TryGetValue(pid, out p)) return false;
            pid = p.Parent;
        }
        return false;
    }

    static void Windows() {
        long ms = clock.ElapsedMilliseconds;
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            if (before.Contains(h) || reported.Contains(h)) return true;
            RECT r; string kind = Kind(h, out r);
            if (kind == "cloaked" && !cloaked.ContainsKey(h)) { uint owner; GetWindowThreadProcessId(h, out owner); cloaked[h] = owner; }
            if (kind != "shown") return true;
            reported.Add(h);
            uint pid; GetWindowThreadProcessId(h, out pid);
            string name = "?";
            try {
                using (Process p = Process.GetProcessById((int)pid)) {
                    name = p.ProcessName.ToLowerInvariant();
                    // a process that lives less than 100 ms may never be read by Sample(): keep where it came from now
                    if (!procs.ContainsKey(p.Id)) { Proc i = new Proc(); i.Name = name; i.Parent = ParentOf(p); i.First = ms; i.Last = ms; procs[p.Id] = i; }
                }
            } catch { }
            StringBuilder c = new StringBuilder(256); GetClassName(h, c, 256);
            StringBuilder t = new StringBuilder(256); GetWindowText(h, t, 256);
            lines.Add("window\t" + ms + "\t" + pid + "\t" + name + "\t" + c + "\t" + t + "\t" + r.L + "," + r.T + "," + r.R + "," + r.B + (IsWindow(h) ? "" : " gone"));
            return true;
        }, IntPtr.Zero);
    }

    static void Sample() {
        long ms = clock.ElapsedMilliseconds, total = 0, totalPrivate = 0;
        foreach (Process p in Process.GetProcesses()) {
            try {
                string n = p.ProcessName.ToLowerInvariant();
                if (!names.Contains(n)) continue;
                Proc i;
                if (!procs.TryGetValue(p.Id, out i)) {
                    DateTime at; try { at = p.StartTime; } catch { continue; }
                    if (at < started.AddSeconds(-1)) continue;
                    i = new Proc(); i.Name = n; i.Parent = ParentOf(p); i.First = ms;
                    procs[p.Id] = i;
                    if (root == 0 && n == "wscript") root = p.Id;
                }
                i.Cpu = Math.Max(i.Cpu, p.TotalProcessorTime.TotalMilliseconds);
                long ws = p.WorkingSet64;
                i.Ws = Math.Max(i.Ws, ws);
                i.Private = Math.Max(i.Private, p.PrivateMemorySize64);
                i.Last = ms;
                if (root != 0 && Ours(p.Id)) { total += ws; totalPrivate += p.PrivateMemorySize64; }
            } catch { } finally { p.Dispose(); }
        }
        if (total > peak) { peak = total; peakAt = ms; }
        if (totalPrivate > peakPrivate) peakPrivate = totalPrivate;
    }

    public static void Start(string[] watch) {
        names = new HashSet<string>(watch);
        started = DateTime.Now;
        clock = Stopwatch.StartNew();
        before = new HashSet<IntPtr>(); reported = new HashSet<IntPtr>(); cloaked = new Dictionary<IntPtr, uint>();
        lines = new List<string>(); procs = new Dictionary<int, Proc>();
        root = 0; peak = 0; peakAt = 0; peakPrivate = 0; stop = false;
        EnumWindows(delegate (IntPtr h, IntPtr l) { RECT r; if (Kind(h, out r) == "shown") before.Add(h); return true; }, IntPtr.Zero);
        thread = new Thread(delegate () {
            long next = 0;
            while (!stop) {
                Windows();
                if (clock.ElapsedMilliseconds >= next) { Sample(); next = clock.ElapsedMilliseconds + 100; }
                Thread.Sleep(5);
            }
        });
        thread.IsBackground = true;
        thread.Start();
    }

    // window <ms> <pid> <name> <class> <title> <rect>, proc <pid> <name> <parent> <ours 1|0> <cpu ms> <peak working set MB> <private MB> <first ms> <last ms>,
    // peak <working set MB of the run at once> <ms> <private MB of the run at once>, cloaked <windows of the run DWM kept hidden>, root <pid>
    public static string[] Stop() {
        stop = true;
        thread.Join();
        List<string> o = new List<string>(lines);
        foreach (KeyValuePair<int, Proc> e in procs) {
            Proc p = e.Value;
            o.Add("proc\t" + e.Key + "\t" + p.Name + "\t" + p.Parent + "\t" + (Ours(e.Key) ? 1 : 0) + "\t" + Math.Round(p.Cpu) + "\t" +
                Math.Round(p.Ws / 1048576.0, 1) + "\t" + Math.Round(p.Private / 1048576.0, 1) + "\t" + p.First + "\t" + p.Last);
        }
        o.Add("peak\t" + Math.Round(peak / 1048576.0, 1) + "\t" + peakAt + "\t" + Math.Round(peakPrivate / 1048576.0, 1));
        int hidden = 0;
        foreach (KeyValuePair<IntPtr, uint> e in cloaked) if (Ours((int)e.Value)) hidden++;
        o.Add("cloaked\t" + hidden);
        o.Add("root\t" + root);
        return o.ToArray();
    }
}
'@

$script:watchNames = 'wscript', 'cscript', 'cmd', 'conhost', 'openconsole', 'windowsterminal', 'node', 'powershell', 'pwsh', 'chrome', 'msedge'

function Start-Watch { [ShopkitScreen]::Start([string[]]$script:watchNames) }

# Windows: every new shown window. Ours: those of the run's processes (a console window counts for the program in it).
# Cpu (ms), Peak and PeakPrivate (MB: working set, and private bytes, of the run's processes together at their largest) cover the
# run's processes; Seconds is from the first to the last time one of them was seen. Working sets count memory the browser's
# processes share once for each, so Peak is more than the run takes from the PC; private bytes are what is its own.
function Stop-Watch {
    $lines = @([ShopkitScreen]::Stop())
    $procs = @($lines | Where-Object { $_ -like "proc`t*" } | ForEach-Object {
        $f = $_ -split "`t"
        [pscustomobject]@{ Id = [int]$f[1]; Name = $f[2]; Parent = [int]$f[3]; Ours = $f[4] -eq '1'; Cpu = [double]$f[5]; Ws = [double]$f[6]; Private = [double]$f[7]; First = [long]$f[8]; Last = [long]$f[9] }
    })
    $ours = @($procs | Where-Object { $_.Ours })
    $windows = @($lines | Where-Object { $_ -like "window`t*" } | ForEach-Object {
        $f = $_ -split "`t"
        [pscustomobject]@{ Ms = [long]$f[1]; Id = [int]$f[2]; Name = $f[3]; Class = $f[4]; Title = $f[5]; Rect = $f[6] }
    })
    $mine = @($ours | ForEach-Object { $_.Id })
    $peak = ($lines | Where-Object { $_ -like "peak`t*" }) -split "`t"
    [pscustomobject]@{
        Windows = $windows
        Ours = @($windows | Where-Object { $mine -contains $_.Id })
        Cloaked = [int](($lines | Where-Object { $_ -like "cloaked`t*" }) -split "`t")[1]
        Procs = $ours
        Cpu = [double](($ours | Measure-Object Cpu -Sum).Sum)
        Peak = [double]$peak[1]
        PeakPrivate = [double]$peak[3]
        Seconds = if ($ours) { (($ours | Measure-Object Last -Maximum).Maximum - ($ours | Measure-Object First -Minimum).Minimum) / 1000 } else { 0 }
    }
}

function Show-Watch($seen) {
    $seen.Windows | ForEach-Object { Write-Output ("        window at {0} ms: {1} {2} class={3} '{4}' {5}" -f $_.Ms, $_.Id, $_.Name, $_.Class, $_.Title, $_.Rect) }
    Write-Output ('        cost: {0:N1} s, CPU {1:N0} ms, at most {2:N0} MB working set / {3:N0} MB private at once, {4} processes; its windows DWM kept hidden: {5}' -f $seen.Seconds, $seen.Cpu, $seen.Peak, $seen.PeakPrivate, $seen.Procs.Count, $seen.Cloaked)
    $seen.Procs | Group-Object Name | ForEach-Object {
        Write-Output ('          {0} x{1}: CPU {2:N0} ms, working set up to {3:N0} MB each' -f $_.Name, $_.Count, ($_.Group | Measure-Object Cpu -Sum).Sum, ($_.Group | Measure-Object Ws -Maximum).Maximum)
    }
}
