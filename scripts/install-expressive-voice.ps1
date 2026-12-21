# Install the optional Kokoro English voice pack. MentorOS needs no network after this.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$python = Join-Path $project '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
    throw 'Run scripts\install.ps1 first to create the project environment.'
}

$dataDir = if ($env:MENTOROS_DATA_DIR) { $env:MENTOROS_DATA_DIR } else { Join-Path $project 'data' }
$destination = Join-Path $dataDir 'kokoro'
New-Item -ItemType Directory -Force -Path $destination | Out-Null
$release = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1'
$assets = @{
    'kokoro-v1.0.onnx' = 'beb0d1848dee9a49da392cc3df26958d46cfa35d321edf434f52949153f0df3a'
    'voices-v1.0.bin' = 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d'
}

foreach ($filename in $assets.Keys) {
    $file = Join-Path $destination $filename
    if ((Test-Path -LiteralPath $file -PathType Leaf) -and
        (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -eq $assets[$filename]) {
        continue
    }

    $temporary = Join-Path $destination ([guid]::NewGuid().ToString() + '.part')
    try {
        curl.exe --fail --location --retry 3 --connect-timeout 15 --max-time 900 --silent --show-error --output $temporary "$release/$filename"
        if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash -ne $assets[$filename]) {
            throw "Download or checksum verification failed for $filename."
        }
        Move-Item -LiteralPath $temporary -Destination $file -Force
    } finally {
        if (Test-Path -LiteralPath $temporary) {
            Remove-Item -LiteralPath $temporary
        }
    }
}

if (Get-Command uv -ErrorAction SilentlyContinue) {
    uv pip install --python $python 'kokoro-onnx==0.4.9'
} else {
    & $python -m pip install 'kokoro-onnx==0.4.9'
}
if ($LASTEXITCODE -ne 0) { throw 'Installing the Kokoro runtime failed.' }
Write-Host 'Kokoro installed. Open Settings > Voice and choose Kokoro (expressive English).'
