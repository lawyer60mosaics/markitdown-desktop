param(
    [string]$Python = "py -3"
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
$worker = Join-Path $root "sidecar\markitdown_desktop_worker.py"
$sidecars = Join-Path $root "src-tauri\sidecars"
$outputName = "markitdown_desktop_worker.exe"
$outputPath = Join-Path $sidecars $outputName

New-Item -ItemType Directory -Force -Path $sidecars | Out-Null

$pythonParts = $Python -split " "
$pythonExe = $pythonParts[0]
$pythonArgs = @($pythonParts | Select-Object -Skip 1)

$previousNativeErrorPreference = $PSNativeCommandUseErrorActionPreference
$PSNativeCommandUseErrorActionPreference = $false
try {
    & $pythonExe @pythonArgs -m pip show pyinstaller *> $null
    if ($LASTEXITCODE -ne 0) {
        throw "PyInstaller is required. Install it in the worker build environment first. Run: $Python -m pip install pyinstaller"
    }
} finally {
    $PSNativeCommandUseErrorActionPreference = $previousNativeErrorPreference
}

& $pythonExe @pythonArgs -m PyInstaller `
    --onefile `
    --name "markitdown_desktop_worker" `
    --collect-data "magika" `
    --collect-submodules "markitdown_ocr" `
    --collect-submodules "openai" `
    --distpath $sidecars `
    --workpath (Join-Path $root "build\pyinstaller") `
    --specpath (Join-Path $root "build\pyinstaller") `
    $worker

if (-not (Test-Path $outputPath)) {
    throw "Worker executable was not created: $outputPath"
}

Write-Host "Packaged worker: $outputPath"
