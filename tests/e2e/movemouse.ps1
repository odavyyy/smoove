# Moves the real cursor with SendInput (absolute) so the low-level hook sees it.
param([string]$Points)
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class M {
  [StructLayout(LayoutKind.Sequential)] public struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct IN { public uint type; public MI mi; }
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, IN[] i, int size);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  public static void Move(int x, int y) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    var i = new IN[1]; i[0].type = 0;
    i[0].mi.dx = (int)((x - vx) * 65535.0 / (vw - 1)); i[0].mi.dy = (int)((y - vy) * 65535.0 / (vh - 1));
    i[0].mi.flags = 0x0001 | 0x8000 | 0x4000;
    SendInput(1, i, Marshal.SizeOf(typeof(IN)));
  }
}
"@
foreach ($p in $Points.Split(';')) { $xy = $p.Split(','); [M]::Move([int]$xy[0], [int]$xy[1]); Start-Sleep -Milliseconds 700 }
