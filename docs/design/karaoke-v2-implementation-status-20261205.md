# K 歌 v2 实施与验收状态 · 2026-12-05

状态：**PC 音高表真实获取门槛已通过；整体 K 歌仍保留设备与评分验收边界**。沿用 `fix/appearance-product-surface`，未提交、推送、创建 PR 或发布。

固定 24 首完整入口最终为 **24/24（100%）**，高于 **22/24（91.67%）** 门槛。最终报告为 [`release/orca-handoff/pitch-batch-20261205-round3-final.json`](../../release/orca-handoff/pitch-batch-20261205-round3-final.json)，逐首路径与失败演进见 [`karaoke-pitch-acquisition-20261205.md`](karaoke-pitch-acquisition-20261205.md)。

## 已落地的链路

1. 有谱导入；无谱在本机读取所选原声，使用 Spleeter FP16 分离与 SwiftF0 生成连续音高参照、可读音高表和校验缓存。PC 与 Android 都有独立实现，不要求手机借用 PC 推理。
2. 原声或用户确认的伴奏均可演唱。伴奏查找变为主动操作，首次进入不再遍历音源找伴奏。独唱与 PK 共用固定分母评分；捕获的静音为 0，缺捕获为未评估，部分演唱不会得到全曲 100 分。
3. 独立麦克风 PCM AudioWorklet、离屏音高 Worker、本地 Whisper 唱词识别及固定权重评分；中文、日文、英文使用识别后文本匹配。预期歌词不传入识别器。它不是音素判音或逐字节奏评分。
4. PC／Android 房主与加入入口、加密参照分包、模型预热与参照 ACK、统一权威复算、防重复／过期／提前得分、固定名单队分、重连补发、掉麦／掉线暂停、曲终自动结算。手机房主可选阵营并搜索对战曲目。
5. 收音前检查实际 PCM 和强播放回声；设备变化后撤销准备。补齐句尾采样窗口、输入延迟方向与唱词规则失败恢复。无法据此宣称全部外放场景没有串音。
6. 生成参照绑定本轮不可变录音副本：双端从可信源复制并校验实际 SHA256，再播放私有 token 对应的副本；源文件替换、缓存失效或同 ID 内容改变不能悄悄套旧参照。模型准备和快照完成后才允许参照 ACK，取消／离房撤销并释放。旧手工谱缺摘要时保留显式核对例外；原声变动后有“重新分析音高表”恢复入口。

## 已有证据

| 证据 | 实际覆盖 |
| --- | --- |
| `release/orca-handoff/pitch-batch-20261205-round3-final.json` | 固定 24 首 PC 完整入口 24/24 成功；每首含完整曲长、耗时、模型、内容哈希、帧/行、保存回读与 UI 可用状态 |
| `release/orca-handoff/pitch-batch-20261205-round1.json` / `round2-22of24.json` | 保留首轮 20/24、第二轮 22/24 及失败样本，未用最终成功覆盖历史 |
| `release/orca-handoff/pitch-source-diagnostic-20261205.json` | 逐 provider／音质记录 404、521、DNS、超时和空媒体等真实失败，不以同名搜索绕过 |
| `release/karaoke-v2-phase-tests.log` | 本阶段 39 项定向检查通过，覆盖参照、评分、导入、加密传输和既有 UI；后续变更按下列定向测试复核 |
| `release/karaoke-v2-end-of-song.log` | 44 项通过，含自然曲终最后一句、K 歌核心和房间回归 |
| `release/karaoke-v2-profile-recovery.log` | 6 项通过，含两个独立进程的真实 LAN 套接字对局、手机房主逻辑、规则预热失败恢复、PC 精确录音约束及 Android Java WebSocket 主客端 |
| `release/karaoke-v2-final-visual.log` | 隐藏 Electron 窗口中的生产独唱／手机房主组件，320／360／390／430px 与 PC 宽屏，真实 Worker／PCM／PC ASR；焦点、减少动态效果、CSP、按钮高度和溢出检查通过 |
| `release/karaoke-original-scoring/` | 实际视口、几何与截图；原声无伴奏可开始评分；A4 哼唱在唱词规则下 85 分，没有预填歌词得分。麦克风与播放适配器是夹具，不能代替真人／手机 |
| `release/karaoke-v2-capture-host-ui.log` | 无 PCM 不能以“静音”通过检查；纯 DSP 的回声探测与清理检查通过。无真实扬声器／麦克风声学证据 |
| `release/karaoke-v2-asr-real-audio.log` | 实际《Butter-Fly》日语片段完成本地独立识别，未发送预期歌词；不是干声真人精度验收 |
| `release/karaoke-v2-packaged-runtime.json` | 实际目录包使用自己的 FFmpeg、ONNX 与模型分析 258 秒《Butter-Fly》，23,394ms，4977 高置信帧、32 段；ASR 模型加载成功 |
| `release/karaoke-v2-delivery-{android,pc}.log` | 最终 Android 签名构建与 Windows 目录包构建成功 |
| `release/karaoke-v2-artifacts.json` | 两端各 6 个模型／词表逐文件 SHA256 一致；APK 四种 ABI 原生库齐全、原发行签名和包名一致 |
| `release/karaoke-v2-immutable-final.log` | 27 项通过，含真实 Chromium 快照解码、源文件替换、错误摘要拒绝、所有权、生成参照绑定、全曲评分及实际 LAN 对局 |
| `release/karaoke-v2-room-snapshot-ack.log` | 2 项生产 hook 回归：本机副本完成前不 ACK；取消后的迟到副本会释放，不回写旧房间 |
| `release/karaoke-v2-r73-{android,pc}.log` | 录音快照闭环后的最终双端构建成功；前面 r72 日志保留为阶段证据，不冒充最终工件 |

两个进程的“mobile”标志运行的是手机传输逻辑，网络适配器为本机 PC 套接字；Android RFC6455 主客端另在 JVM 与真实 WebSocket 交互。**没有据此冒充 Android 设备上的整局验证。** 测试保持隐藏且不播放探测声，不占用用户窗口。

## 历史本地工件

以下 r73 工件是后续源码修复前的阶段证据，本轮没有继续打包或安装；用户当前运行客户端仍为 **r75**，不包含当前工作区源码。

- Android：`release/Zenix-Android-1.4.0-r73-karaoke-local.apk`，258,756,631 字节，SHA256 `de78d603d7f2df0ecd4ce085b07744207ed00e6c7cf87ec77a2abe534cc09b3a`。
- Android 包名 `com.zenix.musicplayer`，versionCode 73，公开版本 1.4.0，证书 SHA256 `b40080130e2186eba857ea2778350b88fe896c33cc9e0116493022e5adb8514a`；与实际 r71 签名 APK 比对一致。没有安装、卸载、清数据或更新通道切换。r72 旧本地工件保留，未覆盖其字节。
- PC：`release/karaoke-v2-pc/win-unpacked/Zenix.exe`。这是本地目录候选，没有生成或覆盖公开安装器。
- 为独立本机推理内置了模型及原生依赖，APK 约 247 MiB，明显大于 r71；尚未做手机内存／耗时实测，不能将独立能力当成零成本。

## 完成情况与剩余门禁

1. **PC 完整获取、解码、模型、缓存回读与界面展示**：已完成。最终 24/24，含 991.678 秒整曲、11 条严格别名缓存、13 条真实网络获取和 5 条原平台同 ID 官方回退。
2. **快照真机验证**：PC 文件替换与真实解码回归已闭合；Android 真机仍需验证授权源复制、取消、播放及释放。不能用 Android Java 编译或 PC 解码证据冒充手机实测。
3. **参照与真人评分质量**：中／日语标注干声的正确／走音／八度／漏唱／错词／重复词／哼唱、外放无演唱、耳机漏音和双讲仍待真人音频验收。24 首只证明真实歌曲能生成正确链路可用的参照。
4. **Android 独立实机**：首次离线分析、取消／重试、内存峰值、麦克风权限、逐句出分、曲终、后台与断麦恢复仍待设备。
5. **实际跨端对抗**：PC↔Android、Android↔Android 的独立采集、规则、开局、结算与断线恢复仍无双真机证据。
6. 任一后续环节失败先修复，再针对问题复核；不重新重复已通过的全量/整批测试，不发布公开候选。纯伴奏缺主唱旋律或无可信音高时必须导入或选择对应原唱。

已找到 `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`，但当前 `adb devices -l` 列表为空；没有 Android 真机可继续设备验收。漫游长耗时与搜索切屏的后续修复单独记录在 [`roaming-latency-search-isolation-20261206.md`](roaming-latency-search-isolation-20261206.md)，不改变本报告的 K 歌 24/24 证据。
