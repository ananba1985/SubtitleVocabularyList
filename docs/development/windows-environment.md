# SubtitleVocabularyList Windows 开发环境

| 项目 | 内容 |
| --- | --- |
| 文档编号 | DOC-DEV-001 |
| 文档版本 | 0.27 |
| 更新日期 | 2026-12-12 |
| 状态 | 已核对工作区安装器与中间文件清理，完整打包与直接升级的联动待验证，待评审 |
| 依据 | [架构设计](../design/architecture.md)、M-02、M-08 |

## 1 用途与安装位置

这是开发和测试环境准备说明，最终用户的安装与离线资源交付属于 M-08。源代码默认位于 `C:\Projects\codex\SubtitleVocabularyList`；脚本允许显式指定其他工作目录。私有工具、模型、测试输出与词库保存在忽略目录，不提交公开仓库。

本机实际工作区为 `D:\Projects\codex\SubtitleVocabularyList`，工具和脚本应直接使用该路径，不创建 `VocabularyList` 等旧名称的目录联接。2026-10-21 为绕过电脑控制服务的旧工作目录错误，调试操作曾手动创建 `D:\Projects\codex\VocabularyList` → 当前工作区的 Junction；这不是应用或安装脚本自动生成的目录。2026-10-23 已核对原始操作记录及联接目标，并只删除联接本身，真实项目、编译缓存和正式 Data 保持。后续遇到旧路径应修正对应工具配置，无法修正时如实报告，不重新创建别名。

清理后的最小核对：真实目录 Git 定位正常，Windows PowerShell 独立调用 `本地调试运行.ps1 -CheckOnly` 退出 0，显示真实工作区且未重建旧联接，版本一致性检查通过。仅调整本机目录和开发约束，未运行应用、编译或重新打包，应用版本保持 0.26.6。

依赖依据为 [Tauri Windows 前置条件](https://v2.tauri.app/start/prerequisites/)。Windows 需要 Microsoft C++ Build Tools、Windows SDK、Rust 的 MSVC 工具链和 WebView2；React 前端使用 Node.js 与项目固定版本的 pnpm。

## 2 开发依赖准备

在管理员 PowerShell 中执行已检出的 `scripts\setup-development.ps1`，或先从本仓库取得该脚本：

```powershell
.\scripts\setup-development.ps1 -WorkspaceDirectory 'C:\Projects\codex\SubtitleVocabularyList'
```

脚本在工具缺失时安装 Git for Windows 2.56.0.2、Node.js 22.23.3 和 Visual Studio 2022 C++ Build Tools，安装或选择 Rust 1.95.0 的 MSVC 工具链及 Clippy、rustfmt，安装 pnpm 10.6.5，并按锁文件准备前端依赖。目标目录不存在时克隆公开仓库；存在非 Git 目录时停止，不覆盖已有目录。已有检出不自动重置、切换分支或删除本地修改。

安装缓存位于当前账号 LocalAppData 下的 `SubtitleVocabularyList\development-setup`。Git 和 Node.js 下载核对 SHA256，Microsoft 安装器核对有效签名与发布者，Rustup 下载核对上游校验文件。脚本不自动重启 Windows；安装器要求重启时明确输出。

当前脚本不安装或管理 Codex、远程连接账号和模型服务。WebView2 已存在的机器直接使用现有运行时；缺少时按 Tauri 前置说明补充，不能据脚本结束就认定桌面界面可用。

## 3 媒体资源准备

在工程根目录的管理员 PowerShell 中运行：

```powershell
.\scripts\setup-media-development.ps1
```

该脚本校验并解压 Gyan 的 FFmpeg 9.0.2 essentials Windows 构建，安装缺失的英语 Tesseract 5.5.3，调用 `setup-tools.ps1` 准备 Whisper 1.8.3 和 ggml-base.en，并核对模型 SHA256。FFmpeg 构建来源由 [FFmpeg 下载页面](https://ffmpeg.org/download.html)列出；Tesseract 安装文件来自[上游发行版](https://github.com/tesseract-ocr/tesseract/releases/tag/5.5.3)。工具保留各自许可，开发安装不代表最终发行包许可核对已经完成。

脚本将媒体路径加入当前 PowerShell 的 Path，后续开发进程需要继承相同环境；不能假定已运行的桌面进程自动继承这些变化。Whisper 开发资源使用 `.tools\runtime`。工具位置由宿主提供，用户设置不再保存工具路径。发行程序使用自身资源目录，独立于开发工具。模型服务仍按已配置地址访问，服务不可用需要保留手动收录与其他离线功能。

## 4 日常开发、本地 exe 与验证

功能开发只执行与变更相关的本地验证，不自动打包、覆盖安装或重跑整套发行验收。默认开发入口为：

```powershell
pnpm desktop:dev
```

常用入口 `本地调试运行.ps1`、`本地打包运行.ps1`、`生成安装包.ps1` 均位于项目根目录；环境、清理、媒体构建和源码导出等内部脚本保留在 `scripts/`。既有 pnpm 命令调用根目录入口。

`本地调试运行.ps1` 从任意当前目录定位工作区，为当前子进程提供本机 PATH、工作区媒体资源和默认 `D:\SubtitleVocabularyList\Data`，退出后恢复调用环境。开发配置采用与发行相同的应用标识以共用单实例机制，关闭发行资源打包；本地模型和 Windows 英语声音仍使用本机已有服务。

隔离功能验收可显式传 `-DataDirectory <测试Data>`、`-Configuration <独立标识的Tauri配置>`，避免复用安装版的单实例和日常词库。从 2026-10-23 起，默认复用增量缓存并按版本淘汰旧项目缓存，规则见下方“按版本维护构建缓存”；`-Incremental` 保留兼容旧启动命令，不再需要显式传入。0.10.0 的历史隔离启动证据不代表当前修改重新启动过原生程序。

开发启动仍调用 `development-cleanup.ps1` 清理专用 `.local/tmp`、`.tools/tmp`，以及名称带有效 UUID 的 `.local/startup-dependency-cache-*`、`.local/startup-webview-*`、`node_modules/.vite-startup-validation-*`。这部分仅处理已定义的临时目录，媒体工具、正常 `node_modules/.vite` 和其他验证记录保留；与 `-DataDirectory` 相交的目录不删除。客户端仍运行、路径带重解析点或文件被占用时跳过/延后这部分清理。

历史策略（2026-10-12 至 2026-10-22）：根目录三个入口在编译前执行 `cargo clean --manifest-path src-tauri/Cargo.toml`，清理 debug／release、增量及依赖产物，再按原流程编译。该策略既导致完整重编译，也没有覆盖绕过这些入口的 Android／直接 Cargo 检查，已由按版本维护替代。发行入口的源码及资源预检继续保留。

0.8.9 修正运行中的调试 exe 阻止清理的问题：三个入口通过 `scripts/build-preflight.ps1`，先用 Cargo metadata 确定实际构建目录，再按可执行文件绝对路径检查该目录内仍在运行的进程。发现占用时列出 PID 和路径，提示保存输入、从托盘退出及结束调试终端，在清理／编译前停止；生成安装包入口在准备底库和编译离线工具之前检查，避免先处理资源再遇到锁定。检查不强制结束应用，不匹配其他目录的安装版。Windows 的“Access is denied”在本次场景来自运行中的 exe 文件锁，无需提升管理员权限。

本次定位到上一轮保留的隔离调试客户端占用了 `src-tauri/target/debug/subtitle-vocabulary-list.exe`，已正常退出并核对该进程结束。Windows PowerShell 5.1 下四个脚本语法检查、真实 Cargo 目录空闲时的预检及三个入口 `-CheckOnly` 通过，记录保留在 `.local/build-preflight-0.8.9`。没有为验证创建额外占用进程，没有实际清理 Cargo、重新打包或安装；本次不宣称完成 0.8.9 安装包验证。

开发和本地调试构建入口的 `-CheckOnly` 显示缓存维护和编译计划；发行入口从 0.8.33 起执行第 5 节说明的真实前置检查。三者均不执行清理、编译或启动。`pnpm desktop:dev`、`pnpm desktop:build`、`pnpm desktop:package` 及调试 CMD 继续调用根目录入口，同版本复用编译缓存，不再在每次启动／构建前执行全量 `cargo clean`。

本轮最小检查：三个入口语法检查通过，使用 Windows PowerShell 5.1 执行各自 `-CheckOnly` 均返回 0，显示先清理再编译的计划；实际 `cargo clean --manifest-path src-tauri/Cargo.toml --dry-run` 返回 0，预览 59,494 个文件、约 63.5 GiB 的文件大小合计，没有删除文件。未执行实际清理、编译或安装包构建。此项为构建脚本维护，应用版本保持 0.6.1。

Windows PowerShell 5.1 的独立夹具实际验证了临时目录删除、CheckOnly 无副作用、普通/自定义数据目录和正常缓存保留、junction 目标保留、锁定文件不阻止启动及释放后重试；实际启动脚本在模拟 pnpm 下确认清理先发生、执行继续且环境恢复。结果见[验证记录](../testing/performance-results.md#7-开发启动自动清理临时目录)。本轮为开发脚本维护，不改变应用版本或生成安装包。

可双击根目录 `本地调试运行.cmd` 启动同一开发入口，脚本结束后不执行 pause；专用控制台可随启动命令结束关闭，Windows Terminal 的标签关闭也受其配置影响。在用户已打开的终端执行 `pnpm desktop:dev`，退出后应返回提示符，不强制关闭整个终端。主窗口默认完全退出；选择并保存“常驻托盘”时，开发进程和终端继续等待，需从托盘“退出”。

调试日志以 `[startup]` 记录原生 setup、窗口尺寸、数据库、服务就绪和页面加载的累计耗时；前端控制台记录模块及首次视图耗时。应将 pnpm/Vite/Rust 编译与运行期分开测量，冷启动和再次启动分别记录。Windows 的 webview Started 对应内容加载，Finished 对应页面导航完成，都不等于完整 React 界面已可用；还需核对 `[startup] first view` 和实际界面。早期约 27/41 秒及 498 ms 的采样保留在[桌面记录](../testing/desktop-import-results.md#8-窗口启动与关闭行为修复)，2026-10-08 的请求跟踪已将本机长等待定位到 Vite 对大量生成目录的扫描，最新结论见[启动性能修复](../testing/performance-results.md#6-开发启动扫描瓶颈与修复)。

`vite.config.ts` 排除 `src-tauri`、私有工具、运行数据及生成目录的前端监听；Rust 仍由 Tauri CLI 独立监听。依赖扫描只以 `index.html` 为入口，避免遍历工具源码里的 HTML。前端源文件和配置热更新保持；新依赖缓存和 WebView 用户目录的样本中，页面完成约 618 ms，完整首个 React 视图约 1.3 秒。测量启动慢时可临时为开发子进程设置 `DEBUG=vite:time,vite:deps`，记录 HTTP 请求和依赖扫描耗时，定位后撤销调试环境变量。不要只根据 Vite ready、Cargo finished 或窗口显示判定全部界面就绪。

0.1.4 最终开发入口重复启动实测约 6.2 秒，包括 PowerShell、pnpm、Tauri CLI、Vite 准备及 0.57 秒 Cargo 增量检查；新版本第一次重新编译另需约 27.3 秒。这些历史数据来自保留 Cargo 缓存的旧入口，不代表 2026-10-12 编译前完整清理后的启动等待。前端日常修改仍使用热更新；已经编译的应用运行期约 1.3 秒。编译准备与应用运行期继续分开记录。

Tauri CLI 在应用正常退出时[停止 beforeDevCommand 的子进程树](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.12.1/crates/tauri-cli/src/dev.rs#L311-L336)。Windows 终止前端 pnpm 子进程可能打印 ELIFECYCLE；应检查主开发入口退出状态、应用和监听端口是否仍存在，而不能把子进程停止日志直接当成应用仍常驻。本轮开发入口返回 0，应用和 1420 监听均结束，WebView2 清理另打印 1412 诊断，未隐藏这些原始日志。

需要一个本地调试 exe 时手动执行：

```powershell
pnpm desktop:build
```

`本地打包运行.ps1` 使用 debug 和 no-bundle，不要求 Git 工作区干净；输出 `.local/build/SubtitleVocabularyList.exe` 与 `run-local.ps1`。优先执行生成的 launcher，它会补齐本机 PATH 和指定的数据目录。此 exe 仍依赖当前工作区、本机媒体工具和 WebView2，不用来代替独立发行目录。调试代码和本地 exe 默认使用 `D:\SubtitleVocabularyList\Data`，可通过脚本 `-DataDirectory` 或进程 `SVL_DATA_DIR` 显式覆盖；发行程序默认使用可执行文件目录下的 Data。主窗、小窗缓存及进程临时目录位于资料目录内，迁移和实际验证见[目录说明](data-directory.md)。

三个脚本均支持 `-CheckOnly`。以下为早期仅检查执行计划的历史记录；发行入口从 0.8.33 起的真实预检边界见第 5 节。此前在工作区父目录使用 Windows PowerShell 5.1 执行三个 CheckOnly 均通过，识别到本机 FFmpeg/ffprobe/Tesseract、Whisper 与模型；PowerShell 语法和 Rust 全目标检查通过；以模拟 pnpm/cargo 验证了本地构建的 debug/no-bundle 参数、exe 导出、生成 launcher 的语法、带空格路径及环境恢复，没有调用真实编译器或启动程序。未据这些检查声称本轮启动了调试程序或生成了新安装包。

2026-10-11 根目录入口迁移后，在工作区父目录用 Windows PowerShell 5.1 执行三个脚本的 `-CheckOnly`，均返回 0，工作区、数据目录和输出目录正确；三个入口及源码导出脚本的语法检查通过。未启动客户端、生成 exe 或构建安装包；此项维护保持应用版本 0.6.0。

同日中文命名后，三个 pnpm 入口的 `-CheckOnly` 和从工作区父目录调用的 `本地调试运行.cmd -CheckOnly` 均返回 0。CMD 入口使用 UTF-8 和 CRLF，调用结束恢复原代码页；语法检查通过，未执行实际编译或打包。

日常验证按实际变更选用：

```powershell
pnpm build
pnpm test:core
pnpm desktop:dev
```

构建通过后再验证实际桌面窗口、快捷键、截图、语音、真实视频与重启；后台 SSH 会话中的程序运行不等于交互桌面验收。使用独立测试词库，避免与用户实际资料混用。

新机器已确认 Git 2.56.0.2、Node.js 22.23.3、pnpm 10.6.5、Rust 1.95.0、Visual Studio 2022 Build Tools、FFmpeg 9.0.2、Tesseract 英语数据和校验通过的 Whisper 模型；系统包含 Microsoft Zira 英语声音。脚本实际使用 Windows 自带 PowerShell 5.1 执行，修正了绝对路径拼接与校验响应字节类型的兼容问题。29 项核心测试、调试构建与 S04E01 媒体处理已通过，界面实际结果与未完成项见[台式机记录](../testing/desktop-machine-results.md)。这些证据不代表整个 0.1 已交付。

完成 bug 修复或大功能后，按[版本管理规范](version-management.md)递增一次并执行 pnpm version:check。版本变化同步 package.json、Tauri、Cargo 与本项目锁文件，不自动生成安装包。发行脚本和源码导出在耗时工作前检查版本一致性；产物命名使用项目版本，不使用依赖版本。

### 按版本维护构建缓存

2026-10-23 起，`scripts/cargo-cache.py`（Python 3.11 及以上，使用标准库）统一维护 `src-tauri/target` 下 Windows 和 Android（以及已有其他目标三元组）的 debug／release 项目缓存。每个 profile 保存 `.svl-cache-version.json`，以 `package.json` 与 Cargo 一致的版本为准；版本变化时淘汰本项目的旧编译缓存。同版本运行也会检查上次遗漏的旧产物和到期的临时文件。平台／编译模式所需的不同缓存仍各自保留，不试图共用不兼容的机器码。

清理范围按 NFR-07 限定在以下几类。维护由已有开发、构建和版本变更入口触发，无需后台服务。

| 对象 | 回收时机与范围 |
| --- | --- |
| Cargo 项目产物 | 版本变化时清理本项目的 incremental、deps、build、.fingerprint 和 examples 缓存，以及本项目顶层静态库、Rust 库、调试符号与编译对象。也回收早于当前版本标记的遗留库、符号和对象。保留第三方依赖、可执行程序、动态库和移动端 APK |
| 打包临时目录 | 打包和源码导出结束时清理当次临时目录。下次维护时，回收超过 24 小时未变动且名称符合生成规则的 `.local/package-src-*` 和 `.tools/source-materials-*` |
| 打包执行记录 | 保留最近 10 份以及 24 小时内有改动的记录，只轮换 `.local/package-logs` 下符合入口命名规则的文件 |
| 构建与测试缓存 | 目录内文件均超过 7 天未更新时，清理 Android 的 intermediates、tmp 和 OCR 编译目录，Windows 的 OCR、Whisper、FFmpeg 编译目录，以及 `.local`、`output` 下测试 WebView 的指定可再生缓存。检测到相应构建进程时跳过有关工具目录。保留已安装工具、原始依赖、模型、数据库和浏览器持久资料 |

维护前对所有已有 profile 非阻塞获取 Cargo 自己的 `.cargo-lock` 文件锁，任一个目录正在构建则整体跳过，后续入口重试，不终止任何进程。目录链接、资料目录相交、自定义 Cargo target/build 环境变量或文件被占用时也延后处理；实际删除范围须是已检查的本项目 target 子路径。前述占用预检仍用于防止开发／构建入口覆盖运行中的 exe；缓存维护本身不要求用户退出安装版。构建锁用于保护并行开发，未额外开展并发矩阵测试。

自动入口包括三个根目录构建脚本、Android 开发／构建脚本、IPC 类型检查／生成，以及 `version.mjs` 的版本变更操作。版本变更时即尝试维护，覆盖随后直接调用 Cargo 的日常流程；若当时构建忙碌，下次上述入口重试。`pnpm version:check` 继续只读，不清缓存；脚本的 CheckOnly 不执行编译或删除。直接绕过这些入口的原始 Cargo 命令不自行触发维护。

双击根目录 `清理构建缓存.cmd` 或运行同名 `.ps1` 可手动执行相同维护。预览命令：`powershell -NoProfile -ExecutionPolicy Bypass -File 清理构建缓存.ps1 -CheckOnly`。维护属于开发工具管理，不改变应用功能或版本，也不自动编译、启动、安装或打包。

2026-10-23 最小验证：隔离正常流程覆盖 Windows 与 aarch64 Android，旧项目缓存移除，同版本再次执行保留新缓存；依赖、Data、工具和现有 exe 代表文件字节保持。PowerShell 入口与 Node 脚本语法、统一版本检查通过。对实际工作区执行维护，移除文件大小合计 49.72 GiB，target 文件大小合计从约 63 GiB 降为 13.25 GiB，D 盘可用空间增加约 39.21 GiB；逻辑文件大小与实际回收不同，因部分文件为硬链接。保留的 6,070 个依赖／工具／Data 副本／现有程序文件大小和修改时间一致，正式资料库未参与维护。执行记录位于忽略目录 `.local/cache-maintenance/2026-10-23.json`，未为本次维护重新编译或打包。

历史验证（2026-10-17，旧手动全缓存脚本）：Windows PowerShell 5.1 语法及隔离 CMD 正常流程通过，debug／release 的 8 个缓存目录被清除，13 个代表文件字节保持，退出码为 0。该记录不作为新按版本维护实现的验收证据。当时受自动批准审查限制，合成资料保留于 `.local/cache-cleanup-smoke-t644ukg0`，本轮不清理这些验证资料。

## 5 手动版本发布与离线发行构建

三个 `build-offline-*.ps1` 入口从固定版本和摘要准备媒体、OCR 与转写资源，使用 Visual Studio 2022 的 MSVC 与 CMake，写入忽略目录 `.tools/release-resources`。FFmpeg 的 Windows 构建辅助程序和源归档保存在 `.tools/release-cache`，不作为最终用户依赖。

0.8.2 的离线构建入口统一使用 `native-build-command.ps1` 执行需要重定向日志的 CMake／make 命令。Windows PowerShell 5.1 会把重定向的原生 stderr 包装为错误记录，`ErrorActionPreference=Stop` 因而会被普通弃用警告提前触发；辅助函数只在这次原生命令调用中允许继续记录输出，结束后恢复原错误策略，并根据实际退出码判定构建结果。警告保留在 configure／build／install 日志，真正的非零退出码仍中断并给出日志位置。不通过关闭全脚本错误处理或默认跳过离线工具来绕过问题。

2026-10-15 已用 Windows PowerShell 5.1 直接运行根目录默认入口，未传 `-SkipToolBuild`：OCR 依赖、Whisper 和 FFmpeg 正常重建，应用 release、NSIS、独立运行目录、源码材料及摘要均生成，脚本退出 0。实际版本、源码提交和产物摘要见[发行验证记录](../testing/offline-release-results.md)。此前只使用 `-SkipToolBuild` 生成 0.8.1 的结果不作为默认工具重建流程通过的证据。

0.29.7 起，双击 `生成安装包.cmd`、运行同名 PowerShell 脚本或 `pnpm desktop:package`，默认只向 `release/<版本>/` 交付一个 `SubtitleVocabularyList_<版本>_x64-setup.exe`（NFR-07、M-08）。脚本打印安装器路径和 SHA256，执行记录仍在 `.local/package-logs/`。

更新本机安装版时双击根目录的 `直接升级.cmd`。它给 `生成安装包.ps1` 传入 `-UpgradeInstalled -NoPause`，执行记录在 `.local/package-logs/`。普通打包入口仍然只生成文件。

1. 从当前用户的 NSIS 卸载记录读取安装目录，核对主程序。六个离线工具和模型文件齐全时复用，缺少时走完整工具构建流程。打包期间可继续使用安装版。
2. 日常安装 EXE 生成后核对产品、版本和原安装路径。脚本支持同版本覆盖，已安装更高版本时保留生成的文件并跳过降级。只请求退出路径匹配的客户端，仍驻留托盘的实例由安装器调用 Windows 重启管理器关闭。
3. 安装器使用 `/S /UPDATE` 在原目录覆盖安装，`/D=` 指定原目录并放在命令行最后。脚本不卸载旧版，也不清理个人资料。核对安装器退出码和主程序版本后，仅在升级前客户端运行时重新启动。
4. 可在项目根目录运行 `.\直接升级.cmd -CheckOnly` 确认路径和打包条件。预检不退出客户端，也不会执行安装。

需要完整发行文件时加 `-FullRelease`，安装器、独立运行目录、源码材料和 `SHA256SUMS.txt` 一起写入 `release/full/<版本>/`。两种模式共享安装器资源、底库、许可与构建校验。构建后的 `scripts/publish-windows-package.ps1` 在日常模式下复制安装器即结束，跳过独立目录复制和源码导出。交付完成后，`生成安装包.ps1` 调用 `scripts/retire-windows-installers.ps1` 比对产品名、版本与 NSIS 安装器的 SHA256。核对通过后，按数字版本移除 `release/<版本>` 和 `release/full/<版本>` 中较旧的本产品 x64 安装器、空版本目录和 NSIS 中不高于本次版本的安装器副本。脚本保留其他文件，完整发行的源码材料和独立目录由用户管理。预检不触发清理。清理受阻时记录警告，继续后续升级。对外发布仍需按[组件记录](../../scripts/mpv-runtime-notice.md)核对源码及依赖材料。

需要打包时直接在当前工作区手动执行，无需预先提交或清理文件。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 生成安装包.ps1
```

0.8.32 增加可双击的 `生成安装包.cmd`；同名 `.ps1` 右键“使用 PowerShell 运行”时，默认完成或失败后等待 Enter，避免新开的窗口立刻关闭。CMD 自身停留显示结果；`pnpm desktop:package` 内置 `-NoPause`，在原终端返回，保留非零退出码。PowerShell 的 `-CheckOnly` 不等待输入；CMD 仍保留自身的按键停留。

0.8.33 起，`生成安装包.ps1 -CheckOnly` 与正式打包共用 `scripts/package-preflight.ps1`，在任何清理、底库准备和构建之前实际执行以下检查：

| 检查 | 阻塞时的中文说明／处理 |
| --- | --- |
| 开发命令及前端依赖 | 检查 Node、pnpm、Cargo、Python，以及项目内 Tauri／TypeScript／Vite 入口；缺失时提示准备开发环境或执行 `pnpm install --frozen-lockfile` |
| 播放器解压工具 | 先校验 `.tools/runtime/mpv/libmpv-2.dll` 的固定摘要；缓存有效时不要求 7-Zip，需解压时自动识别 PATH、7-Zip 安装注册表、Program Files 或 Scoop 位置 |
| 版本与源码状态 | 执行统一版本检查，统计本地源码。已暂存、未暂存和未跟踪文件均不阻断打包。Git 不可用时按项目目录和源码类型选择文件 |
| Cargo 目录与运行进程 | 使用 `cargo metadata --no-deps --locked --offline` 只读取得实际目录，检查与固定打包路径一致；复用现有进程检查，列出该目录内运行程序的 PID／路径及退出方法，不终止进程 |
| C++ 工具链 | 检查 Visual Studio 的 C++ 安装；默认重建模式再检查其 CMake／环境入口及 Git for Windows Bash 的文件是否存在 |
| 资源目录与打包模式 | 检查资源路径与安装配置一致；`-SkipToolBuild` 检查六个关键工具／模型文件存在，缺失时提示先用默认入口准备；默认模式允许尚未生成的资源，由正式流程准备 |

独立问题集中编号报告，预检通过返回 0、发现阻塞返回 1，正式打包也执行同一组检查。预检只写 `.local/package-logs/` 执行记录，不执行清理、编译、下载、资源生成或应用启动，不读写个人数据库；资源、底库和依赖许可仍由正式流程准备及校验，源码材料仅在完整发行时导出。存在性检查不代表工具已经成功执行，网络可达性、完整资源摘要、依赖许可、编译和安装结果不由预检保证。开发运行／本地调试构建的 CheckOnly 语义保持原有计划预览。

7-Zip 是首次准备或修复固定 mpv `.7z` 归档时的开发工具，不是最终用户运行依赖。原播放器打包接入时把 `7z` 无条件列为 PATH 命令，导致已准备好播放器的机器也被预检阻断。0.26.3 改用 `scripts/archive_tools.py` 统一识别已有安装，正式播放器准备传入工具的绝对路径，开发资源准备也复用相同定位；不修改系统 PATH、不自动安装新工具。只有 DLL 缺失或摘要不匹配、确实需要解压且没有可用 7-Zip 时，才提示安装。有效 DLL 缓存直接复用，仍检查 PE 架构、client API 和上游许可／源码摘要。验证范围见[发行记录第 9 节](../testing/offline-release-results.md#9-0263-播放器解压工具检测)。

0.29.3 起，手动打包使用当前磁盘上的应用源码。对于基准提交中仍存在的文件，读取本地内容。新增文件只纳入项目根目录的指定构建文件，以及 `src`、`src-tauri`、`scripts`、`protocol` 中识别的源码和资源类型。未跟踪的根目录报告、个人数据库和本地配置不作为新增源码。脚本不提交、暂存、还原或删除开发者的修改。

正式入口在准备工具前将选定文件归档，解压至本次专用的 `.local/package-src-*` 目录。完整发行时应用与源码材料复用这一份快照，工具缓存和已安装依赖仍由本机提供。生成的 `source-manifest.json` 中 `commit` 仅表示 Git 基准，`sourceKind` 为 `working-tree`，`sourceSha256` 对应实际的应用源码 ZIP。后续 Git 提交或工作区变化不会触发拒绝交付。结束后清理本次临时目录。早期提交核对流程见[历史记录](../testing/offline-release-results.md#10-0265-构建期间源码身份核对)。

```powershell
# 检查默认重建工具的模式
powershell -NoProfile -ExecutionPolicy Bypass -File 生成安装包.ps1 -CheckOnly
# 检查 pnpm 快捷入口复用已有工具的模式
pnpm desktop:package -CheckOnly
```

本轮三个相关脚本的 Windows PowerShell 5.1 语法检查、统一版本检查通过。提交修改后，在干净源码上实际执行默认 `生成安装包.ps1 -CheckOnly` 和 `pnpm desktop:package -CheckOnly`，两者均完成真实预检并退出 0；Cargo.lock 摘要及 Git 工作区保持。实际命令、日志和验证边界见[发行验证记录](../testing/offline-release-results.md#8-0833-打包前置检查)。本轮没有重新构建或安装发行包。

每次调用在 `.local/package-logs/package-<时间>-<PID>.log` 保存入口执行记录。原生 stdout 通过 Out-Host 展示并进入 transcript；异常同时记录消息、脚本位置和调用栈。离线工具另有 `diagnostics` 详细日志；Windows PowerShell transcript 不保证收录嵌套原生命令的全部 stderr 编译进度。入口与本地调试／构建共用子进程 PATH 准备，最后恢复原 PATH，不更改系统配置；JSON 配置显式使用 UTF-8，脚本含 BOM 供 Windows PowerShell 5.1 读取中文。运行中产物、许可和资源摘要检查保留。

历史记录中，0.8.32 右键运行所得日志在干净源码检查处停止，原因是修复文件当时尚未提交；这不是打包失败原因的通用结论。提交修复后，2026-10-20 实际执行 `生成安装包.ps1 -NoPause`，未传 `-CheckOnly` 或 `-SkipToolBuild`，默认工具重建、应用编译、NSIS、独立目录、源码材料及摘要完整完成，退出 0。产物为 0.8.32，构建源码为 `f553cd79b94c28be0f1afc1abc4f3a428a24d1ec`；实际大小、摘要和日志见[发行记录](../testing/offline-release-results.md#7-0832-打包窗口保留与实际生成)。本轮未安装或启动应用，不将初始 CheckOnly 写成真实打包通过。

已有本次源码构建、校验过的资源时，可指定 `-SkipToolBuild`。入口仍收集许可、构建 NSIS、检查资源摘要并导出源码材料。交付目录按 tauri.conf.json 的版本生成 `release/<版本>`，包含安装器、`standalone/SubtitleVocabularyList.exe` 及其完整 `tools`、源码材料 ZIP 与 SHA256SUMS；此目录不提交 Git。依赖条款缺失或原始 Cargo 归档摘要不符时停止。独立 exe 使用随目录的发行资源，复制或移动时须保留整个 standalone 目录；用户词库仍留在应用数据目录。脚本不启动或安装程序。`pnpm desktop:package` 是复用已准备工具的手动快捷入口，资源未准备时执行上面的完整脚本。最终用户说明见[安装使用](../release/installation.md)，实际结果见[安装验证](../testing/offline-release-results.md)。

`temporary-offline-test.ps1` 为整体验收准备临时防火墙规则，需要管理员权限及用户确认 UAC。调用者提供隔离安装目录和 `.tools` 内的新信号目录；只阻断这个程序和四个工具的非回环出站流量，保留本机模型访问。正常执行在收到 `offline-done` 或最长 15 分钟租期结束后删除本次规则；若异常终止管理员进程，应根据信号中记录的规则名核对清理。脚本准备和语法检查不代表实际离线验收通过。

## 6 修订记录

| 版本 | 日期 | 内容 |
| --- | --- | --- |
| 0.1 | 2026-10-06 | 建立新机器开发与媒体资源准备说明，明确当前实际验证边界 |
| 0.2 | 2026-10-07 | 关联台式机核心、构建、媒体和界面的真实验证边界 |
| 0.3 | 2026-10-07 | 区分开发环境与随包运行资源，增加源码匹配 NSIS、许可收集和源材料构建入口 |
| 0.4 | 2026-10-07 | 明确开发阶段只做本地验证，提供热更新运行、调试 exe 与手动安装/独立运行目录入口及本轮验证范围 |
| 0.5 | 2026-10-07 | 接入统一版本检查、交付递增与手动发布命名，修正源码导出项目/依赖版本变量复用 |
| 0.6 | 2026-10-07 | 补充可双击开发入口、可选托盘和终端生命周期，记录启动分阶段诊断及实测边界 |
| 0.7 | 2026-10-08 | 定位并修复 Vite 对原生/私有生成目录的扫描，明确页面与 React 首次视图耗时和热更新边界 |
| 0.8 | 2026-10-08 | 接入限定范围的开发启动自动清理、词库/缓存保护、CheckOnly 和失败延后，记录实际脚本验证 |
| 0.9 | 2026-10-11 | 将三个常用 PowerShell 入口和调试 CMD 入口移至根目录，更新辅助脚本定位及 pnpm／文档引用 |
| 0.10 | 2026-10-11 | 按用户指定改为中文文件名，同步 CMD、pnpm、使用文档及源码材料说明 |
| 0.11 | 2026-10-11 | 对齐 0.6.1 共享资料默认值、单实例标识、缓存位置及真实迁移与本地 exe 验证 |
| 0.12 | 2026-10-12 | 三个根目录入口编译前完整清理 Cargo 旧构建产物，CheckOnly 保留只读计划；明确重新编译成本和检查边界 |
| 0.13 | 2026-10-15 | 修正 Windows PowerShell 5.1 原生警告重定向误中断，记录无跳过参数的真实完整打包结果 |
| 0.14 | 2026-10-17 | 增加三个构建入口的运行产物检查，提前提示 exe 占用及退出方法，保留完整 Cargo 清理规则 |
| 0.15 | 2026-10-17 | 增加中文双击构建缓存清理入口，限定四类缓存，保留 Data／工具／完整学习资料并复用占用检查 |
| 0.16 | 2026-10-20 | 修复右键打包窗口关闭导致错误丢失，增加 CMD、停留、私有完整日志及终端退出语义，保留原打包检查 |
| 0.17 | 2026-10-20 | 补记 0.8.32 默认完整打包退出 0、源码身份和实际交付物，明确 transcript 与工具详细日志边界 |
| 0.18 | 2026-10-20 | 将发行 CheckOnly 改为共用真实预检，中文汇总源码、占用、开发依赖及模式资源问题，明确退出码和只读边界 |
| 0.20 | 2026-10-23 | 用 Windows／Android 共用的版本标记及 Cargo 构建锁淘汰旧项目缓存，保留依赖与资料；替代每轮全量清理并记录实际回收量 |
| 0.21 | 2026-10-23 | 按播放器缓存是否需要解压检查 7-Zip，共用已有安装定位，不再无条件依赖 PATH 中的 7z |
| 0.22 | 2026-10-23 | 构建全过程核对起始版本和提交，源码导出显式固定 SourceRef，阻止并行修改造成交付身份混用 |
| 0.23 | 2026-10-23 | 记录人工旧工作区联接的创建原因与清理，明确工具直接使用真实路径，不以目录别名绕过旧路径错误 |
| 0.24 | 2026-12-11 | M-08 手动打包使用本地源码快照，取消 Git 工作区状态限制 |
| 0.25 | 2026-12-12 | 说明 NFR-07 日常单文件和完整发行两种模式 |
| 0.26 | 2026-12-12 | 记录 NFR-07 本机直接升级、工具复用和安装目录识别方式 |
| 0.27 | 2026-12-12 | 对齐 NFR-07 最新安装器保留规则和构建中间文件自动回收流程 |
