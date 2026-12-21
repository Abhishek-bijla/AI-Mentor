<#
.SYNOPSIS
  Full one-time install for MentorOS on Windows (Codex's scripts\install.ps1 is the preflight check). Needs internet ONCE; afterwards the app runs fully offline.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\install.ps1            # everything incl. gpt-oss:20b (~14 GB)
  powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Voice     # also install offline speech output and input
  powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -SkipModel -Dev
#>
param(
    [switch]$SkipModel,
    [switch]$Voice,
    [switch]$ExpressiveVoice,
    [switch]$ReuseModel,
    [switch]$Dev,
    [switch]$InstallOllama,
    [string]$Model = "gpt-oss:20b",
    [int]$NumCtx = 4096,
    [switch]$Prebuilt
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$DataDir = Join-Path $Root 'data'
if ($Prebuilt) {
    if ($Dev -or -not $env:MENTOROS_DATA_DIR) {
        throw 'Start a packaged install using scripts\windows-release.ps1 -Install.'
    }
    $DataDir = $env:MENTOROS_DATA_DIR
    if (-not (Test-Path -LiteralPath "$Root\apps\desktop\dist\index.html" -PathType Leaf)) {
        throw 'The packaged desktop build is missing.'
    }
}
New-Item -ItemType Directory -Force -Path "$Root\reports", $DataDir | Out-Null

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Ok($msg) { Write-Host "    OK  $msg" -ForegroundColor Green }
function Warn($msg) { Write-Host "    !!  $msg" -ForegroundColor Yellow }
function Fail($msg) { Write-Host "    XX  $msg" -ForegroundColor Red; exit 1 }

# ---------------------------------------------------------------- Python
# Pinned wheels exist for Python 3.11-3.13. Newer Pythons (e.g. 3.15) may lack pydantic-core wheels, so we use
# uv to fetch a private Python 3.12 for the venv when uv is available.
Step "Python environment (3.12 via uv, else 3.11-3.13)"
$VPy = "$Root\.venv\Scripts\python.exe"
$uv = Get-Command uv -ErrorAction SilentlyContinue
if ($Prebuilt -and -not $uv) { Fail 'The release requires uv on PATH to install the locked Python runtime dependencies.' }
$pythonRequest = '3.12'
if ($Prebuilt) {
    $pythonVersion = '3.12.16'
    $managed = $env:UV_PYTHON_INSTALL_DIR
    if (-not $managed) { $managed = Join-Path $env:APPDATA 'uv\python' }
    $managedPython = Join-Path $managed "cpython-$pythonVersion-windows-x86_64-none\python.exe"
    if (-not (Test-Path -LiteralPath $managedPython -PathType Leaf)) {
        uv python install $pythonVersion --no-bin
        if ($LASTEXITCODE -ne 0) { Fail "uv could not install Python $pythonVersion." }
    }
    $pythonRequest = $managedPython
}
if ($uv -and -not (Test-Path $VPy)) {
    uv venv --python $pythonRequest "$Root\.venv"
    if ($LASTEXITCODE -ne 0) { Fail "uv could not create the Python environment." }
}
if ($Prebuilt) {
    # uv writes the minor-version junction into pyvenv.cfg. Keep the exact Python
    # directory so the venv works under the installer's Windows RedirectionGuard.
    $cfgPath = Join-Path $Root '.venv\pyvenv.cfg'
    $cfg = [IO.File]::ReadAllLines($cfgPath)
    $exactHome = 'home = ' + (Split-Path $managedPython -Parent)
    $homeLine = 'home = ' + (Join-Path $managed 'cpython-3.12-windows-x86_64-none')
    if ($homeLine -in $cfg) {
        $updated = @($cfg | ForEach-Object { if ($_ -eq $homeLine) { $exactHome } else { $_ } })
        [IO.File]::WriteAllLines($cfgPath, [string[]]$updated, [Text.UTF8Encoding]::new($false))
    }
}
$py = $null
if (Test-Path $VPy) { $py = @($VPy); Ok "existing .venv" }
if (-not $py) { foreach ($cand in @(@("py", "-3.13"), @("py", "-3.12"), @("py", "-3.11"), @("python"), @("python3"))) {
    try {
        $exe = $cand[0]; $rest = @($cand | Select-Object -Skip 1)
        $v = & $exe @rest -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null
        if ($LASTEXITCODE -eq 0 -and $v) {
            $parts = $v.Trim().Split(".")
            if ([int]$parts[0] -eq 3 -and [int]$parts[1] -ge 11 -and [int]$parts[1] -le 13) { $py = $cand; Ok "using $($cand -join ' ') (Python $v)"; break }
        }
    } catch { }
} }
if (-not $py) { Fail "Need Python 3.11-3.13 (or install uv: https://docs.astral.sh/uv/). Python 3.15 lacks wheels for the pinned packages." }

if (-not (Test-Path "$Root\.venv\Scripts\python.exe")) {
    $exe = $py[0]; $rest = @($py | Select-Object -Skip 1)
    & $exe @rest -m venv "$Root\.venv"
    if ($LASTEXITCODE -ne 0) { Fail "could not create .venv" }
}
$req = "backend\requirements.txt"
if ($Dev) { $req = "backend\requirements-dev.txt" }
if ($Prebuilt) {
    uv pip install --python $VPy --require-hashes --only-binary ':all:' -r scripts\requirements-win-x64.lock --quiet
}
elseif ($uv) { uv pip install --python $VPy -r $req --quiet }
else { & $VPy -m ensurepip --quiet 2>$null; & $VPy -m pip install -r $req --quiet }
if ($LASTEXITCODE -ne 0) { Fail "pip install failed" }
Ok "backend dependencies installed ($req)"

# ---------------------------------------------------------------- Node + UI build
if (-not $Prebuilt) {
Step "Node.js 20+ and UI build"
try { $nv = (node --version).Trim().TrimStart("v") } catch { $nv = $null }
if (-not $nv) { Fail "Node.js not found. Install the LTS version from https://nodejs.org/" }
if ([int]$nv.Split(".")[0] -lt 20) { Fail "Node.js $nv is too old; need 20+" }
Push-Location "$Root\apps\desktop"
npm.cmd ci --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { Pop-Location; Fail "npm ci failed" }
npm.cmd run build
if ($LASTEXITCODE -ne 0) { Pop-Location; Fail "UI build failed" }
Pop-Location
Ok "UI built to apps\desktop\dist (Node $nv)"
}

# ---------------------------------------------------------------- Ollama
Step "Ollama (local model runtime)"
$ollama = Get-Command ollama -ErrorAction SilentlyContinue
if (-not $ollama) {
    $ollamaDir = Join-Path $env:LOCALAPPDATA 'Programs\Ollama'
    if (Test-Path -LiteralPath (Join-Path $ollamaDir 'ollama.exe') -PathType Leaf) {
        $env:Path = "$ollamaDir;$env:Path"
        $ollama = Get-Command ollama -ErrorAction SilentlyContinue
    }
}
if (-not $ollama -and $InstallOllama) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        winget install --id Ollama.Ollama -e --accept-source-agreements --accept-package-agreements
        $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
        $ollama = Get-Command ollama -ErrorAction SilentlyContinue
    } else { Warn "winget not available" }
}
if (-not $ollama) { Fail "Ollama not found. Install it from https://ollama.com/download/windows (or rerun with -InstallOllama), then rerun this script." }
Ok ("ollama " + (ollama --version 2>&1 | Out-String).Trim())

# Plan p.6: local-only, one model, one generation, small context first.
$envs = @{ "OLLAMA_NO_CLOUD" = "1"; "OLLAMA_MAX_LOADED_MODELS" = "1"; "OLLAMA_NUM_PARALLEL" = "1"; "OLLAMA_CONTEXT_LENGTH" = "$NumCtx" }
$changed = $false
foreach ($k in $envs.Keys) {
    if ([Environment]::GetEnvironmentVariable($k, "User") -ne $envs[$k]) {
        [Environment]::SetEnvironmentVariable($k, $envs[$k], "User"); $changed = $true
    }
    Set-Item -Path "env:$k" -Value $envs[$k]
}
Ok "Ollama env: OLLAMA_NO_CLOUD=1, MAX_LOADED_MODELS=1, NUM_PARALLEL=1, CONTEXT_LENGTH=$NumCtx"
if ($changed) { Warn "Environment changed: quit Ollama from the system tray and start it again so it picks these up." }

function Test-Ollama { try { Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3 | Out-Null; return $true } catch { return $false } }
if (-not (Test-Ollama)) {
    Start-Process -FilePath "ollama" -ArgumentList "serve" -WindowStyle Hidden
    for ($i = 0; $i -lt 30 -and -not (Test-Ollama); $i++) { Start-Sleep -Seconds 1 }
}
if (-not (Test-Ollama)) { Fail "Ollama server is not answering on 127.0.0.1:11434" }

$hasModel = $false
if ($ReuseModel -and -not $SkipModel) {
    $tags = Invoke-RestMethod 'http://127.0.0.1:11434/api/tags' -TimeoutSec 5 -MaximumRedirection 0
    $hasModel = $Model -in @($tags.models | ForEach-Object { $_.name })
    if ($hasModel) { Ok "Reusing installed $Model" }
}
if (-not $SkipModel -and -not $hasModel) {
    Step "Downloading $Model (about 14 GB; resumable if interrupted)"
    ollama pull $Model
    if ($LASTEXITCODE -ne 0) { Fail "ollama pull failed" }
}
$list = (ollama list 2>&1 | Out-String)
$list | Set-Content -Encoding UTF8 "$Root\reports\model.txt"
if ($list -match [regex]::Escape($Model)) { Ok "model $Model installed (tag + digest saved to reports\model.txt)" }
else { Warn "model $Model not installed yet (rerun without -SkipModel)" }

# ---------------------------------------------------------------- Offline voice (optional)
if ($Voice) {
    Step "Piper neural voices (clear offline speech)"
    function Get-VoiceAsset([string]$Uri, [string]$Destination) {
        & curl.exe --fail --location --silent --show-error --connect-timeout 15 --max-time 300 `
            --speed-limit 1024 --speed-time 25 --output $Destination $Uri
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Destination -PathType Leaf) -or
            (Get-Item -LiteralPath $Destination).Length -eq 0) {
            throw "Could not download $Uri"
        }
    }
    $pdir = Join-Path $DataDir 'piper'; $vdir = Join-Path $DataDir 'voices'
    New-Item -ItemType Directory -Force -Path $pdir, $vdir | Out-Null
    if (-not (Test-Path "$pdir\piper.exe")) {
        $tempRoot = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath
        $tempPiper = Join-Path $tempRoot ("MentorOS-piper-" + [guid]::NewGuid())
        New-Item -ItemType Directory -Path $tempPiper -ErrorAction Stop | Out-Null
        try {
            $zip = Join-Path $tempPiper "piper_windows_amd64.zip"
            $expanded = Join-Path $tempPiper "expanded"
            Get-VoiceAsset "https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip" $zip
            Expand-Archive -LiteralPath $zip -DestinationPath $expanded -ErrorAction Stop
            $inner = Get-ChildItem -LiteralPath $expanded -Recurse -File -Filter "piper.exe" | Select-Object -First 1
            if (-not $inner) { throw "The downloaded archive does not contain piper.exe." }
            Copy-Item -Path (Join-Path $inner.DirectoryName "*") -Destination $pdir -Recurse -Force -ErrorAction Stop
        } finally {
            $resolved = (Resolve-Path -LiteralPath $tempPiper).ProviderPath
            $prefix = $tempRoot.TrimEnd('\') + '\MentorOS-piper-'
            if ($resolved.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
                Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction Stop
            }
        }
    }
    Ok "piper.exe in data\piper"
    # A few clear English voices with different characters. Model cards: https://huggingface.co/rhasspy/piper-voices
    $voices = @(
        @{ id = "en_US-lessac-medium"; path = "en/en_US/lessac/medium" },      # calm, clear (default)
        @{ id = "en_US-amy-medium"; path = "en/en_US/amy/medium" },            # bright female
        @{ id = "en_US-ryan-high"; path = "en/en_US/ryan/high" },              # warm male
        @{ id = "en_GB-alba-medium"; path = "en/en_GB/alba/medium" },          # soft British
        @{ id = "hi_IN-pratham-medium"; path = "hi/hi_IN/pratham/medium" }     # Hindi
    )
    foreach ($v in $voices) {
        $base = "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/$($v.path)/$($v.id)"
        foreach ($ext in @(".onnx", ".onnx.json")) {
            $dest = "$vdir\$($v.id)$ext"
            $existing = Get-Item -LiteralPath $dest -ErrorAction SilentlyContinue
            if (-not $existing -or $existing.Length -eq 0) {
                $pending = "$dest.$([guid]::NewGuid()).partial"
                try {
                    Get-VoiceAsset "$base$ext" $pending
                    Move-Item -LiteralPath $pending -Destination $dest -Force -ErrorAction Stop
                } catch { Warn "could not download $($v.id)$ext : $($_.Exception.Message)" }
                finally { Remove-Item -LiteralPath $pending -ErrorAction SilentlyContinue }
            }
        }
        if ((Test-Path "$vdir\$($v.id).onnx") -and (Test-Path "$vdir\$($v.id).onnx.json")) { Ok "voice $($v.id)" }
    }
    $defaultVoice = "$vdir\en_US-lessac-medium.onnx"
    if (-not (Test-Path -LiteralPath $defaultVoice -PathType Leaf) -or
        -not (Test-Path -LiteralPath "$defaultVoice.json" -PathType Leaf)) {
        Fail "Piper requires the default voice model and config. Rerun -Voice to retry the downloads."
    }
    $test = Join-Path ([IO.Path]::GetTempPath()) ("MentorOS-speech-" + [guid]::NewGuid() + ".wav")
    Push-Location -LiteralPath $pdir
    try {
        "Hi! I'm your MentorOS study buddy." | & "$pdir\piper.exe" --model $defaultVoice --output_file $test -q
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $test) -or (Get-Item -LiteralPath $test).Length -le 44) {
            Fail "Piper test synthesis failed. Verify the default voice and runtime files."
        }
        Ok "Piper test synthesis created a nonempty WAV"
    } finally {
        Pop-Location
        Remove-Item -LiteralPath $test -ErrorAction SilentlyContinue
    }
    Step "Faster Whisper (offline speech recognition)"
    if ($uv) { uv pip install --python $VPy -r backend\requirements-voice.txt --quiet }
    else { & $VPy -m pip install -r backend\requirements-voice.txt --quiet }
    if ($LASTEXITCODE -ne 0) { Fail "Could not install the optional speech recognition dependencies." }

    $whisperDir = Join-Path $DataDir "models\whisper\small"
    $downloadWhisper = @'
import os
import sys
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
from huggingface_hub import hf_hub_download

directory = Path(sys.argv[1])
# Install the weights last. The backend uses model.bin to discover installed models.
for filename in ("config.json", "tokenizer.json", "vocabulary.txt", "model.bin"):
    target = directory / filename
    if not target.is_file() or not target.stat().st_size:
        hf_hub_download(
            repo_id="Systran/faster-whisper-small",
            revision="536b0662742c02347bc0e980a01041f333bce120",
            filename=filename,
            local_dir=directory,
        )
'@
    $downloadWhisper | & $VPy - $whisperDir
    if ($LASTEXITCODE -ne 0) { Fail "Could not download the speech model. Rerun -Voice to retry." }
    Ok "Whisper small in data\models\whisper\small"
}

if ($ExpressiveVoice) {
    Step "Kokoro (expressive English tutor voices)"
    & "$PSScriptRoot\install-expressive-voice.ps1"
}

Step "Done"
if ($Prebuilt) {
    Write-Host "    Start MentorOS with:  powershell -NoProfile -ExecutionPolicy RemoteSigned -File scripts\windows-release.ps1" -ForegroundColor Green
}
else {
    Write-Host "    Start MentorOS with:  powershell -ExecutionPolicy Bypass -File scripts\start.ps1" -ForegroundColor Green
    Write-Host "    Verify everything:    powershell -ExecutionPolicy Bypass -File scripts\verify.ps1" -ForegroundColor Green
}
