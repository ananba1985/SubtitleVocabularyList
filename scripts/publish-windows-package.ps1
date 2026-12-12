param(
    [Parameter(Mandatory=$true)][string]$Version,
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [switch]$FullRelease,
    [string]$SourceArchive,
    [string]$BaseCommit
)
$ErrorActionPreference='Stop'
# The shared build target is in the workspace. Resources and scripts use the frozen snapshot.
$svlWorkspace=(Get-Location).Path
$svlInstallers=@(Get-ChildItem -File -LiteralPath (Join-Path $svlWorkspace 'src-tauri/target/release/bundle/nsis') -Filter ('SubtitleVocabularyList_'+$Version+'_*-setup.exe'))
if($svlInstallers.Count -ne 1){throw 'Expected one NSIS installer.'}
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$svlInstallerPath=Join-Path $OutputDirectory $svlInstallers[0].Name
Copy-Item -LiteralPath $svlInstallers[0].FullName -Destination $svlInstallerPath -Force
Write-Output "安装包已生成 $svlInstallerPath"
if(-not $FullRelease){
    Write-Output "安装包 SHA256 $((Get-FileHash -LiteralPath $svlInstallerPath).Hash)"
    return
}

$svlResources=Join-Path (Split-Path $PSScriptRoot -Parent) '.tools/release-resources'
$svlStandalone=Join-Path $OutputDirectory 'standalone'
New-Item -ItemType Directory -Path $svlStandalone -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $svlWorkspace 'src-tauri/target/release/SubtitleVocabularyList.exe') -Destination $svlStandalone -Force
# Copy contents rather than the directory itself to support repeated manual packaging.
$svlStandaloneTools=Join-Path $svlStandalone 'tools'
New-Item -ItemType Directory -Path $svlStandaloneTools -Force | Out-Null
Get-ChildItem -LiteralPath $svlResources -Force | Copy-Item -Destination $svlStandaloneTools -Recurse -Force
& (Join-Path $PSScriptRoot 'copy-release-dictionaries.ps1') -InstallDirectory $svlStandalone
[IO.File]::WriteAllText((Join-Path $svlStandalone 'README.txt'),
    "Run SubtitleVocabularyList.exe from this directory. Keep the tools and Data/dictionaries directories beside it.`r`nUser data and caches are stored in the Data subdirectory beside the executable. Reference dictionary updates replace only the packaged dictionary files, not vocabulary.sqlite3 or learning records. This standalone directory is separate from an installed application's Data directory.`r`n",
    [Text.UTF8Encoding]::new($false))

& (Join-Path $PSScriptRoot 'export-release-source.ps1') -OutputDirectory $OutputDirectory -SourceArchive $SourceArchive -BaseCommit $BaseCommit
$svlOutputs=@($svlInstallers[0].Name,('SubtitleVocabularyList_'+$Version+'_source-materials.zip'))
$svlOutputs+=Get-ChildItem -LiteralPath $svlStandalone -Recurse -File | ForEach-Object {$_.FullName.Substring($OutputDirectory.Length+1).Replace('\','/')}
$svlSums=foreach($svlName in $svlOutputs){(Get-FileHash -LiteralPath (Join-Path $OutputDirectory $svlName)).Hash.ToLowerInvariant()+'  '+$svlName}
$svlSums | Set-Content -LiteralPath (Join-Path $OutputDirectory 'SHA256SUMS.txt') -Encoding utf8
Write-Output "Standalone executable: $(Join-Path $svlStandalone 'SubtitleVocabularyList.exe')"
