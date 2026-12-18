// Jarvis-Setup.exe: the one file a new owner downloads. It asks where Jarvis should live, installs Node.js if the PC
// doesn't have it, downloads the latest release of OpenSteward, installs its parts (npm install) and opens the guided
// setup (setup/server.mjs), which does everything else.
//
// Plain C# 5 on the .NET Framework that every Windows 10/11 already has, so the exe needs nothing installed.
// Built by bootstrap/build.ps1 (csc.exe); scripts/release.mjs attaches it to every release.

using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("OpenSteward Setup")]
[assembly: AssemblyProduct("OpenSteward")]
[assembly: AssemblyDescription("Installs OpenSteward and opens its guided setup")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace JarvisSetup
{
    static class Program
    {
        public const string Repo = "seed0001/jarvis-fast";
        public static readonly Version NodeNeeded = new Version(22, 5);

        [STAThread]
        static void Main()
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | (SecurityProtocolType)12288; // TLS 1.2, 1.3
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
        }
    }

    class StepRow
    {
        public Label Mark; public Label Text; public Label Note;
    }

    class Failure : Exception { public Failure(string message) : base(message) { } }

    class MainForm : Form
    {
        static readonly Color Ink = Color.FromArgb(22, 27, 45);
        static readonly Color Soft = Color.FromArgb(104, 112, 134);
        static readonly Color Blue = Color.FromArgb(21, 87, 214);
        static readonly Color Violet = Color.FromArgb(11, 47, 107); // the deep navy end of the header (name kept)
        static readonly Color Green = Color.FromArgb(22, 163, 106);
        static readonly Color Red = Color.FromArgb(214, 54, 84);
        static readonly Color Line = Color.FromArgb(226, 230, 240);

        TextBox folder; Button browse; Button go; ProgressBar bar; Label status; LinkLabel logLink;
        StepRow[] rows; Thread worker; string logPath; string nodeExe;
        const int W = 780, M = 48;   // the window's width and side margin, at 100%
        float k = 1F;                // the screen's scale: 1 at 100%, 1.5 at 150%
        int S(int v) { return (int)Math.Round(v * k); }

        public MainForm()
        {
            Text = "OpenSteward Setup";
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            // Every size below is written for a 100% screen and multiplied by the screen's own scale (S), so text
            // and boxes grow together at 125%, 150% and up. Windows' automatic scaling is off: it cut text off.
            AutoScaleMode = AutoScaleMode.None;
            using (Graphics g = CreateGraphics()) k = g.DpiX / 96F;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.White;
            ForeColor = Ink;
            Font = new Font("Segoe UI", 10F);
            ClientSize = new Size(S(W), S(700));
            logPath = Path.Combine(Path.GetTempPath(), "OpenSteward-Setup.log");
            try { File.WriteAllText(logPath, "OpenSteward Setup " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "\r\n"); } catch { }

            Panel head = new Panel();
            head.SetBounds(0, 0, S(W), S(140));
            head.Paint += PaintHead;
            Controls.Add(head);

            Controls.Add(MakeLabel("Where should your assistant live?", M, 172, W - 2 * M, 30, 13F, FontStyle.Bold, Ink));
            Controls.Add(MakeLabel("A folder of their own. They keep everything in it: their memory, their settings and the models you pick.", M, 206, W - 2 * M, 48, 10F, FontStyle.Regular, Soft));

            folder = new TextBox();
            folder.Font = new Font("Segoe UI", 11F);
            folder.SetBounds(S(M), S(264), S(W - 2 * M - 142), S(32));
            folder.Text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "OpenSteward");
            Controls.Add(folder);

            browse = new Button();
            browse.Text = "Browse...";
            browse.Font = new Font("Segoe UI", 10F);
            browse.SetBounds(S(W - M - 130), S(263), S(130), S(34));
            browse.FlatStyle = FlatStyle.System;
            browse.Click += delegate { PickFolder(); };
            Controls.Add(browse);

            Panel rule = new Panel();
            rule.BackColor = Line;
            rule.SetBounds(S(M), S(326), S(W - 2 * M), Math.Max(1, S(1)));
            Controls.Add(rule);

            string[] names = {
                "Node.js, the engine they run on",
                "Download the latest OpenSteward",
                "Install their parts",
                "Open the guided setup"
            };
            rows = new StepRow[names.Length];
            for (int i = 0; i < names.Length; i++)
            {
                StepRow r = new StepRow();
                int y = 348 + i * 48;
                r.Mark = MakeLabel("○", M, y, 34, 36, 15F, FontStyle.Regular, Line);
                r.Text = MakeLabel(names[i], M + 44, y + 4, 380, 30, 11F, FontStyle.Regular, Ink);
                r.Note = MakeLabel("", M + 430, y + 6, W - 2 * M - 430, 28, 10F, FontStyle.Regular, Soft);
                r.Note.TextAlign = ContentAlignment.TopRight;
                Controls.Add(r.Mark); Controls.Add(r.Text); Controls.Add(r.Note);
                rows[i] = r;
            }

            bar = new ProgressBar();
            bar.SetBounds(S(M), S(552), S(W - 2 * M), S(10));
            bar.Style = ProgressBarStyle.Continuous;
            bar.Maximum = 1000;
            Controls.Add(bar);

            status = MakeLabel("This takes a few minutes. Nothing else is installed without telling you first.", M, 574, W - 2 * M, 52, 10F, FontStyle.Regular, Soft);
            Controls.Add(status);

            logLink = new LinkLabel();
            logLink.Text = "Show the log";
            logLink.Font = new Font("Segoe UI", 10F);
            logLink.SetBounds(S(M), S(650), S(200), S(28));
            logLink.LinkColor = Soft; logLink.ActiveLinkColor = Blue;
            logLink.Click += delegate { try { Process.Start("notepad.exe", "\"" + logPath + "\""); } catch { } };
            Controls.Add(logLink);

            go = new Button();
            go.Text = "Install OpenSteward";
            go.SetBounds(S(W - M - 200), S(636), S(200), S(46));
            go.FlatStyle = FlatStyle.Flat;
            go.FlatAppearance.BorderSize = 0;
            go.BackColor = Blue; go.ForeColor = Color.White;
            go.Font = new Font("Segoe UI Semibold", 11.5F);
            go.Cursor = Cursors.Hand;
            go.Click += delegate { Start(); };
            Controls.Add(go);
            AcceptButton = go;
            ActiveControl = go;
            folder.SelectionLength = 0;

            // Jarvis-Setup.exe --shot file.png: saves a picture of the window and closes (to check the layout).
            string[] av = Environment.GetCommandLineArgs();
            for (int i = 1; i < av.Length - 1; i++)
                if (av[i] == "--shot")
                {
                    string png = av[i + 1];
                    Shown += delegate
                    {
                        Mark(0, "ok", "version 24.19.0"); Mark(1, "run", "v1.1.0");
                        System.Windows.Forms.Timer t = new System.Windows.Forms.Timer();
                        t.Interval = 700;
                        t.Tick += delegate
                        {
                            t.Stop();
                            status.Text = "Downloading OpenSteward v1.1.0: 212.4 MB of 461.0 MB";
                            bar.Value = 460;
                            using (Bitmap bmp = new Bitmap(Width, Height)) { DrawToBitmap(bmp, new Rectangle(Point.Empty, Size)); bmp.Save(png); }
                            Close();
                        };
                        t.Start();
                    };
                }

            // Jarvis-Setup.exe --auto "C:\folder": starts at once in that folder, no click needed.
            string[] argv = Environment.GetCommandLineArgs();
            for (int i = 1; i < argv.Length - 1; i++)
                if (argv[i] == "--auto") { folder.Text = argv[i + 1]; Shown += delegate { Start(); }; }

            FormClosing += delegate(object s, FormClosingEventArgs e)
            {
                if (worker != null && worker.IsAlive)
                {
                    if (MessageBox.Show(this, "OpenSteward is still being installed. Stop and close?", "OpenSteward Setup", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) { e.Cancel = true; return; }
                    Environment.Exit(1);
                }
            };
        }

        Label MakeLabel(string text, int x, int y, int w, int h, float size, FontStyle style, Color color)
        {
            Label l = new Label();
            l.AutoSize = false;
            l.Font = new Font("Segoe UI", size, style);
            l.Text = text; l.SetBounds(S(x), S(y), S(w), S(h));
            l.ForeColor = color; l.BackColor = Color.Transparent;
            return l;
        }

        void PaintHead(object sender, PaintEventArgs e)
        {
            Panel p = (Panel)sender;
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            using (LinearGradientBrush b = new LinearGradientBrush(p.ClientRectangle, Violet, Blue, 20F)) g.FillRectangle(b, p.ClientRectangle);
            float s = k;
            // The mark: a key with an open ring (the same drawing as branding/icon.svg, on its 512 grid).
            float q = 76 * s / 512F, ox = M * s, oy = 32 * s;
            using (Pen key = new Pen(Color.White, 44 * q))
            {
                g.DrawArc(key, ox + 108 * q, oy + 108 * q, 184 * q, 184 * q, 247F, 316F);
                g.DrawLine(key, ox + 250 * q, oy + 250 * q, ox + 396 * q, oy + 396 * q);
                g.DrawLine(key, ox + 334 * q, oy + 334 * q, ox + 296 * q, oy + 372 * q);
                g.DrawLine(key, ox + 384 * q, oy + 384 * q, ox + 346 * q, oy + 422 * q);
            }
            using (Font f = new Font("Segoe UI Semibold", 22F))
            using (SolidBrush w = new SolidBrush(Color.White)) g.DrawString("OpenSteward", f, w, (M + 96) * s, 26 * s);
            using (Font f = new Font("Segoe UI", 10.5F))
            using (SolidBrush w = new SolidBrush(Color.FromArgb(236, 255, 255, 255)))
                g.DrawString("Your own assistant, on your own PC. This puts them here and opens their setup, where you name them.", f, w, new RectangleF((M + 98) * s, 76 * s, (W - 2 * M - 98) * s, 54 * s));
        }

        void PickFolder()
        {
            using (FolderBrowserDialog d = new FolderBrowserDialog())
            {
                d.Description = "Pick the folder your assistant is put in. A new folder named OpenSteward is made inside the one you pick.";
                if (d.ShowDialog(this) == DialogResult.OK)
                {
                    string picked = d.SelectedPath;
                    bool isHis = File.Exists(Path.Combine(picked, "package.json")) || string.Equals(Path.GetFileName(picked.TrimEnd('\\')), "OpenSteward", StringComparison.OrdinalIgnoreCase);
                    folder.Text = isHis ? picked : Path.Combine(picked, "OpenSteward");
                }
            }
        }

        // ---- UI from the worker ----
        void Ui(MethodInvoker m) { try { if (IsHandleCreated && !IsDisposed) BeginInvoke(m); } catch { } }
        void Log(string line) { try { File.AppendAllText(logPath, DateTime.Now.ToString("HH:mm:ss") + "  " + line + "\r\n"); } catch { } }
        void Say(string text) { Log(text); Ui(delegate { status.ForeColor = Soft; status.Text = text; }); }
        void Progress(double part) { Ui(delegate { bar.Style = ProgressBarStyle.Continuous; bar.Value = Math.Max(0, Math.Min(1000, (int)(part * 1000))); }); }
        void Busy() { Ui(delegate { bar.Style = ProgressBarStyle.Marquee; bar.MarqueeAnimationSpeed = 30; }); }
        void Mark(int i, string state, string note)
        {
            Ui(delegate
            {
                StepRow r = rows[i];
                if (state == "run") { r.Mark.Text = "●"; r.Mark.ForeColor = Blue; r.Text.Font = new Font("Segoe UI Semibold", 11F); }
                else if (state == "ok") { r.Mark.Text = "✓"; r.Mark.ForeColor = Green; r.Text.Font = new Font("Segoe UI", 11F); }
                else if (state == "bad") { r.Mark.Text = "✕"; r.Mark.ForeColor = Red; }
                else { r.Mark.Text = "○"; r.Mark.ForeColor = Line; r.Text.Font = new Font("Segoe UI", 11F); }
                if (note != null) r.Note.Text = note;
            });
        }

        void Start()
        {
            string target = folder.Text.Trim().Trim('"');
            if (target.Length == 0) { MessageBox.Show(this, "Pick a folder for your assistant first.", "OpenSteward Setup"); return; }
            try { target = Path.GetFullPath(target); }
            catch { MessageBox.Show(this, "That isn't a folder path Windows accepts.", "OpenSteward Setup"); return; }
            folder.Text = target;
            folder.Enabled = false; browse.Enabled = false; go.Enabled = false; go.BackColor = Color.FromArgb(170, 184, 222);
            for (int i = 0; i < rows.Length; i++) Mark(i, "wait", "");
            worker = new Thread(delegate() { Run(target); });
            worker.IsBackground = true;
            worker.Start();
        }

        void Run(string target)
        {
            int step = 0;
            try
            {
                // 1. Node.js
                Mark(0, "run", "checking");
                Say("Looking for Node.js on this PC...");
                Busy();
                Version have;
                nodeExe = FindNode(out have);
                if (nodeExe == null || have < Program.NodeNeeded)
                {
                    Mark(0, "run", have == null ? "installing" : "updating " + have.ToString(2));
                    InstallNode();
                    nodeExe = FindNode(out have);
                    if (nodeExe == null || have < Program.NodeNeeded) throw new Failure("Node.js could not be installed here. Install it from nodejs.org (the LTS version), then run this again.");
                }
                Log("node: " + nodeExe + " " + have);
                Mark(0, "ok", "version " + have.ToString(3));

                // 2. OpenSteward itself
                step = 1;
                Mark(1, "run", "");
                bool already = File.Exists(Path.Combine(target, "package.json")) && File.Exists(Path.Combine(target, "setup", "server.mjs"));
                if (already) { Log("already here: " + target); Mark(1, "ok", "already in this folder"); }
                else
                {
                    if (Directory.Exists(target) && Directory.GetFileSystemEntries(target).Length > 0) throw new Failure("That folder already has other files in it. Pick an empty folder, or a new name, for your assistant.");
                    // JARVIS_SETUP_ZIP: a release archive already on this PC, used in place of the download (for testing).
                    string local = Environment.GetEnvironmentVariable("JARVIS_SETUP_ZIP");
                    string tag, zip;
                    if (!string.IsNullOrEmpty(local) && File.Exists(local)) { tag = "local copy"; zip = local; Log("using " + local); }
                    else
                    {
                        tag = LatestTag();
                        Mark(1, "run", tag);
                        zip = Path.Combine(Path.GetTempPath(), "opensteward-" + tag + ".zip");
                        Download("https://github.com/" + Program.Repo + "/archive/refs/tags/" + tag + ".zip", zip, "Downloading OpenSteward " + tag);
                    }
                    Say("Unpacking OpenSteward...");
                    Busy();
                    Unpack(zip, target);
                    if (zip != local) { try { File.Delete(zip); } catch { } }
                    if (!File.Exists(Path.Combine(target, "setup", "server.mjs"))) throw new Failure("The download didn't hold OpenSteward's setup. Try again in a minute.");
                    Mark(1, "ok", tag);
                }

                // 3. Its parts
                step = 2;
                Mark(2, "run", "a few minutes");
                Busy();
                if (Directory.Exists(Path.Combine(target, "node_modules", "discord.js")) && already) { Mark(2, "ok", "already installed"); }
                else
                {
                    Say("Installing the parts they are built from. This is the long step.");
                    string npm = Path.Combine(Path.GetDirectoryName(nodeExe), "npm.cmd");
                    if (!File.Exists(npm)) throw new Failure("Node.js is here but npm isn't beside it (" + npm + "). Reinstall Node.js from nodejs.org, then run this again.");
                    int code = RunTool("cmd.exe", "/d /c \"\"" + npm + "\" install --no-audit --no-fund\"", target, true, 30 * 60);
                    if (code != 0) throw new Failure("Installing their parts failed (npm ended with " + code + "). The log has the reason; running this again carries on from here.");
                    Mark(2, "ok", "done");
                }

                // 4. The guided setup
                step = 3;
                Mark(3, "run", "");
                Say("Opening the guided setup...");
                ProcessStartInfo si = new ProcessStartInfo(nodeExe, "setup\\server.mjs");
                si.WorkingDirectory = target; si.UseShellExecute = false; si.CreateNoWindow = true;
                si.EnvironmentVariables["PATH"] = Path.GetDirectoryName(nodeExe) + ";" + FreshPath();
                Process.Start(si);
                Thread.Sleep(2500);
                Mark(3, "ok", "open");
                Progress(1);
                Say("OpenSteward's setup is open in its own window. Name them there, and it takes you through the rest. You can close this one.");
                Ui(delegate
                {
                    go.Text = "Close"; go.Enabled = true; go.BackColor = Blue;
                    go.Click += delegate { Close(); };
                });
                Thread.Sleep(6000);
                Ui(delegate { Close(); });
            }
            catch (Exception ex)
            {
                string msg = ex is Failure ? ex.Message : "Something went wrong: " + ex.Message;
                Log("FAILED at step " + (step + 1) + ": " + ex);
                Mark(step, "bad", null);
                Ui(delegate
                {
                    bar.Style = ProgressBarStyle.Continuous; bar.Value = 0;
                    status.ForeColor = Red; status.Text = msg;
                    folder.Enabled = true; browse.Enabled = true; go.Enabled = true; go.BackColor = Blue; go.Text = "Try again";
                });
            }
        }

        // ---- Node.js ----
        static string FreshPath()
        {
            string m = Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.Machine) ?? "";
            string u = Environment.GetEnvironmentVariable("PATH", EnvironmentVariableTarget.User) ?? "";
            return m + ";" + u;
        }

        string FindNode(out Version have)
        {
            have = null;
            List<string> places = new List<string>();
            foreach (string dir in FreshPath().Split(';'))
            {
                string d = Environment.ExpandEnvironmentVariables(dir.Trim().Trim('"'));
                if (d.Length > 0) places.Add(Path.Combine(d, "node.exe"));
            }
            places.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"));
            string pf = Environment.GetEnvironmentVariable("ProgramW6432");
            if (!string.IsNullOrEmpty(pf)) places.Add(Path.Combine(pf, "nodejs", "node.exe"));
            string best = null;
            foreach (string exe in places)
            {
                try
                {
                    if (!File.Exists(exe)) continue;
                    string text = ReadOutput(exe, "--version").Trim();
                    Version v;
                    if (text.StartsWith("v") && Version.TryParse(text.Substring(1), out v) && (have == null || v > have)) { have = v; best = exe; }
                }
                catch { }
            }
            return best;
        }

        void InstallNode()
        {
            // First the Windows package manager, when the PC has it.
            string winget = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Microsoft", "WindowsApps", "winget.exe");
            if (File.Exists(winget))
            {
                Say("Installing Node.js with the Windows package manager...");
                try
                {
                    int code = RunTool(winget, "install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements --disable-interactivity", null, false, 15 * 60);
                    Log("winget ended with " + code);
                    Version v; string exe = FindNode(out v);
                    if (exe != null && v >= Program.NodeNeeded) return;
                }
                catch (Exception ex) { Log("winget failed: " + ex.Message); }
            }
            // Otherwise the installer from nodejs.org, checked against the sums nodejs.org publishes for it.
            Say("Finding the current Node.js on nodejs.org...");
            string index = Fetch("https://nodejs.org/dist/index.json");
            object[] list = (object[])new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.DeserializeObject(index);
            string version = null;
            foreach (object o in list)
            {
                Dictionary<string, object> e = (Dictionary<string, object>)o;
                if (e["lts"] is bool) continue; // not a long-term release
                bool msi = false;
                foreach (object f in (object[])e["files"]) if ((string)f == "win-x64-msi") msi = true;
                if (msi) { version = (string)e["version"]; break; }
            }
            if (version == null) throw new Failure("nodejs.org didn't list a Node.js installer for this PC. Install Node.js by hand from nodejs.org, then run this again.");
            string name = "node-" + version + "-x64.msi";
            string file = Path.Combine(Path.GetTempPath(), name);
            Download("https://nodejs.org/dist/" + version + "/" + name, file, "Downloading Node.js " + version);
            string sums = Fetch("https://nodejs.org/dist/" + version + "/SHASUMS256.txt");
            string want = null;
            foreach (string line in sums.Split('\n'))
            {
                string[] parts = line.Trim().Split(new char[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length == 2 && parts[1] == name) want = parts[0];
            }
            string got = Sha256(file);
            Log("node msi sha256 " + got + " (published " + want + ")");
            if (want == null || !string.Equals(want, got, StringComparison.OrdinalIgnoreCase)) { try { File.Delete(file); } catch { } throw new Failure("The Node.js download didn't match the checksum nodejs.org publishes, so it wasn't run. Try again."); }
            Say("Installing Node.js " + version + "...");
            Busy();
            int rc = RunTool("msiexec.exe", "/i \"" + file + "\" /qn /norestart", null, false, 15 * 60);
            Log("msiexec ended with " + rc);
            try { File.Delete(file); } catch { }
            if (rc != 0 && rc != 3010) throw new Failure("The Node.js installer ended with " + rc + ". Install Node.js by hand from nodejs.org, then run this again.");
        }

        // ---- Network ----
        HttpWebRequest Request(string url)
        {
            HttpWebRequest r = (HttpWebRequest)WebRequest.Create(url);
            r.UserAgent = "OpenSteward-Setup";
            r.Accept = "*/*";
            r.Timeout = 30000; r.ReadWriteTimeout = 60000;
            r.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
            return r;
        }

        string Fetch(string url)
        {
            Exception last = null;
            for (int attempt = 0; attempt < 3; attempt++)
            {
                try
                {
                    using (WebResponse res = Request(url).GetResponse())
                    using (StreamReader sr = new StreamReader(res.GetResponseStream(), Encoding.UTF8)) return sr.ReadToEnd();
                }
                catch (Exception ex) { last = ex; Log("fetch " + url + " failed: " + ex.Message); Thread.Sleep(1500); }
            }
            throw new Failure("Couldn't reach " + new Uri(url).Host + " (" + last.Message + "). Check the internet connection and try again.");
        }

        string LatestTag()
        {
            Say("Finding the latest release of OpenSteward...");
            string json = Fetch("https://api.github.com/repos/" + Program.Repo + "/releases/latest");
            Dictionary<string, object> rel = (Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(json);
            string tag = rel.ContainsKey("tag_name") ? rel["tag_name"] as string : null;
            if (string.IsNullOrEmpty(tag)) throw new Failure("GitHub didn't name a release of OpenSteward. Try again in a minute.");
            foreach (char c in tag) if (!(char.IsLetterOrDigit(c) || c == '.' || c == '-' || c == '_')) throw new Failure("GitHub named a release this setup can't use (" + tag + ").");
            return tag;
        }

        void Download(string url, string file, string what)
        {
            Exception last = null;
            for (int attempt = 0; attempt < 3; attempt++)
            {
                try
                {
                    Say(what + "...");
                    using (WebResponse res = Request(url).GetResponse())
                    using (Stream src = res.GetResponseStream())
                    using (FileStream dst = new FileStream(file, FileMode.Create, FileAccess.Write))
                    {
                        long total = res.ContentLength, done = 0; int n; byte[] buf = new byte[1 << 16];
                        DateTime shown = DateTime.MinValue;
                        if (total <= 0) Busy();
                        while ((n = src.Read(buf, 0, buf.Length)) > 0)
                        {
                            dst.Write(buf, 0, n); done += n;
                            if ((DateTime.Now - shown).TotalMilliseconds > 200)
                            {
                                shown = DateTime.Now;
                                string size = (done / 1048576.0).ToString("0.0") + " MB" + (total > 0 ? " of " + (total / 1048576.0).ToString("0.0") + " MB" : "");
                                long d = done, t = total;
                                Ui(delegate { status.ForeColor = Soft; status.Text = what + ": " + size; });
                                if (t > 0) Progress((double)d / t);
                            }
                        }
                        if (total > 0 && done != total) throw new IOException("the download stopped early");
                    }
                    Log("downloaded " + url + " (" + new FileInfo(file).Length + " bytes)");
                    return;
                }
                catch (Exception ex) { last = ex; Log("download failed: " + ex.Message); Thread.Sleep(2000); }
            }
            throw new Failure(what + " failed (" + last.Message + "). Check the internet connection and try again.");
        }

        static string Sha256(string file)
        {
            using (SHA256 sha = SHA256.Create())
            using (FileStream fs = File.OpenRead(file))
            {
                StringBuilder sb = new StringBuilder();
                foreach (byte b in sha.ComputeHash(fs)) sb.Append(b.ToString("x2"));
                return sb.ToString();
            }
        }

        // GitHub's archive holds one top folder (jarvis-fast-1.2.0/): its contents go straight into the target.
        void Unpack(string zip, string target)
        {
            Directory.CreateDirectory(target);
            string root = Path.GetFullPath(target).TrimEnd('\\') + "\\";
            int count = 0;
            using (ZipArchive archive = ZipFile.OpenRead(zip))
            {
                foreach (ZipArchiveEntry e in archive.Entries)
                {
                    string name = e.FullName.Replace('/', '\\');
                    int cut = name.IndexOf('\\');
                    if (cut < 0) continue;
                    string rel = name.Substring(cut + 1);
                    if (rel.Length == 0) continue;
                    string dest = Path.GetFullPath(Path.Combine(root, rel));
                    if (!dest.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new Failure("The download held a file that points outside OpenSteward's folder, so it wasn't unpacked.");
                    if (rel.EndsWith("\\")) { Directory.CreateDirectory(dest); continue; }
                    Directory.CreateDirectory(Path.GetDirectoryName(dest));
                    e.ExtractToFile(dest, true);
                    count++;
                }
            }
            Log("unpacked " + count + " files into " + target);
        }

        // ---- Programs ----
        static string ReadOutput(string exe, string args)
        {
            ProcessStartInfo si = new ProcessStartInfo(exe, args);
            si.UseShellExecute = false; si.CreateNoWindow = true; si.RedirectStandardOutput = true;
            using (Process p = Process.Start(si))
            {
                string text = p.StandardOutput.ReadToEnd();
                if (!p.WaitForExit(15000)) { try { p.Kill(); } catch { } }
                return text;
            }
        }

        int RunTool(string exe, string args, string cwd, bool withNode, int timeoutSeconds)
        {
            Log("run: " + exe + " " + args);
            ProcessStartInfo si = new ProcessStartInfo(exe, args);
            si.UseShellExecute = false; si.CreateNoWindow = true;
            si.RedirectStandardOutput = true; si.RedirectStandardError = true;
            si.StandardOutputEncoding = Encoding.UTF8; si.StandardErrorEncoding = Encoding.UTF8;
            if (cwd != null) si.WorkingDirectory = cwd;
            if (withNode && nodeExe != null) si.EnvironmentVariables["PATH"] = Path.GetDirectoryName(nodeExe) + ";" + FreshPath() + ";" + Environment.GetEnvironmentVariable("PATH");
            using (Process p = new Process())
            {
                p.StartInfo = si;
                DataReceivedEventHandler line = delegate(object s, DataReceivedEventArgs e) { if (!string.IsNullOrEmpty(e.Data)) Log("  " + e.Data); };
                p.OutputDataReceived += line; p.ErrorDataReceived += line;
                p.Start();
                p.BeginOutputReadLine(); p.BeginErrorReadLine();
                if (!p.WaitForExit(timeoutSeconds * 1000)) { try { p.Kill(); } catch { } throw new Failure(Path.GetFileName(exe) + " took too long and was stopped. Run this again to carry on."); }
                p.WaitForExit();
                return p.ExitCode;
            }
        }
    }
}
