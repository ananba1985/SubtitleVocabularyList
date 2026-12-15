# SubtitleVocabularyList 播放列表与偏好增量验证

| 项目 | 内容 |
| --- | --- |
| 文档编号 | DOC-TEST-PLAYBACK-001 |
| 文档版本 | 0.32 |
| 更新日期 | 2026-12-12 |
| 状态 | 0.29.14 已验证原生窗口计时与指针恢复，安装版全屏实片体验待评审。各版本的实测范围及待确认项见对应章节 |
| 依据 | FR-25 至 FR-29、FR-32 至 FR-37、M-28 至 M-33、TC-59、TC-68 至 TC-74 |

## 1 实现与实际检查

播放操作继续交给已有 libmpv。新增折叠列表、多选与目录、自然排序、切集和队列编辑、默认开启且可关闭的自动连播；工具条提供当前倍速选择。保存队列、当前项、速度／音量／静音／连播及逐文件位置／音轨／主第二字幕／字幕延迟。0.16.5 起主动打开或继续后直接播放，仅返回页面仍保持暂停，具体见第 10 节。换集进入新的学习会话，旧 OCR、查询和未到期收录计时失效。

| 检查 | 执行及结果 |
| --- | --- |
| 隔离资料正常保存 | `cargo run --quiet --locked --manifest-path src-tauri/Cargo.toml --no-default-features --example playback_acceptance -- output/playback-acceptance-0140 output/subtitle-import-acceptance/bilingual.mkv`：通过。Episode2 排在 Episode10 前；两个文件各自的位置、音轨、字幕延迟，1.25×／音量 32／静音／连播和当前项在重开资料库后保持 |
| 真实 libmpv 正常播放控制 | `python scripts/verify-playback-normal.py .tools/runtime/mpv/libmpv-2.dll output/playback-acceptance-0140`：通过。两个文件真实加载，经过 on_load 钩子，列表换序、上一集、移除正常；第一集 seek 至片尾后自然 EOF 自动加载第二集，倍速仍为 1.25×。使用 vo=null／ao=null／audio=no，无窗口、无声音 |
| 前端／IPC | `pnpm build` 通过，包括版本一致性、Rust IPC 签名及嵌套 DTO 检查、TypeScript 和 Vite 构建；有既有大 chunk 提示 |

隔离目录在仓库根目录的 `output/playback-acceptance-0140/`，`persistence.json`、`mpv.json`、`Data/` 和两份静音视频保留，不提交个人数据或视频到 Git。复跑核心样本须选新的命名目录，脚本不重置既有目录。

## 2 边界与后续使用

此次未启动桌面调试／安装客户端，未执行 Computer Use，也未生成安装包。真实原生引擎命令和存储结果不等同于已经人工点击过新增列表、全屏倍速提示或验证实际声音；本次没有这些新窗口实测证据。已有实际证据保持，后续使用反馈按 bug 修复，不等待人工确认或真实字幕服务配置。自动片头／片尾跳过不在本次范围。

## 3 0.15.0 常用播放控制

鼠标补通滚轮、水平滚轮、中键与侧键；右键／菜单键进入同一 Windows 菜单，工具条只增加“播放设置”。菜单集中提供音轨、主第二字幕及显示／样式、指定时间、逐句与章节、单集／列表／A–B 循环。继续调用 mpv 命令及内置 console，不新增播放器、外部脚本或运行时。

| 最小检查 | 实际结果 |
| --- | --- |
| `cargo test --quiet --locked --manifest-path src-tauri/Cargo.toml --lib --features ipc-types player::menu::tests::normal_native_menu -- --exact` | 1 项通过，114 项过滤；实际创建及释放 Windows 菜单并核对第二字幕／章节／列表循环／时间输入映射，不执行弹出和点击。编译时原有 Store 测试夹具漏初始化 subtitle_guard，补齐该测试字段后正常；运行时存储逻辑未因此改变 |
| `cargo run --quiet --locked --manifest-path src-tauri/Cargo.toml --no-default-features --example playback_acceptance -- output/player-controls-acceptance-0150 output/player-controls-fixture-0150/chapters.mkv` | 保存及重开通过；新增 1.25 字号比例、位置 90、file 循环等偏好随既有播放状态保持，时间格式 00:01:30.5 解析为 90.5 秒 |
| `python scripts/verify-playback-normal.py .tools/runtime/mpv/libmpv-2.dll output/player-controls-acceptance-0150 --controls` | 真实库滚轮音量、侧键下一集、aid／sid／secondary-sid、显示／样式／延迟、第二章节跳转、单集／列表循环属性及一次 A–B 回绕通过。mpv 内置时间输入框通过原生按键收到 00:00:02，CLIENT_MESSAGE submit 回传正确，随后原生绝对定位正常；vo=null／ao=null／audio=no，无窗口、无声音 |
| `pnpm build` | 版本、IPC 嵌套类型、TypeScript 与 Vite 通过；保留既有大 chunk 提示 |

最初无窗口样本未像产品一样显式启用 input-default-bindings，滚轮断言等待超时；补齐相同选项后同一正常样本通过，产品启动选项原本已开启，无需改默认绑定。fixture 从既有 8 秒静音双语样本复制流并加入两章，不生成噪音；原视频、测试 Data 和 JSON 输出均保留在命名的 output 目录，未读取日常资料库，不提交媒体／个人资料。

当前结果证明菜单构建、引擎正常控制及存储，不声称已实际点击 Windows 弹出菜单、全屏输入或文件选择；新窗口排版、逐句缓存可定位范围和学习计时的完整宿主操作未人工验收，后续按用户反馈修复，不作为开发阻塞。此次没有额外回归矩阵、故障注入、压力或安装检查。

## 4 0.16.0 拖放与文件打开

对应 FR-37、M-33、TC-73／74。本轮按用户后续授权使用 Computer Use，运行隔离开发客户端，未停止或操作安装版的个人资料。开发 identifier 为 com.subtitlevocabularylist.fileentry0160，Data 位于 `output/file-open-acceptance-0160/Data`，静音偏好在启动前已保存。置顶只用于隔离窗口的拖放检查布局，不改变产品配置。

| 最小正常检查 | 实际结果 |
| --- | --- |
| 核心文件分类及参数 | `cargo run --quiet --locked --manifest-path src-tauri/Cargo.toml --no-default-features --example file_open_acceptance -- output/file-open-acceptance-0160 output/subtitle-import-acceptance/bilingual.mkv` 通过。--data-dir 及其值被排除，相对路径按调用 cwd 解析；目录自然排序、字幕分类和指定首视频正常。记录 files.json |
| IPC／前端 | `pnpm commands:generate`、`pnpm build` 通过；包括真实 Rust 导出、TS 与 Vite。既有 no-default dead-code／unused 提示及 Vite 大 chunk 提示仍在，无新增失败 |
| 已运行时打开 | 再次调用隔离 debug exe，传 --data-dir 和含空格的 Start sample.mkv，第二进程正常返回；Computer Use 的真实窗口显示进入“边看边学”、列表 1 项及当前 Start sample |
| 目录与字幕同批 | 再次传 Series 目录和 Chinese.srt，实际窗口显示列表 3 项及当前 Episode2。只读核对隔离 SQLite：原 Start sample 保留，Episode2 在 Episode10 前；Episode2 的字幕 ID 为 3，externalSubtitles 保存 Chinese.srt，position=0，muted=true。记录 native-open.json；没有把这些结果称为实际鼠标拖放通过 |
| 冷启动带文件 | 结束隔离客户端后，用同一 debug exe、同一隔离 --data-dir 与 Start sample.mkv 冷启动；Computer Use 显示“边看边学”、当前 Start sample、原 3 项列表及暂停提示。启动日志保存在 cold-stderr.log |
| 安装钩子 | NSIS `/PPO` 对最小引入文件正常展开安装／卸载宏，hooks-expanded.nsi 仅包含本程序 Applications／SupportedTypes／OpenWithProgids。没有编译安装器、执行安装宏或修改注册表；安装后的 Explorer 菜单展示留待明确打包安装时验收 |
| 真实拖放边界 | Computer Use 可以读取窗口，但跨窗口 drag 首先报告终点越界，调整布局后又拒绝落点进入另一应用（“not target window explorer.exe”）；没有成功投递拖放。视频／字幕进入同一队列后的真实处理已核对，WebView DragDrop 与原生 WM_DROPFILES 的实际鼠标投递仍未确认 |

本轮没有实际声音听感或原生视频画面显示通过证据：窗口捕获中的原生视频区域为空白，不能据此声称画面已验收。未扩展复测此前功能，未生成发布 exe／安装包、未改变系统默认播放器。源码补齐两种拖放入口及启动链路，后续实际使用反馈按缺陷修复，不以工具不能跨应用拖动阻塞开发。命名的隔离 Data、视频和记录保留，未提交到公共仓库。

## 5 0.16.0 实际操作复核与后台续查

本轮用户明确授权 Computer Use 检查播放暂停、进度条、全屏、右键菜单、字幕、连播及拖放。随后用户需要使用电脑，要求改为后台检查；从该指示起停止桌面输入，并结束本轮隔离 debug 客户端，没有操作正式安装客户端或 `D:\SubtitleVocabularyList\Data`。没有修改播放器产品代码，没有递增应用版本或生成安装包。

运行 `pnpm desktop:dev`，指定 `output/player-ui-acceptance-0161/Data` 和独立 identifier `com.subtitlevocabularylist.playerui0161`；目录后缀是检查编号，应用仍为 0.16.0。全局取词快捷键和自动收录在该隔离库中关闭，播放静音。使用两段 60 秒绿／蓝底合成视频，无音轨，内含英文及中文 SubRip 轨。原夹具、隔离 Data 和结果文件保留，不提交至公共仓库。

Computer Use 执行真实键盘、鼠标点击和拖动。局部窗口捕获未包含 OpenGL 视频层，补充从隔离客户端读取状态和 `GL_FRONT` 渲染缓冲；这些读数用于观察，不以调用播放／定位命令代替鼠标操作。缩放为 200%，坐标操作使用对应 screenshotId。

| 用户要求的检查 | 本轮实际结果及边界 |
| --- | --- |
| 播放／暂停 | 通过。聚焦视频后 Space 开播，再次 Space 暂停在 13.500 秒；mpv 原生 OSC 的播放、暂停按钮也实际点击成功，位置从 10.917 秒继续到 36.833 秒，状态分别为 playing=true／false |
| 进度条 | 通过。原生 OSC 点击从 13.500 秒定位到 30.083 秒；真实拖动后稳定读数为 10.417 秒，仍保持暂停。拖动刚结束的首次快照尚未刷新，依据随后稳定状态及对应画面核对，没有把旧快照当作定位失败 |
| 全屏 | 已实际进入。窗口查询 fullscreen=true，视频区域为整个 1280×800 逻辑窗口；原生渲染缓冲为 2560×1600，显示合成画面与英文。退出全屏尚未执行，不能将进入结果扩大为完整往返通过 |
| 右键菜单 | 已实际打开并选择。右击视频后出现 Windows 原生菜单，经“字幕 → 第二字幕 → zho subrip”选中轨道 2，菜单关闭，快照 secondary=true。其余菜单项未逐项扩展检查 |
| 字幕 | 选轨动作通过，宿主显示仍待复核。选中第二字幕后及再次定位后的 GL_FRONT 图均未见中文，英文正常；同一视频在无窗口 libmpv 中可返回“我明天会到。”，软件内存渲染也同时显示中英文。已排除该夹具中文字幕为空或不能解码，但后台软件渲染不能证明原生 OpenGL 宿主正常；保留该疑点，尚未认定或修复具体产品缺陷 |
| 自动连播 | 后台正常链路通过，窗口片尾连播尚未操作。真实 libmpv 自动从首项 EOF 加载第二项，on_load 钩子顺序与加载顺序一致，倍速保持 1.25×；没有将命令驱动的后台结果写成 Computer Use 通过 |
| 视频／目录／字幕拖放 | 本轮尚未投递真实跨应用拖放。已完成的隔离文件分类结果保留：目录自然排序 Episode2 在 Episode10 前，视频和字幕分别入对应批次，--data-dir 未被当作媒体。WebView DragDrop 和原生 WM_DROPFILES 共用文件队列的实现已读查；代码核对不能替代实际鼠标拖入 |

### 5.1 后台执行与证据

1. `cargo run --quiet --locked --manifest-path src-tauri/Cargo.toml --no-default-features --example playback_acceptance -- output/player-ui-acceptance-0161/background-playback "output/player-ui-acceptance-0161/UI Series/Episode1.mkv"`：通过。新隔离库中列表、逐文件进度／轨道、偏好和当前项保存后重开一致。编译仅有既有 no-default unused／dead-code 提示。
2. `python scripts/verify-playback-normal.py .tools/runtime/mpv/libmpv-2.dll output/player-ui-acceptance-0161/background-playback`：通过。vo=null／ao=null／audio=no，不创建窗口，不播放声音；自动 EOF 连播、返回上一项、移除列表项和偏好读数正常。输出 `background-playback/mpv.json`。
3. 本轮命名目录内 `diagnose-subtitles.py` 调用同一固定版本 libmpv，先在暂停中选择第二字幕，再正常定位。`secondary-sub-text` 两次均为中文；使用 render API 的软件后端将画面写入内存及 PNG，无窗口、无声音。输出 `subtitle-diagnosis.json`、`secondary-selected-paused-software.png` 和 `secondary-after-seek-software.png`。该诊断用于区分字幕解码和原生宿主显示，不改产品渲染后端。

真实桌面观察保存在 `observations.jsonl`；进度拖动的稳定记录为 `seek-drag-settled`。原生图包含 `fullscreen-osc.png`、`seek-click.png`、`seek-drag.png`、`secondary-subtitle.png`、`subtitle-after-seek.png`。当前暂停的是桌面操作验证，正式个人资料保持隔离，后续继续针对未完成正常操作核对，不重跑已通过项目或据后台结果宣布全部验收完成。

## 6 0.16.1 后台定位与调试取帧修复

2026-10-22 按用户要求在后台继续定位，未发送鼠标／键盘输入，未启动可见窗口，也没有读取或修改正式 Data。对应 FR-35／TC-71，本轮确认的是调试取帧缺陷，尚不能把前次缺字截图认定为真实屏幕不显示字幕。

### 6.1 原因及修复范围

原 capture_frame 在 SwapBuffers 之后直接读取 GL_FRONT。后台同一 OpenGL 会话中，绘制缓冲和 mpv 原生 window 截图均包含“我明天会到。”，GL_FRONT 读取却可得到空白图；该读取无法可靠代表当前合成帧。上一节缺少中文字幕的图来自这一旧诊断入口，现将该疑点改记为截图证据不足，不能据其认定字幕解码或渲染失败。

`Engine::capture` 改为调用同一活动渲染器的 `screenshot-to-file … window`，从 mpv 获取包含两路字幕及 OSD 的合成图。仅 debug 构建提供该入口，不修改选轨、播放、暂停学习或自动收录逻辑。生成的图属于渲染输出证据；实际窗口是否显示仍留待用户有空后的桌面操作核对。

### 6.2 一个原生正常流程的前后结果

新增 `src-tauri/examples/player_subtitle_acceptance.rs`，直接包含并调用产品实际使用的 `player/mpv.rs`，不复制另一套渲染实现。示例创建未设置 WS_VISIBLE 的 960×600 HWND，从不调用 ShowWindow 或焦点／输入 API，前后均断言窗口不可见；选择无音轨的既有合成视频，并在加载前关闭音轨、静音。资料与 GPU 缓存只位于新的命名输出目录，不打开业务资料库。

| 检查 | 实际结果 |
| --- | --- |
| 修复前正常流程 | 暂停在 20 秒，选中英文主轨和中文第二轨，旧 capture 不能取得含中文的图，正常流程的“字幕像素应存在”断言失败；输出保留在 `output/player-subtitle-opengl-0161/engine-before` |
| 修复后同一正常流程 | `cargo run --quiet --locked --manifest-path src-tauri/Cargo.toml --example player_subtitle_acceptance -- output/player-subtitle-opengl-0161/engine-after "output/player-ui-acceptance-0161/UI Series/Episode1.mkv"` 通过。产品 Engine／libmpv OpenGL 返回主字幕 `I will arrive tomorrow.`、第二字幕 `我明天会到。`，暂停及位置 20.000 秒保持；第二字幕区域有 1,647 个变化像素，实际 PNG 同时显示中英文 |
| 隔离及退出 | 示例全程无可见窗口、无声音和桌面输入，退出销毁引擎及原生 HWND；结果为 windowVisible=false、audioOutput=false。不启动调试客户端或安装版、不改变正式播放列表及个人词库 |

证据包括 `engine-after/result.json`、`primary.png`、`secondary.png`，后台初步定位的 Python 脚本及图保留在同一 `output/player-subtitle-opengl-0161` 命名目录，均不提交媒体或数据到公共仓库。示例要求 Windows debug 构建及明确的静音双语夹具，已有输出目录拒绝覆盖。

本轮没有观察到需要修改 mpv 双字幕渲染的后台故障。已修复调试取帧并取得可靠合成图；真实窗口呈现、退出全屏和跨应用拖放仍按用户要求等待后续操作，不声明全部桌面验收完成。

## 7 0.16.3 后台字幕、连播与文件队列检查

用户要求继续后台检查三条链路并修复问题，实际窗口留待有空时继续。本轮未操作鼠标／键盘，未启动应用可见窗口或正式安装版，未读取正式 Data。隔离结果目录编号沿用 `0162`，本轮最终应用版本为 0.16.3；同工作区查询翻译的 0.16.2 已由另一任务提交，本次保留其内容。

### 7.1 定位与修复

| 问题 | 原因与处理 |
| --- | --- |
| 刚选好的字幕及延迟在切集后回退 | 真实 Actor 正常流程复现：选择主字幕 1 并设延迟 0.25 秒，切到下一集后保存值却回到旧的字幕 3。即时保存只更新 SQLite，内存 progress 仍是旧快照；旧文件卸载后 END_FILE／START_FILE 用该缓存覆盖新记录。save_progress 现在同时更新最近缓存和持久化值 |
| 播放中加载字幕后程序误标已暂停 | 实际引擎 pause=false，但 invalidate 清理学习上下文后留下 paused 状态，refresh_paused 对继续播放没有处理。复现断言为实际播放中、程序状态 paused；修复后按引擎状态回到 playing，字幕操作不改变原播放意图 |
| 加载视频期间连续字幕请求被拒绝或覆盖 | 原目标判断只看界面 path；START_FILE 尚未处理时会把已有加载目标当作无视频，且 pending_subtitles 后批直接覆盖前批。现在从引擎路径或活动列表项绑定目标，同一目标下按接收顺序合并去重，加载完成后第一份主字幕、第二份第二字幕。不同视频仍丢弃旧绑定 |

没有改写 mpv 原生播放、选轨及 EOF 能力，没有新增按钮或实际窗口操作。

### 7.2 实际正常流程

新增 `player/native_tests.rs::normal_background_flow`，为显式运行的 ignored 检查。直接构造真实 Actor、Engine、FileInbox、Application 和独立 Store；Tauri 上下文去除全部窗口配置，不运行桌面 setup、插件或事件循环。只有未设置 WS_VISIBLE 的原生 OpenGL HWND，前后断言始终不可见；合成视频无音轨、引擎 aid=no 且静音，自动收录关闭。

同一个正常流程执行以下步骤并通过：

1. 依次将视频目录、英文 SRT、中文 SRT 作为三个 FileInbox 请求交给实际分类／消费流程，在加载完成前接收字幕。队列自然排序 Episode2、Episode10；主字幕 `We are ready.`，第二字幕 `我们准备好了。`。
2. 切到内置主字幕 1、延迟设为 0.25 秒后进入下一集，再返回。两份外置字幕、最近主轨及延迟保持；下一集不继承前集的第二字幕；切集刷新会话并清空旧上下文和倒计时。
3. 设 1.25×，定位到首集片尾后主动播放；实际 END_FILE／START_FILE／on_load／FILE_LOADED 路径自动进入第二集并继续播放，倍速不变，不建立学习暂停或自动收录计时。
4. 在第二集继续播放时提交外置中文字幕文件请求。没有切集或暂停，程序状态为 playing；主动暂停后可读到该中文字幕，外置路径及字幕轨写入第二集自己的记录，不把字幕加入视频列表。

运行命令（输出目录必须是新的命名目录）：

```powershell
$env:SVL_PLAYER_TEST_OUTPUT = 'D:/Projects/codex/SubtitleVocabularyList/output/player-background-0162-fixed-c'
$env:SVL_PLAYER_TEST_VIDEO = 'D:/Projects/codex/SubtitleVocabularyList/output/player-ui-acceptance-0161/UI Series/Episode1.mkv'
cargo test --quiet --locked --manifest-path src-tauri/Cargo.toml --lib --features ipc-types player::native_tests::normal_background_flow -- --ignored --exact --nocapture
```

最终 **1 项通过，115 项过滤**，约 6 秒；`result.json` 记录 nativeActor=true、windowVisible=false、audioOutput=false、两份逐文件进度及播放列表。第一集结束位置为 60 秒、字幕 1／4、延迟 0.25 秒；第二集独立保存新外置字幕，播放偏好为 1.25×／静音／自动连播。

原生检查进程初启因缺少应用二进制资源中的 Common Controls v6 清单而发生入口找不到；在 ipc-types 检查构建中补齐清单链接后，直接 Cargo 命令可启动，不再依赖临时手动嵌入清单。测试日志仍有测试 exe 无应用图标资源的提示，不影响结果；该补充不改正常发行构建。

已保存的修复前输出及所有命名隔离目录均保留，不提交媒体和 Data 到公共仓库。本轮证明实际播放器状态机的后台处理；没有实际投递 WM_DROPFILES 或 WebView 拖放事件，真实鼠标拖放、窗口画面及听感仍待用户方便时继续。

## 8 0.16.4 原生播放器输出修正

### 8.1 原因与范围

用户在 0.16.3 安装版报告音视频同时停顿、同一文件在 PotPlayer 流畅，并要求基础播放复用成熟完整播放器。只读取得最近播放位置并由 ffprobe 核对素材：本机 H.264、1280×720、yuv420p、24000/1001 fps；没有修改正式数据库、安装版、鼠标键盘或模型服务。

旧产品 Engine 把同步 `mpv_get_property`／命令和 `mpv_render_context_render` 放在一个线程，又由应用定时轮询、SwapBuffers、DwmFlush 调度画面。固定上游 [render.h](https://github.com/mpv-player/mpv/blob/e471496c56/include/mpv/render.h) 明确警告此用法可能发生等待超时、降低播放质量。这是已确认的集成缺陷；本轮没有运行修复前的真实窗口或音频对照，不宣称它是所有卡顿的唯一原因。

0.16.4 删除应用自己的 WGL／render API 绘制和交换链。`wid` 嵌入现有视频宿主，完整 mpv 自己使用 `gpu-next`（备选 gpu）、D3D11、自动安全硬件解码及独立原生线程；原鼠标／按键薄适配、列表、字幕、学习及收录仍由既有接口连接。不靠降低视频分辨率、帧率或画质 profile 处理卡顿。只在暂停译文准备好后执行一次原生输出／DWM 确认，不在播放期间逐帧截图；确认前的等待不计入 5 秒。

### 8.2 最小正常后台证据

复用实际产品 Engine 的 `player_subtitle_acceptance --playback`，用报告中的同一视频片段运行一次 10 秒的正常播放、暂停译文、合成图及停止；无可见窗口、`aid=no` 且静音，缓存和结果仅写 `output/player-native-0164`。不打开业务 Store，不保存观看进度或收录。示例进程设置与实际 Tauri 一致的进程级高 DPI 感知，避免只有主线程感知 DPI 时在 200% 缩放下产生半尺寸的验收截图；该验收程序修正不冒充已证明安装版存在相同 DPI 缺陷。

通过命令：

```powershell
cargo run --quiet --locked --manifest-path src-tauri/Cargo.toml --features ipc-types --example player_subtitle_acceptance -- output/player-native-0164/native-dpi "<本机报告视频绝对路径>" --playback
```

- 实际输出 `current-vo=gpu-next`、`hwdec-current=d3d11va`；视频和输出参数均保持 1280×720、D3D11／NV12，原生合成图为宿主实际 960×600 尺寸。
- 正常播放位置前进，`frame-drop-count=0`、`decoder-frame-drop-count=0`；暂停后读到含译文的原生合成图，停止成功，程序退出 0。
- 证据为命名目录中的 `result.json`、`paused.png`；首轮仅线程 DPI 感知的 `normal/` 输出保留，不提交剧集或截图到公共仓库。

这是一次隐藏、静音的正常链路检查，不是压力／长期／兼容矩阵或真实窗口性能结论。未播放声音、未与 PotPlayer 同尺寸截图对比锐度、未操作当前安装版的全屏、右键或拖放，不能据此宣称真实音画已完全验收。当前安装版仍为原 0.16.3 链路，本轮只改代码，不自动生成或安装新包。

随后用户明确要求重新打包，已用根目录脚本生成 0.16.4 安装器、独立目录、源码材料及摘要并完成必要交付核对，见[0.16.4 交付记录](../release/0.16.4-release-notes.md)。本次没有追加功能测试或运行安装器，不改变上述音画验收边界。

## 9 0.16.4 安装版实际播放后台采样

2026-10-22 用户自行安装并开始播放后，明确授权后台确认原生 D3D11、硬件解码和掉帧。采样时间为 03:47:20 至 03:47:51（America/Tijuana），没有发送鼠标／键盘输入、切换窗口、暂停／定位或重启程序。未由诊断工具修改正式资料；播放进度仍由正在运行的应用正常保存。

### 9.1 运行身份与方法

- 活动程序版本为 0.16.4，其 SHA-256 为 `5c95bd8bf9bfb3afd95bf43909e8ae2b624ce7f997682dd9b48db96cce53ba05`，与本次 NSIS 安装器内主程序逐字节一致。它与 standalone 只有 Tauri 的 `BUNDLE_TYPE_VAR_NSS`／`UNK` 三字节标记不同，没有把该正常差异误判为安装了旧代码。
- 实际加载安装目录内固定 libmpv，DLL 摘要与发行资源一致；活动进程加载 D3D11／DXGI，717 次呈现事件全部为 DXGI。结合已匹配二进制的 `gpu-api=d3d11`／原生 `wid` 配置，证据支持实际使用原生 D3D11 输出；不能仅凭同时加载 OpenGL／Vulkan 可选 DLL 判断正在使用其他后端。
- 使用 Intel 官方便携 [PresentMon 2.6.0](https://github.com/GameTechDev/PresentMon/releases/tag/v2.6.0)，只针对该活动 PID 采集 30 秒，并以 Windows GPU Engine 计数器读取该 PID 的视频引擎活动。没有安装服务、提权或向应用注入代码，采集器退出 0。非提权的跨账号／短进程查询提示保留；CSV 中正确的进程名及 PID 已实际取得。
- 当时播放为第 17 集，素材为 H.264、1280×720、24000/1001 fps（约 23.976 fps）。这次观察来自用户正在使用的安装版，不以第 8 节隐藏静音样本替代实装证据。

### 9.2 结果及解释

| 观测 | 实际结果与边界 |
| --- | --- |
| GPU 视频引擎 | 22 次读数中，应用自身的 AMD `Video Codec 0` 引擎平均 2.59%、最高 3%；3D 引擎平均 3.45%。实际视频引擎活动支持该播放正在使用硬件解码，并非只把 `hwdec=auto-safe` 写入配置；本安装版未开放 `hwdec-current` 属性读取，因此具体 D3D11VA 模式名称未直接查询 |
| 呈现速度 | 单一交换链 717 条 DXGI／Composed: Flip 事件，跨度 29.903 秒，约 23.944 次/秒，接近片源帧率 |
| 呈现丢弃 | PresentMon `Dropped=0` 共 717 条，未观察到 Windows 呈现被丢弃；该字段不能代替 mpv 的 `frame-drop-count`／`decoder-frame-drop-count`，本安装版没有可读取这些内部计数的诊断接口 |
| 短暂抖动 | 显示间隔最大 108.532 毫秒，超过两帧正常间隔的记录为 1 次。采样约第 15.8 秒处，一次 Present API 调用耗时 101.966 毫秒，随后提交间隔为 103.175 毫秒；说明该处有一次呈现调用阻塞，不能据此确定是驱动、合成器或其他调度因素，也不能把零丢弃表述为完全无卡顿 |

原始证据保留在本机 `output/player-installed-0164-20261022-034720/`：`process.json`、`gpu-engines.json`、`presents.csv`、采集日志、`summary.json`、`identity-and-gap.json` 和 `report.md`。个人视频路径和运行资料不提交公共仓库。PresentMon 字段语义参考[官方说明](https://github.com/GameTechDev/PresentMon/blob/v2.6.0/README-ConsoleApplication.md)。

本轮结论为：实际安装版走原生 D3D11 呈现，硬解有实际 GPU 活动支持，约 30 秒内未记录呈现丢弃，但存在一次约 0.1 秒的抖动。不扩大为长期不卡顿、全部 mpv 内部计数为零、声音无停顿或画质优于／等同 PotPlayer；本轮没有修改播放代码或重新打包。

## 10 0.16.5 打开剧集直接播放

用户要求点击打开剧集后直接开始播放，无需再点播放。对应 FR-25／33／37、TC-63／73／74：原 `open`、空会话追加及文件打开入口主动设置 `pause=true`；列表选集也沿用暂停状态，造成已主动选择剧集仍需第二次操作。

本次统一为选择目标后设置 `pause=false`，覆盖打开已导入剧集、列表选集、继续上次列表、空会话加入首个视频以及“打开方式”目标文件。已有当前视频时添加文件仍只追加列表；软件初始化和仅返回页面不自行开播。前端视图区重建只清理观察器，真正离开页面才发送隐藏请求，避免打开文件触发订阅重建后又把播放暂停；收录弹框仍通过可见性请求隐藏并暂停。

最小正常验证：`player::native_tests::open_autoplays` 直接调用产品实际 Actor／Engine，创建独立 Store、不可见 HWND，无 WebView 窗口、无鼠标键盘操作，关闭音轨并静音、关闭自动收录，使用已有无音轨合成视频。一次顺序流程分别执行 `open`、暂停后 `select`、关闭后空会话 `append`、文件打开请求、`restore`；每次仅提交打开动作，不补发 play，等待原生 `pause=false`、快照 playing=true 及播放位置前进。五次位置分别为 0.125／0.208／0.250／0.292／0.333 秒，结束后停止并释放。

```powershell
$env:SVL_PLAYER_TEST_OUTPUT = 'D:/Projects/codex/SubtitleVocabularyList/output/player-autoplay-0165'
$env:SVL_PLAYER_TEST_VIDEO = 'D:/Projects/codex/SubtitleVocabularyList/output/player-ui-acceptance-0161/UI Series/Episode1.mkv'
cargo test --quiet --locked --manifest-path src-tauri/Cargo.toml --lib --features ipc-types player::native_tests::open_autoplays -- --ignored --exact --nocapture
```

结果为 **1 项通过，116 项过滤**，正常流程耗时 1.64 秒；证据保留 `output/player-autoplay-0165/result.json` 及独立 Data／缓存。`pnpm build` 通过，包含版本一致性、Rust IPC 契约、TypeScript 与 Vite，保留既有大分块提示。测试程序无图标资源的既有提示保留，不影响检查。此前 `normal_background_flow` 初始加载断言随新行为改为播放，再主动暂停进入其原有字幕流程；本轮没有额外重跑该较大流程。真实窗口点击、跨应用拖放、声音听感和重新安装均未执行，不能据后台检查宣称这些路径已经人工验收；当前用户安装版仍为 0.16.4。

## 11 0.16.6 鼠标停止播放

对应用户反馈及 FR-25／34、TC-70，补齐三处鼠标入口：普通窗口播放工具区“■ 停止播放”、mpv 内置 OSC 右侧“■”、视频原生右键菜单“停止播放”。OSC 使用固定版本已有的 custom_button 配置，不复制控制条或自建渲染层；按钮发送 `script-message svl-stop`，由 Actor 的 CLIENT_MESSAGE 处理转到现有 close 动作。

停止先保存观看位置，取消旧学习上下文／OCR／查询和未完成倒计时，调用 mpv stop，立即更新 loaded=false／playing=false 并清空当前视频；同步关闭原生和宿主全屏。播放列表及个人学习数据保留，不退出单词本。

最小正常检查 `player::native_tests::mouse_stop` 复用真实 Actor／Engine 和隔离 Store；使用无音轨合成视频，禁用音轨且静音、禁用自动收录，只有不可见 HWND，无 Tauri WebView 窗口。播放后显示内置 OSC，根据其自身 margins 计算按钮命中位置，调用 mpv 的内部 mouse／keydown／keyup 输入一次左键点击，未直接调用 close，也没有移动系统鼠标或投递桌面输入。原生 CLIENT_MESSAGE 到达后，实际文件关闭、playing=false、列表保持，逐文件进度保存为 0.458 秒；学习上下文和计时为空，原生及 Actor fullscreen 均为 false。

```powershell
$env:SVL_PLAYER_TEST_OUTPUT = 'D:/Projects/codex/SubtitleVocabularyList/output/player-mouse-stop-0166'
$env:SVL_PLAYER_TEST_VIDEO = 'D:/Projects/codex/SubtitleVocabularyList/output/player-ui-acceptance-0161/UI Series/Episode1.mkv'
cargo test --quiet --locked --manifest-path src-tauri/Cargo.toml --lib --features ipc-types player::native_tests::mouse_stop -- --ignored --exact --nocapture
```

结果 **1 项通过，117 项过滤**，正常流程耗时 1.05 秒。`pnpm build` 的版本、Rust IPC 契约、TypeScript 和 Vite 检查通过，保留既有大分块提示。证据保留在 `output/player-mouse-stop-0166/result.json`、`stop-button.png` 及独立 Data／缓存；实际查看合成图确认右侧停止方块已显示，点击坐标为 947,565（960×600 输出）。测试程序无应用图标资源的既有提示保留，不影响检查。

本轮证明内置 OSC 的实际命中与消息处理正常，不把内部鼠标事件称为真人桌面操作。工具栏和菜单的入口已接到同一 close，真实窗口点击及全屏退出往返未人工执行；安装包未生成，当前安装版不因此自动更新。

随后用户明确请求用根目录脚本生成 0.16.6 安装包。脚本已退出 0，完成安装器、独立目录、源码材料和摘要生成；版本、关键资源、底库及源码对应核对通过，见[0.16.6 交付记录](../release/0.16.6-release-notes.md)。此次没有运行安装器或追加功能测试，上述真实窗口与声音边界保留。

## 12 0.16.7 全屏焦点与播放器设置入口

用户补充确认：点击软件的全屏按钮后，焦点默认没有进入播放窗口；只有先点击画面才能空格暂停。代码中 WebView 原先只在视频 DOM 自己有焦点时处理 Space，软件全屏按钮调用窗口 API 后未交接焦点，document 层只处理全屏切换键。因此故障位于宿主输入集成，不能据此说 mpv 没有空格暂停能力。

FR-25／34、TC-59／70 的修复分两层：进入全屏后聚焦视频 DOM，Actor 观察到宿主进入全屏时再在主线程将键盘焦点交给原生视频；全屏 WebView 在捕获阶段对软件窗口非编辑区域的 Space 保底调用既有 toggle，阻止旧按钮默认动作及重复冒泡，长按不重复切换，输入／组合键仍保留自身行为。设置沿用已有播放菜单：窗口按钮改为“⚙ 播放器设置”，原生 OSC 左侧自定义按钮为齿轮并发送 `svl-settings`，停止仍在最右侧；Actor 收到请求后打开同一原生设置菜单，不新增一套偏好存储或播放器。

### 12.1 一次无界面浏览器正常操作

按 Playwright 技能使用 CLI 的独立 headless 会话，夹具直接导入产品实际 WatchView，仅用隔离模块替代 Tauri IPC／窗口服务；没有加载真实视频或正式 Data。固定端口为本机 1437，不运行桌面客户端。

1. 点击真实组件的“⚙ 播放器设置”，实际请求为 menu。
2. 点击软件“全屏”按钮，窗口服务夹具返回全屏状态，真实组件更新后 document.activeElement 为视频区域。
3. 点击夹具中代表软件其他区域的按钮，焦点明确不在视频。执行一次 Playwright `press Space` 后，fullscreen=true、playing=false、toggle 请求恰好 1 次；再按一次后 playing=true，总请求恰好 2 次，未重新激活全屏按钮。

正常操作通过。证据位于 `output/playwright/player-focus-0167/` 的夹具、`fullscreen-focus.txt`、`software-focus-space.txt` 和 `resumed.txt`；CLI 快照保留在 `.playwright-cli/`。仅有夹具 favicon 404，不是产品请求失败。会话和 Vite 服务已结束，未移动系统鼠标或向用户桌面发送按键。该结果证明真实 React 输入与焦点分配，不能代替 Windows 原生 HWND 的真实焦点往返或实际视频声音。

### 12.2 一次原生齿轮命中正常流程

`player::native_tests::native_settings_button` 复用真实 Actor／Engine 及隔离 Store，使用无音轨合成视频、不可见 HWND，关闭音轨且静音、禁用自动收录。向 mpv 内部投递一次齿轮坐标的鼠标点击，实际收到 `svl-settings` CLIENT_MESSAGE；测试直接读取消息，不执行桌面菜单弹出。

```powershell
$env:SVL_PLAYER_TEST_OUTPUT = 'D:/Projects/codex/SubtitleVocabularyList/output/player-settings-0167'
$env:SVL_PLAYER_TEST_VIDEO = 'D:/Projects/codex/SubtitleVocabularyList/output/player-ui-acceptance-0161/UI Series/Episode1.mkv'
cargo test --quiet --locked --manifest-path src-tauri/Cargo.toml --lib --features ipc-types player::native_tests::native_settings_button -- --ignored --exact --nocapture
```

结果 **1 项通过，118 项过滤**，正常流程 0.90 秒；`result.json` 记录坐标 924,565、窗口不可见、无声音、未弹出桌面菜单。命名目录内的早期合成截图没有包含控制条，不把该图作为齿轮实际呈现的证明；按钮原生命中消息与外观／真实菜单验收分别记录。既有测试程序图标提示保留。`pnpm build` 的版本、Rust IPC、TypeScript 和 Vite 检查通过，保留既有大分块提示。

本次未运行正式安装版、未执行新的真实桌面／声音测试，也未生成 0.16.7 安装器；已有 0.16.6 包不因源码修复自动更新。

## 13 0.16.8 当前剧集信息与自动后台导入

对应 FR-25／26／37、TC-59／63／74。截图中的已导入剧集选择器原先只在 sources_list 第一次返回时选第一项，换片后未同步；修复为跟随实际路径、会话及来源，未导入的视频显示自己的标题。用户另行选择待打开项时，普通播放进度更新不覆盖选择。按用户明确确认，新视频实际加载后自动复用现有后台导入，准备字幕、原声和剧集候选；完成仅更新对应文件的学习资料与来源，不调用播放器重新加载。个人词库仍按需收录。

同一正常流程另外定位到已有路径差异：corpus.video_inputs 使用 Windows 原生 canonicalize，既有 path_hint 可能带 `\\?\`；播放路径使用 dunce 简化形式，原先字符串等值查询会遗漏资料。来源查找现在共用简化／原生两种路径，新导入保存简化路径；watch_media 同时有实际路径和来源提示时，用实际文件核对摘要。

### 13.1 真实后台导入与收录正常流程

`episode_import_follows_playback` 使用真实 Store、TaskManager、Application 导入器和 mpv Actor／Engine，隔离 Data。合成 320×180、24 fps、60 秒绿底视频带静音音轨，播放器关闭音轨且静音；不可见 HWND、无 WebView，无系统鼠标键盘输入。

1. 为 Episode1／Episode2 分别准备内容不同的英文与中文字幕。先完整导入 Episode1，并保留带扩展前缀的既有路径形式，再打开该集正常播放。
2. 通过资源打开链路切到尚未导入的 Episode2；立即载入新会话并播放。自动导入完成后，当前 path／session 不变、playing=true，标题和列表 sourceId 指向 Episode2。
3. 隔离 tasks 表实际有且只有 2 个 import：预先准备第一集和自动准备第二集；没有为已有完整的第一集追加任务。这里读取完整任务表，不把任务页默认最近一条的返回当作完整历史。
4. 暂停后实际上下文为 `Please wait for me.`／`请等我。`，sourceId 等于第二集且不同于第一集。调用既有 watch_collect 成功保存整句；新条目、例句来源保持第二集。

```powershell
$env:SVL_PLAYER_TEST_OUTPUT = 'D:/Projects/codex/SubtitleVocabularyList/output/player-episode-import-0168-run3'
$env:SVL_PLAYER_TEST_VIDEO = 'D:/Projects/codex/SubtitleVocabularyList/output/player-episode-fixture-0168/silent.mkv'
cargo test --quiet --locked --manifest-path src-tauri/Cargo.toml --lib --features ipc-types player::native_tests::episode_import_follows_playback -- --ignored --exact --nocapture
```

最终 **1 项通过，119 项过滤，4.02 秒**。命名输出目录保留独立 Data、双语字幕和 result.json；原两次定位输出也保留，不冒充通过证据。测试程序缺少默认图标资源的既有提示不影响流程。没有访问正式 Data 或调用真实 Qwen／在线字幕服务。

### 13.2 实际 WatchView 的无界面浏览器流程

Playwright CLI 独立 headless 会话使用真实 WatchView 和样式，仅替代 Tauri IPC／窗口服务。初始选择 A，模拟播放器切换到已导入的 B 后选择器正确显示 B；手动选择待打开 A，再发同视频更新，待选 A 保持。模拟打开未导入的 C 后显示 C 的名称及简短后台状态；导入完成通知刷新来源，选择器转为 C 的真实 sourceId，状态提示消失，playing 仍为 true。

正常流程通过，证据位于 `output/playwright/player-episode-0168/` 的 imported-switch.txt、pending-choice.txt、new-video.txt、completed-import.txt 及夹具，快照保留于 `.playwright-cli/`。初次立即断言早于 React effect 提交，改为在下一条 CLI 操作读取，不把该时序误判为产品失败；页面只有夹具 favicon 404。会话及本机 1437 服务已停止。

最终 `pnpm build` 通过统一版本、Rust IPC／嵌套 DTO、TypeScript 与 Vite 检查，保留既有大分块提示。当前源码版本为 0.16.8；未生成安装包、未重启或更新正式安装版。真实窗口、真实剧集下导入与播放并行的资源表现、在线字幕服务和听感没有追加验证。

## 14 0.16.9 同目录剧集确认导入

对应 FR-25／37、TC-59／74。当前视频加载后，CMD-87 只读扫描同目录并按文件名中的剧名／季集号识别；窗口展示同剧文件总数、待导入数量与可展开文件名。当前视频和已有完整资料不在批量列表，用户确认后才调用原 import_start；拒绝后同页面同目录同剧不反复提示。全屏暂不展示确认区，退出后可选择。

最小核心检查 `related_videos::tests::discovers_sibling_episodes_without_importing` 在临时隔离 Store 中创建 3 个 S01E01／02／10 命名的视频文件（只有合成字节，不作解码），实际发现同剧总数 3，返回另外两集且 2 排在 10 前；sources 和 tasks 均保持为空。结果 **1 项通过，120 项过滤，0.08 秒**。

```powershell
cargo test --quiet --locked --manifest-path src-tauri/Cargo.toml --lib --features ipc-types related_videos::tests::discovers_sibling_episodes_without_importing -- --exact --nocapture
```

Playwright CLI 使用独立 headless 会话，直接加载实际 WatchView／RelatedEpisodes／样式，仅替代 Tauri 服务。正常流程如下：

1. 展开待导入文件，显示第 2／10 集；导入请求数为 0，playing=true。
2. 点击“仅导入当前集”，再模拟打开同目录同剧下一集；不再提示、批量请求仍为 0，继续播放。
3. 打开另一剧集触发新提示，点击“导入其余 2 集”；实际请求恰好一次，paths 只有该剧第 2／10 集，不含当前第 1 集。确认区域关闭，当前路径仍为第 1 集，playing=true。

UI 流程通过，记录位于 `output/playwright/player-related-0169/` 的 discovery-preview.txt、current-only.txt、confirmed-import.txt 和隔离夹具；CLI 快照位于 `.playwright-cli/`。页面仅有夹具 favicon 404。浏览器会话与本机 1437 服务均已结束，未操作系统鼠标键盘。

`pnpm build` 通过统一版本、Rust IPC／生成 DTO、TypeScript 与 Vite，保留既有大分块提示。此次只验证新增扫描与确认链路，不把服务夹具中的任务回执称为真实视频多文件解析完成；未重跑既有 FFmpeg 批量导入、真实播放器窗口或在线字幕服务。源码版本 0.16.9，未生成或安装发行包，正式 Data 未改动。

随后用户明确请求用根目录脚本生成 0.16.9 安装包，脚本已退出 0，安装器、独立目录、源码材料及摘要均已生成，版本／关键资源／底库／源码身份核对通过，见[0.16.9 交付记录](../release/0.16.9-release-notes.md)。未运行安装器或追加实际播放测试，上述功能验收边界保留。

## 15 0.16.10 默认英文字幕及手动选择恢复

对应 FR-25／33／35、TC-71。代码原先未指定 slang，依赖 mpv 的容器／系统默认选择；每次进度又无条件记录 subtitleId=0，把自动未选状态在下一次加载中恢复为关闭。修复为初始化明确英文优先，并在无逐文件手动意图时选择英文；WatchProgress 区分自动和手动状态，原生 OSC／快捷键与应用选轨均保留明确意图。旧记录正轨号保留，未标记的 0 按未设置处理。全局字幕显示偏好按原规则执行。

最小正常检查 `english_default_and_manual_resume` 复用真实 Actor／Engine 和隔离 Store。合成视频有 320×180、24 fps、60 秒画面、静音音轨、中文默认轨与英文非默认轨。只有不可见 HWND，无 WebView，播放器静音且关闭音轨，禁用自动收录，未操作系统鼠标键盘或正式 Data。

1. 预置无手动意图的旧 subtitleId=0 进度，并提供指向中文轨的导入元数据提示。打开后实际选择英文轨 ID=2、sub-visibility=true，解码文字为 `We will arrive tomorrow.`；新进度 subtitleSelectionManual=false。
2. 通过与 mpv 原生 OSC／快捷键相同的 sid 属性切到中文 ID=1；控制器识别为明确选择，关闭重开后仍为中文，手动标记 true。
3. 通过已有 subtitle 控制明确关闭，保存 subtitleId=0／manual=true；再次打开仍关闭，没有被英文默认覆盖。

```powershell
$env:SVL_PLAYER_TEST_OUTPUT = 'D:/Projects/codex/SubtitleVocabularyList/output/player-english-default-01610-final'
$env:SVL_PLAYER_TEST_VIDEO = 'D:/Projects/codex/SubtitleVocabularyList/output/player-english-fixture-01610/bilingual.mkv'
cargo test --quiet --locked --manifest-path src-tauri/Cargo.toml --lib --features ipc-types player::native_tests::english_default_and_manual_resume -- --ignored --exact --nocapture
```

最终 **1 项通过，121 项过滤，1.40 秒**，证据为上述命名目录的 result.json 和隔离 Data；首轮相同流程的 1.52 秒记录亦保留。固定 mpv 源归档的字幕语言选项已核对。既有测试程序图标资源提示不影响检查。

本轮 `pnpm build` 的版本、Rust IPC／新增进度字段、TypeScript 与 Vite 检查通过，保留既有大分块提示。新版本源码为 0.16.10，尚未生成安装包；已交付的 0.16.9 包不会随源码变化更新。未执行真实桌面点击、视觉或声音验收，不把原生解码属性检查当作真人窗口操作。

## 16 0.26.1 观看剧集分级选择

对应 FR-08／FR-25、TC-59。WatchView 复用预习页的 SourcePicker／sourceGroups，替换包含全部视频的平铺下拉框，提供剧名、季、集／资料版本三级选择和关键词／SxxExx 搜索。未打开视频时不擅自选中第一份资料；选择或搜索只改变待打开项，点击打开后才发送对应 sourceId，实际换片后收起面板。播放时可再次展开，普通进度通知保留待打开项。观看页隐藏候选词数量，预习页继续使用原默认行为。

最小本地验证：`pnpm exec tsc --noEmit` 和 `pnpm exec vite build` 通过，构建保留既有大分块提示；未调用 Rust 编译或打包。Playwright 独立无界面浏览器加载真实 WatchView，Tauri IPC 使用内存替身，96 份合成资料分属两部剧、各两季每季 24 集。正常操作选择 Modern Family 第 2 季第 6 集并打开，核对只展示该季 24 项、sourceId 正确和面板收起；再展开搜索 `Friends S01E10`，模拟正常进度通知后待打开项保持，点击打开只提交目标集并再次收起，全部断言通过。

本地证据位于 `output/playwright/watch-source-fixture.html`、`watch-source-result.txt`、`watch-source-groups.png` 和 `watch-source-collapsed.png`。截图已查看，选集面板为一行搜索与三列筛选。浏览器不连接正式资料库，也未播放真实视频；此结果验证前端选集与请求绑定，不代替 mpv 原生播放、真实窗口或安装包验收。本轮未扩大源文件识别、故障、兼容矩阵或其他播放器回归。

### 观看页面布局正常验证（0.26.10）

对应 FR-25／FR-34。使用真实 WatchView 和样式、模拟 Tauri IPC 的隔离浏览器夹具，1536×960 视口下默认画面高度为 740.78px，选集与更多控制收起，播放列表位于画面之后。正常操作展开选集、选择并打开合成剧集后选集自动收起，更多控制可展开访问倍速；截图已查看。夹具没有侧栏，不连接日常资料，也未加载真实视频或验证 Windows 原生播放器窗口。

前端构建包含版本与命令校验、TypeScript 检查和 Vite 构建。未构建安装包或进行真实音画、全屏和安装验收。

## 17 0.27.4 浮动控制条音量滑条

对应 FR-34 和 TC-70。0.27.2 的喇叭沿用 mpv 左键切换静音的行为，播放器会恢复先前保存的音量。0.27.4 从喇叭打开 Windows 原生滑条并显示实际音量。

以 `pnpm desktop:dev` 运行隔离资料库，使用带低电平合成音轨的本地视频，原生输出为 `mpv/native-D3D11`。将播放器设为 11% 后打开视频。向隔离测试窗口发送喇叭点击和滑条拖动输入，从原生控件直接读取百分比，并读取该进程的 Windows Core Audio 会话峰值。

| 场景 | 实际结果 |
| --- | --- |
| 普通窗口 | 点击喇叭出现滑条，显示 11%。按住滑块拖至 79% 时，输出峰值由 0 升至 0.01685。松开后用方向键微调至 75%，按 Esc 关闭滑条，视频继续播放。 |
| 全屏 | 点击喇叭再次看到 75%。按住滑块拖至 102% 时，输出峰值由 0.01440 升至 0.03622。微调至 100% 并按 Esc 后，含音轨的同一视频还在全屏播放。 |
| 偏好保存 | 停止视频后，只读查询隔离库中的 `watch:playback`，音量为 100%，静音为关闭。 |

开发版编译、版本一致性检查和 Git 差异检查通过。测试范围是 Windows 开发版界面、实际音频输出读数及隔离库保存。

## 18 0.27.5 旧版已导入剧集复用

对应 FR-25、FR-37 与 TC-59／74。只读核对安装版资料，确认旧版导入的语料和原声音轨仍存在。旧检查额外要求有独立字幕清单，因此把缺少这项清单的旧来源列为待导入。

`related_videos::tests::reuses_legacy_episode_imports` 在隔离资料库中保存两集完整语料与原声音轨，沿用旧版无独立字幕清单的格式。扫描同目录时仅返回第三个尚未导入的文件。三集齐全后返回 `null`，对应界面不显示批量导入提示。逐集用现有观看入口读取原来源、完整例句和音轨信息，当前视频启动后台导入所用的同一完成检查均通过。定向正常测试一项通过，资料来自合成夹具。

## 19 0.28.0 桌面播放体验

2026-12-11，Windows，使用 pnpm desktop:dev、隔离资料目录和带时间码的 120 秒合成样片 WorkbenchVideo.mkv。对照 0.27.6 与 0.28.0，普通窗口截图约 962 × 636，全屏 1280 × 800。执行 TC-59／70／72 的观看子流程。

| 场景 | 审查发现 | 实际结果 |
| --- | --- | --- |
| 打开和继续 | 空画面没有直接操作，常用控制依赖鼠标位置 | 空画面有文件和目录入口。点击继续上次列表后恢复位置并播放，显示剧集名、时间和控制条。停止后仍能继续上次列表 |
| 进度和声音 | 窗口内无常驻时间轴 | 拖动松手后控制条显示 01:17，画面时间码 00:01:17.083。点击喇叭打开原生音量浮窗 |
| 暂停和重播 | 原来单击未暂停，按空格暂停后画面高度约 257 像素 | 单击可暂停。相同窗口暂停画面约 359 像素高，可同时看到双语和收录操作。样片唯一字幕从零开始，在 00:00:30.458 点击重播本句后截图时间码 00:00:00.750，已在播放 |
| 全屏 | 暂停时中英文重叠，初次修正后浮动控制条仍遮挡英文 | 双击进入全屏保留暂停位置，Esc 返回。调整默认字幕边距后，控制条浮现时中文、英文、控制条三者分开 |

本地截图归入 output/player-ux-20261211，未提交媒体或运行数据。代码审查确认开播路径不等待全片摘要校验。本次没有测量大文件首帧耗时、丢帧或音画同步，没有比较真实影视片源的画质、特殊字幕排版和音效，也未做安装验收。

## 20 0.29.1 音量浮层（FR-34、TC-70）

在 Windows 使用 `pnpm desktop:dev` 和隔离标识、独立资料目录播放合成样片 WorkbenchVideo.mkv。普通窗口点击喇叭，深色单行圆角浮层位于按钮上方，右沿对齐。滑条使用细轨道和白色圆点，右侧为百分比。将滑块从 100% 拖至 89%，浮层和常驻控制栏均显示 89%，视频继续播放。截图位于本机 `output/player-ux-20261211/volume-0291.jpg`。

本次仅验证普通窗口外观和一次拖动。未另测全屏、键盘、实际输出电平或安装版。

## 21 0.29.4 自动播放列表与手动顺序（FR-32、TC-68）

Windows 下使用真实 libmpv、独立数据目录和静音合成样片执行 `player::native_tests::series_queue_and_manual_order`，通过 1 项。

- 打开第 10 集，列表依次为第 9、10、11 集，当前定位在第二项。「下一集」进入第 11 集。
- 将第 9 集移到末尾，确认已存为手动清单。「下一集」从第 11 集进入第 9 集。
- 末项再次执行「下一集」，未返回错误，播放路径和会话保持不变。

本次未启动可见窗口，未核验提示的实际显示效果或真实剧集文件。

## 22 0.29.6 暂停时设置自动收录（FR-29、TC-64）

- 在 Windows 隔离库、隐藏窗口和真实 libmpv 环境下执行 `player::native_tests::pause_collection_preferences`。播放器读取 12 秒设置，测试中直接启动计时器，关闭后倒计时取消。重新读取本机设置，开关关闭且保留 12 秒。
- 在 Edge 中使用 Playwright 操作真实 WatchView，播放状态与保存回调用本地样例提供。将 5 秒改为 12 秒并回车，观察到先取消本次收录再提交秒数。关闭开关后，输入框禁用且保留 12 秒，仍可见「手动收录整句」。
- 浏览器样例缺少 Tauri 事件解绑接口，出现监听器清理提示。未验证已安装客户端或实际等待到期后写入词库。

## 23 0.29.7 暂停译文字体（FR-27、TC-60）

使用项目自带 libmpv、隐藏窗口和静音合成视频，按 `Engine::translation` 中的 ASS 样式渲染包含「张、级、专、给」的中文整句。原样式的日志显示先选用 Yu Gothic UI Semibold，遇到「张」再切换至 Microsoft JhengHei UI Regular。指定 Microsoft YaHei 和字重 700 后，日志显示选中 `MicrosoftYaHei-Bold`，样例整句未触发缺字回退。只验证了本机的渲染选字，未启动安装版。

## 24 0.29.8 画面内暂停操作（FR-25 至 FR-29、TC-59／60／64）

使用独立应用标识与资料目录运行 Windows 开发版。静音合成样片内含中英两路字幕，第一句结束于第 8 秒，暂停在约第 9 秒。

- 窗口模式下，播放和暂停时画面均约为 747 × 494 逻辑像素。画面下方没有重复学习面板。菜单标记「上一句」，原生合成帧同时显示中文和两行英文。按 200% 缩放核对原生窗口区域，设置按钮位置归 WebView，视频中央归播放器。
- 全屏时画面为 1280 × 800 逻辑像素，菜单位于右上方。原生合成帧中的补充英文使用 Segoe UI，that’s 和 don’t 的弯引号间距正常。通过开发实例的 WebView 操作「查词」显示七个可选英文词，点「重播」后保持全屏并恢复播放，菜单收起。
- 本次在隔离库关闭自动收录，检查字幕显示和菜单操作。原生视频帧与 WebView 分开核对，未验证物理鼠标点击、真实模型查词、入库、安装版或真实剧集。

## 25 0.29.9 保留视频英文，只叠加中文（FR-27、TC-60）

使用 FFmpeg 将合成字幕 `We will arrive tomorrow.` 直接绘入静音视频，视频不带文本字幕轨。在独立资料目录中预存译文，使用隐藏窗口和项目自带 libmpv 运行 `player::native_tests::paused_translation_over_burned_in_english`，通过 1 项。暂停后确认英文原句，核对原句仍保留在学习上下文中。

查看本机合成帧 `output/player-pause-0299/paused.png`，英文原句只出现一次，上方显示「我们明天会到。」。中文字号、边界定位和间距计算沿用 0.29.7。第 24 节中额外补绘英文的行为已取消。此次未进行安装版或真实剧集验收。

## 26 0.29.10 放大暂停中文译文（FR-27、TC-60）

本机使用静音合成片，将 `Cash would be better.` 绘入视频画面，临时用该句和「用现金会更好。」作为 `player::native_tests::paused_translation_over_burned_in_english` 的输入。使用独立资料目录和隐藏窗口运行，通过 1 项。

960 × 600 视口下，该样片按高度算出的基准字号为 27.6，放大后为 34.5。查看本机原生合成帧 `output/player-pause-02910/paused.png`，中文位于英文上方，两行分开，英文只出现一次。未进行安装版或真实剧集验收。

## 27 0.29.11 画面选中时按回车切换全屏（FR-25、TC-59）

本机 Windows 开发版使用独立资料目录和静音合成片。暂停后，向已聚焦的 WebView 视频画面发送 Enter 键盘事件，进入全屏。再向同一开发进程的原生视频子窗口发送回车按下和释放消息，返回普通窗口。切换前、全屏中和退出后的播放会话相同，均暂停在 0.625 秒，播放器没有报错。未进行安装版实片验收。

## 28 0.29.12 暂停字幕缩放与分区（FR-27、TC-60）

在本机独立资料目录使用隐藏的原生播放窗口及 1280 × 720 静音合成片，内封 ASS 英文字幕。临时验证用例 `player::native_tests::pause_positioned_captions` 通过。先暂停在右侧有两行英文的画面，保持同一帧调整窗口大小，再定位到左侧一行和右侧两行英文同时出现的对白。

本机合成帧保存在 `output/player-pause-02912/`。按亮色字形像素范围测量，不含描边。

| 合成帧 | 视频视口 | 观察结果 |
| --- | --- | --- |
| `window.png` | 1492 × 986 | 右侧两行英文上方一行中文，中文高约 43 像素，首行英文高约 46 像素 |
| `fullscreen.png` | 2560 × 1600 | 中文高约 75 像素，首行英文高约 80 像素，中英字高比均约 0.94 |
| `speakers.png` | 2560 × 1600 | 左右两段中文分别位于各自原字幕上方，右侧两行英文共用一段译文 |

本次验证覆盖原生播放器在两种视口尺寸下的合成输出。未操作安装版窗口或用户的真实剧集。

## 29 0.29.14 全屏播放时隐藏鼠标指针（FR-25、TC-59）

Windows 开发环境使用独立数据目录、libmpv 和静音合成片。临时可见测试窗口未取得前台焦点，无法用于判定实际前台显隐。改用隔离的原生窗口，模拟全屏前台、鼠标命中及位置变化。窗口线程使用实际 Windows 计时器与指针 API，在 1818 毫秒后读到空指针，收到鼠标移动消息后读到箭头指针。临时用例和素材已移除。

本次未验证安装版实片、真实前台窗口命中及物理鼠标移动。

## 30 修订记录

| 版本 | 日期 | 内容 |
| --- | --- | --- |
| 0.4 | 2026-10-21 | 补充真实鼠标／按键播放、进度、全屏和菜单证据，记录用户暂停桌面操作后的后台连播／字幕检查及待复核边界 |
| 0.5 | 2026-10-22 | 定位并修复调试前台缓冲取帧误判，补充产品实际 Engine 的不可见窗口原生双字幕合成图及待人工边界 |
| 0.6 | 2026-10-22 | 修复最近字幕快照覆盖、播放状态及连续文件请求，记录真实 Actor 后台正常流程与窗口待确认边界 |
| 0.7 | 2026-10-22 | 删除应用自建绘制，登记完整 mpv 原生 D3D11／硬件解码的正常后台播放、暂停译文和停止证据；保留真实音画与清晰度边界 |
| 0.8 | 2026-10-22 | 关联用户明确请求的 0.16.4 打包及交付摘要核对，未新增安装或实际音画证据 |
| 0.9 | 2026-10-22 | 记录用户已安装版本的实际后台 DXGI／GPU 视频引擎与呈现采样，区分零呈现丢弃、一次短暂阻塞和不可读的 mpv 内部计数 |
| 0.10 | 2026-10-22 | 记录 0.16.5 主动打开后直接播放及避免视图区重建暂停的修复，登记五个入口的单次静音后台正常结果 |
| 0.11 | 2026-10-22 | 补齐工具栏、原生 OSC 和右键菜单鼠标停止，记录单次内部鼠标命中、停止及进度／列表保持的后台正常证据 |
| 0.12 | 2026-10-22 | 关联根目录脚本实际生成的 0.16.6 验证包及必要交付核对，不扩大实际窗口验收范围 |
| 0.13 | 2026-10-22 | 记录软件按钮全屏后的焦点修复、真实 WatchView 的 headless Space 正常操作及原生齿轮菜单请求，保留真实桌面边界 |
| 0.14 | 2026-10-22 | 记录当前剧集同步、Windows 路径身份及自动后台导入后同源收录的真实正常结果，保留实际窗口／服务与安装边界 |
| 0.15 | 2026-10-22 | 记录同目录剧集只读发现、文件预览、拒绝及确认后的多路径请求正常检查，保留真实导入与窗口边界 |
| 0.16 | 2026-10-22 | 关联根目录脚本生成的 0.16.9 安装包及必要产物核对，不扩大功能实测范围 |
| 0.17 | 2026-10-22 | 记录默认英文、旧自动未选恢复及逐文件明确选择／关闭的原生后台正常证据 |
| 0.18 | 2026-10-23 | 记录观看选集三级筛选、搜索、显式打开、进度保持和自动收起的隔离前端正常流程 |
| 0.19 | 2026-11-08 | 记录观看页画面优先布局、选集与控制展开的隔离前端正常验证及原生播放边界 |
| 0.20 | 2026-12-01 | 记录 0.27.4 普通窗口和全屏音量滑条、实际输出及保存结果 |
| 0.21 | 2026-12-01 | 记录 0.27.5 旧版完整剧集的同目录过滤及播放复用验证 |
| 0.22 | 2026-12-11 | 登记 0.28.0 Windows 开发窗口的同源样片审查、修复及实际验证范围 |
| 0.23 | 2026-12-11 | 记录普通窗口音量浮层外观和拖动同步结果 |
| 0.24 | 2026-12-11 | 记录同剧自动列表、手动调序和末项操作的样片结果 |
| 0.25 | 2026-12-12 | 记录暂停面板交互、原生设置更新和取消计时的检查范围 |
| 0.26 | 2026-12-12 | 记录本机 libmpv 对暂停译文的字体选择 |
| 0.27 | 2026-12-12 | 记录窗口与全屏的暂停原文回填、查词入口和重播验证 |
| 0.28 | 2026-12-12 | 记录内嵌英文画面暂停时的中文单独叠加结果 |
| 0.29 | 2026-12-12 | 记录放大暂停中文译文后的原生画面检查 |
| 0.30 | 2026-12-12 | 记录视频画面按回车进入和退出全屏的验证 |
| 0.31 | 2026-12-12 | 记录窗口与全屏尺寸下的暂停字幕比例和多处对白定位 |
| 0.32 | 2026-12-12 | 记录 FR-25 全屏播放指针空闲隐藏和移动恢复的独立窗口验证 |

## 0.39.0 播放中叠加已有译文（2026-12-14，开发验证通过）

FR-31、FR-35。playing_with_local_translation 在隔离数据库和隐藏的 960×600 原生窗口中播放带英文字幕的合成 MKV。开启后检查偏好已保存，播放器保持播放且未进入暂停学习状态。检查 mpv 合成截图，原英文仍在下方，中文译文显示在上方。未做安装版、真实剧集或全屏人工验收。
