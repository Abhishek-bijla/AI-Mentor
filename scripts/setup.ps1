<#
.SYNOPSIS
Checks the MentorOS Windows prerequisites and optionally installs pinned dependencies.
.DESCRIPTION
The default preflight checks local tooling and reports pending app files and model.
Use -InstallDependencies after the backend requirements and desktop lockfile have synced.
This switch prepares the project Python environment and installs app dependencies.
#>
[CmdletBinding()]
param([switch]$InstallDependencies)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($env:OS -ne 'Windows_NT') {
    throw 'MentorOS setup requires Windows.'
}

function Find-RequiredApplication {
    param([string]$Command, [string]$InstallHint)

    $application = Get-Command -Name $Command -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $application) {
        throw "$Command was not found on PATH. $InstallHint"
    }
    return $application.Source
}

function Confirm-Version {
    param([string]$Program, [version]$Minimum, [string]$InstallHint)

    $name = Split-Path -Leaf $Program
    $output = & $Program --version
    if ($LASTEXITCODE -ne 0 -or ($output -join ' ') -notmatch '(\d+\.\d+\.\d+)') {
        throw "Could not read the installed version of $name at '$Program'. $InstallHint"
    }
    $installed = [version]$Matches[1]
    if ($Minimum -and $installed -lt $Minimum) {
        throw "$name $Minimum or newer is required. Found $installed at '$Program'. $InstallHint"
    }
    Write-Host "$name $installed"
    return $installed
}

function Invoke-SetupCommand {
    param([string]$Directory, [string]$Command, [string[]]$ToolArguments)

    Push-Location -LiteralPath $Directory
    try {
        & $Command @ToolArguments
        if ($LASTEXITCODE -ne 0) {
            throw "$Command exited with code $LASTEXITCODE in $Directory."
        }
    }
    finally {
        Pop-Location
    }
}

$project = Split-Path -Parent $PSScriptRoot
$desktop = Join-Path $project 'apps\desktop'
$requirements = Join-Path $project 'backend\requirements.txt'
$venv = Join-Path $project '.venv'
$venvPython = Join-Path $venv 'Scripts\python.exe'
$minimumPython = [version]'3.11.0'
$maximumPython = [version]'3.14.0'
$pythonHint = 'The backend pins support Python 3.11 through 3.13. Use uv to create the project .venv with Python 3.12.'
$nodeHint = 'Install Node.js 20 or newer with npm, then open a terminal with node.exe and npm.cmd on PATH.'
$uvHint = 'Install uv and open a terminal with uv.exe on PATH.'
$uv = Get-Command -Name 'uv.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$python = Get-Command -Name 'python.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($python) {
    try {
        $version = Confirm-Version -Program $python.Source -InstallHint $pythonHint
        if ($version -lt $minimumPython -or $version -ge $maximumPython) {
            Write-Warning "System Python $version is outside the supported backend range. $pythonHint"
        }
    }
    catch {
        Write-Warning $_.Exception.Message
    }
}
else {
    Write-Host 'System python.exe was not found on PATH. uv can provision Python for the project.'
}

$venvExists = Test-Path -LiteralPath $venvPython -PathType Leaf
if ($venvExists) {
    $version = Confirm-Version -Program $venvPython -InstallHint $pythonHint
    if ($version -lt $minimumPython -or $version -ge $maximumPython) {
        throw "Project .venv uses unsupported Python $version at '$venvPython'. $pythonHint Move that environment aside before creating a new one."
    }
    Write-Host "Project .venv uses supported Python $version."
}
elseif ($uv) {
    Write-Host 'Project .venv is pending. Dependency installation will request Python 3.12 through uv.'
}
if (-not $uv) {
    Write-Warning "uv.exe was not found on PATH. $uvHint"
}

$node = Find-RequiredApplication -Command 'node.exe' -InstallHint $nodeHint
$npm = Find-RequiredApplication -Command 'npm.cmd' -InstallHint $nodeHint
$null = Confirm-Version -Program $node -Minimum '20.0.0' -InstallHint $nodeHint
$null = Confirm-Version -Program $npm -InstallHint $nodeHint

$ollama = Get-Command -Name 'ollama.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$ollamaHint = 'Install the Windows Ollama app for this user.'
if ($ollama) {
    $ollamaPath = $ollama.Source
}
else {
    $ollamaPath = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
    if (-not (Test-Path -LiteralPath $ollamaPath -PathType Leaf)) {
        throw "Ollama was not found on PATH or at '$ollamaPath'. $ollamaHint"
    }
}
$null = Confirm-Version -Program $ollamaPath -InstallHint $ollamaHint

try {
    $tags = Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/tags' -TimeoutSec 5
    $model = @($tags.models | Where-Object { $_.name -eq 'gpt-oss:20b' })
    if ($model.Count -gt 0) {
        Write-Host 'Local model gpt-oss:20b is available.'
        $digest = $model[0].PSObject.Properties['digest']
        if ($digest -and $digest.Value) {
            Write-Host "Local model digest $($digest.Value)"
        }
        else {
            Write-Warning 'Ollama did not report a digest for gpt-oss:20b.'
        }
    }
    else {
        Write-Host 'Local model gpt-oss:20b is pending.'
    }
}
catch {
    Write-Warning 'Could not read Ollama models on 127.0.0.1:11434. Check that the local Ollama app is running.'
}

$requiredFiles = @(
    'backend\requirements.txt'
    'apps\desktop\package.json'
    'apps\desktop\package-lock.json'
)
$missing = @($requiredFiles | Where-Object {
    -not (Test-Path -LiteralPath (Join-Path $project $_) -PathType Leaf)
})
if ($missing.Count -gt 0) {
    $message = 'App dependency files are pending: ' + ($missing -join ', ')
    if ($InstallDependencies) {
        throw $message
    }
    Write-Warning $message
    return
}

if ($InstallDependencies) {
    if (-not $uv) {
        throw "uv.exe is required to install dependencies. $uvHint"
    }
    if (-not $venvExists) {
        Invoke-SetupCommand -Directory $project -Command $uv.Source -ToolArguments @('venv', '--python', '3.12', $venv)
    }
    Invoke-SetupCommand -Directory $project -Command $uv.Source -ToolArguments @('pip', 'install', '--python', $venvPython, '-r', $requirements)
    Invoke-SetupCommand -Directory $desktop -Command $npm -ToolArguments @('ci', '--no-audit', '--no-fund')
    Write-Host 'Pinned backend and desktop dependencies installed.'
}
elseif ($uv) {
    Write-Host 'Backend requirements and the desktop lockfile are present. Use -InstallDependencies to prepare them.'
}
