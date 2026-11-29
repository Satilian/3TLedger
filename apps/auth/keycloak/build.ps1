$ErrorActionPreference = 'Stop'

$source = Join-Path $PSScriptRoot 'src'
$output = Join-Path (Split-Path -Parent $PSScriptRoot) 'dist-keycloak'
$artifact = Join-Path $output '3t-ledger-theme.jar'

New-Item -ItemType Directory -Path $output -Force | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipArchive]::new(
    [IO.File]::Create($artifact),
    [IO.Compression.ZipArchiveMode]::Create
)
try {
    Get-ChildItem -LiteralPath $source -Recurse -File | ForEach-Object {
        $entry = [IO.Path]::GetRelativePath($source, $_.FullName).Replace('\', '/')
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $_.FullName, $entry) | Out-Null
    }
} finally {
    $archive.Dispose()
}

Write-Output $artifact
