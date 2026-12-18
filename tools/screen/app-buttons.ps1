# App buttons: reads an app's buttons from Windows (UI Automation, the list screen readers use) and presses them with
# Windows' own actions (Invoke, Select, Toggle, Expand) and fills boxes (Value). No mouse, no keyboard, no screenshots,
# no input hooks. src/screen/app-buttons.js runs this once and talks to it one JSON line at a time:
#   {"id":1,"op":"windows"}                                   visible top windows: title, process, pid, hwnd
#   {"id":2,"op":"list","hwnd":123,"max":150}                 that window's buttons, numbered from 1 (kept for press)
#   {"id":3,"op":"press","n":4}                               press button 4 of the last list
#   {"id":4,"op":"fill","n":7,"text":"hello"}                 put text in box 7 of the last list
#   {"id":5,"op":"open","target":"Discord"}                   start a program, file, link or Start-menu app
# Every answer: {"id":..,"ok":true,...} or {"id":..,"ok":false,"error":"..."}.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$kinds = @{
  $CT::Button = 'button'; $CT::SplitButton = 'button'; $CT::MenuItem = 'menu item'; $CT::ListItem = 'list item'
  $CT::TabItem = 'tab'; $CT::CheckBox = 'checkbox'; $CT::RadioButton = 'option'; $CT::Hyperlink = 'link'
  $CT::ComboBox = 'dropdown'; $CT::Edit = 'box'; $CT::TreeItem = 'tree item'; $CT::DataItem = 'item'
}
$conds = foreach ($t in $kinds.Keys) { New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $t) }
$wanted = New-Object System.Windows.Automation.AndCondition(
  (New-Object System.Windows.Automation.PropertyCondition($AE::IsOffscreenProperty, $false)),
  (New-Object System.Windows.Automation.OrCondition([System.Windows.Automation.Condition[]]$conds)))

$cr = New-Object System.Windows.Automation.CacheRequest
foreach ($p in @($AE::NameProperty, $AE::ControlTypeProperty, $AE::BoundingRectangleProperty, $AE::AutomationIdProperty,
    $AE::IsEnabledProperty, $AE::HelpTextProperty, $AE::IsInvokePatternAvailableProperty, $AE::IsSelectionItemPatternAvailableProperty,
    $AE::IsTogglePatternAvailableProperty, $AE::IsExpandCollapsePatternAvailableProperty, $AE::IsValuePatternAvailableProperty)) { $cr.Add($p) }
$cr.AutomationElementMode = [System.Windows.Automation.AutomationElementMode]::Full

$last = @()   # the elements of the last list, by number - 1

function Out-Line($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 6)); [Console]::Out.Flush() }

function Get-Windows {
  $procs = @{}; Get-Process | ForEach-Object { $procs[$_.Id] = $_.ProcessName }
  $kids = $AE::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($w in $kids) {
    try {
      $c = $w.Current
      if (-not $c.Name -or $c.IsOffscreen) { continue }
      [pscustomobject]@{ title = $c.Name; process = $procs[$c.ProcessId]; pid = $c.ProcessId; hwnd = $c.NativeWindowHandle }
    } catch { }
  }
}

function Get-Buttons($hwnd, $max) {
  $root = $AE::FromHandle([IntPtr][long]$hwnd)
  $act = $cr.Activate()
  try { $found = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $wanted) } finally { $act.Dispose() }
  $script:last = @()
  $out = @()
  foreach ($e in $found) {
    if ($out.Count -ge $max) { break }
    $r = $e.Cached.BoundingRectangle
    if ($r.IsEmpty -or $r.Width -lt 2 -or $r.Height -lt 2) { continue }
    $name = $e.Cached.Name; if (-not $name) { $name = $e.Cached.HelpText }
    $can = @()
    if ($e.GetCachedPropertyValue($AE::IsInvokePatternAvailableProperty)) { $can += 'press' }
    if ($e.GetCachedPropertyValue($AE::IsSelectionItemPatternAvailableProperty)) { $can += 'select' }
    if ($e.GetCachedPropertyValue($AE::IsTogglePatternAvailableProperty)) { $can += 'toggle' }
    if ($e.GetCachedPropertyValue($AE::IsExpandCollapsePatternAvailableProperty)) { $can += 'expand' }
    if ($e.GetCachedPropertyValue($AE::IsValuePatternAvailableProperty)) { $can += 'fill' }
    $script:last += $e
    $out += [pscustomobject]@{
      n = $script:last.Count; name = [string]$name; kind = $kinds[$e.Cached.ControlType]; aid = [string]$e.Cached.AutomationId
      enabled = [bool]$e.Cached.IsEnabled; can = $can; box = @([int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height)
    }
  }
  $out
}

function Get-Last($n) {
  if ($n -lt 1 -or $n -gt $script:last.Count) { throw "there is no button $n in the last list (list the buttons again)" }
  $script:last[$n - 1]
}

function Invoke-Press($n) {
  $e = Get-Last $n
  $p = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return 'pressed' }
  if ($e.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select(); return 'selected' }
  if ($e.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) { $p.Toggle(); return "switched $($p.Current.ToggleState)".ToLower() }
  if ($e.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) {
    if ($p.Current.ExpandCollapseState -eq 'Expanded') { $p.Collapse(); return 'closed' } else { $p.Expand(); return 'opened' }
  }
  throw "Windows has no way to press that one without the mouse"
}

function Set-Fill($n, $text) {
  $e = Get-Last $n
  $p = $null
  if (-not $e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p)) { throw "that one isn't a box Windows lets me type into" }
  if ($p.Current.IsReadOnly) { throw 'that box is read-only' }
  $p.SetValue([string]$text)
  'filled'
}

function Start-Target($target) {
  $t = [string]$target
  if ($t -match '^[a-z][a-z0-9+.-]*:' -or (Test-Path -LiteralPath $t)) { Start-Process $t; return $t }
  $app = Get-StartApps | Where-Object { $_.Name -eq $t } | Select-Object -First 1
  if (-not $app) { $app = Get-StartApps | Where-Object { $_.Name -like "*$t*" } | Sort-Object { $_.Name.Length } | Select-Object -First 1 }
  if ($app) { Start-Process "shell:AppsFolder\$($app.AppID)"; return $app.Name }
  $cmd = Get-Command $t -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd) { Start-Process $cmd.Source; return $cmd.Name }
  throw "no program, file, link or Start-menu app called `"$t`""
}

Out-Line @{ event = 'ready' }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if (-not $line.Trim()) { continue }
  $id = $null
  try {
    $m = $line | ConvertFrom-Json
    $id = $m.id
    switch ($m.op) {
      'windows' { Out-Line @{ id = $id; ok = $true; windows = @(Get-Windows) } }
      'list' { $max = if ($m.max) { [int]$m.max } else { 150 }; Out-Line @{ id = $id; ok = $true; buttons = @(Get-Buttons $m.hwnd $max) } }
      'press' { Out-Line @{ id = $id; ok = $true; how = (Invoke-Press ([int]$m.n)) } }
      'fill' { Out-Line @{ id = $id; ok = $true; how = (Set-Fill ([int]$m.n) $m.text) } }
      'open' { Out-Line @{ id = $id; ok = $true; opened = (Start-Target $m.target) } }
      default { throw "unknown op $($m.op)" }
    }
  } catch {
    Out-Line @{ id = $id; ok = $false; error = $_.Exception.Message }
  }
}
