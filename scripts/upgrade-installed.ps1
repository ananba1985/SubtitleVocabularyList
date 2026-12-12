# Current-user NSIS installation. A standalone copy is not an upgrade target.
function Get-SvlInstalledClient {
    $key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SubtitleVocabularyList'
    $record = Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
    $directory = ([string]$record.InstallLocation).Trim('"')
    if ($record.DisplayName -ne 'SubtitleVocabularyList' -or -not [IO.Path]::IsPathRooted($directory)) {
        throw '未找到当前用户的 SubtitleVocabularyList 安装记录。'
    }
    $exe = Get-Item -LiteralPath (Join-Path $directory 'SubtitleVocabularyList.exe') -ErrorAction Stop
    if ($exe.VersionInfo.ProductName -ne 'SubtitleVocabularyList') {
        throw "安装记录与主程序不匹配，已停止升级。$($exe.FullName)"
    }
    return $exe
}

function Install-SvlLocalUpdate {
    param(
        [Parameter(Mandatory=$true)][string]$Installer,
        [Parameter(Mandatory=$true)][string]$Version,
        [Parameter(Mandatory=$true)][string]$Target
    )

    $setup = Get-Item -LiteralPath $Installer -ErrorAction Stop
    $client = Get-SvlInstalledClient
    if ($client.FullName -ne $Target) {
        throw '打包期间安装目录发生变化，未退出客户端。'
    }
    if ($setup.VersionInfo.ProductName -ne 'SubtitleVocabularyList' -or
        $setup.VersionInfo.ProductVersion -ne $Version -or $setup.Length -eq 0) {
        throw "本次安装包与目标版本 $Version 不匹配，未退出客户端。"
    }
    if ([version]$client.VersionInfo.ProductVersion -gt [version]$Version) {
        throw "本机已安装更高版本 $($client.VersionInfo.ProductVersion)，已保留安装包，未执行降级。"
    }

    # Let normal shutdown save playback progress and finish outstanding work.
    $running = @(Get-Process -Name 'SubtitleVocabularyList' -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -eq $Target })
    foreach ($process in $running) {
        if ($process.HasExited) { continue }
        Write-Host "安装包已就绪，正在退出客户端（PID $($process.Id)）……"
        if ($process.CloseMainWindow()) { [void]$process.WaitForExit(10000) }
        if (-not $process.HasExited) {
            Write-Host '客户端仍在运行，由安装器通过 Windows 重启管理器关闭原安装目录中的实例。'
        }
    }

    # NSIS /D must be the final argument, unquoted even when the path contains spaces.
    $directory = $client.DirectoryName
    Write-Host "正在原目录静默升级至 $Version ……"
    $installation = Start-Process -FilePath $setup.FullName -ArgumentList "/S /UPDATE /D=$directory" -WindowStyle Hidden -Wait -PassThru
    if ($installation.ExitCode -ne 0) {
        throw "安装器退出码为 $($installation.ExitCode)。已保留本次安装包 $Installer"
    }
    $installed = Get-SvlInstalledClient
    if ($installed.FullName -ne $Target -or $installed.VersionInfo.ProductVersion -ne $Version) {
        throw "安装后的主程序路径或版本与预期不符，未自动启动。请查看 $Target"
    }
    Write-Host "本机已升级至 $Version，安装目录 $directory"
    if ($running.Count) {
        Start-Process -FilePath $Target -WorkingDirectory $directory
        Write-Host '已重新启动客户端。'
    }
}
