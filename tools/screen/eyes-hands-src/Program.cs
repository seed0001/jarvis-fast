// eyes-hands: the part of our Skydive that sees and touches Windows. No AI in here.
// One process, kept running. Node writes one JSON command per line on stdin; every command gets one JSON line back on
// stdout with the same "id". Events that nobody asked for (the user took over, Esc Esc) come out as {"event": ...}.
//
//   Eyes:  windows, tree (UI Automation element list), find, wait_for, capture (screen to a file), changed (frame diff)
//   Hands: launch, focus, click / click_el (real mouse, or UI Automation invoke), type, key, scroll
//   Stops: session on/off. While a session is on, a real mouse move (8 px or more) or a real mouse click means the
//          user took over, and two real Esc presses within 0.8 s end the session. Either way, every hand command is
//          refused until the next "session on". Our own input is marked injected by Windows, so it never trips them.
//
// All coordinates are physical screen pixels (the process is per-monitor DPI aware), the same space UI Automation,
// the mouse and the screen grab use.
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Windows.Automation;

namespace EyesHands;

static class Program
{
    static readonly object OutLock = new();
    static Stream Stdout = null!;

    static void Main()
    {
        Native.SetProcessDpiAwarenessContext(new IntPtr(-4)); // per-monitor aware v2
        Native.timeBeginPeriod(1); // 1 ms sleeps, so typing pace is what we ask for
        Stdout = Console.OpenStandardOutput();
        Guard.Start();
        Emit(new() { ["event"] = "ready", ["pid"] = Environment.ProcessId, ["screen"] = Screen.Info() });
        using var stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        string? line;
        while ((line = stdin.ReadLine()) != null)
        {
            if (line.Trim().Length == 0) continue;
            object? id = null;
            var sw = Stopwatch.StartNew();
            Dictionary<string, object?> res;
            try
            {
                using var doc = JsonDocument.Parse(line);
                var a = new Args(doc.RootElement);
                id = a.Raw("id");
                res = Commands.Run(a);
                res["ok"] = true;
            }
            catch (Exception e)
            {
                res = new() { ["ok"] = false, ["error"] = e.Message };
                if (e is not InvalidOperationException && e.GetType() != typeof(Exception)) res["where"] = e.StackTrace?.Split('\n').FirstOrDefault(l => l.Contains("EyesHands"))?.Trim();
            }
            res["id"] = id;
            res["ms"] = Math.Round(sw.Elapsed.TotalMilliseconds, 1);
            Emit(res);
        }
        Guard.Stop();
    }

    public static void Emit(Dictionary<string, object?> o)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(o);
        lock (OutLock) { Stdout.Write(bytes); Stdout.WriteByte((byte)'\n'); Stdout.Flush(); }
    }
}

// Reads the command's fields.
sealed class Args(JsonElement root)
{
    public object? Raw(string k) => root.TryGetProperty(k, out var v) ? v.ValueKind switch
    {
        JsonValueKind.Number => v.GetDouble(),
        JsonValueKind.String => v.GetString(),
        _ => v.GetRawText(),
    } : null;
    public bool Has(string k) => root.TryGetProperty(k, out var v) && v.ValueKind != JsonValueKind.Null;
    public string Str(string k, string? def = null) => root.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()! : def ?? throw new Exception($"missing \"{k}\"");
    public int Int(string k, int? def = null) => root.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Number ? (int)Math.Round(v.GetDouble()) : def ?? throw new Exception($"missing \"{k}\"");
    public bool Bool(string k, bool def = false) => root.TryGetProperty(k, out var v) && (v.ValueKind == JsonValueKind.True || v.ValueKind == JsonValueKind.False) ? v.GetBoolean() : def;
    public int[] Ints(string k) => root.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Array
        ? v.EnumerateArray().Select(x => (int)Math.Round(x.GetDouble())).ToArray() : throw new Exception($"\"{k}\" must be a list of numbers");
}

static class Commands
{
    public static Dictionary<string, object?> Run(Args a)
    {
        var op = a.Str("op");
        switch (op)
        {
            case "ping": return new() { ["pong"] = true };
            case "screen": return new() { ["screen"] = Screen.Info() };
            case "session":
                if (a.Bool("on", true)) Guard.Begin(); else Guard.End();
                return new() { ["session"] = Guard.State() };
            case "status": return new() { ["session"] = Guard.State() };
            case "watch": Guard.Watch(a.Bool("on")); return new();
            case "record": Recorder.Set(a.Bool("on")); return new() { ["recording"] = Recorder.On };
            case "window_by_class": return new() { ["window"] = Win.ByClass(a.Str("class"), a.Str("title", "")) };
            case "place":
                {
                    // Put a window where it was recorded: restored, then moved and sized; or maximized.
                    Guard.Check();
                    var h = Win.Resolve(a);
                    Native.ShowWindow(h, 9 /* SW_RESTORE */);
                    if (a.Bool("maximized")) Native.ShowWindow(h, 3 /* SW_MAXIMIZE */);
                    else { var r = a.Ints("rect"); Native.SetWindowPos(h, IntPtr.Zero, r[0], r[1], r[2], r[3], 0x0004 | 0x0010 /* NOZORDER | NOACTIVATE */); }
                    Thread.Sleep(80);
                    return new() { ["window"] = Win.List().FirstOrDefault(x => (long)x["hwnd"]! == h.ToInt64()) };
                }
            case "windows": return new() { ["windows"] = Win.List() };
            case "foreground": return new() { ["window"] = Win.Front() };
            case "focus": Guard.Check(); return new() { ["window"] = Win.Focus(Win.Resolve(a)) };
            case "launch":
                {
                    var p = Process.Start(new ProcessStartInfo(a.Str("path"), a.Str("args", "")) { UseShellExecute = true });
                    return new() { ["pid"] = p?.Id };
                }
            case "wait_window":
                {
                    var title = a.Str("title"); var timeout = a.Int("timeout", 10000);
                    var sw = Stopwatch.StartNew();
                    while (sw.ElapsedMilliseconds < timeout)
                    {
                        var w = Win.List().FirstOrDefault(x => ((string)x["title"]!).Contains(title, StringComparison.OrdinalIgnoreCase));
                        if (w != null) return new() { ["window"] = w, ["waited_ms"] = sw.ElapsedMilliseconds };
                        Thread.Sleep(30);
                    }
                    throw new Exception($"no window with \"{title}\" in its title after {timeout} ms");
                }
            case "tree": return Ui.Tree(Win.Resolve(a), a.Int("max", 400));
            case "find":
                {
                    var el = Ui.Find(Win.Resolve(a), a.Str("name", ""), a.Str("type", ""), a.Bool("exact"), a.Str("aid", ""));
                    if (el == null) throw new Exception($"no element named \"{a.Str("name", "")}\"{(a.Str("aid", "").Length > 0 ? $" (id {a.Str("aid")})" : "")}");
                    return new() { ["element"] = Ui.Describe(el, -1) };
                }
            case "wait_for":
                {
                    var timeout = a.Int("timeout", 5000); var sw = Stopwatch.StartNew();
                    var hwnd = Win.Resolve(a);
                    while (true)
                    {
                        var el = Ui.Find(hwnd, a.Str("name", ""), a.Str("type", ""), a.Bool("exact"), a.Str("aid", ""));
                        if (el != null && !el.Current.BoundingRectangle.IsEmpty) return new() { ["element"] = Ui.Describe(el, -1), ["waited_ms"] = sw.ElapsedMilliseconds };
                        if (sw.ElapsedMilliseconds > timeout) throw new Exception($"\"{a.Str("name", "")}\" did not appear in {timeout} ms");
                        Thread.Sleep(40);
                        if (!a.Has("window")) hwnd = Native.GetForegroundWindow();
                    }
                }
            case "click":
                Guard.Check();
                Input.Click(a.Int("x"), a.Int("y"), a.Str("button", "left"), a.Bool("double"));
                return new();
            case "click_el":
                {
                    Guard.Check();
                    var el = a.Has("el") ? Ui.Cached(a.Int("el")) : Ui.Find(Win.Resolve(a), a.Str("name"), a.Str("type", ""), a.Bool("exact"));
                    if (el == null) throw new Exception($"no element \"{a.Raw("name") ?? a.Raw("el")}\"");
                    if (a.Bool("invoke") && el.TryGetCurrentPattern(InvokePattern.Pattern, out var ip)) { ((InvokePattern)ip).Invoke(); return new() { ["element"] = Ui.Describe(el, -1), ["how"] = "invoke" }; }
                    var r = el.Current.BoundingRectangle;
                    if (r.IsEmpty || r.Width <= 0) throw new Exception("element has no place on screen");
                    int x = (int)(r.X + r.Width / 2), y = (int)(r.Y + r.Height / 2);
                    Input.Click(x, y, a.Str("button", "left"), a.Bool("double"));
                    return new() { ["element"] = Ui.Describe(el, -1), ["how"] = "mouse", ["at"] = new[] { x, y } };
                }
            // Default gap 12 ms a character (~65/s): measured 2026-12-16, the new Notepad garbles text under 8 ms
            // (it lags after each word); a plain text box takes 0 ms (1,200/s) without a mistake.
            case "type": Guard.Check(); return Input.Type(a.Str("text"), a.Int("delay", 12));
            case "key": Guard.Check(); Input.Keys(a.Str("keys")); return new();
            case "scroll": Guard.Check(); Input.Scroll(a.Has("x") ? a.Int("x") : null, a.Has("y") ? a.Int("y") : null, a.Int("clicks"), a.Bool("horizontal")); return new();
            case "move": Guard.Check(); Input.Move(a.Int("x"), a.Int("y")); return new();
            case "capture": return Shot.Capture(a.Str("path", ""), a.Int("max_width", 0), a.Has("region") ? a.Ints("region") : null, a.Int("out_w", 0), a.Int("out_h", 0));
            case "drag":
                Guard.Check();
                Input.Drag(a.Int("x1"), a.Int("y1"), a.Int("x2"), a.Int("y2"), a.Str("button", "left"), a.Int("ms", 300));
                return new();
            case "changed": return Shot.Changed();
            default: throw new Exception($"unknown op \"{op}\"");
        }
    }
}

// ---------------- stops: the user takes over / ends the session ----------------
static class Guard
{
    const int WH_KEYBOARD_LL = 13, WH_MOUSE_LL = 14;
    const int WM_MOUSEMOVE = 0x200, WM_KEYDOWN = 0x100, WM_SYSKEYDOWN = 0x104;
    const uint LLMHF_INJECTED = 1, LLKHF_INJECTED = 0x10;
    static Native.HookProc? mouseProc, keyProc; // kept alive for the hooks
    static IntPtr mouseHook, keyHook;
    static uint threadId;
    static volatile bool active, tookOver, ended;
    static long lastEsc;
    static int startX, startY; static bool haveStart;
    static readonly object L = new();

    public static void Start()
    {
        var ready = new ManualResetEventSlim();
        var t = new Thread(() =>
        {
            threadId = Native.GetCurrentThreadId();
            var mod = Native.GetModuleHandle(null);
            mouseProc = MouseHook; keyProc = KeyHook;
            mouseHook = Native.SetWindowsHookEx(WH_MOUSE_LL, mouseProc, mod, 0);
            keyHook = Native.SetWindowsHookEx(WH_KEYBOARD_LL, keyProc, mod, 0);
            ready.Set();
            while (Native.GetMessage(out var msg, IntPtr.Zero, 0, 0) > 0) { Native.TranslateMessage(ref msg); Native.DispatchMessage(ref msg); }
            Native.UnhookWindowsHookEx(mouseHook); Native.UnhookWindowsHookEx(keyHook);
        }) { IsBackground = true, Name = "guard" };
        t.Start();
        ready.Wait();
        if (mouseHook == IntPtr.Zero || keyHook == IntPtr.Zero) Program.Emit(new() { ["event"] = "warning", ["text"] = "input hooks failed: the stops will not work" });
    }
    public static void Stop() { if (threadId != 0) Native.PostThreadMessage(threadId, 0x12 /* WM_QUIT */, IntPtr.Zero, IntPtr.Zero); }

    // Watching (teaching mode): every finished click, wheel turn and key press is reported as a "user_input" event, and
    // nothing is stopped. Which key is never reported, only that one was pressed. Injected input counts too: in
    // teaching mode the agent sends none, so injected input there can only be a test standing in for the user.
    static volatile bool watching; static long lastKeyEvent;
    public static void Watch(bool on) { watching = on; }

    public static void Begin() { lock (L) { active = true; tookOver = false; ended = false; haveStart = false; lastEsc = 0; } }
    public static void End() { lock (L) { active = false; } }
    public static Dictionary<string, object?> State() => new() { ["on"] = active, ["took_over"] = tookOver, ["ended"] = ended };
    public static void Check()
    {
        if (!active) return; // with no session the hands just work (tests, one-off commands)
        if (ended) throw new Exception("stopped: the user ended the session (Esc Esc)");
        if (tookOver) throw new Exception("stopped: the user took over the mouse");
    }
    public static bool Stopped => active && (ended || tookOver);

    static IntPtr MouseHook(int code, IntPtr w, IntPtr l)
    {
        if (code >= 0 && Recorder.On)
        {
            var ri = Marshal.PtrToStructure<Native.MSLLHOOKSTRUCT>(l);
            Recorder.Mouse((int)w, ri.pt.X, ri.pt.Y, ri.mouseData, (ri.flags & LLMHF_INJECTED) != 0);
        }
        if (code >= 0 && watching && ((int)w == 0x202 || (int)w == 0x205 || (int)w == 0x208 || (int)w == 0x20A))
        {
            var wi = Marshal.PtrToStructure<Native.MSLLHOOKSTRUCT>(l);
            Program.Emit(new() { ["event"] = "user_input", ["kind"] = (int)w == 0x20A ? "wheel" : "click", ["at"] = new[] { wi.pt.X, wi.pt.Y } });
        }
        if (code >= 0 && active)
        {
            var info = Marshal.PtrToStructure<Native.MSLLHOOKSTRUCT>(l);
            if ((info.flags & LLMHF_INJECTED) == 0 && !tookOver && !ended)
            {
                int msg = (int)w;
                bool trip;
                if (msg == WM_MOUSEMOVE)
                {
                    if (!haveStart) { startX = info.pt.X; startY = info.pt.Y; haveStart = true; trip = false; }
                    else trip = Math.Abs(info.pt.X - startX) + Math.Abs(info.pt.Y - startY) >= 8;
                }
                else trip = true; // a real button press or wheel turn
                if (trip) { tookOver = true; Program.Emit(new() { ["event"] = "user_took_over", ["at"] = new[] { info.pt.X, info.pt.Y } }); }
            }
        }
        return Native.CallNextHookEx(IntPtr.Zero, code, w, l);
    }

    static IntPtr KeyHook(int code, IntPtr w, IntPtr l)
    {
        if (code >= 0 && Recorder.On && ((int)w == WM_KEYDOWN || (int)w == WM_SYSKEYDOWN))
        {
            var ki = Marshal.PtrToStructure<Native.KBDLLHOOKSTRUCT>(l);
            Recorder.Key(ki.vkCode, ki.scanCode, (ki.flags & LLKHF_INJECTED) != 0);
        }
        else if (code >= 0 && Recorder.On && ((int)w == 0x101 /* WM_KEYUP */ || (int)w == 0x105 /* WM_SYSKEYUP */))
        {
            var ki = Marshal.PtrToStructure<Native.KBDLLHOOKSTRUCT>(l);
            Recorder.KeyUp(ki.vkCode, (ki.flags & LLKHF_INJECTED) != 0);
        }
        if (code >= 0 && watching && ((int)w == WM_KEYDOWN || (int)w == WM_SYSKEYDOWN))
        {
            long now = Environment.TickCount64;
            // Enter is the one key that is named (it ends a password the user types during a workflow)
            bool enter = Marshal.PtrToStructure<Native.KBDLLHOOKSTRUCT>(l).vkCode == 0x0D;
            if (enter || now - lastKeyEvent >= 100) { lastKeyEvent = now; Program.Emit(new() { ["event"] = "user_input", ["kind"] = "key", ["enter"] = enter }); }
        }
        if (code >= 0 && active &&((int)w == WM_KEYDOWN || (int)w == WM_SYSKEYDOWN))
        {
            var info = Marshal.PtrToStructure<Native.KBDLLHOOKSTRUCT>(l);
            if ((info.flags & LLKHF_INJECTED) == 0 && info.vkCode == 0x1B && !ended)
            {
                long now = Environment.TickCount64;
                Program.Emit(new() { ["event"] = "real_esc", ["gap_ms"] = lastEsc == 0 ? null : now - lastEsc });
                if (now - lastEsc <= 800) { ended = true; Program.Emit(new() { ["event"] = "end_session" }); }
                lastEsc = now;
            }
        }
        return Native.CallNextHookEx(IntPtr.Zero, code, w, l);
    }
}

// ---------------- hands ----------------
static class Input
{
    const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
    const uint MOVE = 0x1, LDOWN = 0x2, LUP = 0x4, RDOWN = 0x8, RUP = 0x10, MDOWN = 0x20, MUP = 0x40, WHEEL = 0x800, ABSOLUTE = 0x8000, VIRTUALDESK = 0x4000;
    const uint KEYUP = 0x2, UNICODE = 0x4, EXTENDED = 0x1;

    static Native.INPUT Mouse(uint flags, int dx = 0, int dy = 0, uint data = 0) =>
        new() { type = INPUT_MOUSE, U = new() { mi = new() { dx = dx, dy = dy, dwFlags = flags, mouseData = data } } };
    static Native.INPUT Key(ushort vk, ushort scan, uint flags) =>
        new() { type = INPUT_KEYBOARD, U = new() { ki = new() { wVk = vk, wScan = scan, dwFlags = flags } } };
    static void Send(params Native.INPUT[] inputs)
    {
        if (inputs.Length == 0) return;
        if (Native.SendInput((uint)inputs.Length, inputs, Marshal.SizeOf<Native.INPUT>()) != inputs.Length)
            throw new Exception($"Windows refused the input (error {Marshal.GetLastWin32Error()}); an elevated window ignores input from a normal process");
    }

    static (int, int) Norm(int x, int y)
    {
        int vx = Native.GetSystemMetrics(76), vy = Native.GetSystemMetrics(77), vw = Native.GetSystemMetrics(78), vh = Native.GetSystemMetrics(79);
        return ((int)Math.Round((x - vx) * 65535.0 / (vw - 1)), (int)Math.Round((y - vy) * 65535.0 / (vh - 1)));
    }

    public static void Move(int x, int y) { var (nx, ny) = Norm(x, y); Send(Mouse(MOVE | ABSOLUTE | VIRTUALDESK, nx, ny)); }

    public static void Click(int x, int y, string button, bool dbl)
    {
        var (nx, ny) = Norm(x, y);
        // x1 / x2: the side (back / forward) buttons
        uint down = button switch { "right" => RDOWN, "middle" => MDOWN, "x1" or "x2" => 0x80u /* XDOWN */, _ => LDOWN }, up = button switch { "right" => RUP, "middle" => MUP, "x1" or "x2" => 0x100u /* XUP */, _ => LUP };
        uint xd = button switch { "x1" => 1u, "x2" => 2u, _ => 0u };
        var list = new List<Native.INPUT> { Mouse(MOVE | ABSOLUTE | VIRTUALDESK, nx, ny), Mouse(down, 0, 0, xd), Mouse(up, 0, 0, xd) };
        if (dbl) { list.Add(Mouse(down, 0, 0, xd)); list.Add(Mouse(up, 0, 0, xd)); }
        Send(list.ToArray());
    }

    // Press at one point, move there in small steps over ms milliseconds (apps that draw or drag follow the moves),
    // release. The stops are checked at every step, and the button is let go if one fires.
    public static void Drag(int x1, int y1, int x2, int y2, string button, int ms)
    {
        uint down = button == "right" ? RDOWN : LDOWN, up = button == "right" ? RUP : LUP;
        int steps = Math.Clamp(ms / 10, 4, 200);
        Move(x1, y1); Thread.Sleep(30);
        Send(Mouse(down)); Thread.Sleep(30);
        try
        {
            for (int i = 1; i <= steps; i++)
            {
                Guard.Check();
                Move(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps);
                Thread.Sleep(Math.Max(1, ms / steps));
            }
            Thread.Sleep(30);
        }
        finally { Send(Mouse(up)); }
    }

    public static void Scroll(int? x, int? y, int clicks, bool horizontal = false)
    {
        if (x != null && y != null) Move(x.Value, y.Value);
        Send(Mouse(horizontal ? 0x1000u /* HWHEEL */ : WHEEL, 0, 0, unchecked((uint)(clicks * 120))));
    }

    // Waits until the app in front has handled the input sent so far (Windows' "input idle"), at most maxMs.
    // Some apps (the new Notepad) read a typed character or the Ctrl state only when they get to the message, so
    // input sent faster than they handle it turns into the wrong characters and lost shortcuts.
    static readonly Dictionary<uint, IntPtr> procHandles = new();
    public static void Settle(int maxMs = 250)
    {
        var fg = Native.GetForegroundWindow();
        if (fg == IntPtr.Zero) return;
        Native.GetWindowThreadProcessId(fg, out uint pid);
        if (pid == Environment.ProcessId) return;
        if (!procHandles.TryGetValue(pid, out var h))
        {
            h = Native.OpenProcess(0x00100000 /* SYNCHRONIZE */ | 0x1000 /* QUERY_LIMITED */, false, pid);
            procHandles[pid] = h;
        }
        if (h != IntPtr.Zero) Native.WaitForInputIdle(h, (uint)maxMs);
    }

    // Text goes in as Unicode characters, one at a time, each one handled by the app before the next is sent.
    // New lines are Enter, tabs are Tab. The stops are checked every 8 characters.
    public static Dictionary<string, object?> Type(string text, int delayMs = 0)
    {
        var sw = Stopwatch.StartNew();
        int n = 0;
        foreach (var ch in text.Replace("\r\n", "\n"))
        {
            if (ch == '\n') Send(Key(0x0D, 0, 0), Key(0x0D, 0, KEYUP));
            else if (ch == '\t') Send(Key(0x09, 0, 0), Key(0x09, 0, KEYUP));
            else Send(Key(0, ch, UNICODE), Key(0, ch, UNICODE | KEYUP));
            Settle();
            if (delayMs > 0) Thread.Sleep(delayMs);
            if (++n % 8 == 0) Guard.Check();
        }
        return new() { ["chars"] = n, ["chars_per_s"] = n == 0 ? 0 : Math.Round(n / sw.Elapsed.TotalSeconds) };
    }

    static readonly Dictionary<string, ushort> Names = new(StringComparer.OrdinalIgnoreCase)
    {
        ["ctrl"] = 0x11, ["control"] = 0x11, ["shift"] = 0x10, ["alt"] = 0x12, ["win"] = 0x5B, ["enter"] = 0x0D, ["return"] = 0x0D,
        ["esc"] = 0x1B, ["escape"] = 0x1B, ["tab"] = 0x09, ["space"] = 0x20, ["backspace"] = 0x08, ["delete"] = 0x2E, ["del"] = 0x2E,
        ["insert"] = 0x2D, ["home"] = 0x24, ["end"] = 0x23, ["pageup"] = 0x21, ["pagedown"] = 0x22, ["up"] = 0x26, ["down"] = 0x28,
        ["left"] = 0x25, ["right"] = 0x27, ["capslock"] = 0x14, ["printscreen"] = 0x2C, ["menu"] = 0x5D,
        ["plus"] = 0xBB, ["minus"] = 0xBD, ["comma"] = 0xBC, ["period"] = 0xBE,
    };
    static readonly HashSet<ushort> Extended = [0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x26, 0x28, 0x25, 0x27, 0x5B, 0x5D];

    static ushort Vk(string name)
    {
        if (Names.TryGetValue(name, out var v)) return v;
        if (name.Length == 1)
        {
            var c = char.ToUpperInvariant(name[0]);
            if (c is >= 'A' and <= 'Z' or >= '0' and <= '9') return c;
            short s = Native.VkKeyScan(name[0]); if (s != -1) return (ushort)(s & 0xFF);
        }
        if (name.Length >= 2 && (name[0] == 'f' || name[0] == 'F') && int.TryParse(name[1..], out var f) && f is >= 1 and <= 24) return (ushort)(0x70 + f - 1);
        throw new Exception($"unknown key \"{name}\"");
    }

    // "ctrl+s", "alt+f4", "enter", "ctrl+shift+esc". Several presses: "ctrl+a, delete".
    public static void Keys(string spec)
    {
        foreach (var combo in spec.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var vks = combo.Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(Vk).ToArray();
            uint F(ushort vk) => Extended.Contains(vk) ? EXTENDED : 0;
            // Modifiers go down first and come up last with a short gap, because newer (WinUI) apps miss a
            // shortcut whose modifier and key arrive in the same instant.
            var mods = vks[..^1]; var main = vks[^1];
            if (mods.Length > 0) { Send(mods.Select(vk => Key(vk, 0, F(vk))).ToArray()); Settle(); Thread.Sleep(10); }
            Send(Key(main, 0, F(main)), Key(main, 0, KEYUP | F(main)));
            Settle();
            if (mods.Length > 0) { Thread.Sleep(10); Send(mods.Reverse().Select(vk => Key(vk, 0, KEYUP | F(vk))).ToArray()); Settle(); }
            Guard.Check();
        }
    }

    // Lets a background process bring a window forward: Windows allows it right after input it has just sent.
    public static void AltTap() => Send(Key(0x12, 0, 0), Key(0x12, 0, KEYUP));
}

// ---------------- windows ----------------
static class Win
{
    public static List<Dictionary<string, object?>> List()
    {
        var fg = Native.GetForegroundWindow();
        var list = new List<Dictionary<string, object?>>();
        Native.EnumWindows((h, _) =>
        {
            if (!Native.IsWindowVisible(h)) return true;
            if (Native.GetWindow(h, 4 /* GW_OWNER */) != IntPtr.Zero) return true;
            Native.DwmGetWindowAttribute(h, 14 /* DWMWA_CLOAKED */, out int cloaked, 4);
            if (cloaked != 0) return true;
            int len = Native.GetWindowTextLength(h); if (len == 0) return true;
            var sb = new StringBuilder(len + 1); Native.GetWindowText(h, sb, sb.Capacity);
            Native.GetWindowRect(h, out var r);
            Native.GetWindowThreadProcessId(h, out uint pid);
            string pname = ""; try { pname = Process.GetProcessById((int)pid).ProcessName; } catch { }
            list.Add(new() { ["hwnd"] = h.ToInt64(), ["title"] = sb.ToString(), ["process"] = pname, ["pid"] = pid, ["class"] = ClassOf(h),
                ["rect"] = new[] { r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top }, ["foreground"] = h == fg, ["minimized"] = Native.IsIconic(h), ["maximized"] = Native.IsZoomed(h) });
            return true;
        }, IntPtr.Zero);
        return list;
    }

    // The window in front, even a popup or menu, plus the top window it belongs to ("owner").
    public static Dictionary<string, object?> Front()
    {
        var h = Native.GetForegroundWindow();
        var owner = Native.GetAncestor(h, 3 /* GA_ROOTOWNER */);
        int len = Native.GetWindowTextLength(h);
        var sb = new StringBuilder(len + 1); if (len > 0) Native.GetWindowText(h, sb, sb.Capacity);
        Native.GetWindowThreadProcessId(h, out uint pid);
        string pname = ""; try { pname = Process.GetProcessById((int)pid).ProcessName; } catch { }
        Native.GetWindowRect(h, out var r);
        return new() { ["hwnd"] = h.ToInt64(), ["owner"] = owner.ToInt64(), ["title"] = sb.ToString(), ["process"] = pname, ["pid"] = pid, ["class"] = ClassOf(h),
            ["rect"] = new[] { r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top } };
    }

    public static string ClassOf(IntPtr h) { var sb = new StringBuilder(256); Native.GetClassName(h, sb, sb.Capacity); return sb.ToString(); }

    // A visible top window by its class (and title, when given): finds untitled ones the list leaves out (the taskbar
    // is "Shell_TrayWnd").
    public static Dictionary<string, object?>? ByClass(string cls, string title)
    {
        IntPtr hit = IntPtr.Zero;
        Native.EnumWindows((h, _) =>
        {
            if (!Native.IsWindowVisible(h) || ClassOf(h) != cls) return true;
            if (title.Length > 0) { int len = Native.GetWindowTextLength(h); var sb = new StringBuilder(len + 1); Native.GetWindowText(h, sb, sb.Capacity); if (sb.ToString() != title) return true; }
            hit = h; return false;
        }, IntPtr.Zero);
        if (hit == IntPtr.Zero) return null;
        Native.GetWindowRect(hit, out var r);
        return new() { ["hwnd"] = hit.ToInt64(), ["class"] = cls, ["rect"] = new[] { r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top } };
    }

    // "window": a hwnd number or part of a title. None: the foreground window.
    public static IntPtr Resolve(Args a)
    {
        var w = a.Raw("window");
        if (w is double d) return new IntPtr((long)d);
        if (w is string s && s.Length > 0)
        {
            var hit = List().FirstOrDefault(x => ((string)x["title"]!).Contains(s, StringComparison.OrdinalIgnoreCase)) ?? throw new Exception($"no window with \"{s}\" in its title");
            return new IntPtr((long)hit["hwnd"]!);
        }
        return Native.GetForegroundWindow();
    }

    public static Dictionary<string, object?> Focus(IntPtr h)
    {
        if (Native.IsIconic(h)) Native.ShowWindow(h, 9 /* SW_RESTORE */);
        for (int i = 0; i < 3 && Native.GetForegroundWindow() != h; i++)
        {
            Input.AltTap();
            Native.SetForegroundWindow(h);
            Thread.Sleep(30);
        }
        if (Native.GetForegroundWindow() != h) throw new Exception("Windows would not bring that window forward");
        return List().First(x => (long)x["hwnd"]! == h.ToInt64());
    }
}

// ---------------- eyes: UI Automation ----------------
static class Ui
{
    static readonly List<AutomationElement> cache = new();
    static readonly CacheRequest Req = MakeReq();
    static CacheRequest MakeReq()
    {
        var c = new CacheRequest { TreeScope = TreeScope.Element, AutomationElementMode = AutomationElementMode.Full };
        foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty,
            AutomationElement.IsOffscreenProperty, AutomationElement.IsEnabledProperty, AutomationElement.AutomationIdProperty }) c.Add(p);
        return c;
    }
    static readonly HashSet<string> Quiet = ["Pane", "Group", "Custom"];

    public static AutomationElement Root(IntPtr hwnd) => AutomationElement.FromHandle(hwnd);
    public static AutomationElement Cached(int i) => i >= 1 && i <= cache.Count ? cache[i - 1] : throw new Exception($"no element {i} in the last tree (it has {cache.Count})");
    public static string TypeName(ControlType? t) => t == null ? "Unknown" : t.ProgrammaticName.Replace("ControlType.", "");

    // The compact list a planner reads: [i] Type "Name" @cx,cy. Off-screen, zero-size and unnamed containers are left out.
    public static Dictionary<string, object?> Tree(IntPtr hwnd, int max)
    {
        var root = Root(hwnd);
        AutomationElementCollection all;
        using (Req.Activate()) all = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
        cache.Clear();
        var items = new List<Dictionary<string, object?>>();
        var lines = new StringBuilder();
        foreach (AutomationElement e in all)
        {
            var c = e.Cached;
            if (c.IsOffscreen) continue;
            var r = c.BoundingRectangle;
            if (r.IsEmpty || r.Width <= 0 || r.Height <= 0) continue;
            var type = TypeName(c.ControlType);
            var name = Clip(c.Name);
            if (name.Length == 0 && Quiet.Contains(type)) continue;
            cache.Add(e);
            int i = cache.Count, cx = (int)(r.X + r.Width / 2), cy = (int)(r.Y + r.Height / 2);
            items.Add(new() { ["i"] = i, ["type"] = type, ["name"] = name, ["aid"] = c.AutomationId ?? "", ["x"] = (int)r.X, ["y"] = (int)r.Y, ["w"] = (int)r.Width, ["h"] = (int)r.Height,
                ["cx"] = cx, ["cy"] = cy, ["enabled"] = c.IsEnabled });
            lines.Append('[').Append(i).Append("] ").Append(type).Append(" \"").Append(name).Append("\" @").Append(cx).Append(',').Append(cy);
            if (!c.IsEnabled) lines.Append(" (disabled)");
            lines.Append('\n');
            if (cache.Count >= max) break;
        }
        var wr = root.Current.BoundingRectangle;
        return new() { ["window"] = new Dictionary<string, object?> { ["hwnd"] = hwnd.ToInt64(), ["title"] = root.Current.Name, ["rect"] = new[] { (int)wr.X, (int)wr.Y, (int)wr.Width, (int)wr.Height } },
            ["count"] = items.Count, ["elements"] = items, ["text"] = lines.ToString() };
    }

    static string Clip(string? s) { if (string.IsNullOrEmpty(s)) return ""; s = s.Replace("\r", " ").Replace("\n", " ").Trim(); return s.Length > 120 ? s[..117] + "..." : s; }

    // Exact name first (UI Automation does it fast), then a case-blind "contains" over the visible elements.
    // aid: the element's automation id (stable across languages and renames), tried first when given.
    public static AutomationElement? Find(IntPtr hwnd, string name, string type, bool exact, string aid = "")
    {
        var root = Root(hwnd);
        ControlType? ct = type.Length > 0 ? ControlTypeByName(type) : null;
        if (aid.Length > 0)
        {
            Condition ac = new PropertyCondition(AutomationElement.AutomationIdProperty, aid);
            if (ct != null) ac = new AndCondition(ac, new PropertyCondition(AutomationElement.ControlTypeProperty, ct));
            var byId = root.FindAll(TreeScope.Descendants, ac).Cast<AutomationElement>().Where(e => !e.Current.IsOffscreen).ToList();
            // an id shared by several elements (list rows) only counts together with the name
            var pick = byId.Count == 1 ? byId[0] : byId.FirstOrDefault(e => name.Length > 0 && e.Current.Name == name);
            if (pick != null) return pick;
        }
        if (name.Length == 0) return null;
        Condition cond = new PropertyCondition(AutomationElement.NameProperty, name);
        if (ct != null) cond = new AndCondition(cond, new PropertyCondition(AutomationElement.ControlTypeProperty, ct));
        var hits = root.FindAll(TreeScope.Descendants, cond).Cast<AutomationElement>().Where(e => !e.Current.IsOffscreen).ToList();
        if (hits.Count > 0) return hits[0];
        if (exact) return null;
        AutomationElementCollection all;
        using (Req.Activate()) all = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
        foreach (AutomationElement e in all)
        {
            var c = e.Cached;
            if (c.IsOffscreen || c.BoundingRectangle.IsEmpty) continue;
            if (ct != null && c.ControlType != ct) continue;
            if ((c.Name ?? "").Contains(name, StringComparison.OrdinalIgnoreCase)) return e;
        }
        return null;
    }

    static ControlType ControlTypeByName(string t)
    {
        var f = typeof(ControlType).GetField(t, System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.IgnoreCase);
        return f?.GetValue(null) as ControlType ?? throw new Exception($"unknown control type \"{t}\"");
    }

    public static Dictionary<string, object?> Describe(AutomationElement e, int i)
    {
        var c = e.Current; var r = c.BoundingRectangle;
        return new() { ["type"] = TypeName(c.ControlType), ["name"] = Clip(c.Name), ["aid"] = c.AutomationId, ["x"] = (int)r.X, ["y"] = (int)r.Y, ["w"] = (int)r.Width, ["h"] = (int)r.Height,
            ["cx"] = (int)(r.X + r.Width / 2), ["cy"] = (int)(r.Y + r.Height / 2), ["enabled"] = c.IsEnabled };
    }
}

// ---------------- eyes: the screen ----------------
static class Screen
{
    public static Dictionary<string, object?> Info()
    {
        var b = System.Windows.Forms.Screen.PrimaryScreen!.Bounds;
        return new() { ["width"] = b.Width, ["height"] = b.Height, ["virtual"] = new[] { Native.GetSystemMetrics(76), Native.GetSystemMetrics(77), Native.GetSystemMetrics(78), Native.GetSystemMetrics(79) } };
    }
    public static Rectangle Bounds => System.Windows.Forms.Screen.PrimaryScreen!.Bounds;
}

static class Shot
{
    const int TW = 160; // the change-watcher's thumbnail width
    static byte[]? lastThumb;

    static Bitmap Grab(out double ms, Rectangle? region = null)
    {
        var sw = Stopwatch.StartNew();
        var b = region ?? Screen.Bounds;
        var bmp = new Bitmap(b.Width, b.Height, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(b.Location, Point.Empty, b.Size);
        ms = sw.Elapsed.TotalMilliseconds;
        return bmp;
    }

    // Saves the screen (jpg or png by extension; scaled down to max_width if given). Also resets the change-watcher.
    // region [x,y,w,h]: only that part of the screen (then the change-watcher is left alone). out_w/out_h: scale the
    // picture to exactly that size (the vision model wants sides in multiples of 28).
    public static Dictionary<string, object?> Capture(string path, int maxWidth, int[]? region = null, int outW = 0, int outH = 0)
    {
        Rectangle? rr = null;
        if (region is { Length: 4 })
        {
            var sb = Screen.Bounds;
            var want = new Rectangle(region[0], region[1], region[2], region[3]);
            want.Intersect(sb);
            if (want.Width < 8 || want.Height < 8) throw new Exception("that part of the screen is empty or off screen");
            rr = want;
        }
        using var bmp = Grab(out var grabMs, rr);
        if (rr == null) lastThumb = Thumb(bmp);
        var res = new Dictionary<string, object?> { ["width"] = bmp.Width, ["height"] = bmp.Height, ["grab_ms"] = Math.Round(grabMs, 1) };
        if (rr != null) res["region"] = new[] { rr.Value.X, rr.Value.Y, rr.Value.Width, rr.Value.Height };
        if (path.Length == 0) return res;
        var sw = Stopwatch.StartNew();
        Bitmap outBmp = bmp;
        int tw = 0, th = 0;
        if (outW > 0 && outH > 0) { tw = outW; th = outH; }
        else if (maxWidth > 0 && bmp.Width > maxWidth) { tw = maxWidth; th = (int)Math.Round(bmp.Height * (double)maxWidth / bmp.Width); }
        if (tw > 0 && (tw != bmp.Width || th != bmp.Height))
        {
            outBmp = new Bitmap(tw, th, PixelFormat.Format24bppRgb);
            using var g = Graphics.FromImage(outBmp);
            g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBilinear;
            g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
            g.DrawImage(bmp, 0, 0, outBmp.Width, outBmp.Height);
        }
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        if (path.EndsWith(".png", StringComparison.OrdinalIgnoreCase)) outBmp.Save(path, ImageFormat.Png);
        else
        {
            var enc = ImageCodecInfo.GetImageEncoders().First(e => e.FormatID == ImageFormat.Jpeg.Guid);
            using var p = new EncoderParameters(1); p.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 85L);
            outBmp.Save(path, enc, p);
        }
        res["path"] = Path.GetFullPath(path); res["saved_width"] = outBmp.Width; res["saved_height"] = outBmp.Height; res["save_ms"] = Math.Round(sw.Elapsed.TotalMilliseconds, 1);
        if (!ReferenceEquals(outBmp, bmp)) outBmp.Dispose();
        return res;
    }

    // How much of the screen changed since the last capture/changed call: the share of thumbnail pixels whose
    // brightness moved by more than 12 of 255, and the box around them (in screen pixels).
    public static Dictionary<string, object?> Changed()
    {
        using var bmp = Grab(out var grabMs);
        var sw = Stopwatch.StartNew();
        var t = Thumb(bmp);
        int th = t.Length / TW;
        double frac = 1; int[]? box = null;
        if (lastThumb != null && lastThumb.Length == t.Length)
        {
            int n = 0, x0 = TW, y0 = th, x1 = -1, y1 = -1;
            for (int i = 0; i < t.Length; i++)
                if (Math.Abs(t[i] - lastThumb[i]) > 12) { n++; int x = i % TW, y = i / TW; x0 = Math.Min(x0, x); y0 = Math.Min(y0, y); x1 = Math.Max(x1, x); y1 = Math.Max(y1, y); }
            frac = (double)n / t.Length;
            if (n > 0) { double s = (double)bmp.Width / TW; box = new[] { (int)(x0 * s), (int)(y0 * s), (int)((x1 - x0 + 1) * s), (int)((y1 - y0 + 1) * s) }; }
        }
        lastThumb = t;
        return new() { ["changed"] = Math.Round(frac, 4), ["box"] = box, ["grab_ms"] = Math.Round(grabMs, 1), ["diff_ms"] = Math.Round(sw.Elapsed.TotalMilliseconds, 1) };
    }

    static unsafe byte[] Thumb(Bitmap bmp)
    {
        int th = Math.Max(1, (int)Math.Round(bmp.Height * (double)TW / bmp.Width));
        using var small = new Bitmap(TW, th, PixelFormat.Format24bppRgb);
        using (var g = Graphics.FromImage(small)) { g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear; g.DrawImage(bmp, 0, 0, TW, th); }
        var data = small.LockBits(new Rectangle(0, 0, TW, th), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
        var outp = new byte[TW * th];
        try
        {
            for (int y = 0; y < th; y++)
            {
                byte* row = (byte*)data.Scan0 + y * data.Stride;
                for (int x = 0; x < TW; x++) outp[y * TW + x] = (byte)((row[x * 3] * 29 + row[x * 3 + 1] * 150 + row[x * 3 + 2] * 77) >> 8);
            }
        }
        finally { small.UnlockBits(data); }
        return outp;
    }
}

// ---------------- Windows calls ----------------
static class Native
{
    public delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);
    public delegate bool EnumProc(IntPtr h, IntPtr p);

    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam, lParam; public uint time; public POINT pt; }
    [StructLayout(LayoutKind.Sequential)] public struct MSLLHOOKSTRUCT { public POINT pt; public uint mouseData, flags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] public struct KBDLLHOOKSTRUCT { public uint vkCode, scanCode, flags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }

    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr SetWindowsHookEx(int id, HookProc fn, IntPtr mod, uint thread);
    [DllImport("user32.dll")] public static extern bool UnhookWindowsHookEx(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern int GetMessage(out MSG m, IntPtr h, uint min, uint max);
    [DllImport("user32.dll")] public static extern bool TranslateMessage(ref MSG m);
    [DllImport("user32.dll")] public static extern IntPtr DispatchMessage(ref MSG m);
    [DllImport("user32.dll")] public static extern bool PostThreadMessage(uint thread, uint msg, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr GetModuleHandle(string? name);
    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] public static extern short VkKeyScan(char c);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc fn, IntPtr p);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("winmm.dll")] public static extern uint timeBeginPeriod(uint ms);
    [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("user32.dll")] public static extern uint WaitForInputIdle(IntPtr process, uint ms);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int value, int size);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hgt, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] public static extern short GetKeyState(int vk);
    [DllImport("user32.dll")] public static extern IntPtr GetKeyboardLayout(uint thread);
    [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int ToUnicodeEx(uint vk, uint scan, byte[] state, StringBuilder buf, int size, uint flags, IntPtr layout);
}

// ---------------- recording (workflows) ----------------
// While on, every click, wheel turn and key press (real, or injected by a test standing in for the user; the agent
// sends none while recording) is sent out as a "rec" event, with what it landed on: for a button press, the element
// under the pointer (walked up to the nearest named button, link, menu item... when the hit is a label or icon inside
// one) and the window; for keys, the character typed (or the key's name, or the combination like ctrl+s) and the window
// in front. Typing into a password box is reported as "secret" with no text, so a password is never written anywhere.
// The hook thread only queues; a worker reads UI Automation and writes the events, so the hook stays fast.
static class Recorder
{
    static volatile bool on;
    static Thread? worker;
    static readonly System.Collections.Concurrent.BlockingCollection<Dictionary<string, object?>> q = new();
    static readonly Stopwatch clock = new();
    static readonly HashSet<string> Actionable = ["Button", "SplitButton", "MenuItem", "ListItem", "TreeItem", "TabItem", "Hyperlink", "CheckBox", "RadioButton", "ComboBox", "Edit", "DataItem"];
    public static bool On => on;

    public static void Set(bool v)
    {
        if (v) clock.Restart();
        on = v;
        if (v && worker == null) { worker = new Thread(Work) { IsBackground = true, Name = "recorder" }; worker.Start(); }
    }

    // ---- hook thread: queue only ----
    // Mouse movement is sampled every 15 ms (the hook fires on every pixel); the path keeps its shape and timing.
    static long lastMove = -1000; static int lastMx = int.MinValue, lastMy = int.MinValue;
    public static void Mouse(int msg, int x, int y, uint data, bool injected)
    {
        string kind; string button = "left";
        switch (msg)
        {
            case 0x200:
                {
                    long now = clock.ElapsedMilliseconds;
                    if (x == lastMx && y == lastMy || now - lastMove < 15) return;
                    lastMove = now; lastMx = x; lastMy = y;
                    kind = "move"; break;
                }
            case 0x201: kind = "down"; break; case 0x202: kind = "up"; break;
            case 0x204: kind = "down"; button = "right"; break; case 0x205: kind = "up"; button = "right"; break;
            case 0x207: kind = "down"; button = "middle"; break; case 0x208: kind = "up"; button = "middle"; break;
            case 0x20B: kind = "down"; button = (data >> 16) == 2 ? "x2" : "x1"; break;
            case 0x20C: kind = "up"; button = (data >> 16) == 2 ? "x2" : "x1"; break;
            case 0x20A: kind = "wheel"; break;
            case 0x20E: kind = "hwheel"; break;
            default: kind = $"mouse_0x{msg:x}"; break;
        }
        if (kind != "move") { lastMx = x; lastMy = y; }
        var e = new Dictionary<string, object?> { ["event"] = "rec", ["t"] = clock.ElapsedMilliseconds, ["kind"] = kind, ["at"] = new[] { x, y }, ["injected"] = injected };
        if (kind is "wheel" or "hwheel") e["delta"] = (short)(data >> 16) / 120;
        else if (kind != "move") e["button"] = button;
        q.Add(e);
    }

    static readonly Dictionary<uint, string> Named = new()
    {
        [0x0D] = "enter", [0x09] = "tab", [0x1B] = "esc", [0x08] = "backspace", [0x2E] = "delete", [0x2D] = "insert",
        [0x25] = "left", [0x26] = "up", [0x27] = "right", [0x28] = "down", [0x24] = "home", [0x23] = "end", [0x21] = "pageup", [0x22] = "pagedown",
        [0x70] = "f1", [0x71] = "f2", [0x72] = "f3", [0x73] = "f4", [0x74] = "f5", [0x75] = "f6", [0x76] = "f7", [0x77] = "f8", [0x78] = "f9", [0x79] = "f10", [0x7A] = "f11", [0x7B] = "f12",
        [0x5B] = "win", [0x5C] = "win", [0x2C] = "printscreen",
    };
    static bool Down(int vk) => (Native.GetAsyncKeyState(vk) & 0x8000) != 0;

    // A modifier is part of the next key; pressed and let go with no key in between (Win alone opens Start, Alt
    // alone opens a menu bar) it is a key press of its own, reported when it comes up.
    static uint loneMod;
    static string? ModName(uint vk) => vk switch { 0x10 or 0xA0 or 0xA1 => "shift", 0x11 or 0xA2 or 0xA3 => "ctrl", 0x12 or 0xA4 or 0xA5 => "alt", 0x5B or 0x5C => "win", _ => null };
    public static void KeyUp(uint vk, bool injected)
    {
        var name = ModName(vk);
        if (name == null) return;
        bool lone = loneMod == vk;
        loneMod = 0;
        if (lone) q.Add(new() { ["event"] = "rec", ["t"] = clock.ElapsedMilliseconds, ["fg"] = Native.GetForegroundWindow().ToInt64(), ["injected"] = injected, ["kind"] = "key", ["keys"] = name });
    }

    public static void Key(uint vk, uint scan, bool injected)
    {
        var mod = ModName(vk);
        if (mod != null)
        {
            if (loneMod == vk) return; // held down: the key repeats
            bool other = mod != "shift" && Down(0x10) || mod != "ctrl" && Down(0x11) || mod != "alt" && Down(0x12) || mod != "win" && (Down(0x5B) || Down(0x5C));
            loneMod = other ? 0xFFFF : vk;
            return;
        }
        loneMod = 0xFFFF; // a key came between: the modifier was part of it
        bool ctrl = Down(0x11), alt = Down(0x12), shift = Down(0x10), win = Down(0x5B) || Down(0x5C);
        var fg = Native.GetForegroundWindow();
        var e = new Dictionary<string, object?> { ["event"] = "rec", ["t"] = clock.ElapsedMilliseconds, ["fg"] = fg.ToInt64(), ["injected"] = injected };
        string? ch = null;
        if (vk == 0xE7) ch = ((char)scan).ToString(); // VK_PACKET: a character sent as itself (on-screen keyboards, IMEs, our own typing)
        else if (!win && !(ctrl ^ alt) && !Named.ContainsKey(vk)) // plain typing (AltGr is ctrl+alt and types characters)
        {
            var state = new byte[256];
            if (shift) state[0x10] = 0x80;
            if ((Native.GetKeyState(0x14) & 1) != 0) state[0x14] = 0x01;
            if (ctrl && alt) { state[0x11] = 0x80; state[0x12] = 0x80; }
            Native.GetWindowThreadProcessId(fg, out _);
            var sb = new StringBuilder(8);
            int n = Native.ToUnicodeEx(vk, scan, state, sb, sb.Capacity, 4 /* don't change the keyboard state */, Native.GetKeyboardLayout(Native.GetWindowThreadProcessId(fg, out _)));
            if (n > 0) ch = sb.ToString(0, n);
        }
        if (ch != null && !char.IsControl(ch[0])) { e["kind"] = "char"; e["text"] = ch; }
        else
        {
            string name = Named.TryGetValue(vk, out var nm) ? nm
                : vk is >= 0x30 and <= 0x39 or >= 0x41 and <= 0x5A ? ((char)vk).ToString().ToLowerInvariant()
                : vk == 0x20 ? "space" : ((char)Native.MapVirtualKey(vk, 2)).ToString().ToLowerInvariant();
            var mods = new List<string>(); if (ctrl) mods.Add("ctrl"); if (alt) mods.Add("alt"); if (shift) mods.Add("shift"); if (win && name != "win") mods.Add("win");
            e["kind"] = mods.Count > 0 ? "combo" : "key";
            e["keys"] = string.Join("+", mods.Append(name));
        }
        q.Add(e);
    }

    // ---- worker: what it landed on ----
    static void Work()
    {
        foreach (var e in q.GetConsumingEnumerable())
        {
            try
            {
                if (e.ContainsKey("at"))
                {
                    var at = (int[])e["at"]!;
                    var top = Native.GetAncestor(Native.WindowFromPoint(new Native.POINT { X = at[0], Y = at[1] }), 2 /* GA_ROOT */);
                    e["win"] = WinInfo(top);
                    if ((string)e["kind"]! is not ("wheel" or "hwheel" or "move")) e["el"] = ElementAt(at[0], at[1]);
                }
                else
                {
                    var fg = new IntPtr((long)e["fg"]!);
                    e["win"] = WinInfo(fg);
                    // Is the keyboard in a password box? Checked for every character (a Tab can move into one between
                    // two keys). Only a box Windows says is a password box counts; anything else is typing.
                    if ((string)e["kind"]! == "char")
                    {
                        bool secret;
                        try { secret = AutomationElement.FocusedElement?.Current.IsPassword ?? false; } catch { secret = false; }
                        if (secret) { e.Remove("text"); e["kind"] = "secret"; }
                    }
                    e.Remove("fg");
                }
            }
            catch (Exception x) { e["note"] = x.Message; }
            Program.Emit(e);
        }
    }

    static Dictionary<string, object?> WinInfo(IntPtr h)
    {
        int len = Native.GetWindowTextLength(h);
        var sb = new StringBuilder(len + 1); if (len > 0) Native.GetWindowText(h, sb, sb.Capacity);
        Native.GetWindowThreadProcessId(h, out uint pid);
        string pname = ""; try { pname = Process.GetProcessById((int)pid).ProcessName; } catch { }
        Native.GetWindowRect(h, out var r);
        return new() { ["hwnd"] = h.ToInt64(), ["title"] = sb.ToString(), ["process"] = pname, ["class"] = Win.ClassOf(h), ["rect"] = new[] { r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top }, ["maximized"] = Native.IsZoomed(h) };
    }

    static Dictionary<string, object?>? ElementAt(int x, int y)
    {
        try
        {
            var hit = AutomationElement.FromPoint(new System.Windows.Point(x, y));
            if (hit == null) return null;
            var best = hit;
            var walker = TreeWalker.ControlViewWalker;
            var cur = hit;
            for (int i = 0; i < 4 && cur != null; i++)
            {
                var c = cur.Current;
                if (Actionable.Contains(Ui.TypeName(c.ControlType)) && !string.IsNullOrWhiteSpace(c.Name)) { best = cur; break; }
                cur = walker.GetParent(cur);
                if (cur == null || cur == AutomationElement.RootElement) break;
            }
            var d = Ui.Describe(best, -1);
            if (best != hit) d["hit"] = Ui.Describe(hit, -1);
            return d;
        }
        catch { return null; }
    }
}
