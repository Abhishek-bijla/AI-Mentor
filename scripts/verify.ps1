<#
.SYNOPSIS
  Release gate for MentorOS on THIS laptop: hardware report, model-fit decision, benchmark, backend tests,
  real-model end-to-end smoke test, restart persistence, and a privacy (no remote connections) check.
  Results: reports\hardware.md, reports\verification-benchmark.md, reports\verification*.md, and smoke JSON
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\verify.ps1             # online run (after setup)
  powershell -ExecutionPolicy Bypass -File scripts\verify.ps1 -Offline    # disconnect Wi-Fi first; proves offline use
  powershell -ExecutionPolicy Bypass -File scripts\verify.ps1 -Fixture    # Windows checks before the model is installed
#>
param([switch]$Offline, [switch]$ScheduledOffline, [switch]$Fixture, [switch]$SkipBenchmark, [switch]$SkipTests, [string]$Model = "gpt-oss:20b", [ValidateRange(1024,65535)][int]$Port)
$ErrorActionPreference = "Continue"
if ($ScheduledOffline -and -not $Offline) { throw "-ScheduledOffline requires -Offline." }
if ($Offline -and $Fixture) { throw "-Offline requires the real model." }
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
if (-not $Fixture) {
    . "$PSScriptRoot\ollama-endpoint.ps1"
    $ollamaBase = Get-OllamaBaseUrl
}
New-Item -ItemType Directory -Force -Path "$Root\reports" | Out-Null
$VPy = "$Root\.venv\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $VPy -PathType Leaf)) { throw "Run scripts\install.ps1 -Dev first." }
$ollama = Get-Command ollama.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
if (-not $ollama) {
    $candidate = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $ollama = $candidate }
}
$results = New-Object System.Collections.ArrayList
function Gate($name, $ok, $detail) {
    [void]$results.Add([pscustomobject]@{ Gate = $name; Result = $(if ($ok) { "PASS" } else { "FAIL" }); Detail = "$detail" })
    $c = "Red"; if ($ok) { $c = "Green" }
    Write-Host ("[{0}] {1}  {2}" -f $(if ($ok) { "PASS" } else { "FAIL" }), $name, $detail) -ForegroundColor $c
}

function Assert-Offline {
    $physical = @(Get-NetAdapter -Physical -IncludeHidden -ErrorAction Stop | Where-Object Status -eq "Up")
    $defaults = @(Get-NetRoute -PolicyStore ActiveStore -ErrorAction Stop |
        Where-Object { $_.DestinationPrefix -in "0.0.0.0/0", "::/0" })
    if ($physical.Count -or $defaults.Count) {
        throw "Offline verification requires a disconnected laptop. Active physical adapters: $($physical.Count). Active default routes: $($defaults.Count). Turn Wi-Fi off, unplug Ethernet and disconnect any VPN. Keep them off until the report is saved."
    }
}

if ($Offline) {
    Assert-Offline
    Gate "offline: network disconnected at start" $true "No active physical adapters or IPv4/IPv6 default routes"
}

# ------------------------------------------------------------ Hardware
Write-Host "`n== Hardware" -ForegroundColor Cyan
$cs = Get-CimInstance Win32_ComputerSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$os = Get-CimInstance Win32_OperatingSystem
$gpus = Get-CimInstance Win32_VideoController
$ramGB = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1)
$freeGB = [math]::Round($os.FreePhysicalMemory * 1KB / 1GB, 1)
$disk = Get-PSDrive -Name ($Root.Substring(0, 1))
$diskFreeGB = [math]::Round($disk.Free / 1GB, 1)
$vramGB = 0; $gpuLines = @()
$smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
if ($smi) {
    $q = & nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits 2>$null
    foreach ($l in $q) { $p = $l.Split(","); $gpuLines += "- NVIDIA $($p[0].Trim()): $([math]::Round([double]$p[1] / 1024, 1)) GB VRAM, driver $($p[2].Trim())"; $vramGB = [math]::Max($vramGB, [math]::Round([double]$p[1] / 1024, 1)) }
}
foreach ($g in $gpus) { $gpuLines += "- $($g.Name) (driver $($g.DriverVersion); AdapterRAM field: $([math]::Round($g.AdapterRAM / 1GB, 1)) GB, unreliable above 4 GB)" }
function Ver($cmd) { try { return ((& $cmd --version 2>&1) | Out-String).Trim() } catch { return "missing" } }
$hw = @"
# Hardware report ($(Get-Date -Format "yyyy-MM-dd HH:mm"))
- Machine: $($cs.Manufacturer) $($cs.Model)
- CPU: $($cpu.Name.Trim()) | $($cpu.NumberOfCores) cores / $($cpu.NumberOfLogicalProcessors) threads | $($cpu.MaxClockSpeed) MHz
- RAM: $ramGB GB total, $freeGB GB free now
- Disk ($($disk.Name):): $diskFreeGB GB free
- OS: $($os.Caption) build $($os.BuildNumber)
- GPUs:
$($gpuLines -join "`n")
- Tools: python(.venv) $(Ver $VPy) | node $(Ver node) | git $(Ver git) | ollama $(if ($ollama) { Ver $ollama } else { "missing" })
"@
$hw | Set-Content -Encoding UTF8 "$Root\reports\hardware.md"
Write-Host $hw
$fitMem = $ramGB + $vramGB
Gate "hardware: memory for gpt-oss:20b (needs ~16 GB RAM+VRAM)" ($fitMem -ge 16) "RAM $ramGB GB + VRAM $vramGB GB"
Gate "hardware: free disk >= 5 GB after model" ($diskFreeGB -ge 5) "$diskFreeGB GB free"

# ------------------------------------------------------------ Ollama + benchmark
$installed = $false
if (-not $Fixture) {
Write-Host "`n== Ollama" -ForegroundColor Cyan
$env:OLLAMA_NO_CLOUD = "1"; $env:OLLAMA_MAX_LOADED_MODELS = "1"; $env:OLLAMA_NUM_PARALLEL = "1"
function Get-OllamaTags {
    try { Invoke-RestMethod -Uri "$ollamaBase/api/tags" -TimeoutSec 5 -MaximumRedirection 0 -ErrorAction Stop }
    catch { $null }
}
$tags = Get-OllamaTags
if (-not $tags -and $ollama -and $ollamaBase -eq "http://127.0.0.1:11434") {
    Start-Process -FilePath $ollama -ArgumentList "serve" -WindowStyle Hidden
    Start-Sleep -Seconds 5
    $tags = Get-OllamaTags
}
Gate "ollama: server reachable at configured endpoint" ($null -ne $tags) $ollamaBase
if ($tags) { $installed = @($tags.models | Where-Object { $_.name -eq $Model -or $_.model -eq $Model }).Count -gt 0 }
Gate "ollama: $Model installed" $installed (($tags.models | Where-Object { $_ } | ForEach-Object { "$($_.name) $($_.digest)" }) -join ", ")

if ($installed -and -not $SkipBenchmark) {
    $rows = @()
    $rates = @()
    for ($i = 1; $i -le 3; $i++) {
        $body = @{ model = $Model; prompt = "Explain a Python for loop to a beginner in 5 sentences."; stream = $false; think = "low"; options = @{ num_ctx = 4096 } } | ConvertTo-Json
        $sw = [Diagnostics.Stopwatch]::StartNew()
        try {
            $r = Invoke-RestMethod -Method Post -Uri "$ollamaBase/api/generate" -Body $body -ContentType "application/json" -TimeoutSec 1800 -MaximumRedirection 0 -ErrorAction Stop
            $sw.Stop()
            $tps = $r.eval_count / ($r.eval_duration / 1e9)
            $ptps = 0; if ($r.prompt_eval_duration) { $ptps = [math]::Round($r.prompt_eval_count / ($r.prompt_eval_duration / 1e9), 1) }
            $rows += "| $i | $([math]::Round($r.load_duration / 1e9, 1)) s | $ptps tok/s | $([math]::Round($tps, 2)) tok/s | $($r.eval_count) | $([math]::Round($sw.Elapsed.TotalSeconds, 1)) s |"
            $rates += $tps
        } catch { $rows += "| $i | ERROR: $($_.Exception.Message) | | | | |" }
    }
    try {
        $ps = Invoke-RestMethod -Uri "$ollamaBase/api/ps" -TimeoutSec 5 -MaximumRedirection 0 -ErrorAction Stop | ConvertTo-Json -Depth 6
    } catch {
        $ps = "Could not read the loaded model status."
    }
    $freeAfter = [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory * 1KB / 1GB, 1)
    $bench = "# Benchmark $Model ($(Get-Date -Format "yyyy-MM-dd HH:mm"))`n`n| run | load | prompt eval | eval (generation) | tokens | wall |`n|---|---|---|---|---|---|`n$($rows -join "`n")`n`nOllama loaded model status:`n```````n$ps`n```````n`nFree RAM with model loaded: $freeAfter GB`n"
    $bench | Set-Content -Encoding UTF8 "$Root\reports\verification-benchmark.md"
    Write-Host $bench
    $median = $rates | Sort-Object | Select-Object -Skip 1 -First 1
    Gate "benchmark: three successful runs with median >= 5 tok/s" ($rates.Count -eq 3 -and $median -ge 5) "See reports\verification-benchmark.md"
}
}

# ------------------------------------------------------------ 4. Unit/integration tests
$scratchRoot = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath
function Remove-VerificationScratch([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Container)) { return }
    $resolved = (Resolve-Path -LiteralPath $Path -ErrorAction Stop).ProviderPath
    $prefix = $scratchRoot.TrimEnd('\') + '\MentorOS-verify-'
    if (-not $resolved.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Unexpected verification scratch path: $resolved"
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction Stop
}
if (-not $SkipTests) {
    Write-Host "`n== Backend tests" -ForegroundColor Cyan
    $pytestScratch = Join-Path $scratchRoot ("MentorOS-verify-pytest-" + [guid]::NewGuid())
    try {
        $out = & $VPy -m pytest tests -q --basetemp $pytestScratch 2>&1 | Out-String
        $testExit = $LASTEXITCODE
    } finally {
        try { Remove-VerificationScratch $pytestScratch }
        catch { Gate "cleanup: remove isolated pytest files" $false $_.Exception.Message }
    }
    $lines = $out.Trim() -split "\r?\n"
    $summary = $lines | Where-Object {
        $_ -match '^(?:\d+ (?:passed|failed|skipped|errors?|warnings?|xfailed|xpassed|deselected)(?:, )?)+ in '
    } | Select-Object -Last 1
    if (-not $summary) { $summary = $lines | Select-Object -Last 1 }
    Gate "tests: backend unit + integration" ($testExit -eq 0) $summary
}

# ------------------------------------------------------------ 5. End-to-end + restart + privacy
if (-not $PSBoundParameters.ContainsKey("Port")) {
    $portProbe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try {
        $portProbe.Start()
        $Port = $portProbe.LocalEndpoint.Port
    } finally {
        $portProbe.Stop()
    }
}
function Start-Backend {
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($listeners.Port -contains $Port) { throw "Port $Port is in use. Choose a different -Port." }
    $script:backendProcess = Start-Process -FilePath $VPy -ArgumentList "backend\run.py" -NoNewWindow -PassThru -ErrorAction Stop
    # Retain the Windows process handle so ExitCode remains available after exit.
    $null = $backendProcess.Handle
    for ($i = 0; $i -lt 40; $i++) {
        if ($backendProcess.HasExited) { throw "Backend exited with code $($backendProcess.ExitCode)." }
        try {
            $health = Invoke-RestMethod -Uri "$base/api/health" -TimeoutSec 2 -ErrorAction Stop
            if ($health.db_ok -and $health.api_version -and $health.llm.mode -eq $llmMode) { return }
        } catch { }
        Start-Sleep -Milliseconds 500
    }
    throw "Backend did not become ready in $llmMode mode at $base."
}
function Stop-Backend {
    if (-not $backendProcess) { return }
    if (-not $backendProcess.HasExited) {
        Stop-Process -InputObject $backendProcess -Force -ErrorAction Stop
        if (-not $backendProcess.WaitForExit(5000)) { throw "Backend did not exit within five seconds." }
    }
    $script:backendProcess = $null
    $ip = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
    # The Windows venv launcher can exit just before its Python child closes the listener.
    for ($i = 0; $i -lt 20; $i++) {
        if ($ip.GetActiveTcpListeners().Port -notcontains $Port) { return }
        Start-Sleep -Milliseconds 250
    }
    throw "The verification backend did not release port $Port."
}
if ($Fixture -or $installed) {
    $llmMode = if ($Fixture) { "fixture" } else { "ollama" }
    $base = "http://127.0.0.1:$Port"
    $reportDir = Join-Path "$Root\reports" $(if ($Fixture) { "fixture" } elseif ($ScheduledOffline) { "offline" } elseif ($Offline) { "offline-manual" } else { "." })
    $scratch = Join-Path $scratchRoot ("MentorOS-verify-" + [guid]::NewGuid())
    $settings = @{
        MENTOROS_LLM = $llmMode
        MENTOROS_MODEL = $Model
        MENTOROS_PORT = "$Port"
        MENTOROS_DATA_DIR = $scratch
    }
    $previous = @{}
    $backendProcess = $null
    try {
        foreach ($key in $settings.Keys) {
            $previous[$key] = [Environment]::GetEnvironmentVariable($key, "Process")
            [Environment]::SetEnvironmentVariable($key, $settings[$key], "Process")
        }
        Start-Backend
        $smokeArgs = @("--base", $base, "--expect-mode", $llmMode, "--data-dir", $scratch, "--report-dir", $reportDir)
        & $VPy scripts\smoke_real.py @smokeArgs
        $smokeOk = ($LASTEXITCODE -eq 0)
        Gate "e2e: $llmMode lesson, feedback, XP, chat, cancel, citation and quiz" $smokeOk "smoke-all.json in $reportDir"
        $sockets = @(Get-NetTCPConnection -ErrorAction Stop)
        $listeners = @($sockets | Where-Object { $_.LocalPort -eq $Port -and $_.State -eq "Listen" })
        $loopback = $listeners.Count -gt 0 -and @($listeners | Where-Object { $_.LocalAddress -notin @("127.0.0.1", "::1") }).Count -eq 0
        Gate "privacy: API listens on loopback only" $loopback "$($listeners.Count) API listener(s)"
        $backendPids = @($backendProcess.Id) + @($listeners | Select-Object -ExpandProperty OwningProcess)
        $remote = @($sockets | Where-Object { $_.OwningProcess -in $backendPids -and $_.RemoteAddress -notin @("127.0.0.1", "::1", "0.0.0.0", "::") })
        Gate "privacy: backend TCP connection snapshot" ($remote.Count -eq 0) "$($remote.Count) remote connection(s)"
        Stop-Backend
        if ($smokeOk) {
            Start-Backend
            & $VPy scripts\smoke_real.py @smokeArgs --phase persist-check
            Gate "restart: progress, chat and documents persist" ($LASTEXITCODE -eq 0) "smoke-persist-check.json in $reportDir"
        }
    } catch {
        Gate "e2e: $llmMode backend workflow" $false $_.Exception.Message
    } finally {
        try { Stop-Backend } catch { Gate "cleanup: stop test backend" $false $_.Exception.Message }
        foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key], "Process") }
        try { Remove-VerificationScratch $scratch }
        catch { Gate "cleanup: remove isolated verification profile" $false $_.Exception.Message }
    }
}

if ($Offline) {
    try {
        Assert-Offline
        Gate "offline: network disconnected at finish" $true "No active physical adapters or IPv4/IPv6 default routes"
    } catch {
        Gate "offline: network disconnected at finish" $false $_.Exception.Message
    }
}

# ------------------------------------------------------------ Summary
$pass = @($results | Where-Object { $_.Result -eq "PASS" }).Count
$mode = "online"; if ($Offline) { $mode = "OFFLINE" }
if ($Fixture) { $mode = "fixture" }
$md = "# MentorOS verification ($mode) - $(Get-Date -Format "yyyy-MM-dd HH:mm")`n`n$pass / $($results.Count) gates passed`n`n| Gate | Result | Detail |`n|---|---|---|`n"
foreach ($r in $results) { $md += "| $($r.Gate) | $($r.Result) | $($r.Detail -replace '\|', '/') |`n" }
$name = "verification.md"; if ($Offline) { $name = "verification-offline-manual.md" }
if ($ScheduledOffline) { $name = "verification-offline.md" }
if ($Fixture) { $name = "verification-fixture.md" }
$md | Set-Content -Encoding UTF8 "$Root\reports\$name"
Write-Host "`n$pass / $($results.Count) gates passed. Report: reports\$name" -ForegroundColor Cyan
if ($pass -ne $results.Count) { exit 1 }
