param([Parameter(Mandatory=$true)]$Android)
$ErrorActionPreference = 'Stop'

# The pinned Tauri CLI builds universalDebug for --target aarch64 without --split-per-abi.
# Other Gradle variant directories can contain APKs from earlier builds.
$apk = Join-Path $Android.GeneratedProject 'app/build/outputs/apk/universal/debug/app-universal-debug.apk'
$version = (Get-Content -LiteralPath (Join-Path $Android.Workspace 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$appId = (Get-Content -LiteralPath (Join-Path $Android.Workspace 'src-tauri/tauri.android.conf.json') -Raw -Encoding UTF8 | ConvertFrom-Json).identifier
$tools = Get-ChildItem -LiteralPath (Join-Path $Android.SdkRoot 'build-tools') -Directory |
    Where-Object {
        $_.Name -match '^\d+\.\d+\.\d+$' -and
        (Test-Path -LiteralPath (Join-Path $_.FullName 'apksigner.bat')) -and
        (Test-Path -LiteralPath (Join-Path $_.FullName 'aapt.exe'))
    } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (-not $tools) { throw '未找到 Android SDK Build Tools 的 apksigner 和 aapt。' }
if (-not (Test-Path -LiteralPath $apk -PathType Leaf)) { throw "未找到本次生成的 APK：$apk" }

Write-Host '正在核对安装包签名、应用标识、版本和处理器架构…'
$signature = & (Join-Path $tools.FullName 'apksigner.bat') verify --print-certs $apk
if ($LASTEXITCODE -ne 0) { throw 'APK 签名校验失败，未替换原有安装包。' }
$signature | Select-String 'certificate SHA-256 digest:' | ForEach-Object { Write-Host $_.Line }
$info = & (Join-Path $tools.FullName 'aapt.exe') dump badging $apk
if ($LASTEXITCODE -ne 0) { throw '无法读取 APK 的安装信息。' }
$package = $info | Where-Object { $_ -like 'package:*' } | Select-Object -First 1
if (-not $package -or -not $package.Contains("name='$appId'") -or -not $package.Contains("versionName='$version'") -or
    -not ($info -match "^native-code:.*'arm64-v8a'")) {
    throw "APK 标识、版本或架构与本次构建不符。预期 $appId $version arm64-v8a，实际 $package"
}

# Both files live in this workspace. Publish by rename so a second APK is not retained.
$directory = Join-Path $Android.Workspace 'release/android'
[void][IO.Directory]::CreateDirectory($directory)
$target = Join-Path $directory 'SubtitleVocabularyList_arm64.apk'
if ([IO.File]::Exists($target)) {
    [IO.File]::Replace($apk, $target, [System.Management.Automation.Language.NullString]::Value)
} else {
    [IO.File]::Move($apk, $target)
}
Write-Host "已生成 Android $version 本机调试签名安装包（arm64-v8a）" -ForegroundColor Green
Write-Host $target
