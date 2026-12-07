param(
    [Parameter(Mandatory)]
    [string] $Archive,
    [ValidateSet('arm64', 'x64')]
    [string] $Architecture = 'arm64'
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
$testRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("harness-spark-" + [Guid]::NewGuid().ToString('N'))
New-Item -Path $testRoot -ItemType Directory | Out-Null
try {
    tar.exe -xf $archivePath -C $testRoot
    $application = Join-Path $testRoot 'Harness for RTX Spark'
    $runtime = Join-Path $application 'runtime'
    $node = Join-Path $runtime 'node.exe'
    & $node (Join-Path $PSScriptRoot 'smoke-runtime.mjs') $runtime $Architecture
    & $node (Join-Path $PSScriptRoot 'smoke-window.mjs') (Join-Path $application 'Harness for RTX Spark.exe')
} finally {
    if ((Resolve-Path -LiteralPath $testRoot).Path -eq $testRoot) {
        Remove-Item -LiteralPath $testRoot -Force -Recurse
    }
}
