param(
    [ValidateSet('arm64', 'x64')]
    [string] $Architecture = 'arm64'
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = Split-Path -Parent $PSScriptRoot
$runtimeSource = Join-Path $root 'runtime'
$dist = Join-Path $root 'dist'
$targetArch = if ($Architecture -eq 'arm64') { 'aarch64' } else { 'x86_64' }
$target = "$targetArch-pc-windows-msvc"
$stageRoot = Join-Path $root ".build\stage-$Architecture"
$staging = Join-Path $stageRoot 'Harness for RTX Spark'
$runtime = Join-Path $staging 'runtime'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$nodeBuild = & $node -p "process.platform + '/' + process.arch + '/' + process.versions.node"
if ($nodeBuild -ne "win32/$Architecture/24.22.3") {
    throw "Building this payload requires Windows $Architecture Node 24.22.3. Found $nodeBuild."
}

$archive = Join-Path $dist "harness-spark-0.1.0-win-$Architecture.zip"
$contents = @('package.json', 'package-lock.json', 'host.mjs')
New-Item -ItemType Directory -Path $runtime, $dist -Force | Out-Null
foreach ($name in $contents) {
    Copy-Item -LiteralPath (Join-Path $runtimeSource $name) -Destination $runtime -Force
}
Copy-Item -LiteralPath $node -Destination (Join-Path $runtime 'node.exe') -Force
$nodeLicense = Join-Path (Split-Path -Parent $node) 'LICENSE'
if (Test-Path -LiteralPath $nodeLicense) {
    Copy-Item -LiteralPath $nodeLicense -Destination (Join-Path $runtime 'NODE-LICENSE.txt') -Force
}

Push-Location -LiteralPath $runtime
try {
    npm.cmd ci --omit=dev --include=optional --no-audit --no-fund
} finally {
    Pop-Location
}

$env:CARGO_TARGET_DIR = Join-Path $root '.build\cargo-target'
cargo build --manifest-path (Join-Path $root 'src-tauri\Cargo.toml') --locked --release --target $target --features custom-protocol
Copy-Item -LiteralPath (Join-Path $env:CARGO_TARGET_DIR "$target\release\harness-spark.exe") -Destination (Join-Path $staging 'Harness for RTX Spark.exe') -Force
Copy-Item -LiteralPath (Join-Path $root 'README.md') -Destination $staging -Force

# bsdtar includes npm's dot-prefixed .bin directory in the ZIP.
tar.exe -a -cf $archive -C $stageRoot 'Harness for RTX Spark'
$hash = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath "$archive.sha256" -Encoding ascii -Value "$hash  $(Split-Path -Leaf $archive)"
Write-Output "Portable ZIP: $archive"
