[CmdletBinding()]
param([string]$ReleaseVersion)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desktop = Join-Path $root 'apps\desktop'
$version = $ReleaseVersion
if (-not $version) { $version = (Get-Content -Raw -LiteralPath "$desktop\package.json" | ConvertFrom-Json).version }
if ($version -notmatch '^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$') { throw 'Invalid desktop version.' }
$out = Join-Path $root 'dist'
$name = "MentorOS-$version-windows-x64.zip"
$destination = Join-Path $out $name
$checksum = "$destination.sha256"
if ((Test-Path -LiteralPath $destination) -or (Test-Path -LiteralPath $checksum)) {
    throw "Release $name already exists. Archive it before rebuilding this version."
}

Push-Location -LiteralPath $desktop
try {
    foreach ($task in @('lint', 'build', 'check:offline', 'check:contract')) {
        npm.cmd run $task
        if ($LASTEXITCODE -ne 0) { throw "Desktop $task failed." }
    }
} finally {
    Pop-Location
}

# Explicitly select shipped files. Never archive the working directory.
$files = [ordered]@{}
foreach ($path in @(
    'backend/requirements-voice.txt',
    'scripts/requirements-win-x64.lock',
    'scripts/install.ps1',
    'scripts/install-expressive-voice.ps1',
    'scripts/launch-windows-app.ps1',
    'docs/VOICE.md',
    'docs/TUTOR_3D.md',
    'scripts/start.ps1',
    'scripts/ollama-endpoint.ps1',
    'scripts/windows-release.ps1',
    'docs/WINDOWS_RELEASE.md',
    'docs/PRIVACY.md',
    'docs/LICENSES.md'
)) {
    $files.Add($path, (Join-Path $root $path))
}
foreach ($dependency in @('react', 'react-dom', 'scheduler', 'three')) {
    $files.Add("licenses/$dependency.txt", "$desktop\node_modules\$dependency\LICENSE")
}
$files.Add('licenses/atkinson-hyperlegible.txt', "$desktop\node_modules\@fontsource\atkinson-hyperlegible\LICENSE")
$vrmPackages = Get-ChildItem -LiteralPath "$desktop\node_modules\@pixiv" -Directory
foreach ($dependency in $vrmPackages | Where-Object { $_.Name -like 'three-vrm*' } | Sort-Object Name) {
    $files.Add("licenses/pixiv-$($dependency.Name).txt", (Join-Path $dependency.FullName 'LICENSE'))
}
foreach ($directory in @('backend', 'apps/desktop/dist')) {
    $folderPath = Join-Path $root $directory
    $items = Get-ChildItem -LiteralPath $folderPath -Recurse -Force
    if (@($items | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }).Count) {
        throw "Refusing to package linked content under $directory."
    }
    foreach ($item in $items | Sort-Object FullName) {
        if ($item.PSIsContainer) { continue }
        $relative = $item.FullName.Substring($root.Length + 1).Replace('\', '/')
        $backendCode = $relative -match '^backend/(?:run\.py|(?:app|content|modules)/(?:[a-z_][a-z0-9_]*/)*[a-z_][a-z0-9_]*\.py)$'
        $builtAsset = $relative -match '^apps/desktop/dist/(?:index\.html|assets/(?:[a-zA-Z0-9_.-]+\.(?:css|js|woff2?)|spur-transmission-[a-zA-Z0-9_-]+\.glb))$'
        if ($directory -eq 'apps/desktop/dist' -and -not $builtAsset) {
            throw "Desktop build emitted a file that the installer would omit: $relative"
        }
        if ($backendCode -or $builtAsset) { $files.Add($relative, $item.FullName) }
    }
}
foreach ($essential in @('backend/run.py', 'backend/app/main.py', 'apps/desktop/dist/index.html')) {
    if (-not $files.Contains($essential)) { throw "Missing release content $essential." }
}
foreach ($path in $files.Values) {
    $file = Get-Item -LiteralPath $path -Force
    if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Release input must be a regular file: $path"
    }
}

New-Item -ItemType Directory -Path $out -Force | Out-Null
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$stream = [IO.File]::Open($destination, 'CreateNew', 'ReadWrite', 'None')
try {
    $zip = [IO.Compression.ZipArchive]::new($stream, 'Create', $true)
    try {
        foreach ($key in $files.Keys) {
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $files[$key], $key, 'Optimal') | Out-Null
        }
        $writer = [IO.StreamWriter]::new($zip.CreateEntry('RELEASE.txt').Open())
        try { $writer.WriteLine("MentorOS $version - Windows x64") } finally { $writer.Dispose() }
    } finally {
        $zip.Dispose()
    }
} catch {
    $stream.Dispose()
    Remove-Item -LiteralPath $destination -ErrorAction SilentlyContinue
    throw
} finally {
    $stream.Dispose()
}
$digest = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash
Set-Content -LiteralPath $checksum -Encoding ASCII -Value "$digest  $name"
Write-Host "Created $destination"
Write-Host "SHA256 $digest"
