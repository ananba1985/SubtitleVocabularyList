# SubtitleVocabularyList Android 开发指南

| 项目 | 内容 |
| --- | --- |
| 文档编号 | DOC-DEV-ANDROID-001 |
| 文档版本 | 0.10 |
| 更新日期 | 2026-12-13 |
| 状态 | 本机 APK 导出入口已接入，待评审。P0 与 0.26.0 P1 已接入，必要 Windows／Android 构建与真机正常流程通过；外部服务和发布边界另记 |
| 依据 | [Android PRD](../requirements/android-PRD.md)、[架构与开发设计](../design/android-architecture.md)、[开发计划](../planning/android-development-plan.md) |

## 1 开发原则

Windows 和 Android 在同一仓库维护。词库、合并、复习、同步及生成类型只有一套来源；Kotlin 只负责系统文件、Intent、媒体、语音、凭据和生命周期。手机页面可有不同布局，但不在页面重算掌握状态或维护第二份同步记录。

日常开发使用增量构建与一条对应功能的正常流程。不调用 Windows 打包脚本来构建 Android，不在每轮自动 cargo clean，不生成发行目录、发布包或安装材料。开发运行工具所需的 debug 编译／设备启动属于本地调试；手动导出 APK／发行交付另设入口，只有用户请求时执行。

## 2 本机环境盘点

以下信息来自本机目录、版本命令和首次实际构建；具体机器路径仅放忽略的 `.local/android-development.json`，示例配置见 `examples/android-development.example.json`。

| 项目 | 已核实状态 | 使用方式 |
| --- | --- | --- |
| Android Studio | 已有安装，产品构建号 `261.26222.65.2614.16379836` | 复用现有 IDE |
| 主 SDK | `E:\Android_SDK`；已补齐 Platform 36 与 Command-line Tools 23.0，Platform-Tools 37.0.1 | 开发脚本从本机配置选定，不取另一套 SDK 的工具 |
| NDK | `28.2.13676358`，已完成 arm64 Rust 原生库编译 | 版本由 `scripts/android-toolchain.json` 固定 |
| 第二套 SDK | Visual Studio 共享目录下另有 SDK | 保留，脚本只改变项目进程环境 |
| JDK | 项目会话使用现有 21.0.10；系统 JAVA_HOME 仍是 25 | `.local` 指定 javaHome，不更改全局默认 |
| Rust | Android 会话使用单独的 1.95.0 工具链与 `aarch64-linux-android` | 未更改其他项目默认工具链 |
| pnpm／Tauri | pnpm 10.6.5；CLI 2.12.1 | 使用现有锁定依赖 |
| Gradle／AGP／Kotlin | wrapper 9.6.1、AGP 9.3.1、Kotlin 2.2.10 | 已完成首次 debug 构建；模板迁移警告保留，不顺带升级 |
| Kotlin 增量缓存 | Cargo 插件源码在 C 盘，项目在 D 盘时触发跨盘根路径异常 | 本工程设置 `kotlin.incremental=false`；保留 Gradle 任务复用和 Rust 增量编译 |
| Windows 开发者模式 | 用户开启后符号链接成功 | 是 Windows 开发机设置，与手机正式运行无关 |
| 设备 | Mi 10 Pro，API 33，arm64 | ADB 已授权，用户已解决 USB 安装限制；调试版已实装，功能证据见专项记录 |

首次完整 debug 构建已经证明选定工具链可以协作；真机启动和功能验收仍须分别取得证据。本轮未生成发行包或发布材料。

Tauri 的 Android 开发需要 SDK、NDK 与相应 Rust 目标，安装 Android Studio 本身不是全部条件。[Tauri 环境要求](https://v2.tauri.app/start/prerequisites/)

## 3 环境准备顺序（AND-M-00）

1. 在现有 Android Studio 的 SDK Manager 中确认 SDK 路径为 `E:\Android_SDK`，补齐 Command-line Tools、所需 NDK、必要 CMake 及生成工程实际要求的 Platform。记录确切版本，不能按目录名称排序自动取“最新 NDK”。
2. 初始优先选兼容 Tauri 生成工程的 NDK r28 或更新稳定版，记录完整 revision；Native 库同步采用 16 KiB 页构建设置。不要因某个本机目录已有其他版本就忽略生成工程要求。[Android Native 页大小要求](https://developer.android.com/guide/practices/page-sizes)
3. 为本项目选择 JDK 21 与相容的 Gradle／AGP，保留生成 wrapper；仅当有具体不兼容证据时调整版本。Gradle 从 8.5 可使用 JDK 21 运行，JDK 25 则需要 9.1.0 或更高，不能直接混配。[Gradle Java 兼容表](https://docs.gradle.org/current/userguide/compatibility.html)
4. 安装 `aarch64-linux-android` Rust 目标。需要模拟器时再增加所用 ABI，用户未要求时不扩大目标矩阵。
5. 在 AND-M-01 完成宿主特性及平台配置后初始化 Android 工程，确认 IDE 与命令行使用同一 SDK／JDK／NDK，再进行第一次 debug 开发运行。

开发入口已在当前进程设置并恢复以下环境；NDK_HOME 读取仓库工具链清单中锁定的 28.2.13676358，不修改系统全局配置。

```powershell
$env:JAVA_HOME = 'D:\.gradle\jdks\jetbrains_s_r_o_-21-amd64-windows.2'
$env:ANDROID_HOME = 'E:\Android_SDK'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:PATH = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:PATH"
```

已接入 `scripts/android-environment.ps1` 只负责加载本机配置和检查路径、版本、目标，不安装工具、不修改系统环境、不终止其他项目的 ADB。用户特定路径保存在忽略的本机配置，仓库内仅保留示例字段。NDK 完整路径与 Gradle JDK 明确显示在检查结果中，缺项一次列清。

## 4 工程初始化与开发入口

### 4.1 当前可用与未来入口

`android:check`、`android:init`、`android:dev`、`android:studio`、`android:build`、`android:apk` 已接入；arm64 Rust／Kotlin、真机安装和内嵌页面 debug 构建均已有实际结果。Studio 工程可以由对应入口打开，尚未单独执行 IDE 操作验收。`android:package` 仍为按请求发布的后续入口。

| 入口 | 用途 | 行为边界 |
| --- | --- | --- |
| `pnpm android:check` | 只读开发环境检查 | 确认工具路径／固定版本／目标和工程状态，不触发下载或编译 |
| `pnpm android:init` | 一次性初始化 Android 工程 | 环境和平台配置准备后使用；不覆盖已维护工程，不自动装全 ABI |
| `pnpm android:dev` | 日常手机增量调试 | 使用开发配置、mobile 特性和选定设备；不调用 NSIS 或发行入口 |
| `pnpm android:studio` | 在 Android Studio 打开同一工程 | 交给 Tauri Android dev 的 `--open`，保持其所需开发上下文 |
| `pnpm android:build` | 开发闭环需要核对独立运行，或用户请求导出 debug APK 时 | 首期 arm64，留在指定持久产物目录；不自动升级、签名发布或安装 |
| [生成APK.cmd](../../生成APK.cmd) 或 `pnpm android:apk` | 导出本机可安装的开发包（AND-NFR-07） | 复用 arm64 调试构建，校验签名、应用标识、版本和架构后更新固定文件。无需手机连接，不自动安装 |
| `pnpm android:package` | 用户明确请求时发布 | 正式签名、离线资源、条款／源码材料与摘要；与日常开发分开 |

双击脚本会在成功后打开文件夹并选中 `release/android/SubtitleVocabularyList_arm64.apk`。命令行可用 `生成APK.cmd -NoOpen` 跳过打开文件夹。复用第 2 节的 SDK、JDK、NDK 和 Rust 工具链。缺少前端依赖或词库清单时自动准备，首次准备资源可能需要网络。Gradle 沿用当前用户的调试签名，供本机安装测试。需要覆盖安装时应保留原签名密钥，使用相同包名和签名，且版本码不低于已装版本。密钥和个人数据库不打入 APK。

`scripts/android-development.ps1` 的 Apk 模式沿用 Build 的内嵌页面及离线资源。构建成功后，`scripts/publish-android-apk.ps1` 只取当前目标 universalDebug 的输出，校验通过后移动到固定位置。构建或校验失败保留上次成功的 APK。发布到商店的签名和材料另行处理。

现有脚本封装下列 Tauri 命令。

```powershell
# Rust 目标准备好之后，一次性初始化。
pnpm tauri android init --skip-targets-install

# 调试配置由脚本传入；DEVICE 为实际选择的设备，不写死个人序列号。
pnpm tauri android dev --features mobile
pnpm tauri android dev --features mobile --open

# 仅用户请求导出本地 debug APK 时执行。
pnpm tauri android build --debug --target aarch64 --apk --features mobile
```

这些命令必须在架构中的 app-host／desktop／mobile 特性拆分和 Android 配置生效后使用。CLI 没有 Android `--no-default-features` 选项；不要把 cargo 参数拼成不存在的 Tauri 参数。已有 `desktop:*` 脚本继续保持入口，特性调整时更新内部调用。

### 4.2 前端和设备连接

Android 采用独立开发配置处理 Vite host／devUrl。当前 `pnpm dev` 固定绑定 127.0.0.1，不能假定物理手机可直接访问。初期优先 USB 与明确配置的本地调试转发；需要局域网调试时使用 Tauri 的 host／TAURI_DEV_HOST 机制并相应配置 Vite。只在开发配置开放所需地址，不改动正式 CSP 或把所有网络请求搬到 WebView。[Tauri Vite 配置](https://v2.tauri.app/start/frontend/vite/)

设备运行时确认实际使用主 SDK 的 adb。只对本项目选定设备执行操作，不自动重启全局 ADB 服务或清除设备数据。开发专用合成词库与个人服务器资料区分；不能把桌面正式 Data 目录复制进 APK 或用空库覆盖它。

## 5 日常改动与最低验证

Windows 和 Android 从同一仓库构建。收录、合并、复习和同步等 Rust 逻辑共用，独立英语水平测试的内置题与判分逻辑在共享前端，手机入口 `src/mobile/MobileApp.tsx` 也直接引用单词本、听读、复习、剧集和水平测试组件。共用代码随下次构建进入 APK，已安装的客户端需升级才能运行新代码。变更涉及播放器、文件选择、系统语音或触控时，按功能核对手机入口和原生适配。学习资料同步独立于程序升级。

| 改动类型 | 应修改的唯一来源 | 最少验证方向 |
| --- | --- | --- |
| 收录／合并／学习规则 | 现有 Rust 领域模块 | 一条对应核心正常流程；若改到共用路径，再确认 Windows 对应正常入口可用 |
| IPC 字段／命令 | Rust DTO 和统一注册／导出 | 生成类型并核对，前端类型检查；Kotlin 只调整相关平台 DTO |
| 手机列表／面板布局 | 手机页面与可复用组件 | 一次开发界面操作；无需生成发行包 |
| 文件／媒体／OCR／TTS | 本仓库 Android 插件或 Tesseract 库封装 | 实际设备的一条对应流程，记录素材及输出，不用模拟接口代替声音或视频 |
| 同步／授权 | 同一 Rust 连接与传输实现 | 对应真实授权／双向资料正常路径，保留远端账号原资料，不凭 ack 判定成功 |
| 文档 | 相应职责文档及索引 | 链接、编号、范围一致性、git diff --check 与 version:check |

运行检查遵守 AGENTS.md 的最低必要范围，达到当次正常路径完成条件后停止。额外负面、故障注入、压力、长期和扩大回归检查须先获得用户同意；计划中的发布活动也不自动授权安装或上架。

## 6 维护与交付约束

- 原声、词库、模型、凭据、签名密钥、local.properties 和机器路径不提交公开仓库。离线资源由固定来源与摘要准备，开发和发布复用同一资源清单。
- Tesseract NDK 构建只在源码、工具链或目标变化时更新缓存；Windows 与 Android 的构建输出分开，不复制 EXE／DLL 当手机资源，不引入 Android FFmpeg 大工具包来替代已选媒体接口。
- Android 工程维护源文件与构建结果区分，变更生成模板时审查差异，不反复删除重建工程。保留本机具名调试数据供检查；只清理真正临时中间文件。
- 应用版本继续由 package.json 驱动，Tauri／Cargo／Android 同步更新。文档交付不递增应用版本；首个实际大功能交付按 minor 规则，不预先写死发布版本、工期或标签。
- 提交只包含本轮文件，验证后提交推送当前分支，不新建分支或 PR；报告实际设备、构建、同步和交付证据，未执行项如实保留。

每次开发启动／debug 构建先由 `scripts/prepare-android-assets.mjs` 从共用 `.tools/release-dictionaries` 清单校验并暂存通用词库及许可，不读取个人 Data。Gradle 将 `.local/android-assets` 编入 APK；Android 在后台线程校验并原子安装资源到私有 files 目录，准备后再提供离线查询。实际设备结果以 [Android 验证记录](../testing/android-results.md) 为准。

AND-FR-15 自用版直接运行 `生成APK.cmd`。当前 Windows 用户有 `SubtitleVocabularyList.Android.Personal` 密钥时，脚本为本次 APK 生成一次注册签名。首次联网自动连接，覆盖安装保留有效连接。自用包仅供本人安装，同一包清除数据重装后如已用过注册名额，可使用普通连接流程。其他机器没有此密钥时照常生成普通包。

普通包在“我的”发起请求，打开浏览器核对连接码，批准后返回检查连接，再确认本机资料归属。两种方式均复用 `SyncView`、Keystore 和 Rust 传输。资料自动同步默认关闭，原声默认等待不计费网络。断开连接保留本地资料。

## 7 OCR 构建与当前手机使用

`pnpm android:ocr` 用项目选定 NDK、现有 Visual Studio CMake／Ninja 编译 arm64 静态库，输出 `.local/android-ocr/install`。首次 `android:dev`／`android:build` 缺缓存时自动执行；源码或 NDK 配方改变后显式重跑。Tesseract 5.5.3／Leptonica 1.85.0 复用桌面固定源码归档与摘要；只有原生输出分平台，Leptonica 的图片编解码关闭，由 Android 和 Rust 提供像素。CpuFeaturesNdkCompat 编译该 NDK 随附 cpu-features.c；Tauri 根据 DT_NEEDED 将相同 NDK 的 libc++_shared.so 加入 APK，不能再额外复制一份 jniLibs。

资源准备现在包含 12 个词库、模型、许可和源清单文件。英语模型是 tessdata_best 4.1.0 的 eng，摘要在脚本固定。`android:dev` 只为开发连接 Vite；内嵌页面的 debug 构建用于本机正常离线检查，不是签名发布。个人原声、词库、截图、测试素材和模型均不进入公开源码。

0.25.0 的 `episode_sharing.rs` 统一导出、完整校验、账号缓存和资料任务，命令／DTO 仍从 Rust 生成；手机 `mobile_video.rs` 仅将资料装入现有 Store 与私有 VTT，`VideoPlayer.kt` 负责 Media3 选轨。协议、站点源码版本及部署身份见 [共享设计](../design/prepared-episodes.md)／[实际验证](../testing/prepared-episode-results.md)。具名合成资料与截图保留在 `.local/episode-sharing-acceptance`，没有额外常驻服务。

日常使用见 [Android 使用说明](android-user-guide.md)。本机验收具名素材在 `.local/android-acceptance`，手机对应 Download/SVL-Android；共享账号凭据保留，不为检查离线而断开或重置。0.24.0 用户恢复真实同步测试后，手动离线已关闭、自动同步仍关闭；私有检查点和网络证据在 `.local/android-sync-20261023`，隔离桌面资料在 `.local/android-sync-desktop/Data`。不复制手机 Keystore 凭据给其他设备，不直接操作日常 Data。

## 8 查询与媒体维护入口（0.23.0）

手机查询界面复用共享 QuerySession，密钥走 provider secrets 和现有 Keystore；只保存配置不请求，合成服务验证结果不能代替用户实际服务可达性。共享 IPC 的声明仍以 Rust 命令／DTO 为唯一来源；`mobile_tools.rs` 只承接查询种子、复制、历史和资源／图片生命周期。

画面字幕偏移只从已索引文本生成应用私有 VTT，保留原轨选择身份，学习与音频区间使用同一偏移；不要再另写 Kotlin 字幕解析或 Rust 播放时钟。稳定音轨编号按 URI 保存，进入原共享缓存配方，零保留给旧缓存；不能用固定 0 代替当前音轨。字幕或音轨变化后，旧 revision 的草稿会拒绝提交，重新读取当前上下文再操作。

资源及临时图管理必须先持久化待恢复草稿再释放已结束图，不删除具名原素材和业务媒体。新的 PRD 对照及本轮证据分别见 [审查](../testing/android-prd-review.md)、[验证](../testing/android-results.md#28-prd-对照补齐0230)。

## 9 P1 维护入口（0.26.0）

学习功能复用桌面 PracticeView、EpisodesView、AssessmentView 等组件，水平测试仅使用页面内状态；新增行为优先在共享模块改动。语音统一调用 speech 分派，字幕命令集中 `host/commands/subtitle_commands.rs`，不要改回整块 Windows cfg 或复制手机题库／判分逻辑。React 的 `audio_open` 原生分支只适配媒体，原练习状态、输入比对和完成逻辑保持唯一。

`practice_audio_save` 两端统一使用 `{bytes:Array.from(bytes)}`，不再使用手机不支持的二进制 Raw IPC。新增／修改命令后仍从 Rust 生成 `src/generated/ipc.ts`。系统文件读取、目录授权及容器章节分别维护在 MediaDocuments／MobilePlatformPlugin／MediaChapters；目录和单文件复用 `index_video`。改动平台样本范围须同时更新 Android 架构及实际结果，不能把未实测解析器写成兼容矩阵通过。

本轮开发验证及网络条件见 [P1 结果](../testing/android-p1-results.md)。具名素材在 `.local/android-p1` 和手机 `Download/SVL-P1` 保留；不提交媒体、账号标识或凭据。SubDL 仅保留免费基础服务的可选自填 key，未配置时不要求开发者索取密钥或替用户注册／付费。

## 10 修订记录

| 版本 | 日期 | 内容 |
| --- | --- | --- |
| 0.1 | 2026-10-22 | 记录现有 Android Studio／双 SDK／JDK／Rust 状态、准备顺序、拟增入口、增量开发与单一业务核心维护规则 |
| 0.2 | 2026-10-22 | 接入受控 Android 工程与会话工具链，记录首次 debug 构建、跨盘 Kotlin 缓存处理及共用离线资源准备；真机验收单独记录 |
| 0.3 | 2026-10-22 | 补固定 Android OCR 构建、资源与运行入口，索引使用说明，更新实际开发状态 |
| 0.4 | 2026-10-23 | 补查询／密钥、共享历史、全字幕偏移、音轨缓存和临时图维护入口，索引 PRD 对照结果 |
| 0.5 | 2026-10-23 | 补真实同步正常证据和隔离资料位置，区分单次网络授权、自动同步及剧集共享 |
| 0.6 | 2026-10-23 | 补剧集资料共用维护入口、真实服务器部署和具名验证位置 |

| 0.7 | 2026-10-23 | 补 P1 共享页面／命令及原生适配维护入口、统一音频 IPC 与具名证据边界 |
| 0.8 | 2026-12-12 | 增加单文件 APK 生成入口、签名与更新条件，说明共享代码的维护边界 |
| 0.9 | 2026-12-12 | 说明独立英语水平测试的共享前端边界 |
| 0.10 | 2026-12-13 | 补充自用版打包与首次连接行为，待评审 |
