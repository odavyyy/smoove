# Mouse e teclado "humanos" para a gravação do README: movimentos com curva e
# aceleração, cliques e digitação real (SendInput). Uso: -Script "m 800 400 600;c;w 500;t Olá"
param([string]$Script)
Add-Type @"
using System; using System.Diagnostics; using System.Threading; using System.Runtime.InteropServices;
public static class D {
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, scan; public uint flags, time; public IntPtr extra; int pad1, pad2; }
  [StructLayout(LayoutKind.Explicit)] struct IN { [FieldOffset(0)] public uint type; [FieldOffset(8)] public MI mi; [FieldOffset(8)] public KI ki; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, IN[] i, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint p);
  public struct POINT { public int X, Y; }
  static void Send(IN x) { SendInput(1, new[] { x }, Marshal.SizeOf(typeof(IN))); }
  static void At(double x, double y) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    var i = new IN(); i.type = 0; i.mi.dx = (int)Math.Round((x - vx) * 65535.0 / (vw - 1)); i.mi.dy = (int)Math.Round((y - vy) * 65535.0 / (vh - 1)); i.mi.flags = 0x0001 | 0x8000 | 0x4000; Send(i);
  }
  public static void Move(double tx, double ty, int ms, int seed) {
    timeBeginPeriod(1); POINT p; GetCursorPos(out p); double sx = p.X, sy = p.Y;
    var r = new Random(seed); double dx = tx - sx, dy = ty - sy, len = Math.Sqrt(dx*dx + dy*dy) + 1e-6;
    double bend = (r.NextDouble() - 0.5) * 0.35 * len; double cx = sx + dx*0.5 - dy/len*bend, cy = sy + dy*0.5 + dx/len*bend;
    var sw = Stopwatch.StartNew();
    for (;;) { double t = Math.Min(1, sw.Elapsed.TotalMilliseconds / ms); double e = t < 0.5 ? 4*t*t*t : 1 - Math.Pow(-2*t + 2, 3) / 2;
      double u = 1 - e; At(u*u*sx + 2*u*e*cx + e*e*tx, u*u*sy + 2*u*e*cy + e*e*ty); if (t >= 1) break; Thread.Sleep(4); }
  }
  public static void Click() { var i = new IN(); i.type = 0; i.mi.flags = 0x0002; Send(i); Thread.Sleep(70); i.mi.flags = 0x0004; Send(i); }
  public static void Type(string s, int seed) { var r = new Random(seed);
    foreach (char ch in s) { var i = new IN(); i.type = 1; i.ki.scan = ch; i.ki.flags = 0x0004; Send(i); i.ki.flags = 0x0004 | 0x0002; Send(i); Thread.Sleep(45 + r.Next(70)); } }
}
"@
$seed = 7
foreach ($cmd in $Script.Split(';')) {
  $a = $cmd.Trim().Split(' ', 2); if (-not $a[0]) { continue }
  switch ($a[0]) {
    'm' { $v = $a[1].Split(' '); [D]::Move([double]$v[0], [double]$v[1], [int]$v[2], $seed); $seed++ }
    'c' { [D]::Click() }
    'w' { Start-Sleep -Milliseconds ([int]$a[1]) }
    't' { [D]::Type($a[1], $seed); $seed++ }
  }
}
