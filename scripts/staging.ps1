<#
.SYNOPSIS  Try a new version on a copy of your data. Your real data in "data" is only read, never changed.
.DESCRIPTION  Copies the database (learning history, book text, notes) into a temporary folder and starts MentorOS there on another port,
              with the test model unless -RealModel is given. "Open original" doesn't work in the copy, because book files are not copied.
              The copy is deleted when you stop, unless -Keep is given.
.EXAMPLE   powershell -NoProfile -ExecutionPolicy RemoteSigned -File scripts\staging.ps1
#>
param([ValidateRange(1024,65535)][int]$Port = 8790, [string]$Source = "", [switch]$RealModel, [switch]$NoBrowser, [switch]$Keep)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$py = "$Root\.venv\Scripts\python.exe"
if (-not $Source) { $Source = "$Root\data" }
$copy = Join-Path ([IO.Path]::GetTempPath()) ("mentoros-staging-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$null = New-Item -ItemType Directory -Path $copy
$before = $env:MENTOROS_DATA_DIR
try {
    $db = Join-Path $Source 'mentoros.db'
    if (Test-Path -LiteralPath $db) {
        & $py -c "import sqlite3,sys,pathlib; s=sqlite3.connect(pathlib.Path(sys.argv[1]).resolve().as_uri()+'?mode=ro',uri=True); t=sqlite3.connect(sys.argv[2]); s.backup(t); t.close(); s.close()" $db (Join-Path $copy 'mentoros.db')
        if ($LASTEXITCODE -ne 0) { throw "The database could not be copied." }
    }
    $env:MENTOROS_DATA_DIR = $copy
    Write-Host "STAGING: a copy of your data in $copy, port $Port" -ForegroundColor Yellow
    $options = @{ Port = $Port }
    if (-not $RealModel) { $options.Fixture = $true }
    if ($NoBrowser) { $options.NoBrowser = $true }
    & "$PSScriptRoot\start.ps1" @options
} finally {
    $env:MENTOROS_DATA_DIR = $before
    if (-not $Keep) { Remove-Item -LiteralPath $copy -Recurse -Force -ErrorAction SilentlyContinue }
}
