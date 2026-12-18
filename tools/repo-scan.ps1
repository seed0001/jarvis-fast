# Repo miner/payload scanner
# Usage: .\repo-scan.ps1 -Path <repo folder> [-DangerOnly]
param(
    [Parameter(Mandatory=$true)][string]$Path,
    [switch]$DangerOnly
)

$Path = (Resolve-Path $Path).Path
Write-Host "Scanning: $Path" -ForegroundColor Cyan
Write-Host ""

# Patterns that scream miner / payload
$minerPatterns = @(
    'xmrig', 'minerd', 'cpuminer', 'nicehash', 'monero', 'xmr', 'cryptonight',
    'pool\.supportxmr', 'minexmr', 'xmrpool', 'nanopool', 'pool\.mine', 'stratum',
    'minergate', 'hashvault', 'cryptonote', 'kryptex', 'mining',
    # Monero addresses are 95 chars starting with 4 or 8; a bare 90+ alnum run near mining words
    '(4|8)[1-9A-HJ-NP-Za-km-z]{93,}'
)

# Payload / download-and-run patterns in build files
$payloadPatterns = @(
    'Invoke-WebRequest', 'Invoke-Expression', 'iex\s*\(', 'curl\s+.*\|', 'wget\s+.*\|',
    'powershell.*-enc', 'powershell.*DownloadString', 'certutil\s+-urlcache',
    'bitsadmin', 'rundll32', 'regsvr32', 'schtasks', 'Start-Process.*hidden',
    'base64', 'FromBase64', 'ConvertFrom-SecureString', 'eval\s*\(.*atob',
    'child_process\.exec', 'os\.system', 'subprocess\.call', 'exec\s*\('
)

$exts = @('*.ps1','*.bat','*.cmd','*.sh','*.py','*.js','*.ts','*.rb','*.pl','*.php','*.json','*.yml','*.yaml','*.toml','*.ini','*.cfg','*.conf','*.txt','*.md','*.cs','*.c','*.cpp','*.go','*.rs','*.java','*.lua','*.vbs','*.hta')

$files = Get-ChildItem -Path $Path -Recurse -File -Include $exts -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch '\\(node_modules|\.git|dist|build|vendor|\.venv|venv)\\' }

Write-Host ("Scanned {0} text files" -f $files.Count) -ForegroundColor Cyan
Write-Host ""

$hits = @()
foreach ($f in $files) {
    $rel = $f.FullName.Substring($Path.Length).TrimStart('\')
    $content = Get-Content -Path $f.FullName -Raw -ErrorAction SilentlyContinue
    if (-not $content) { continue }

    $isBuildFile = $f.Name -match '^(package\.json|requirements.*\.txt|setup\.py|pyproject\.toml|Dockerfile|.*\.ps1|.*\.bat|.*\.cmd|.*\.sh|Makefile|.*\.yml|.*\.yaml|.*\.toml|.*\.ini|.*\.cfg)$'

    # Miner check
    foreach ($p in $minerPatterns) {
        if ($content -match $p) {
            $hits += [PSCustomObject]@{ File=$rel; Pattern=$p; Kind='MINER'; BuildFile=$isBuildFile }
            break
        }
    }

    # Payload check - only flag in build/executable files unless DangerOnly
    if ($isBuildFile) {
        foreach ($p in $payloadPatterns) {
            if ($content -match $p) {
                $hits += [PSCustomObject]@{ File=$rel; Pattern=$p; Kind='PAYLOAD'; BuildFile=$true }
                break
            }
        }
    }
}

if ($hits.Count -eq 0) {
    Write-Host "CLEAN - no miner or payload indicators found." -ForegroundColor Green
} else {
    Write-Host ("{0} potential hits:" -f $hits.Count) -ForegroundColor Yellow
    Write-Host ""
    $hits | Group-Object File | ForEach-Object {
        Write-Host ("  {0}" -f $_.Name) -ForegroundColor Yellow
        $_.Group | ForEach-Object {
            Write-Host ("      [{0}] {1}" -f $_.Kind, $_.Pattern) -ForegroundColor Gray
        }
    }
}
Write-Host ""
Write-Host "NOTE: hits are indicators, not proof. Review each flagged file before running."