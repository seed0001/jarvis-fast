// What a PowerShell command does, from PowerShell's own parser (System.Management.Automation.Language.Parser): the
// commands it will run, their parameters, method calls and file redirections. No pattern matching on the text.
// One PowerShell process stays up and answers each question in a few milliseconds (its start, ~0.5 s, is paid once).
//
// kindOf(command) -> 'read' | 'open' | 'change':
//   read:   every command in it only reads (lists files, reads text, measures, filters, formats, asks the system)
//   open:   reads, plus opening things: Start-Process / Invoke-Item / explorer on a page, file, folder, program or
//           settings page, with no -ArgumentList and not a shell (so it can't run a hidden command through it)
//   change: anything else, anything it can't be sure of, and anything that doesn't parse
import { spawn } from 'node:child_process';

const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $q = $line | ConvertFrom-Json
    $src = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($q.b64))
    $tokens = $null; $errs = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$tokens, [ref]$errs)
    $cmds = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] }, $true) | ForEach-Object {
      $c = $_
      $params = @($c.CommandElements | Where-Object { $_ -is [System.Management.Automation.Language.CommandParameterAst] } | ForEach-Object { $_.ParameterName })
      $first = $null
      foreach ($e in ($c.CommandElements | Select-Object -Skip 1)) {
        if ($e -is [System.Management.Automation.Language.CommandParameterAst]) { continue }
        if ($e -is [System.Management.Automation.Language.StringConstantExpressionAst]) { $first = $e.Value }
        elseif ($e -is [System.Management.Automation.Language.ExpandableStringExpressionAst] -and @($e.NestedExpressions | Where-Object { -not ($_ -is [System.Management.Automation.Language.VariableExpressionAst] -and ($_.VariablePath.IsDriveQualified -or $_.VariablePath.UserPath -eq 'HOME')) }).Count -eq 0) { $first = $e.Value }
        else { $first = '?' }
        break
      }
      @{ name = $c.GetCommandName(); params = $params; first = $first }
    })
    $members = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.InvokeMemberExpressionAst] }, $true) | ForEach-Object { "$($_.Member)" })
    $redir = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FileRedirectionAst] }, $true)).Count
    $out = @{ id = $q.id; ok = $true; commands = $cmds; members = $members; redirections = $redir; errors = @($errs).Count }
  } catch { $out = @{ id = $q.id; ok = $false; error = "$_" } }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 5))
}
`;

const READ = new Set(['get-childitem', 'gci', 'ls', 'dir', 'get-content', 'gc', 'cat', 'type', 'select-string', 'sls', 'test-path',
  'get-item', 'gi', 'get-itemproperty', 'gp', 'get-itempropertyvalue', 'measure-object', 'measure', 'select-object', 'select',
  'where-object', 'where', '?', 'sort-object', 'sort', 'format-table', 'ft', 'format-list', 'fl', 'format-wide', 'write-output',
  'echo', 'write-host', 'out-string', 'out-host', 'convertfrom-json', 'convertto-json', 'convertto-csv', 'get-process', 'ps',
  'resolve-path', 'split-path', 'join-path', 'get-date', 'group-object', 'group', 'get-unique', 'get-ciminstance',
  'get-wmiobject', 'get-service', 'get-netipaddress', 'get-netadapter', 'get-volume', 'get-psdrive', 'get-disk',
  'foreach-object', '%', 'get-command', 'get-filehash', 'get-acl', 'get-clipboard', 'get-computerinfo', 'get-culture',
  'get-host', 'get-location', 'pwd', 'get-variable', 'get-history', 'get-startapps', 'get-appxpackage', 'get-printer',
  'get-hotfix', 'get-timezone', 'get-uptime', 'get-random', 'measure-command', 'compare-object', 'get-member',
  'hostname', 'whoami', 'ipconfig', 'systeminfo', 'tasklist', 'nvidia-smi', 'where.exe', 'ping', 'nslookup',
  'tree', 'findstr', 'find', 'sort.exe', 'more', 'test-connection', 'resolve-dnsname', 'get-netconnectionprofile']);
const OPEN = new Set(['start-process', 'saps', 'start', 'invoke-item', 'ii', 'explorer', 'explorer.exe']);
// Programs that run other commands: opening one of these is not "only opening".
const SHELLS = new Set(['powershell', 'pwsh', 'cmd', 'bash', 'wsl', 'wscript', 'cscript', 'mshta', 'rundll32', 'regsvr32',
  'reg', 'regedit', 'msiexec', 'schtasks', 'sc', 'taskkill', 'shutdown', 'format', 'diskpart', 'bcdedit', 'net', 'netsh',
  'certutil', 'bitsadmin', 'curl', 'wget', 'python', 'py', 'node', 'git']);
// Files that run code when opened.
const SCRIPTS = ['.bat', '.cmd', '.ps1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.msi', '.reg', '.scr', '.com', '.hta', '.lnk'];
// Method calls that only read or reshape a value.
const SAFE_MEMBERS = new Set(['tostring', 'trim', 'trimstart', 'trimend', 'split', 'replace', 'substring', 'tolower', 'toupper',
  'contains', 'startswith', 'endswith', 'indexof', 'padleft', 'padright', 'join', 'format', 'getfiles', 'getdirectories',
  'exists', 'round', 'floor', 'ceiling', 'abs', 'max', 'min', 'parse', 'toint32', 'todouble', 'equals', 'count', 'getvalue',
  'getenvironmentvariable', 'getfolderpath', 'combine', 'getfilename', 'getextension', 'getdirectoryname', 'readalltext', 'readalllines']);

let proc = null, buf = '', seq = 0, lastError = '';
const waiting = new Map();

function server() {
  if (proc && proc.exitCode === null) return proc;
  // The script goes in as -EncodedCommand (UTF-16LE base64), so no quoting of it by the command line can break it.
  proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')], { windowsHide: true });
  buf = '';
  let err = '';
  proc.stderr.on('data', (d) => { err += d; });
  proc.on('exit', (code) => { if (code) lastError = `the parser stopped (${code}): ${err.slice(0, 300)}`; });
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try { const j = JSON.parse(line); const w = waiting.get(j.id); if (w) { waiting.delete(j.id); w(j); } } catch { /* not ours */ }
    }
  });
  proc.on('exit', () => { setImmediate(() => { for (const w of waiting.values()) w({ ok: false, error: lastError || 'the parser stopped' }); waiting.clear(); }); proc = null; });
  return proc;
}

/** PowerShell's own reading of a command: { ok, commands: [{name, params, first}], members, redirections, errors }. */
export function parse(command, timeoutMs = 4000) {
  const id = ++seq;
  return new Promise((resolve) => {
    const t = setTimeout(() => { waiting.delete(id); resolve({ ok: false, error: 'the parser took too long' }); }, timeoutMs);
    waiting.set(id, (j) => { clearTimeout(t); resolve(j); });
    server().stdin.write(JSON.stringify({ id, b64: Buffer.from(String(command), 'utf8').toString('base64') }) + '\n');
  });
}

const bare = (name) => {
  let n = String(name ?? '').toLowerCase();
  const slash = Math.max(n.lastIndexOf('\\'), n.lastIndexOf('/'));
  if (slash >= 0) n = n.slice(slash + 1);
  return n.endsWith('.exe') ? n.slice(0, -4) : n;
};

/** 'read' | 'open' | 'change' (see the top of the file), with why. */
export async function kindOf(command) {
  if (!String(command ?? '').trim()) return { kind: 'change', why: 'no command' };
  const p = await parse(command);
  if (!p.ok) return { kind: 'change', why: p.error ?? 'could not be read' };
  if (p.errors) return { kind: 'change', why: 'PowerShell could not parse it' };
  if (p.redirections) return { kind: 'change', why: 'it writes to a file' };
  const odd = (p.members ?? []).find((m) => !SAFE_MEMBERS.has(String(m).toLowerCase()));
  if (odd) return { kind: 'change', why: `it calls .${odd}()` };
  let opens = false;
  for (const c of p.commands ?? []) {
    const name = String(c.name ?? '').toLowerCase();
    if (!name) return { kind: 'change', why: 'it runs something by a variable' };
    if (READ.has(name) || READ.has(bare(name))) continue;
    if (OPEN.has(name) || OPEN.has(bare(name))) {
      const params = (c.params ?? []).map((x) => String(x).toLowerCase());
      if (params.some((x) => x.startsWith('arg') || x === 'verb' || x === 'credential')) return { kind: 'change', why: `${c.name} with ${params.join(', ')}` };
      if (c.first === '?' || SHELLS.has(bare(c.first))) return { kind: 'change', why: `it starts ${c.first === '?' ? 'something worked out at run time' : c.first}` };
      const target = String(c.first ?? '').toLowerCase();
      if (SCRIPTS.some((x) => target.endsWith(x))) return { kind: 'change', why: `it runs the script ${c.first}` };
      opens = true;
      continue;
    }
    return { kind: 'change', why: `it runs ${c.name}` };
  }
  return opens ? { kind: 'open', why: 'it only opens things' } : { kind: 'read', why: 'it only reads' };
}

export function stop() { if (proc) { proc.stdin.end(); proc.kill(); proc = null; } }
