/** What Windows is asked to run: one script, told what to do on its input and
 *  answering in JSON.
 *
 * Windows PowerShell 5.1 rather than 7, because it is on every machine. Positions are in the picture's own grid, which is the
 * screen at 100%, and are scaled up here where the scale is known.
 */
export const WINDOWS_DESK = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$ask = [Console]::In.ReadToEnd() | ConvertFrom-Json

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Desk {
  [StructLayout(LayoutKind.Sequential)] struct MouseInput { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KeyInput { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct Either { [FieldOffset(0)] public MouseInput mouse; [FieldOffset(0)] public KeyInput key; }
  [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public Either u; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, Input[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int how);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern uint GetDpiForSystem();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
  public static string Title(IntPtr window) { var text = new StringBuilder(512); GetWindowText(window, text, 512); return text.ToString(); }
  static bool Mouse(uint flags, uint data) {
    var one = new Input[1]; one[0].type = 0; one[0].u.mouse.flags = flags; one[0].u.mouse.data = data;
    return SendInput(1, one, Marshal.SizeOf(typeof(Input))) == 1;
  }
  public static bool Down(bool right) { return Mouse(right ? 0x8u : 0x2u, 0); }
  public static bool Up(bool right) { return Mouse(right ? 0x10u : 0x4u, 0); }
  public static bool Wheel(int amount) { return Mouse(0x800, unchecked((uint)amount)); }
  public static bool Key(ushort vk, bool up) {
    var one = new Input[1]; one[0].type = 1; one[0].u.key.vk = vk; one[0].u.key.flags = up ? 2u : 0u;
    if ((vk >= 0x21 && vk <= 0x2E) || vk == 0x5B) one[0].u.key.flags |= 1u;
    return SendInput(1, one, Marshal.SizeOf(typeof(Input))) == 1;
  }
  public static bool Letter(char letter) {
    var two = new Input[2];
    for (int i = 0; i < 2; i++) { two[i].type = 1; two[i].u.key.scan = letter; two[i].u.key.flags = i == 0 ? 4u : 6u; }
    return SendInput(2, two, Marshal.SizeOf(typeof(Input))) == 2;
  }
}

// UI Automation as Windows itself serves it. The managed wrapper cannot see
// inside an ordinary Win32 window from a script. Unused slots keep the order.
[ComImport, Guid("352ffba8-0973-437c-a61f-f64cafd81df9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ICondition { }
[ComImport, Guid("b32a92b5-bc25-4078-9c08-d7ee95c48e03"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ICache { void AddProperty(int id); }
[ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IElements { int Length(); IElement At(int index); }
[ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IElement {
  void SetFocus(); void _2(); void _3(); void _4(); void _5(); IElements FindAll(int scope, ICondition condition, ICache cache); void _7(); void _8(); void _9();
  object Cached(int id); void _11(); void _12(); void _13(); [return: MarshalAs(UnmanagedType.IUnknown)] object Pattern(int id);
}
[ComImport, Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IAutomation {
  void _1(); void _2(); void _3(); IElement FromHandle(IntPtr window); void _5(); void _6(); void _7(); void _8(); void _9(); void _10(); void _11(); void _12(); void _13(); void _14(); void _15(); ICondition ControlView(); void _17(); ICache Cache();
}
[ComImport, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IInvoke { void Invoke(); }
[ComImport, Guid("a94cd8b1-0844-4cd6-9d2d-640537ab39e9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IValue { void Set([MarshalAs(UnmanagedType.BStr)] string value); void _2(); int ReadOnly(); }
[ComImport, Guid("94cf8058-9b8d-4ab9-8bfd-4cd0a33c8c70"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IToggle { void Toggle(); }
[ComImport, Guid("a8efa66a-0fda-421a-9194-38021f3578ea"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISelect { void Select(); }
[ComImport, Guid("619be086-1f4e-4ee4-bafa-210128738730"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IExpand { void Expand(); void Collapse(); int State(); }
[ComImport, Guid("828055ad-355b-4435-86d5-3b51c14a9b1b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ILegacy { void _1(); void Default(); void Set([MarshalAs(UnmanagedType.LPWStr)] string value); }

public class Thing {
  public string role, name; public bool secret; IElement element;
  static readonly Dictionary<int, string> Roles = new Dictionary<int, string> {
    { 50000, "Button" }, { 50002, "CheckBox" }, { 50003, "ComboBox" }, { 50004, "Edit" }, { 50005, "Hyperlink" }, { 50007, "ListItem" }, { 50011, "MenuItem" },
    { 50013, "RadioButton" }, { 50019, "TabItem" }, { 50024, "TreeItem" }, { 50029, "DataItem" }, { 50030, "Document" }, { 50031, "SplitButton" } };
  public static List<Thing> In(IntPtr window, int most) {
    var automation = (IAutomation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("ff48dba4-60ef-4201-aa87-54103eef594e")));
    var cache = automation.Cache();
    foreach (var id in new[] { 30003, 30005, 30013, 30019, 30022 }) cache.AddProperty(id);
    var all = automation.FromHandle(window).FindAll(4, automation.ControlView(), cache);
    var found = new List<Thing>();
    for (int i = 0, n = all.Length(); i < n && found.Count < most; i++) {
      var one = all.At(i);
      string role;
      if (!Roles.TryGetValue((int)one.Cached(30003), out role) || (bool)one.Cached(30022)) continue;
      var name = one.Cached(30005) as string;
      if (string.IsNullOrWhiteSpace(name)) name = one.Cached(30013) as string;
      if (string.IsNullOrWhiteSpace(name)) { if (role != "Edit" && role != "Document") continue; name = "unnamed"; }
      found.Add(new Thing { role = role, name = System.Text.RegularExpressions.Regex.Replace(name, "\\s+", " ").Trim(), secret = (bool)one.Cached(30019), element = one });
    }
    return found;
  }
  T As<T>(int id) where T : class { try { return element.Pattern(id) as T; } catch { return null; } }
  public string Focus() { element.SetFocus(); return "DID"; }
  public string Fill(string value) {
    if (secret) return "SECRET";
    var box = As<IValue>(10002);
    if (box != null && box.ReadOnly() == 0) { box.Set(value); return "DID"; }
    return "NOACTION";
  }
  public string Press() {
    var invoke = As<IInvoke>(10000); if (invoke != null) { invoke.Invoke(); return "DID"; }
    var toggle = As<IToggle>(10015); if (toggle != null) { toggle.Toggle(); return "DID"; }
    var select = As<ISelect>(10010); if (select != null) { select.Select(); return "DID"; }
    var expand = As<IExpand>(10005); if (expand != null) { if (expand.State() == 1) expand.Collapse(); else expand.Expand(); return "DID"; }
    var legacy = As<ILegacy>(10018); if (legacy != null) { legacy.Default(); return "DID"; }
    return "NOACTION";
  }
}
'@
[void][Desk]::SetProcessDpiAwarenessContext([IntPtr](-4))
$scale = [Desk]::GetDpiForSystem() / 96.0

function Answer($what) { [Console]::Out.Write((ConvertTo-Json -InputObject $what -Compress -Depth 6)); exit 0 }

function Get-Open {
  Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' } | ForEach-Object {
    $called = $_.ProcessName
    try { if ($_.MainModule.FileVersionInfo.FileDescription) { $called = $_.MainModule.FileVersionInfo.FileDescription } } catch { }
    if ($_.ProcessName -eq 'ApplicationFrameHost') { $called = $_.MainWindowTitle }
    [pscustomobject]@{ name = $called; process = $_.ProcessName; title = $_.MainWindowTitle; window = $_.MainWindowHandle }
  }
}

function Get-Front {
  $window = [Desk]::GetForegroundWindow()
  if ($window -eq [IntPtr]::Zero) { return $null }
  $found = Get-Open | Where-Object { $_.window -eq $window } | Select-Object -First 1
  if ($found) { return $found }
  $owner = [uint32]0
  [void][Desk]::GetWindowThreadProcessId($window, [ref]$owner)
  $process = Get-Process -Id $owner -ErrorAction SilentlyContinue
  [pscustomobject]@{ name = $process.ProcessName; process = $process.ProcessName; title = [Desk]::Title($window); window = $window }
}

function Find-App([string]$name) {
  if ($name -eq '') { return Get-Front }
  $bare = $name -replace '\.exe$', ''
  $open = @(Get-Open)
  foreach ($test in @(
    { $_.name -eq $bare -or $_.process -eq $bare },
    { $_.title -eq $bare },
    { $_.name -like "*$bare*" -or $_.process -like "*$bare*" },
    { $_.title -like "*$bare*" })) {
    $found = $open | Where-Object $test | Select-Object -First 1
    if ($found) { return $found }
  }
  return $null
}

function Show-App($app) {
  if ([Desk]::IsIconic($app.window)) { [void][Desk]::ShowWindow($app.window, 9) }
  # Windows only lets the last thing touched hand over the front; a tap of Alt counts.
  [void][Desk]::Key(0x12, $false); [void][Desk]::Key(0x12, $true)
  [void][Desk]::SetForegroundWindow($app.window)
  Start-Sleep -Milliseconds 250
}

function Move-To($x, $y) { [void][Desk]::SetCursorPos([int][math]::Round($x * $scale), [int][math]::Round($y * $scale)); Start-Sleep -Milliseconds 40 }
function Press-Mouse([bool]$right) { $went = [Desk]::Down($right); Start-Sleep -Milliseconds 30; [void][Desk]::Up($right); return $went }

function Invoke-Step($step) {
  switch ($step.kind) {
    'click' {
      Move-To $step.x $step.y
      $went = Press-Mouse ($step.how -eq 'right')
      if ($step.how -eq 'double') { Start-Sleep -Milliseconds 60; $went = Press-Mouse $false }
      if ($went) { return 'DID' } else { return 'BLOCKED' }
    }
    'move' { Move-To $step.x $step.y; return 'DID' }
    'drag' {
      Move-To $step.x $step.y
      if (-not [Desk]::Down($false)) { return 'BLOCKED' }
      foreach ($part in 1..12) {
        Move-To ($step.x + ($step.toX - $step.x) * $part / 12) ($step.y + ($step.toY - $step.y) * $part / 12)
      }
      [void][Desk]::Up($false)
      return 'DID'
    }
    'type' {
      $text = $step.text -replace "\r\n?", [string][char]10
      foreach ($letter in $text.ToCharArray()) {
        if ($letter -eq [char]10) { $went = [Desk]::Key(0x0D, $false); [void][Desk]::Key(0x0D, $true) } else { $went = [Desk]::Letter($letter) }
        if (-not $went) { return 'BLOCKED' }
        Start-Sleep -Milliseconds 4
      }
      return 'DID'
    }
    'key' {
      foreach ($held in $step.held) { [void][Desk]::Key([uint16]$held, $false) }
      $went = [Desk]::Key([uint16]$step.vk, $false); [void][Desk]::Key([uint16]$step.vk, $true)
      foreach ($held in $step.held) { [void][Desk]::Key([uint16]$held, $true) }
      if ($went) { return 'DID' } else { return 'BLOCKED' }
    }
    'scroll' {
      if ($null -ne $step.x) { Move-To $step.x $step.y }
      foreach ($notch in 1..([int]$step.amount * 4)) { $went = [Desk]::Wheel([int]$step.way * 120); Start-Sleep -Milliseconds 15 }
      if ($went) { return 'DID' } else { return 'BLOCKED' }
    }
    'wait' { Start-Sleep -Milliseconds ([int]$step.ms); return 'DID' }
  }
  return 'NOACTION'
}

switch ($ask.mode) {
  'apps' {
    $front = Get-Front
    Answer @{ open = @(Get-Open | ForEach-Object { @{ name = $_.name; title = $_.title } }); front = $(if ($front) { $front.name } else { $null }) }
  }
  'picture' {
    if ($ask.app) {
      $app = Find-App $ask.app
      if (-not $app) { Answer @{ state = 'NOAPP' } }
      Show-App $app
    }
    Add-Type -AssemblyName System.Drawing, System.Windows.Forms
    $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $full = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height
    $draw = [System.Drawing.Graphics]::FromImage($full)
    try { $draw.CopyFromScreen($screen.Location, [System.Drawing.Point]::Empty, $screen.Size) } catch { Answer @{ state = 'NOPICTURE' } } finally { $draw.Dispose() }
    $width = [int][math]::Round($screen.Width / $scale); $height = [int][math]::Round($screen.Height / $scale)
    $small = New-Object System.Drawing.Bitmap $width, $height
    $draw = [System.Drawing.Graphics]::FromImage($small)
    $draw.InterpolationMode = 'HighQualityBicubic'
    $draw.DrawImage($full, 0, 0, $width, $height)
    $draw.Dispose(); $full.Dispose()
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
    $how = New-Object System.Drawing.Imaging.EncoderParameters 1
    $how.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$ask.quality)
    $held = New-Object System.IO.MemoryStream
    $small.Save($held, $codec, $how); $small.Dispose()
    $front = Get-Front
    Answer @{ state = 'DID'; width = $width; height = $height; front = $(if ($front) { $front.name } else { $null }); bytes = [Convert]::ToBase64String($held.ToArray()) }
  }
  'read' {
    $app = Find-App $ask.app
    if (-not $app) { Answer @{ state = 'NOAPP' } }
    Answer @{ state = 'DID'; app = $app.name; things = @([Thing]::In($app.window, 80) | ForEach-Object { @{ role = $_.role; name = $_.name } }) }
  }
  'open' {
    $app = Find-App $ask.app
    if (-not $app) {
      $known = Get-StartApps | Where-Object { $_.Name -eq $ask.app } | Select-Object -First 1
      if (-not $known) { $known = Get-StartApps | Where-Object { $_.Name -like "*$($ask.app)*" } | Sort-Object { $_.Name.Length } | Select-Object -First 1 }
      if ($known) { Start-Process "shell:AppsFolder\$($known.AppID)" }
      else {
        $command = Get-Command $ask.app -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $command) { Answer @{ state = 'NOAPP' } }
        Start-Process $command.Source
      }
      foreach ($try in 1..20) {
        Start-Sleep -Milliseconds 300
        $app = Find-App $ask.app
        if ($app) { break }
      }
      Start-Sleep -Milliseconds 700
    }
    if ($app) { Show-App $app }
    Answer @{ state = 'DID' }
  }
  'do' {
      $went = @(foreach ($step in $ask.steps) {
      $state = 'NOACTION'
      try {
        if ($step.kind -eq 'named') {
          # Walked again each time, because a press can rename everything after it.
          $app = Find-App $ask.app
          if (-not $app) { $state = 'NOAPP' }
          else {
            $things = [Thing]::In($app.window, 80)
            if ($step.at -gt $things.Count) { $state = 'NOSUCH' }
            else {
              $thing = $things[$step.at - 1]
              $state = switch ($step.doing) { 'set' { $thing.Fill($step.text) } 'focus' { $thing.Focus() } default { $thing.Press() } }
            }
          }
        } else { $state = Invoke-Step $step }
      } catch { $state = 'NOSUCH' }
      $state
      Start-Sleep -Milliseconds 150
    })
    Answer @{ states = $went }
  }
}
`;
