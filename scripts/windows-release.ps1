[CmdletBinding()]
param(
    [switch]$Install,
    [switch]$InstallOllama,
    [switch]$SkipModel,
    [switch]$Voice,
    [switch]$ExpressiveVoice,
    [switch]$ReuseModel,
    [switch]$AppWindow,
    [switch]$Fixture,
    [switch]$NoBrowser,
    [ValidateRange(1024, 65535)][int]$Port = 8765
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not [Environment]::Is64BitProcess -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
    throw 'Use 64-bit Windows PowerShell on an x64 Windows installation.'
}
if (-not (Test-Path -LiteralPath (Join-Path $root 'RELEASE.txt') -PathType Leaf)) {
    throw 'Run this script from the extracted Windows release.'
}
if (-not $Install -and ($InstallOllama -or $SkipModel -or $Voice -or $ExpressiveVoice -or $ReuseModel)) {
    throw 'Ollama and voice setup options require -Install.'
}

if (-not $env:LOCALAPPDATA -or -not [IO.Path]::IsPathRooted($env:LOCALAPPDATA)) {
    throw 'Windows LOCALAPPDATA is unavailable.'
}
$profileDir = Join-Path $env:LOCALAPPDATA 'MentorOS-Profile'
$account = [Security.Principal.WindowsIdentity]::GetCurrent().User
$sidType = [Security.Principal.SecurityIdentifier]
$privateSids = @($account.Value, 'S-1-5-18', 'S-1-5-32-544')
if (-not (Test-Path -LiteralPath $profileDir)) {
    $privateAcl = New-Object Security.AccessControl.DirectorySecurity
    $privateAcl.SetOwner($account)
    $privateAcl.SetAccessRuleProtection($true, $false)
    foreach ($sid in $privateSids) {
        $principal = [Security.Principal.SecurityIdentifier]::new($sid)
        $rule = [Security.AccessControl.FileSystemAccessRule]::new(
            $principal, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'
        )
        $privateAcl.AddAccessRule($rule)
    }
    [IO.DirectoryInfo]::new($profileDir).Create($privateAcl)
}
$directory = Get-Item -LiteralPath $profileDir -Force
if (-not $directory.PSIsContainer -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'The MentorOS profile path must be a real directory.'
}
$acl = Get-Acl -LiteralPath $profileDir
$outsideAccess = @($acl.GetAccessRules($true, $true, $sidType) | Where-Object {
    $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Value -notin $privateSids
})
if (-not $acl.AreAccessRulesProtected -or $acl.GetOwner($sidType).Value -ne $account.Value -or $outsideAccess.Count) {
    throw 'The MentorOS profile directory has unexpected Windows permissions. Setup has stopped to protect learner data.'
}

foreach ($name in @('MENTOROS_TOKEN', 'MENTOROS_EXTRA_HOSTS', 'PYTHONPATH', 'PYTHONHOME')) {
    Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
}
$env:PYTHONNOUSERSITE = '1'
$env:MENTOROS_DATA_DIR = $profileDir
$env:MENTOROS_UI_DIST = Join-Path $root 'apps\desktop\dist'
$env:MENTOROS_OLLAMA_URL = 'http://127.0.0.1:11434'
$env:OLLAMA_HOST = '127.0.0.1:11434'
$env:HF_HUB_DISABLE_TELEMETRY = '1'

if (-not $Fixture -or $Install) {
    $otherOllamaListeners = @([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
        Where-Object { $_.Port -eq 11434 -and -not [Net.IPAddress]::IsLoopback($_.Address) })
    if ($otherOllamaListeners.Count) {
        throw 'Port 11434 has a non-loopback listener. Restore local-only Ollama settings before using MentorOS.'
    }
}
$global:LASTEXITCODE = 0
if ($Install) {
    & "$PSScriptRoot\install.ps1" -Prebuilt -Voice:$Voice -ExpressiveVoice:$ExpressiveVoice -SkipModel:$SkipModel -ReuseModel:$ReuseModel -InstallOllama:$InstallOllama
} else {
    & "$PSScriptRoot\start.ps1" -Fixture:$Fixture -Port $Port -NoBrowser:$NoBrowser -AppWindow:$AppWindow
}
exit $LASTEXITCODE
