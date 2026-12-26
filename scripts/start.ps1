<#
.SYNOPSIS  Start MentorOS (offline). Opens http://127.0.0.1:8765 in your browser. Close this window (or Ctrl+C) to stop.
.EXAMPLE   powershell -ExecutionPolicy Bypass -File scripts\start.ps1
           powershell -ExecutionPolicy Bypass -File scripts\start.ps1 -Fixture   # UI demo without the AI model (labelled)
#>
param([switch]$Fixture, [ValidateRange(1024,65535)][int]$Port = 8765, [string]$Model = "gpt-oss:20b", [switch]$NoBrowser, [switch]$AppWindow)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$VPy = "$Root\.venv\Scripts\python.exe"
if (-not (Test-Path $VPy)) { Write-Host "Run scripts\install.ps1 first." -ForegroundColor Red; exit 1 }
$listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
if ($listeners.Port -contains $Port) { throw "Port $Port is in use. Choose a different -Port." }

$env:MENTOROS_PORT = "$Port"
$env:MENTOROS_MODEL = $Model
$env:OLLAMA_NO_CLOUD = "1"; $env:OLLAMA_MAX_LOADED_MODELS = "1"; $env:OLLAMA_NUM_PARALLEL = "1"
if ($Fixture) {
    $env:MENTOROS_LLM = "fixture"
    Write-Host "FIXTURE MODE: deterministic test responses, not GPT-OSS." -ForegroundColor Yellow
} else {
    $env:MENTOROS_LLM = "ollama"
    . "$PSScriptRoot\ollama-endpoint.ps1"
    $ollamaBase = Get-OllamaBaseUrl
    function Test-Ollama {
        try { Invoke-RestMethod -Uri "$ollamaBase/api/tags" -TimeoutSec 3 -MaximumRedirection 0 | Out-Null; return $true }
        catch { return $false }
    }
    if (-not (Test-Ollama)) {
        if ($ollamaBase -ne "http://127.0.0.1:11434") { throw "Ollama is not running at $ollamaBase." }
        $ollama = Get-Command ollama.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
        if (-not $ollama) {
            $ollama = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
            if (-not (Test-Path -LiteralPath $ollama -PathType Leaf)) { throw "Ollama is not installed. Run scripts\install.ps1." }
        }
        Write-Host "Starting Ollama..." -ForegroundColor Cyan
        Start-Process -FilePath $ollama -ArgumentList "serve" -WindowStyle Hidden
        for ($i = 0; $i -lt 30 -and -not (Test-Ollama); $i++) { Start-Sleep -Seconds 1 }
    }
    if (-not (Test-Ollama)) { Write-Host "Ollama isn't running. Open the Ollama app, then retry." -ForegroundColor Red; exit 1 }

}

$proc = Start-Process -FilePath $VPy -ArgumentList "backend\run.py" -NoNewWindow -PassThru
$url = "http://127.0.0.1:$Port"
$warmClient = $null
$warmBody = $null
try {
    # Retain the Windows process handle so ExitCode remains available after exit.
    $null = $proc.Handle
    $ready = $false
    for ($i = 0; $i -lt 40; $i++) {
        if ($proc.HasExited) { throw "Backend exited with code $($proc.ExitCode)." }
        try {
            $health = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 2
            if ($health.db_ok -and $health.api_version -and $health.llm.mode -eq $env:MENTOROS_LLM) {
                $ready = $true
                break
            }
        } catch { }
        Start-Sleep -Milliseconds 500
    }
    if (-not $ready) { throw "MentorOS did not become ready at $url." }
    if (-not $Fixture -and $health.llm.model_installed -and -not $health.llm.loaded) {
        # Keep the preload request alive during startup without blocking the UI.
        try {
            Add-Type -AssemblyName System.Net.Http
            $handler = [Net.Http.HttpClientHandler]::new()
            $handler.UseProxy = $false
            $handler.AllowAutoRedirect = $false
            $warmClient = [Net.Http.HttpClient]::new($handler)
            $warmClient.Timeout = [TimeSpan]::FromMinutes(5)
            $payload = @{
                model = $Model
                keep_alive = "30m"
                options = @{ num_ctx = $health.llm.num_ctx }
            } | ConvertTo-Json -Compress
            $warmBody = [Net.Http.StringContent]::new($payload, [Text.Encoding]::UTF8, "application/json")
            $null = $warmClient.PostAsync("$ollamaBase/api/generate", $warmBody)
        } catch {
            Write-Verbose "Model preload could not start. Chat will load it on demand."
        }
    }
    Write-Host "MentorOS is running at $url   (Ctrl+C to stop)" -ForegroundColor Green
    if ($AppWindow) {
        $programFilesX86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
        $edge = @("$programFilesX86\Microsoft\Edge\Application\msedge.exe",
            "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
            "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe") |
            Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
        if (-not $edge) { throw 'Microsoft Edge is required for the MentorOS desktop window.' }
        $windowProfile = Join-Path $env:MENTOROS_DATA_DIR 'desktop-window'
        $windowArgs = @("--app=$url", ('--user-data-dir="{0}"' -f $windowProfile),
            '--no-first-run', '--disable-background-mode', '--disable-background-networking', '--no-proxy-server')
        Start-Process -FilePath $edge -ArgumentList $windowArgs -Wait
    } else {
        if (-not $NoBrowser) { Start-Process $url }
        Wait-Process -InputObject $proc
    }
    if ($proc.HasExited -and $proc.ExitCode -ne 0) { exit $proc.ExitCode }
} finally {
    if ($warmClient) { $warmClient.Dispose() }
    if ($warmBody) { $warmBody.Dispose() }
    if (-not $proc.HasExited) {
        # Let it save a half-written answer and close its database. Force it only if that takes too long.
        try {
            $dataDir = if ($env:MENTOROS_DATA_DIR) { $env:MENTOROS_DATA_DIR } else { "$Root\data" }
            $token = (Get-Content -LiteralPath (Join-Path $dataDir '.token') -Raw).Trim()
            $null = Invoke-RestMethod -Method Post -Uri "$url/api/shutdown" -Headers @{ 'X-MentorOS-Token' = $token } -TimeoutSec 3
        } catch { Write-Verbose "The stop request was not answered; it may be stopping already." }
        if (-not $proc.WaitForExit(12000)) { Stop-Process -InputObject $proc -Force }
    }
}
