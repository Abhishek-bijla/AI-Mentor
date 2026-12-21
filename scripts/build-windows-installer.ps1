[CmdletBinding()]
param([Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$ReleaseVersion)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$output = Join-Path $root 'dist'
$archive = Join-Path $output "MentorOS-$ReleaseVersion-windows-x64.zip"
$installer = Join-Path $output "MentorOS-$ReleaseVersion-Setup-x64.exe"
if (Test-Path -LiteralPath $installer) { throw 'This installer version already exists.' }
$compiler = Get-Command ISCC.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
if (-not $compiler) {
    $programFilesX86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
    $compiler = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "$programFilesX86\Inno Setup 6\ISCC.exe") |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}
if (-not $compiler) { throw 'Install Inno Setup 6 or add ISCC.exe to PATH.' }
if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) {
    & "$PSScriptRoot\build-windows-release.ps1" -ReleaseVersion $ReleaseVersion
}
$expectedHash = ((Get-Content -LiteralPath "$archive.sha256" -TotalCount 1) -split '\s+')[0]
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) {
    throw 'The ZIP differs from the recorded release checksum.'
}

$output = (Resolve-Path -LiteralPath $output).ProviderPath
$stageName = 'installer-' + [guid]::NewGuid()
$stage = Join-Path $output $stageName
New-Item -ItemType Directory -Path $stage | Out-Null
$stage = (Resolve-Path -LiteralPath $stage).ProviderPath
try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $stage)
    & $compiler "/DReleaseVersion=$ReleaseVersion" "/DPayload=$stage" "/O$output" (Join-Path $PSScriptRoot 'mentoros.iss')
    if ($LASTEXITCODE -ne 0) { throw "Inno Setup compiler exited $LASTEXITCODE." }
    $digest = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash
    Set-Content -LiteralPath "$installer.sha256" -Encoding ASCII -Value "$digest  $([IO.Path]::GetFileName($installer))"
    Write-Host "Created $installer"
} finally {
    if ((Split-Path -Parent $stage) -eq $output -and (Split-Path -Leaf $stage) -eq $stageName) {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
