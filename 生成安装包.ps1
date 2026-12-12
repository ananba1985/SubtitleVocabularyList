param([string]$ResourcesDirectory='.tools\release-resources',[switch]$SkipToolBuild,[switch]$CheckOnly,[switch]$NoPause)
$ErrorActionPreference='Stop'
$svlWorkspace=$PSScriptRoot
$svlScripts=Join-Path $svlWorkspace 'scripts'
$svlExitCode=0
$svlPreviousPath=$env:Path
$svlTranscriptStarted=$false
$svlLocationPushed=$false
$svlSnapshot=$null
$svlLogPath=Join-Path $svlWorkspace ('.local/package-logs/package-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff')+'-'+$PID+'.log')
try {
New-Item -ItemType Directory -Path (Split-Path $svlLogPath -Parent) -Force | Out-Null
Start-Transcript -LiteralPath $svlLogPath -Force | Out-Null
$svlTranscriptStarted=$true
Write-Host "打包执行记录：$svlLogPath"
. (Join-Path $svlScripts 'development-environment.ps1')
. (Join-Path $svlScripts 'build-preflight.ps1')
. (Join-Path $svlScripts 'cargo-cache.ps1')
. (Join-Path $svlScripts 'package-preflight.ps1')
$svlEnvironment=Get-SvlDevelopmentEnvironment
$env:Path=$svlEnvironment.Path
Push-Location $svlWorkspace
$svlLocationPushed=$true
& {
$svlPreflight=Assert-SvlPackageReady -Workspace $svlWorkspace -ResourcesDirectory $ResourcesDirectory -SkipToolBuild:$SkipToolBuild
$svlVersion=$svlPreflight.Version
$svlResources=$svlPreflight.Resources
$svlRequired=$svlPreflight.RequiredResources
$svlSnapshotArgs=@()
if(-not $CheckOnly){
    $svlSnapshotPath=Join-Path $svlWorkspace ('.local/package-src-'+[guid]::NewGuid().ToString('N').Substring(0,12))
    $script:svlSnapshot=(New-Item -ItemType Directory -Path $svlSnapshotPath).FullName
    $svlArchive=Join-Path $svlSnapshot 'application.zip'
    $svlSnapshotArgs=@('--archive',$svlArchive,'--extract')
}
$svlSourceJson=& python -X utf8 (Join-Path $svlScripts 'package-source.py') @svlSnapshotArgs
if($LASTEXITCODE -ne 0){throw '无法读取本地打包源码。'}
$svlSource=$svlSourceJson | ConvertFrom-Json
Write-Host "本地源码清单：$($svlSource.fileCount) 个文件，跳过 $($svlSource.skipped) 个非源码新增项。基准提交仅供追溯：$($svlSource.baseCommit)"
if($CheckOnly){
    $svlDelivery=Join-Path $svlWorkspace ('release/'+$svlVersion)
    Write-Output ('预检结束，退出码 0；正式打包输出目录：'+$svlDelivery)
    Write-Output '本次只检查前置条件并保存执行记录，没有清理、编译、下载、启动或安装程序。'
    return
}
# Freeze the application inputs before the long-running tool builds.
$svlFrozenScripts=Join-Path $svlSnapshot 'scripts'
& node (Join-Path $svlFrozenScripts 'version.mjs') check
if($LASTEXITCODE -ne 0){throw '打包快照中的版本不一致。'}
$svlVersion=(Get-Content -LiteralPath (Join-Path $svlSnapshot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$svlDelivery=Join-Path $svlWorkspace ('release/'+$svlVersion)
$svlTools=Join-Path $svlWorkspace '.tools'
$svlDictionaries=Join-Path $svlTools 'release-dictionaries'
& python -X utf8 (Join-Path $svlFrozenScripts 'prepare-base-dictionary.py') --release-dir $svlDictionaries --tools-root $svlTools
if($LASTEXITCODE -ne 0){throw 'Reference dictionary preparation failed; installer compilation was not started.'}
$svlDictionaryManifest=Get-Content -LiteralPath (Join-Path $svlDictionaries 'manifest.json') -Raw | ConvertFrom-Json
$svlDictionaryFiles=@($svlDictionaryManifest.files)+@(@{path='manifest.json';sha256=(Get-FileHash -LiteralPath (Join-Path $svlDictionaries 'manifest.json')).Hash.ToLowerInvariant()})
& python -X utf8 (Join-Path $svlFrozenScripts 'prepare-mpv-release.py') --resources-directory $svlResources --tools-root $svlTools
if($LASTEXITCODE -ne 0){throw 'Player resource preparation failed; installer compilation was not started.'}
Invoke-SvlCargoCacheMaintenance
if(-not $SkipToolBuild){
    & (Join-Path $svlFrozenScripts 'build-offline-ocr.ps1') -ResourcesDirectory $ResourcesDirectory
    & (Join-Path $svlFrozenScripts 'build-offline-whisper.ps1') -ResourcesDirectory $ResourcesDirectory
    & (Join-Path $svlFrozenScripts 'build-offline-ffmpeg.ps1') -ResourcesDirectory $ResourcesDirectory
}
$svlManifest=@()
foreach($svlRelative in $svlRequired){
    $svlPath=Join-Path $svlResources $svlRelative
    if(-not(Test-Path -LiteralPath $svlPath -PathType Leaf)){throw "Missing offline resource: $svlRelative"}
    $svlManifest+=@{path=$svlRelative;sha256=(Get-FileHash -LiteralPath $svlPath).Hash.ToLowerInvariant();size=(Get-Item -LiteralPath $svlPath).Length}
}
[IO.File]::WriteAllText((Join-Path $svlResources 'manifest.json'),(@{version=$svlVersion;files=$svlManifest}|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
Copy-Item -LiteralPath (Join-Path $svlSnapshot 'LICENSE') -Destination (Join-Path $svlResources 'SubtitleVocabularyList-LICENSE.txt')
& (Join-Path $svlFrozenScripts 'prepare-release-licenses.ps1') -ResourcesDirectory $ResourcesDirectory
# Tauri resolves resource mappings relative to the snapshot's src-tauri directory.
$svlFrozenTools=New-Item -ItemType Directory -Path (Join-Path $svlSnapshot '.tools')
Copy-Item -LiteralPath $svlResources,$svlDictionaries -Destination $svlFrozenTools.FullName -Recurse
$svlResources=Join-Path $svlFrozenTools.FullName 'release-resources'
$svlDictionaries=Join-Path $svlFrozenTools.FullName 'release-dictionaries'
$svlOriginalTarget=$env:CARGO_TARGET_DIR
Push-Location $svlSnapshot
try {
    $env:CARGO_TARGET_DIR=Join-Path $svlWorkspace 'src-tauri/target'
    $env:Path=(Join-Path $svlWorkspace 'node_modules/.bin')+';'+$env:Path
    & pnpm tauri build
    if($LASTEXITCODE -ne 0){throw 'Installer build failed.'}
} finally {
    $env:CARGO_TARGET_DIR=$svlOriginalTarget
    $env:Path=$svlEnvironment.Path
    Pop-Location
}
foreach($svlItem in $svlManifest){
    if((Get-FileHash -LiteralPath (Join-Path $svlResources $svlItem.path)).Hash.ToLowerInvariant() -ne $svlItem.sha256){throw 'Offline resources changed during packaging; rebuild from the verified snapshot.'}
}
foreach($svlItem in $svlDictionaryFiles){
    if((Get-FileHash -LiteralPath (Join-Path $svlDictionaries $svlItem.path)).Hash.ToLowerInvariant() -ne $svlItem.sha256){throw 'Reference dictionaries changed during packaging; prepare them again.'}
}
$svlInstallers=@(Get-ChildItem -LiteralPath (Join-Path $svlWorkspace 'src-tauri/target/release/bundle/nsis') -Filter ('SubtitleVocabularyList_'+$svlVersion+'_*-setup.exe'))
if($svlInstallers.Count -ne 1){throw 'Expected one NSIS installer.'}
New-Item -ItemType Directory -Path $svlDelivery -Force | Out-Null
Copy-Item -LiteralPath $svlInstallers[0].FullName -Destination $svlDelivery
$svlStandalone=Join-Path $svlDelivery 'standalone'
New-Item -ItemType Directory -Path $svlStandalone -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $svlWorkspace 'src-tauri/target/release/SubtitleVocabularyList.exe') -Destination $svlStandalone -Force
# Copy contents rather than the directory itself to support repeated manual packaging.
$svlStandaloneTools=Join-Path $svlStandalone 'tools'
New-Item -ItemType Directory -Path $svlStandaloneTools -Force | Out-Null
Get-ChildItem -LiteralPath $svlResources -Force | Copy-Item -Destination $svlStandaloneTools -Recurse -Force
& (Join-Path $svlFrozenScripts 'copy-release-dictionaries.ps1') -InstallDirectory $svlStandalone
[IO.File]::WriteAllText((Join-Path $svlStandalone 'README.txt'),
    "Run SubtitleVocabularyList.exe from this directory. Keep the tools and Data/dictionaries directories beside it.`r`nUser data and caches are stored in the Data subdirectory beside the executable. Reference dictionary updates replace only the packaged dictionary files, not vocabulary.sqlite3 or learning records. This standalone directory is separate from an installed application's Data directory.`r`n",
    [Text.UTF8Encoding]::new($false))

& (Join-Path $svlFrozenScripts 'export-release-source.ps1') -OutputDirectory $svlDelivery -SourceArchive $svlArchive -BaseCommit $svlSource.baseCommit
$svlOutputs=@($svlInstallers[0].Name,('SubtitleVocabularyList_'+$svlVersion+'_source-materials.zip'))
$svlOutputs+=Get-ChildItem -LiteralPath $svlStandalone -Recurse -File | ForEach-Object {$_.FullName.Substring($svlDelivery.Length+1).Replace('\','/')}
$svlSums=foreach($svlName in $svlOutputs){(Get-FileHash -LiteralPath (Join-Path $svlDelivery $svlName)).Hash.ToLowerInvariant()+'  '+$svlName}
$svlSums | Set-Content -LiteralPath (Join-Path $svlDelivery 'SHA256SUMS.txt') -Encoding utf8
Write-Output "Release installer: $svlDelivery"
Write-Output "Standalone executable: $(Join-Path $svlStandalone 'SubtitleVocabularyList.exe')"
} | Out-Host
} catch {
    $svlExitCode=1
    $svlFailureLabel=if($CheckOnly){'打包前检查失败：'}else{'安装包生成失败：'}
    Write-Host ($svlFailureLabel+$_.Exception.Message) -ForegroundColor Red
    if($_.InvocationInfo.PositionMessage){Write-Host $_.InvocationInfo.PositionMessage}
    if($_.ScriptStackTrace){Write-Host $_.ScriptStackTrace}
    Write-Host "请保留执行记录：$svlLogPath"
} finally {
    if($svlLocationPushed){Pop-Location}
    if($svlSnapshot){
        try { Remove-SvlPackageStage -Stage $svlSnapshot -Workspace $svlWorkspace }
        catch { Write-Warning ("未能清理本次临时源码目录 "+$svlSnapshot+"："+$_.Exception.Message) }
    }
    $env:Path=$svlPreviousPath
    if($svlTranscriptStarted){Stop-Transcript | Out-Null}
    if(-not $CheckOnly -and -not $NoPause){
        Read-Host '执行结束，按 Enter 关闭窗口' | Out-Null
    }
}
exit $svlExitCode
