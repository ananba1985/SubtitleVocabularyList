# SubtitleVocabularyList

面向 Windows 的本地英语单词本。通过剧集字幕、原声、划词和截图 OCR 收集生词，以测验和易忘词专项帮助复习，并与已有的英语练习站点同步。

## 项目状态

**项目仍在开发中，当前版本见 [package.json](package.json)，尚未正式发布。** 功能开发使用本机开发环境进行验证，不随每次功能变更生成或安装发行包。历史候选包及安装验收记录见[发布记录](docs/release/0.1.0-release-notes.md)，这些记录不代表后续代码已经打包或正式发布。当前功能证据与兼容边界见[验收覆盖](docs/testing/acceptance-status.md)。

产品名称、公开仓库名称和本地工作目录名称统一为 **SubtitleVocabularyList**。

0.7 系列增加[离线基础词库](docs/design/base-dictionary.md)：已有中文释义优先复用，再按 Google 高频词表、ECDICT 的顺序查询，精确及词形命中后不调用本地模型。支持明确书写变体和基础缩写补充，原文与个人生词本保持；准备命令及 24 集真实覆盖见[基线记录](docs/testing/base-dictionary-results.md)和[未命中复核结果](docs/testing/unmatched-vocabulary-results.md)。

0.7.3 的手动打包流程已加入双底库：首次安装写入所选目录的 `Data/dictionaries`，升级只更新底库资源，保留个人词库及学习记录。打包不读取个人数据库；本轮仅完成[资源流程验证](docs/testing/dictionary-packaging-results.md)，未生成新安装包。

Android 已按 [开发计划](docs/planning/android-development-plan.md) 开始实施，采用共享 Rust 业务核心与独立手机运行环境；当前实际编译／运行边界见 [Android 记录](docs/testing/android-results.md)。

## 学习工作台（0.29.0 开发版）

从首页继续上次观看或听读，打开到期复习，或直接选择已导入剧集进行听写。单词本支持中文释义、例句和来源检索。打开词条可慢放原声、练习本词，带本地视频位置的例句还可短暂返回原片。按 F1 查看快捷键，在“本地设置”中搜索主题、启动页及每轮题量。手机端可在“我的”中切换外观。实际验证范围见[工作台记录](docs/testing/desktop-workbench-results.md)。

## 剧集离线翻译（桌面版 0.33.2）

1. 在「观看前预习 → 导入剧集」勾选「离线翻译」，选择视频或目录，再选保存位置。一次任务把所有剧集的待翻译内容合并到一个 JSON 文件中，完成后可在「后台任务」查看位置。已有剧集也可单独选择「离线翻译 → 导出本集待翻译内容」。
2. 将文件交给你选的 AI，告诉它“请按文件内的说明翻译，给我可下载的 JSON 结果”。文件含剧名、英文对白和需补充的词语，分享前请确认内容。客户端不会代为上传。
3. 在「观看前预习 → 离线翻译 → 导入译文」选择返回的文件，客户端会按编号自动匹配各集。旧版单集文件仍可使用。若 AI 分批返回，可以多选或分次导入，已有译文会保留。

在「边看边学」的同目录导入提示中勾选「离线翻译」，会一起处理当前播放和已导入的同剧视频。已有字幕和原声直接复用，译文已齐的剧集无需导出文件。

离线翻译只影响所选剧集的自动翻译，不影响提取字幕或原声。需要恢复自动准备时，可在该集的「离线翻译」面板选择「改用本地 AI」。

## 边看边学（0.16.0 开发版）

从侧栏打开“边看边学”，选择已导入剧集或本地视频。普通窗口和全屏暂停时，保留视频原有的英文字幕，只在画面中叠加中文译文。画面角落的菜单可以重播、查词、收录整句或调整自动收录设置。缺少译文时可点「翻译本句」。默认在完整译文显示后持续暂停 5 秒自动收录，提前播放会取消。全屏播放控制随鼠标移动浮现并自动隐藏。Esc 可退出全屏并取消尚未到期的本次自动收录。播放控制沿用 mpv 内置 OSC 与默认快捷键，应用只增加学习联动及宿主窗口适配。

可多选视频或从折叠的“播放列表”添加目录，按集数自然排序，支持切集、上下移动和移除。默认片尾自动连播，可在工具条关闭；倍速在工具条直接选择，原生 `[`／`]`／Backspace 保留。列表、当前集、倍速、音量、静音和连播开关自动保存，每个视频单独记住进度及音轨／字幕选择，点击“继续上次列表”加载后保持暂停。后台正常结果见[验证记录](docs/testing/playback-results.md)。

0.16.0 可直接向主窗口或视频画面拖入视频／目录加入列表；拖入字幕直接加载，前两份分别作为主／第二字幕。程序接收资源管理器“打开方式”的视频参数，冷启动和已运行时均选择目标文件并保持暂停。下次生成安装包后会登记可选打开程序，当前系统关联不因此改变。

右键、菜单键或“播放设置”集中提供音轨、主／第二字幕、显示／字号／位置／延迟、外置字幕、指定时间与章节、逐句重播和循环控制，全屏可使用同一入口。滚轮调音量、水平滚轮定位、侧键切集沿用 mpv 默认能力；样式和循环模式自动保存，A–B 区间换集清除。主界面不平铺这些设置，打开菜单或输入／文件选择期间取消尚未到期的自动收录。0.15.0 后台正常证据及实际窗口未测边界见[播放验证](docs/testing/playback-results.md#3-0150-常用播放控制)。

OCR 核对原文后可选择原声区间、手动试听并用于确认收录；自动收录仍只保存文字和采集位置。直接播放可按当前字幕按需建立来源；缺少译文时可流式补充、点词查义或使用暂停帧 OCR 并核对原文。中英本地字幕优先，在线补缺可在本地设置中配置 SubDL，再从剧集“字幕资料”或播放器“学习设置”检索、核对版本和时间后导入；中文偏移可保存。服务及导入后自动检索默认关闭，不上传视频或个人词库。本轮开发已按用户接受结束；后台正常证据和真实服务／新增窗口的未实测范围保留于[字幕记录](docs/testing/online-subtitle-results.md)及[边看边学记录](docs/testing/watch-and-learn-results.md)，不再阻塞后续开发，实际使用问题按 bug 修复。开发资源已固定版本和摘要，缓存仍在所选 Data 下；本轮不操作电脑、不发声、不生成安装包，发行材料准备另见[设计](docs/design/watch-and-learn.md)。

## 文档入口

| 文档 | 职责 |
| --- | --- |
| [产品需求文档](docs/requirements/PRD.md) | 产品目标、0.1 范围、用户流程、需求和验收标准 |
| [Android 客户端 PRD](docs/requirements/android-PRD.md) | 已认可的 P0 范围、后续候选、移动采集及完整同步；Android 开发中 |
| [Android 架构与复用设计](docs/design/android-architecture.md) | 共用 Rust 核心、React 逻辑、同一数据与同步契约，集中适配 Android 系统能力 |
| [Android 开发指南](docs/development/android-development.md) | 已核实的本机环境、准备步骤与拟增开发入口，区分计划和实际可运行状态 |
| [Android 开发计划](docs/planning/android-development-plan.md) | 环境、共用宿主、单词本、同步、复习、播放学习及 OCR 阶段与完成证据 |
| [需求审查记录](docs/requirements/review.md) | 文档层审查与开放事项的推进方式 |
| [架构设计文档](docs/design/architecture.md) | 已确认的技术栈、系统边界、模块职责、数据与集成设计 |
| [独立英语水平测试](docs/design/vocabulary-assessment.md) | 内置 1,008 道题，按难度与题型轮换。直接开始 18 题综合测评，或选基础、进阶、高级任一档做 12 题。离线内置题目，仅展示本次成绩和解析 |
| [英语水平测试验证](docs/testing/vocabulary-assessment-results.md) | 当前版本见第 23、24 节，旧版高频测试已停用 |
| [数据模型设计](docs/design/data-model.md) | 词条、例句、原声、收录、测验及同步数据的关系与一致性 |
| [应用流程设计](docs/design/application-flows.md) | 预习、采集、确认、播放、测验、专项和异常状态 |
| [接口契约设计](docs/design/interfaces.md) | 本地命令、任务、错误及外部适配与同步契约 |
| [Pot 替代功能设计](docs/design/pot-replacement.md) | 后续独立小窗、自动查询、剪贴板监听、多服务与插件提案 |
| [Pot 替代开发计划](docs/planning/pot-replacement-plan.md) | M-09 至 M-13 的顺序、工作包、依赖和最小正常验收 |
| [测试与验收计划](docs/testing/test-plan.md) | 验证环境、计划场景、需求覆盖与执行证据规则 |
| [首轮原型验证](docs/testing/prototype-results.md) | 实际核心与工具链测试，真实 PGS 剧集结果和覆盖边界 |
| [桌面导入与收录验证](docs/testing/desktop-import-results.md) | 项目内剧集副本、实际界面、合并、重启与取消结果 |
| [Windows 划词与语音验证](docs/testing/windows-capture-results.md) | 用户参与的跨进程取词、系统语音播放、失败与取消结果 |
| [屏幕 OCR 验证](docs/testing/ocr-results.md) | 真实截图、DPI 对齐、识别合并与兼容边界 |
| [复习策略设计](docs/design/review-policy.md) | 初始间隔、掌握和易忘词规则，保留策略版本 |
| [测验与专项验证](docs/testing/review-results.md) | 41 项核心、实际测验、两种听力音频、人工确认、提示和重启证据 |
| [完整同步设计](docs/design/synchronization.md) | 真实连接、完整资料、冻结重试、别名、冲突和媒体契约 |
| [同步增量验证](docs/testing/synchronization-results.md) | 当前核心与真实双向、原声、历史、冲突及未覆盖项 |
| [导入选择与查询验证](docs/testing/import-query-results.md) | 多轨/外置/转写、连续采集、实际模型和手动联网请求 |
| [离线安装与升级验证](docs/testing/offline-release-results.md) | 随包工具、实际安装、原声播放、旧库迁移与发布余项 |
| [保存中断与恢复验证](docs/testing/recovery-results.md) | 真实进程终止、旧资料保持、重试与取消提交边界 |
| [本地工作流性能验证](docs/testing/performance-results.md) | 1000 条词库的后台读取、实际本机处理、资源采样与模型失败隔离 |
| [当前验收覆盖审计](docs/testing/acceptance-status.md) | 0.1 基线需求、42 个历史场景的实际证据和未关闭条件 |
| [媒体输入支持矩阵](docs/testing/media-support-matrix.md) | 六种视频后缀、已测编码、字幕与递归目录规则 |
| [受限制网络验收](docs/testing/restricted-network-results.md) | 实际出站限制、冷启动、播放听辨、截图补测及服务失败隔离 |
| [安装与使用说明](docs/release/installation.md) | 当前候选包、数据目录、系统资源和基本使用流程 |
| [0.1 候选发布与用户验收](docs/release/0.1.0-release-notes.md) | 匹配交付物、技术验证、支持边界和用户验收步骤 |
| [0.1 开发计划](docs/planning/development-plan.md) | 按依赖安排的实施阶段与完成依据 |
| [文档管理规范](docs/README.md) | 文档分类、评审状态、变更流程和需求追溯规则 |
| [开发约束](AGENTS.md) | 开发者与 AI 协作者必须遵守的项目规则 |

## 日常查词与写作翻译

按 Alt+D 打开独立查询小窗，输入英文后 Enter 查询；Alt+C 读取原应用选区，Alt+E 截图识别后自动查询。Shift+Enter 换行，Esc 隐藏小窗；只查询不加入词库，点击“收录”后仍需确认保存。改用相同快捷键前退出 Pot。

小窗“选项”可以开启剪贴板监听和管理查询服务。监听启动默认关闭；自动查询默认只用本机模型，外部服务需明确启用。多个结果分别展示，已有缓存在本机保留。本地模型参数继续在主窗口“本地设置”管理。

“安装插件”接收声明式 JSON 文件，安装后默认关闭；用 [本机 Qwen 示例](examples/plugins/local-qwen.json) 和 [插件说明](examples/plugins/README.md)配置首个扩展。首版支持翻译／词典，不执行脚本／DLL，不直接兼容 Pot 包；OCR／语音插件另行规划。

当前是开发版本，未生成发行安装包。真实检查及范围见 [Pot 替代验证](docs/testing/pot-replacement-results.md)，日常词库与独立测试数据保持分离。

0.6.0 新增选句翻译并替换：在支持的可编辑输入框中选中英文，按 Ctrl+Alt+R，完整中文自动替换当前选区；不发送消息或自动收录，原应用 Ctrl+Z 撤销。等待中再按同一键可取消，状态提示不抢焦点；目标变化后仅保留译文，托盘可手动查看。

本地设置可修改／禁用替换键和选择单个已启用翻译服务，默认本机 Qwen。实际支持控件、剪贴板范围及撤销证据见 [替换验证](docs/testing/selection-replacement-results.md)。其他编辑器不据此视为已兼容，开发运行方式保持不变。

## 0.1 的使用目标

0.6.2 修复后台准备粒度：通用词义跨集只准备一次，对白译文按原句独立缓存；旧语境解释保留，特殊含义按需请求。任务分别显示词义与句子进度。源码验证与当前资料计数见[去重修复](docs/testing/preparation-dedup-results.md)，本轮未生成新安装包；新版首次启动迁移至 schema 8。

2026-10-10 增加网站学习功能的本地整合：左侧“听读练习”可导入 TXT、未加密 EPUB、原网站 `.lesson.zip` 课程包，或直接粘贴文本。支持逐句本地朗读、原声、输入即时反馈与自动前进、连续听读和本机位置恢复；选词或整句沿用收录确认窗口，有课程原声时可保存片段。完整阅读与输入草稿留在本机，收录后的词库继续按原同步流程处理。评估和实际验证边界见[听读整合记录](docs/testing/practice-integration-results.md)。

- 先观看，不懂时暂停理解并按需收录；观看前预习作为可选流程保留。
- 随时通过划词或截图 OCR 收录生词，并保存语境。
- 重复收录时合并词条，增加例句和音频，保留学习历史。
- 使用原声进行主动回忆测验，分别跟踪词义与听力表现。
- 核心流程离线运行；需要时进行联网查询和在线单词本同步。

默认在线，查询和同步仍由用户主动发起。连接失败时继续离线使用本地词库、原声和测验，可直接重试，成功后恢复在线状态；在本地设置启用并保存“手动离线”才会禁止外网操作，本机模型仍可用。

当前同一原句可保留多个已确认语境，复用原句和原声。完整同步、网页资料桥接与冲突选择已接通，真人批准后的双向例句、原声和学习历史主流程已通过；现场中断、删除、账号切换、容量和整体离线交付仍有余项。具体需求与验收以 PRD 为准，技术选型以架构设计文档为准。

文档的阅读与维护顺序见 [文档管理规范](docs/README.md)。功能完成情况以实际验证记录为准，计划中的阶段不代表已经交付。

## 版本管理

采用“主版本.功能版本.修复版本”：bug 修复递增第三位，大功能递增第二位并将第三位归零；主版本仅由负责人手动控制。规则从原 0.1.0 开始执行，当前开发版本以 package.json 为准，记录见 [CHANGELOG](CHANGELOG.md)。

- `pnpm version:patch --message "修复说明"`：bug 修复递增并同步配置及变更日志。
- `pnpm version:minor --message "功能说明"`：大功能递增，第三位归零。
- `pnpm version:check`：核对前端、Tauri、Cargo 与 Cargo.lock 的版本。
- `pnpm version:sync`：将人工维护的 package.json 版本同步到其他配置。

每个逻辑交付递增一次；版本变更不触发打包、安装或发布标签。人工主版本设置与操作细节见[版本管理规范](docs/development/version-management.md)。

## 仓库维护

公开仓库用于维护文档与后续代码。个人词库、影视文件、原声音频、模型权重和凭据不作为源代码提交。

项目采用 [GPL-3.0-only](LICENSE)。第三方代码和工具的来源、版本与许可按架构设计核对，不因本项目许可而改变它们各自的义务。

第三方版本与来源见 [组件说明](THIRD_PARTY_NOTICES.md)。

## 开发入口

本机验证使用 Node.js 22、pnpm 10、Rust 1.95 和 Visual C++ 工具链。执行 `pnpm install` 后，可使用以下入口：

**生成手机安装包**可双击 [生成APK.cmd](生成APK.cmd)，或运行 `pnpm android:apk`。脚本使用本机 Android 开发环境生成含离线词库、OCR 和内嵌页面的 ARM64 调试签名包，校验通过后更新 `release/android/SubtitleVocabularyList_arm64.apk`。双击成功后会打开所在文件夹并选中 APK。无需连接手机，脚本不会安装到设备。环境和签名说明见 [Android 开发指南](docs/development/android-development.md#41-当前可用与未来入口)。

**更新本机已安装的客户端**可双击 [直接升级.cmd](直接升级.cmd)。准备期间可以继续使用客户端。安装包就绪后，脚本退出当前安装版，在原目录静默升级，核对版本后重新打开原先运行的客户端。无需手动运行安装器。

其他常用入口也放在项目根目录。[本地调试运行.ps1](本地调试运行.ps1) 用于本地调试运行，[本地打包运行.ps1](本地打包运行.ps1) 生成本地调试 exe，[生成安装包.ps1](生成安装包.ps1) 默认只生成一个 Windows 安装 EXE。内部辅助脚本仍放在 `scripts/`。

手动打包可直接双击 [生成安装包.cmd](生成安装包.cmd)，或右键同名 `.ps1` 选择“使用 PowerShell 运行”。默认结束后停留显示结果，入口执行记录保存在 `.local/package-logs/`，离线工具另有详细构建日志；失败会显示具体位置并保留非零退出码。打包直接使用本地源码快照，未提交的修改和未跟踪文件不会阻止打包。选择完整发行时，安装器和源码包使用同一份快照。脚本不会提交、还原或删除工作区的改动。`pnpm desktop:package` 在原终端返回，不额外等待按键。

打包前可执行 `powershell -NoProfile -ExecutionPolicy Bypass -File 生成安装包.ps1 -CheckOnly`。预检统计本地源码清单，检查开发命令、版本、构建目录内的运行进程、前端依赖和所选模式的工具及资源。通过返回 0，存在实际阻塞时列出原因和处理方法并返回 1。`pnpm desktop:package -CheckOnly` 检查复用工具的模式。预检只保存执行记录，不清理、编译、下载或启动应用；通过后仍需手动打包。

开发、构建和版本变更入口自动回收旧编译产物、过期中间目录和临时缓存。需要立即执行相同维护时可双击 [清理构建缓存.cmd](清理构建缓存.cmd)。清理范围、保留期限和只读预览见[构建缓存管理](docs/development/windows-environment.md#按版本维护构建缓存)。

新 Windows 机器的开发与媒体环境脚本见[开发环境说明](docs/development/windows-environment.md)，包含已实际验证的依赖版本、资源位置与权限要求。

- `pnpm build`：前端类型检查与构建。
- `pnpm test:core`：不启动界面的 Rust 核心测试。
- `pnpm desktop:dev`：先自动清理专用临时目录和启动测试缓存，再本机调试运行；词库、媒体和正常依赖缓存保留。前端热更新、Rust 变更重启，使用本地 PATH、`.tools/runtime` 和默认 `D:\SubtitleVocabularyList\Data`。
- 开发启动仅扫描前端相关内容，排除原生构建、工具源码和运行资料；本机新依赖缓存/WebView 数据目录的首次界面约 1.3 秒，代码编译另计，见[启动性能记录](docs/testing/performance-results.md#6-开发启动扫描瓶颈与修复)。
- 双击根目录 `本地调试运行.cmd`：使用相同开发环境启动，调试命令结束后不暂停专用控制台；从已有终端启动时返回该终端提示符。
- `pnpm desktop:build`：手动生成本地调试 exe，输出 `.local/build/SubtitleVocabularyList.exe` 和 `run-local.ps1`；使用本机开发资源，不生成安装包，可在未提交代码上执行。
- 双击 `生成安装包.cmd` 或运行 `pnpm desktop:package`，默认只输出 `release/<版本>/SubtitleVocabularyList_<版本>_x64-setup.exe`。后者复用已准备的离线工具。安装包的 SHA256 保存在执行记录中。打包和直接升级在新包通过版本与摘要核对后，自动移除旧版安装 EXE 和 NSIS 构建副本，保留最新安装包。
- 需要独立运行目录、源码材料和校验清单时，运行 `pnpm desktop:package -FullRelease` 或向根目录脚本传入 `-FullRelease`。完整发行输出至 `release/full/<版本>/`，与日常安装包分开。对外发布前仍需核对对应源码和许可，见[播放器组件记录](scripts/mpv-runtime-notice.md)。

需要传入目录或首次构建发行工具时，可直接执行脚本：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File 本地调试运行.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File 本地打包运行.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File 生成安装包.ps1
```

第三条仅在需要打包时手动执行，首次会准备离线发行资源；资源已有时加 `-SkipToolBuild`。三个入口均支持 `-CheckOnly` 查看环境和执行计划，不启动应用或构建安装包。0.6.1 调试和本地 exe 默认使用 `D:\SubtitleVocabularyList\Data`；安装版使用程序所在目录下的 Data，安装到 `D:\SubtitleVocabularyList` 时三者共用同一份资料，切换前完全退出。缓存位于 Data/cache，旧资料迁移与实际范围见[目录说明](docs/development/data-directory.md)。隔离测试仍可用 `-DataDirectory` 明确指定词库。

媒体原型另需 FFmpeg、ffprobe 与英语 Tesseract。`scripts/setup-tools.ps1` 准备私有的 Whisper 程序和模型，并校验模型摘要；它用于开发资源准备，不是最终用户安装说明。

“本地设置 → 启动与关闭行为”提供“开机启动（登录 Windows 后）”开关，默认不登记启动项。切换后立即更新当前用户的 Windows 启动项，无需再点击“保存设置”；登录启动沿用开启时的程序和资料目录，正常显示主窗口。关闭到托盘仍独立设置，完全退出不会取消已开启的下次登录启动；移动程序或资料目录后需关闭开关再开启。此项只保存在当前电脑／用户，不随词库迁移或同步，验证边界见[开机启动记录](docs/testing/autostart-results.md)。

从 0.26.4 起，自动数据库备份只作为升级前的临时恢复副本：数据库升级、迁移校验及主界面首次正常读取资料均通过后，后台清除 `Data/backups/automatic` 内程序拥有的快照和已验证的迁移临时目录，同时回收旧安装缓存、空旧安装库；失败或未完成正常启动时保留恢复副本，不再固定留下两份。手工备份、来源不明的旧文件、当前词库、完整例句、原声、学习历史和正在使用的缓存保持。手工备份请放在 `backups` 下自定文件名／目录，详细范围见[自动清理规则](docs/development/data-directory.md#4-成功启动后的自动清理)。本轮仅完成源码与合成资料验证，没有运行新版清理日常 Data 或重新打包。

0.26.6 将长期语料、整集音轨归入 `Data/corpora`，系统语音缓存放在 `Data/cache/speech`；新导入的 OCR 等中间产物放在按任务编号命名的 `Data/jobs/task-…`。旧 jobs 中仍被来源使用的文件先安全迁移，再按来源、原声资产和任务引用回收已识别的无用残留；运行任务、任务结果仍引用的文件、完整例句、已收录原声及学习历史保持。清理在首屏成功后或产生工作文件的任务结束时触发，忙时延后；详见[目录分层](docs/development/data-directory.md#5-jobs-分层与按引用回收0266)。本轮未运行新版迁移或清理日常资料。

当前按本机 Pot 的已核实配置对齐快捷键：划词 `Alt+C`、截图 `Alt+E`、输入翻译／收录 `Alt+D`。可在本地设置自定义、禁用或采用 Pot 快捷键后保存；切换前需退出占用相同快捷键的 Pot。旧工厂快捷键升级，自定义值保持；输入入口复用确认窗口，可查询后不收藏。替代范围与当前缺口见[Windows 增量记录](docs/testing/windows-capture-results.md)。声音选项列出已安装的 Windows 英语声音。当前开发版本默认关闭主窗口时完全退出；可在本地设置选择“常驻托盘，保留取词快捷键”并保存，托盘菜单仍可完全退出。初始窗口按当前屏幕可用空间缩小，内容与侧栏分别滚动。启动加载、实际显示与退出证据见[桌面增量验证](docs/testing/desktop-import-results.md#8-窗口启动与关闭行为修复)。历史安装包仍对应其原版本行为。
