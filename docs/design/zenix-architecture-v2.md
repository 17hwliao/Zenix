# Zenix 底层全量重构总体策划设计书（Architecture v2.0）

> 2026-11-30 接手审批结果见第九节。第一至五节中的目录与时间预算属于早期目标，第六至八节保留对应快照的历史证据。后续实施按第九节的依赖、兼容与测量要求执行。

> **策划基调与边界锁定（2026-11-28）**
> 1. **收拢已替换实现**：按实际引用移除废弃界面和重复宿主。存量配置读取、迁移与用户资料恢复按升级契约保留，删除前核对调用方。
> 2. **助手形态唯一化**：桌面端全面以**当前本地开发态的应用内陪伴人物 + 应用内会话**（`Zenbot | DeepSeek 鲸鱼娘` Rig 贴底陪伴 + 左右避让会话面板）为唯一标准宿主，彻底下线旧独立桌宠窗口、旧袖珍第二窗口与早期星音换装遗留代码。
> 3. **严守发行与核心体验红线（继承自 `AGENTS.md`）**：正式版自动更新链路、Android 包名 `com.zenix.musicplayer` 与原正式签名证书 SHA256、构建号递增规则（`>=35`）、用户曲库/歌单正式资料升级保留、以及音乐空间“点击贴纸聚焦展开让位 vs 按钮全屏放大分离”契约严格不变。

---

## 一、 核心设计原则

1. **单向严格分层（Strict Unidirectional Layering）**
   - 依赖方向永远只允许：`表现层 Surfaces` -> `领域层 Domain Stores` -> `平台桥接层 Platform Adapters`。
   - 严禁底层模块反向引用 UI 组件，严禁跨组件通过 `window.dispatchEvent(new CustomEvent(...))` 暗度陈仓，严禁用捕获阶段 `stopImmediatePropagation()` 抢事件。
2. **冷热状态物理隔离（Cold State vs. Hot Signal Isolation）**
   - **低频业务状态（Cold State）**：当前歌曲、队列、歌单、路由、设置进入 React Store。
   - **高频连续信号（Hot Signal）**：播放毫秒进度 `currentTime`、音频频谱/音高帧、贴纸镜头拖拽位移、陪伴人物物理帧走独立订阅通道 / DOM CSS 变量 / `translate3d` / Canvas 渲染循环，绝不触发顶层 React 组件树重渲染。
3. **壳层优先与分级水合（Shell-First Progressive Loading）**
   - 主进程不在创建窗口前做重 I/O 串行等待；前端首屏只加载导航壳与轻量首页，重模块（贴纸空间 + 着色器、K 歌工作台、人物 Rig 渲染、设置面板）按路由与空闲时机分级加载。
4. **零全局副作用样式（Zero-Side-Effect Styling）**
   - 严禁运行时用 `MutationObserver` 扫描全文档按钮改属性；严禁对裸标签 `button` 施加无属性限定的全局 `transition`；所有视觉风格通过 `@layer` 与显式基础组件原语表达。

---

## 二、 目标目录结构（Clean Target Directory Topology）

> 以下为迁移目标，不代表当前工作区已经完成物理目录搬迁。本轮在现有结构内完成启动、曲库快照和播放时钟收口，音源继续采用 Chromium 沙箱；`app/`、`domain/`、`platform/`、`surfaces/`、`storage/sqlite-db.cjs` 等目标路径仍按后续 Wave 实施。

```text
zenix/
├── src/
│   ├── app/                        # 唯一启动装配层（<100 行，无业务逻辑）
│   │   ├── DesktopApp.tsx          # 桌面端根装配（替代原臃肿 App.tsx）
│   │   └── MobileApp.tsx           # 移动端根装配（仅负责布局壳与返回键绑定）
│   ├── design/                     # 统一设计系统（合并原 58 个零散 CSS 的公共部分）
│   │   ├── layers.css              # @layer reset, tokens, primitives, layouts, features
│   │   ├── tokens.css              # 单一权威语义变量（Neon / Glass / Paper / Sharp）
│   │   └── primitives/             # Button, IconButton, Switch, Slider, Dialog, Select
│   ├── domain/                     # 跨端共享无头业务内核（PC 与移动端 100% 共用）
│   │   ├── store.ts                # 轻量原子 Store 工具（基于 useSyncExternalStore）
│   │   ├── navigation.ts           # 统一路由、工作区页、搜索层、弹窗栈（消灭 window 事件）
│   │   ├── playback/               # PlayerMetaStore + PlaybackClock + PreloadQueue
│   │   ├── library/                # 曲库快照、歌单操作、搜索聚合、音乐漫游状态机
│   │   ├── audio/                  # AudioArbitrator（播放/K歌/语音焦点互斥）+ Worklet 封装
│   │   └── preferences/            # 外观、音效、音质、空间动效等强类型偏好中心
│   ├── platform/                   # 窄契约跨端适配层（隔离 window.yzqxy 与 Capacitor）
│   │   ├── contracts.ts            # 纯类型 RPC 契约（零运行时副作用，保证按需拆包）
│   │   ├── desktop-adapter.ts      # Electron IPC 实现
│   │   └── mobile-adapter.ts       # Android / iOS 原生桥实现
│   ├── surfaces/                   # 端专属主界面壳（薄视图层）
│   │   ├── desktop/                # DesktopShell, Sidebar, HomeView, PlaybackDock, LyricsBar
│   │   └── mobile/                 # MobileShell, MiniPlayer, FullPlayer, SwipeTrackList
│   └── features/                   # 按路由懒加载的高内聚特性包
│       ├── space/                  # 音乐空间（贴纸拼贴、动态聚焦展开、着色器背景）
│       ├── assistant/              # 应用内陪伴人物 + RigRenderer(TS) + 应用内会话 + 模型连接
│       ├── karaoke/                # 个人练唱 + 本地伴奏曲谱生成 + 局域网对战
│       ├── sources/                # 音源包导入、诊断、排序与网络权限配置
│       ├── tasks-sync/             # 缓存管理、后台任务与局域网设备协作
│       └── settings/               # 分类设置中心（按 Tab 懒加载）
└── electron/
    ├── main.cjs                    # 极简生命周期入口（单实例锁 -> 秒开窗口 -> 启动服务容器）
    ├── preload.cjs                 # 强契约窄通道暴露
    ├── windows/                    # main-window.cjs, lyrics-window.cjs, widget-window.cjs
    ├── storage/                    # sqlite-db.cjs（WAL 索引库 + 旧 JSON 迁移与只读损坏保护）
    ├── workers/                    # 可信索引或存储任务候选，第三方音源继续使用 Chromium 沙箱
    └── services/                   # library, sources, audio-cache, karaoke-separation, assistant, updates
```

---

## 三、 分级加载与性能引擎核心规格

1. **四级启动管线（T0 -> T3）**
   - `T0 (<30ms)`：主进程仅读取窗口几何与外观首选项轻量快照，立即创建并显示带主题底色的窗口骨架。
   - `T1 (<180ms)`：首屏 `<180KB` 核心包渲染侧栏、首页骨架与底栏；主进程并行水合曲库摘要与上次队列。
   - `T2 (按需懒加载)`：空闲挂载底部陪伴人物 Rig（`createImageBitmap` 后台解码并由 `RigTexturePool` 全局共享纹理）；音乐空间、K 歌、设置中心按路由拆包加载。
   - `T3 (启动 20s 空闲后)`：执行音频/元数据磁盘缓存 LRU `prune`、孤立附件清理与静默更新检查。

2. **四大底层性能引擎**
   - **播放冷热双通道与地址预解析**：切歌/队列走低频元数据通道，进度走独立订阅和二分歌词查找。桌面歌词仍有按秒及歌词行变化发送的增量 IPC。距曲末 `15s` 自动预解析下一首地址，尚未实现第二解码器、音频字节预缓冲或无缝切歌。App 根状态已移除位置订阅，叶子组件消费进度与歌词，独立领域 Store 命名属于后续目标。
   - **音源 `worker_threads` + `vm` 沙箱池**：替代 `1x1 BrowserWindow` 进程与 `20s` 销毁机制；Worker 内置本地 `crypto`/`zlib` 移除 `sendSync` 和压缩数据主进程往返；外网出口继续受 `source-network.cjs` 域名白名单与私网阻断门禁保护。该 Worker 候选在 Review 中证实存在 vm 逃逸，已撤回。当前沿用 sandbox:true、contextIsolation:true、nodeIntegration:false 的 Chromium 执行路径。
   - **SQLite WAL 索引库**：基于 `node:sqlite` 分离曲目主表、大段内嵌歌词表与歌单关联表，预计算中文排序键，自动从旧 `library.json` / `personal.json` 无损迁移并保留只读备份。当前仍使用版本 1 JSON 存储，本轮只优化了歌单编辑时的曲库快照保留和读取路径。
   - **统一音频仲裁与 `AudioWorklet`**：`AudioArbitrator` 统一协调 K 歌、语音录音、TTS 与音乐播放焦点；录音已对 `AudioWorkletNode` 提供主线程回退，统一仲裁器仍是后续目标。

---

## 四、 计划舍弃清单（逐项以当前引用为准）

- **遗留独立桌宠窗口**：`electron/assistant-pet.cjs`、`assistant-pet.html`、`assistant-preload.cjs`、`runtime/pet-drag.cjs`、`runtime/pet-motion.cjs`
- **遗留第二袖珍窗口**：`electron/assistant-chat-preload.cjs`、`runtime/assistant-chat.cjs`、`src/features/assistant/PocketEntry.tsx`、`pocket-chat.css`、`remote/desktop-session.ts`
- **旧星音/换装与旧聊天 UI**：`costumes.ts`、`DefaultCharacter.tsx`、`skin-model.cjs`、`skin.ts`、`assistant.css`、`AssistantPanel.tsx`、`remote/SessionContent.tsx`、`remoteAssistant.css`
- **闲置大图资源**：`public/assistant/zenbot/expressions/*.png`（19 张）与 `motions/*.png`（18 张），合计 ~63 MB
- **过渡态多代主题残余与 CJS 垫片**：`src/features/themes/{archive.ts,ThemeSettings.tsx,themes.css}`、`public/ui/appearance.js` 中的 `MutationObserver` 按钮扫描器、`MusicTools.tsx`、`src/**/*.cjs` 双模包装文件

---

## 五、 五波次实施路线（Waves 1 -> 5）

- **Wave 1（减负清淤与资源/分包重构）**：清理全部废弃模块与 63MB 闲置 PNG -> Rig 渲染器 TS 模块化 + `RigTexturePool` 共享纹理 -> 拆分 `platform/contracts.ts` 将首屏 JS 压至 `<180KB`。
- **Wave 2（状态内核、去全局事件与渲染解耦）**：落地 `PlaybackMetaStore` / `PlaybackClock` 冷热分离 + 桌面歌词零高频 IPC -> `NavigationStore` 清空 25+ `window` 自定义事件 -> 收敛 PC/移动共享领域层。
- **Wave 3（服务分级就绪与存储评估）**：按真实依赖拆启动门禁，保留 Chromium 音源隔离，先测曲库增量通知与可信存储 worker，再按收益评估 SQLite WAL。第三方脚本 `worker_threads + vm` 方案已撤回。
- **Wave 4（零副作用设计系统与双缓冲音频管线）**：`@layer` 五层样式收敛 + 拔除 `MutationObserver` 与全局 `button` 过渡 -> 下一首预缓冲无缝切歌 + `AudioArbitrator` + `AudioWorklet`。
- **Wave 5（双端对齐与升级契约全量验收）**：Android 桥接同步、更新精简自动化测试矩阵、核验正式版签名身份与覆盖升级兼容性。

---

## 六、 本轮落地与验收实测结果（2026-11-29）

本轮证据以当前工作区和当前命令结果为准。此前 483 / 488 / 494 等等级结果来自不同代码快照，只作历史基线，不用于证明当前版本。

| 维度 | 本轮实现或基线 | 当前实测 | 状态与边界 |
| :--- | :--- | :--- | :--- |
| **启动与更新入口** | 原流程在创建窗口前串行等待歌词 JSON、五类 Store 和扩展服务；实测 `window-created` 486.42 ms、`shown` 677.72 ms | 窗口同步壳先创建，重数据后台水合并由 `startupGate` 控制业务 IPC；三次 `window-created` 为 149.83–179.14 ms、`shown` 459.18–509.93 ms。最新门禁探针在 582.29 ms 已可用更新通道，业务门禁在 1554.86 ms 放行 | **已改善**。原计划的 T0 `<30ms` 未达到；该数据是本机 100k 合成曲库测量，不是所有设备和真实资料库的保证 |
| **曲库读取与歌单编辑** | 100k 记录、20 次歌单写入，歌单编辑中位 449.67 ms、总计 8677.52 ms | 歌单编辑保留曲库快照后，中位 105.26 ms、总计 2225.94 ms；载入 331.09 ms，冷快照 180.22 ms，100 次热快照 0.10 ms | **通过定向性能与资料回归**。存储仍是版本 1 JSON，并非 SQLite WAL |
| **音源隔离与压缩** | Worker 候选仅检查直接全局变量缺失 | Review 复现 constructor 逃逸取得主机 process，已恢复 Chromium 沙箱和受控 IPC。真实 Electron 用例覆盖多种 constructor 探针、LX 压缩/加密兼容及取消 | **安全回归已修复并验证**。Worker 性能方案撤回，压缩继续使用原生受限服务 |
| **播放高频时钟** | 根组件直接订阅位置后，贴纸墙会随 `timeupdate` 全量重渲染 | App 使用元数据通道；贴纸空间的展开进度和底部进度在叶子组件订阅，歌词通过 `useSyncExternalStore` 只比较活动行索引；静态边界断言与真实 Electron 播放器 UI 回归均通过 | **通过代码与真实 UI 回归**。未用硬件计数器给出全机 GPU 节能百分比 |
| **首页空闲动效** | 环形首页与 Shader 持续产生 rAF / CSS 动画更新 | 交互窗口内运行，空闲与结束后停止；隔离 Chromium 硬件关闭环境下测得空闲 rAF 0、style writes 0，交互时采样到连续 rAF 与样式写入，Shader 在首页/暂停时 speed 0、播放时恢复 | **通过自动行为证据**。真实 GPU、续航和主观手感仍需用户验收 |
| **通知与库缓存边界** | 播放位置 tick 与元数据变更曾共用通知通道；歌单编辑会使曲库缓存失效 | 位置 tick 仅通知时钟通道，元数据同时通知两条通道；歌单编辑保留曲库快照，真实曲目记录变化仍使缓存失效 | **通过 Regression 71 / 71、StoreProtection 7 / 7** |
| **构建产物** | 历史入口包为 352.33 kB（gzip 117.52 kB） | 当前 `npm run build` 通过，主入口 358.16 kB（gzip 119.20 kB）；`SettingsModal`、`QueuePanel`、`vendor-lottie` 等已有独立分包 | **构建通过**。仍有动态与静态导入混用的 Vite 警告，不能称为“零体积警告” |
| **当前定向回归** | — | AudioReuse 14 / 14、Regression 71 / 71、Security 17 / 17、StoreProtection 7 / 7、PlayerUi 3 / 3、Zenbot / Companion / Drag / Voice 合计 18 / 18 | **全部通过，0 失败、0 取消**。这些文件覆盖本阶段边界，不等同于当前代码快照的全量 `npm test` |

### 尚未完成或未复验

- 目标目录拓扑、SQLite WAL、统一 `AudioArbitrator` 和完整 Wave 5 双端升级验收尚未完成。
- Android 前端同步与 assembleDebug 本轮通过。真实手机图文/语音、正式签名覆盖升级、真实在线模型调用、真实 GPU 能耗与长时间热稳定仍未验收。
- 当前没有用旧的 `app.asar` 17.51 MB、488 项全量测试或旧目录包结果替代本轮证据。

## 七、本轮 Review 修复与定向复核

本轮沿入口、状态消费者和资源生命周期复核当前架构改动，覆盖启动与更新入口、曲库快照、音源隔离、播放器预解析、工作台进度、人物和首页动效。其他功能沿现有全量自动回归检查，未逐条进行真实网络和设备操作。

| 编号 | 触发和后果 | 修复与证据 |
| --- | --- | --- |
| R1 | 第三方脚本可从 vm 的 constructor 取得主机 process，绕过音乐源网络权限 | 恢复 Chromium 沙箱。Test-Security 的实际 Electron 探针拒绝宿主访问，并验证 LX 加密/压缩与取消 |
| R2 | 工作台只订阅元数据，片段书签、A/B 点和接力取得旧进度 | 工作台恢复自身实时订阅，主 App 仍使用元数据通道。实际 React 用例在 37 秒保存书签，核对原生参数 |
| R3 | 源配置、版本偏好或同 ID 录音变化后仍可能消费旧的下一首解析结果 | 按候选对象校验、配置事件取消及 AbortController 身份隔离，新增两项生产 PlayerController 行为回归 |
| R4 | 反应动画结束后物理循环仍休眠，活动动作被统一 30Hz 上限限制 | 反应与减少动效变化唤醒物理循环，活动动作随刷新帧绘制且最高 60Hz，空闲保留 30Hz 上限。人物 13 项回归通过 |
| R5 | 启动水合期间窗口按钮等待业务门禁，歌词状态保存为 null 会阻断初始化 | 窗口控制即时可用，读取歌词状态时校验对象。打包烟测使用 null 状态文件覆盖恢复路径 |

当前定向日志位于 release/arch-v2-review-runtime.log（37 项）、arch-v2-review-playback.log（11 项）、arch-v2-review-companion.log（13 项）和 arch-v2-review-workbench.log（实际工作台）。Android 同步、原生构建、生产构建结果分别记录在 arch-v2-review-android.log、arch-v2-review-gradle.log 和 arch-v2-review-build.log。

最新 20k 合成曲库启动测量为 window-created 168.62 ms、shown 480.51 ms、更新 IPC 561.96 ms、业务 IPC 674.35 ms，证据为 release/arch-v2-measurements/reviewed/startup.json。原定 <30ms 目标仍未达到。

### 当前交付边界与用户运行约束

用户正在游戏，已要求测试避免占用窗口。受管预览已停止，后续测试使用无界面或明确隐藏的窗口。当前本地目录包为 release/arch-v2-reviewed-final/win-unpacked，启动器 release/启动-Zenix-Zenbot-本地验收.cmd 供用户自行打开，代理不再主动启动可见预览。

首轮全量测试 495 项、493 通过、2 失败，工作台和音源安全测试夹具已修正并定向通过。第二轮全量检查尚未完成，其中原生小窗夹具出现置顶状态与窗口尺寸断言失败，不能宣称完整回归通过。定向人物 13 项、运行时 37 项和播放器 11 项通过，当前目录包烟测输出 ZENBOT_PACKAGED_PASS。首次运行歌词状态为 null 的恢复路径也在目录包烟测覆盖。

预览进程树三次 5 秒 CPU 采样为单核口径 141.10%、139.82%、172.95%，后续去除首次引导遮罩后的不同采样仍有约 77%–85% 占用。该环境同时运行用户游戏，人物运行在高刷新显示条件下。活动绘制已增加 60Hz 上限且保持物理位移每帧，尚缺安静环境的最终 CPU 对照，当前不能据此判定整机性能验收通过。历史 3% 空闲数据不能替代本次预览结果。

SQLite、统一音频仲裁、完整目录迁移和 <30ms 启动目标仍属于后续设计。真实在线模型、真机和正式升级链未以本轮自动回归替代。

## 八、最终测试收口（2026-11-29）

当前最新全量命令为 npm test，日志 release/arch-v2-review-completion.log。496 项完整执行，494 通过、2 失败，失败项分别是导航尺寸取整与播放器截图夹具。两项均已修正并定向复核，导航 1/1、PlayerUi 3/3 通过。随后新增 165Hz 调度用例 1/1 通过。没有将这组组合证据描述成一次全量绿灯，也未为测试夹具修复再次重复整套运行。

播放器夹具现使用隐藏 offscreen 软件绘制，截图参数按 Electron capturePage(rect, opts) 契约传入。测试按原生实际内容区核对窗口大小，仍逐项验证页面不溢出。首页停止动效断言等待真实交互窗口结束，再核对后续样式不变。测试 Vite 服务绑定本次 HTTP server 并忽略生成目录，避免其他测试和打包触发重载。

原生置顶在用户随后授权可视化后使用生产 MusicWidget 实际窗口验证，置顶与取消置顶均通过，证据 release/arch-v2-native-pin-verification.json。窗口已关闭。先前对隐藏窗口置顶 getter 的解释由这份可见原生证据补全。

165Hz 受控生产渲染调度发现 .25ms 容差导致重复绘制，已移除。旧包活动绘制 165 次/秒，当前活动 60 次/秒、空闲约 29.67 次/秒。证据 release/arch-v2-cadence-budget.json，回归位于 Test-AppCompanion.cjs。这证明绘制预算，不代表真实 GPU 延迟或能耗测量。

最终目录包为 release/arch-v2-completion-delivery/win-unpacked，生产构建通过，隐藏实际 app.asar 启动输出 ZENBOT_PACKAGED_PASS，可见窗口数为 0。五项包内源码 SHA-256 与当前文件一致，包括最新 30/60Hz 渲染器，证据 release/arch-v2-package-source-check.json。此前 reviewed-final 包缺少最终帧率修复，已由本包替代。启动-Zenix-Zenbot-本地验收.cmd 的启动器已指向本包，当前未运行受管预览。

最终未验证范围为真实在线模型、Android 真机、正式覆盖升级和物理 GPU 长时能耗。启动 <30ms 目标与其余尚未实施的架构设计仍未达成。本轮完成自动回归、对应修复和已授权的原生可视化测试，没有以这些结果宣称整套 Architecture v2 已全部实现。

## 九、接手审批与后续优化方案（2026-11-30）

### 范围与完成标准

阶段为 `ZENIX-ARCH-V2-TAKEOVER-20261130`。基线目录为 `Zenix-worktrees/ui-refresh-karaoke`，分支 `release/v1.4.0`，HEAD `fea830b959ec9f841aca41aea9a018a13bf8c54d`，接手时有140个未提交路径。审批对象是该工作树、现有设计和历史验证材料。没有可靠的逐文件作者证据，无法把混合工作树归属到某个历史 agent。Antigravity MCP 当前会话及后台任务列表均为空，也无法补回历史编辑归属。

本阶段交付标准为以下三项。

1. 逐项审批现有方案与改动，明确保留、修订和撤回的技术路线。
2. 修复本次范围内二次核实的具体缺陷，保留旧码失败、新码通过的定向证据。
3. 明确后续实施顺序、所有权、失败恢复、测量口径及验收条件。大范围存储迁移和公共 IPC 变更作为后续开发工作。

### 方案审批

本轮由主代理核对实际调用链，两名只读评审代理分别复核视觉性能及启动、存储和播放架构。审批结论由主代理按源码与证据作出。

| 提案或成果 | 审批结果 | 后续要求 |
| --- | --- | --- |
| 窗口先创建、更新入口绕过业务门禁 | 保留 | 可选助手、模型、备份不得阻止窗口与更新入口 |
| 所有业务共用 startupGate | 修订 | 按服务真实依赖就绪，媒体协议注册和恢复写屏障必须先于对应操作 |
| LocalLibrary Map 与排序快照缓存 | 保留 | 主进程查找已改进，renderer 的 `getTrack` 仍用 `find`，不能声称全链路 O(1) |
| 歌单操作返回和广播完整快照 | 修订 | 先保证提交一致性，再引入 revision、增量与去重 |
| 播放元数据与时钟分离 | 保留 | 旧 subscribe 消费方继续可用，按消费者实际需要缩小订阅 |
| 下一首提前解析 | 有条件保留 | 尊重候选身份、配置代际、取消和TTL，实测首音时间后再决定音频预缓冲 |
| 第三方音源 worker_threads + node:vm | 撤回 | 保留 sandbox/contextIsolation Chromium，可信 CPU 任务才可独立 worker 化 |
| 首页交互后停 rAF、CSS 与静态 Shader | 保留 | 已有空闲暂停，移出待修清单；减少动效仍应即时响应主动拖动 |
| 人物 Canvas 空闲30Hz、活动60Hz绘制 | 保留并完善调度 | 物理/拖动保留刷新率提交，取消无绘制期限内的重复唤醒 |
| 全局 blur 停所有视觉、空闲一律15Hz | 撤回默认方案 | 并排可见窗口仍可活动，既有呼吸/发丝/表情效果继续按配置表现 |
| 主窗口后台节流 | 条件采纳 | 先覆盖隐藏播放、自然切歌、试听、A/B循环、桌面歌词、计时器和恢复 |
| 以 appBus 完成统一导航 | 尚未完成 | 当前 emit 同时通知订阅者和派发DOM事件，新旧消费方并存时可能重复执行 |
| 一次删除全部配置兼容代码、跨端领域实现100%共用 | 修订 | 共享命令与状态契约，保留存量资料迁移及原生播放生命周期 |
| SQLite、统一音频焦点、目录搬迁 | 分期评估 | 先证实瓶颈和恢复方案，按功能边界迁移 |

### 纠正历史结论

- `release/arch-v2-perf-ab-visible-20261129-performance.json` 的5.08、5.06、2.29、0.01保留为原始探索数值。`totalCpuPercentMedian` 实际为各进程中位数求和，缺少逐次同步总和的中位数。GPU进程CPU时间不能表示GPU使用率，Windows的idleWakeups恒为0也不能证明休眠。
- 探针依次叠加CSS暂停、人物 `display:none`、主窗隐藏和节流。隐藏人物没有dispose renderer，首页大人物仍在，顺序固定且各组只有6秒。因此撤回“人物减少约55%CPU”及“已量化后台节流收益”的因果结论。
- 11月29日后一次全量日志只到445项，442通过、3失败，缺少最终TAP摘要。人物5项、歌词2项、移动播放2项单独复跑通过，说明未稳定复现，失败根因仍未确定。此前“确认由并行资源竞争造成”撤回。包内五文件匹配也只能证明那五个文件。
- 100k歌单编辑449.67→105.26ms来自模块测试，未包含IPC与React提交。启动168.62/480.51/674.35ms为20k合成资料在探针计时起点后的测量，未包含完整OS进程启动时间。
- 首页CSS暂停已实现。活动绘制30/60Hz受控测试证明绘制预算，历史硬编码数组不能作为本轮旧包实测。首包须统计实际入口可达chunk、CSS、压缩大小、执行与解码开销，单一入口文件大小不足以代表首屏成本。

### 后续实施顺序

**第一期先建立可比较的性能基线并收拢视觉调度。**

每份回执记录HEAD、dirty diff摘要、新增文件摘要、运行包SHA256、实际生产文件匹配、OS/Electron、刷新率、窗口尺寸/DPR、硬件加速、资料量与测量起点。测试使用隔离profile，预热后按A-B-A执行，至少三轮，每组稳定采样30秒。主窗聚焦、失焦可见、最小化、隐藏及人物关闭分别记录。系统负载不稳定时报告样本范围。

逐时间点先求进程CPU总和再计算P50/P95，丢弃首次CPU基线采样，记录进程创建与退出。需要全机归一化时使用进程累计CPU时间差、墙钟与逻辑核数显式计算。记录renderer长任务、rAF间隔P95/P99/最大值和超预算帧数。真实GPU利用率、Paint/Composite及功耗需要对应系统或trace证据。

采用每个renderer一套按需VisualScheduler。它只负责表现，播放、录音、模型、工具确认和后台任务沿各自业务生命周期运行。人物物理与指针在刷新帧直接提交DOM，Canvas沿用活动60Hz、空闲30Hz绘制预算。静态时按下一绘制deadline休眠，再用一次rAF对齐，避免165Hz下跳过绘制仍持续唤醒。所有订阅销毁、人物关闭、隐藏和组件离开可视区域时取消，恢复时重设时钟，异步图片按renderer代际失效。

隐藏与最小化暂停视觉。失焦但可见保持当前体验，节能降档以显式偏好控制。视频暂停保留DOM与currentTime。恢复前台立即提交一帧，不累计隐藏时段的物理运动。Orbit速度和衰减按elapsed time标定60Hz旧体验，物理大dt使用有限小步和积压上限。共享纹理池复用图片，只有trace证明静态分件重绘占比高时再引入分层缓存，约束缓存字节和DPR。

验收保持两人物19表情、18动作、贴底/拖动/收起和模型反应契约。主动拖动同一事件可见，物理在60/120/165Hz下速度一致。隐藏后视觉订阅为0，业务播放、自然切歌、计时器、桌面歌词保持正确。性能目标是在固定场景三轮中均降低renderer CPU或绘制时间，前台帧尾部不退步，报告实际差值与范围。后台节流开关在上述音频回归通过后启用。

**第二期拆服务门禁与启动加载。**

主进程保持唯一服务所有者。窗口与更新即时可用，曲库读等待library，外观等待appearance，个人操作等待personal及相关恢复屏障，播放请求等待source/cache/media-protocol，助手等待assistant/model。复用IPC如 `companion:invoke` 需按operation映射依赖。服务就绪Promise只创建一次，失败返回该服务明确错误，重试不得重复注册handler或快捷键。备份恢复可能写共享资料，应在相关写入口前完成恢复检查。

测量壳显示、首屏可交互、曲库可读、首首播放请求与真实首音五个节点。注入模型读取延迟/失败，验证曲库、外观与更新可用。注入曲库损坏，继续保护原文件并验证独立功能。以同20k/100k基线比较首屏和业务就绪P50/P95，保留冷暖启动区别，早期30ms/180KB数值作为待验证预算。

**第三期完善曲库提交、增量与renderer索引。**

写入口在独占队列内生成候选，持久化成功后才切换可读状态、递增revision和通知。歌单更新保留曲目数组与ID索引身份。首次连接获取完整snapshot，事件/返回都携带同一epoch/revision，renderer统一apply去重；订阅先于拉取，并用epoch处理主进程重启。较旧revision忽略，事件缺口触发一次受控重同步，重同步期间阻止旧结果覆盖新状态。

纯歌单操作发送轻量playlists delta，曲目扫描与删除发送对应track delta，首次/重连仍支持完整快照。先迁移桌面bridge和 `src/core/library.ts`，明确平台能力与版本，Android走原生适配。renderer Map在已提交曲目集合变化时重建，搜索字符串预处理或worker索引以输入延迟实测决定。

验收使用20k/100k隔离资料和真实Electron IPC，统计用户提交至React生效P50/P95、传输字节、主线程最长任务、每revision通知次数，纯歌单操作不传全量tracks。覆盖write/rename失败、并发连续编辑、重复事件、迟到返回、断订阅重连和旧资料格式。恢复、根目录扫描与个人歌单仍需各自核对，不能用本次本地歌单修复代替。

**第四期按证据迁移存储与音频焦点。**

若第三期后JSON序列化/写盘仍主导尾延迟，将可信持久化与索引工作移入专用worker。SQLite WAL须在存储worker运行，避免主进程同步数据库阻塞。先迁移曲库，保留个人资料既有保护。旧JSON只读保留，schema/version与迁移回执落盘，事务完成并校验ID、数量、歌单引用后切读。崩溃重启可重放未完成迁移。后续写入后回退需要导出已提交新状态，不能直接恢复旧JSON覆盖新资料。

音频焦点采用owner/generation/reason令牌，协调音乐、试听、K歌、助手录音和TTS，取消只释放自身令牌。用户暂停、换歌、设备断开后，旧任务结束不得自动恢复旧播放。共享契约由桌面HTMLAudio与Android原生分别实现。提前地址解析继续保留，双Audio预缓冲与Worklet只在真实切歌间隙、解码或录音瓶颈确认后实施。

### 本轮修复与验证

| 编号 | 确认问题 | 改动与验证 |
| --- | --- | --- |
| T1 | `editPlaylist` 与M3U导入先改内存再save，write/rename失败的修改可被下次保存意外提交 | 使用候选歌单，rename成功后切换。真实文件系统阻塞临时文件/目标文件，覆盖创建、重命名、删除、设置曲目、导入。旧码断言失败，新码通过，保留曲目缓存引用 |
| T2 | 减少动效路径同步paint，onStageMove在修改rotation之前wake，最终移动留在上一角度 | 先修改rotation再wake。真实React/Electron用例在单次move后立即断言11.2度位移，保持无自动rAF；旧码失败，新码通过 |

T1修复独立复核还补回了删除存量重复歌单ID的兼容行为。`Test-StoreProtection.cjs` 增加重复ID文件重载回归。修改仅覆盖本地歌单提交，不宣称扫描和所有Store已经具备事务语义。

本阶段审批与方案交付已完成，两项缺陷修复并定向复核通过。T1修复后运行StoreProtection、PlaybackFeatures、Regression共90项通过，随后补充重复ID兼容回归与T2真实UI用例，最终串行运行StoreProtection与UiExperience共10项通过，日志为 `release/architecture-takeover-targeted.log`，两组存在覆盖重叠，不相加作为唯一测试总数。T2旧码失败证据为 `release/architecture-takeover-ui-before.log`。TypeScript检查 `npx tsc --noEmit`、相关CJS语法检查与修改文件diff空白检查通过。

两名评审代理已核对问题和修复边界。T1保留同ID存量歌单全部删除的原行为，提交前读者仍见旧状态，提交后才切换；T2断言发生在pointerup之前，明确验证最后一次move即时呈现。测试使用隔离资料与隐藏窗口，受管预览状态为未运行。

后续按第一期开始实施。统一调度、分级门禁、revision增量IPC、SQLite与音频焦点仍属方案，尚未实施。历史全量结果和新定向结果独立陈述，真实模型、真机、正式覆盖升级及真实GPU长时能耗继续标明未验证。测试以自动化和隔离资料先收口，人工测试集中于手感与声音等高价值差异。

## 十、性能优化实施与当前架构（2026-11-30）

阶段为 `ZENIX-PERFORMANCE-20261130`，接续第九节方案。用户授权本地架构、页面帧调度、搜索展示、缓存链路优化，以及按个人前端skill检查UI和迁移博客旋转人物。当前最低交付为实际架构图、上述链路改动、代表性自动回归和可运行的本地工件。沿用现有发行身份、存储读取和音乐空间交互契约。

### 当前软件架构图

以下实线表示已落地的依赖，虚线表示仍待后续验证和实施的方向。

```mermaid
flowchart TB
  subgraph UI[表现层]
    Shell[ZenixShell / MobileApp]
    Home[首页 BlogTurntable WebP序列]
    Search[搜索输入 / 各源结果 / 贴纸空间]
    Space[贴纸空间索引与视口挂载]
    Character[应用内人物 Rig / deadline绘制]
    Tools[K歌 / 助手 / 设置与队列]
    Theme[共享主题tokens / 按钮样式 / 博客轻触声]
    Shell --> Home
    Shell --> Search
    Shell --> Tools
    Search --> Space
    Shell --> Character
    Theme --> Shell
  end
  subgraph State[状态与表现调度]
    Library[MusicLibrary / ID Map / 搜索文本索引]
    Playback[PlayerController / 元数据与时钟双通道]
    SearchState[useMusicSearch / 请求代际 / 低优先级结果提交]
    Visibility[文档可见性 / reduced motion / 局部清理]
    Navigation[现有路由与命令桥]
    Search --> SearchState
    Shell --> Library
    Shell --> Playback
    Tools --> Navigation
    Visibility --> Character
    Visibility --> Home
  end
  subgraph Bridge[平台桥接]
    Electron[受信Preload IPC]
    Android[Capacitor / Android原生适配]
    Library --> Electron
    SearchState --> Electron
    Playback --> Electron
    Shell --> Android
  end
  subgraph Main[Electron唯一原生服务宿主]
    CoreGate[核心门禁 / 媒体协议 / 恢复检查]
    OptionalGate[扩展门禁 / 助手与模型 / 离线任务]
    Local[LocalLibrary / 候选提交 / epoch与revision]
    Sources[SourceManager / 目录TTL-LRU / 请求取消]
    Cache[AudioCache / 有界并发校验 / 单流磁盘缓存]
    Model[模型HTTPS / 附件 / 工具确认与journal]
    Sandboxed[Chromium SourceRunner / 窄IPC与受控网络]
    Disk[版本1 JSON / 受保护资料 / 媒体文件]
    Updates[独立可信更新通道]
    Electron --> CoreGate
    Electron --> OptionalGate
    Electron --> Updates
    CoreGate --> Local
    CoreGate --> Sources
    CoreGate --> Cache
    OptionalGate --> Model
    Sources --> Sandboxed
    Sources --> Cache
    Local --> Disk
    Cache --> Disk
    Model --> Disk
  end
  Local -->|全量初始同步 / 歌单增量| Library
  TrustedWorker[可信存储worker / SQLite候选]
  AudioFocus[统一音频焦点令牌候选]
  Local -.-> TrustedWorker
  Playback -.-> AudioFocus
```

### 搜索与缓存链路图

```mermaid
sequenceDiagram
  participant Input as 搜索输入
  participant State as useMusicSearch
  participant Native as SourceManager
  participant Cache as 有界目录缓存
  participant Source as 目录网络或沙箱
  participant Wall as 结果与贴纸空间
  Input->>State: 更新关键词
  State->>State: 复用本地文本索引，50条早停
  State->>Wall: 显示当前查询本地匹配
  State->>Native: 防抖后的关键词、页码、requestId
  Native->>Cache: 查询平台、关键词、页码、条数
  alt TTL命中
    Cache-->>Native: 已成功校验的目录页
  else 未命中
    Native->>Source: 带AbortSignal读取
    Source-->>Native: 目录页或明确错误
    Native->>Native: 检查取消与数据格式
    Native->>Cache: 仅成功页进入LRU
  end
  Native-->>State: 受控歌曲摘要
  State->>State: 核对查询及配置代际
  State->>Wall: transition提交，稳定合并与追加
  Wall->>Wall: 空间索引查询视口与overscan
```

### 已实施的改动

| 链路 | 实现 | 验证边界 |
| --- | --- | --- |
| 首页人物 | 博客原版24帧WebP，帧序0、23、22…1，自动与向右交互一致；隐藏、离屏、聚焦、拖动及减少动效停止自动调度 | 素材来自博客24813d9，真实首页1440/900/640截图与方向断言 |
| 应用内人物 | Canvas使用绘制deadline与可取消timer/rAF，空闲30Hz、活动60Hz绘制；DOM物理保留刷新率提交，下落采用解析积分 | 60/120/165Hz受控调度、隐藏恢复、销毁、双人物实际离屏交互 |
| 首页环形布局 | 自动旋转与惯性按实际elapsed time积分，60Hz标定，空闲停帧 | 减少动效单次拖动即时生效、真实React交互 |
| 贴纸空间 | 12格空间桶查询代替每次渲染扫描全墙，保持原顺序、选中项与overscan；边界、ID签名和播放索引复用 | 100k几何独立线性对照与真实播放器UI回归 |
| 视频背景 | 隐藏时暂停视频并停止色调采样，保留DOM与currentTime，恢复继续 | 按组件生命周期执行，浏览器自动播放拒绝保留现有降级 |
| 核心启动 | 核心读写等待存储、备份恢复检查和媒体协议；助手/模型及扩展任务保留独立等待 | 生产main中人为阻塞模型初始化，核心曲库、外观、音源与更新仍可读 |
| 曲库通知 | 常规四种歌单编辑返回与广播紧凑变化，epoch/revision统一去重，缺口全量重同步，保留旧桥 | 同revision一次通知、旧代际、初始加载期间事件及写盘失败 |
| 搜索 | 源配置变化建立新代际，本地文本预处理与50条早停，网络结果transition提交；失败与真实空结果区分 | 20k本地匹配、快慢源追加、旧查询迟到、相同源配置更新 |
| 搜索缓存 | 带取消信号的成功LX目录页写入已有TTL-LRU，32页/4MiB/60秒上限 | 平台/分页隔离、失败重试、取消结果不入缓存 |
| 音频缓存 | 启动文件校验最多8项在途，按索引原顺序提交有效条目；保留缺失、大小与别名核验 | 真实磁盘有效、缺失及重复key不同size，重启读取与清理 |
| 搜索展示 | 离屏结果行content-visibility，保留页面高度、键盘入口；IME组合Enter不提交，分页失败保留旧结果并展示错误 | 主题与搜索交互回归覆盖，物理GPU收益独立测量 |

当前采用核心/扩展两级门禁。每Store独立门禁、统一音频仲裁、SQLite及完整模块目录迁移尚未实施。主窗口backgroundThrottling开关沿原配置，音频与计时器在后台的完整行为验证前保持现状。目录缓存仅涵盖已有LX公共目录，自定义脚本的动态搜索继续执行其原协议。

### 性能证据与交付状态

`release/arch-v2-measurements/library-compact-20k.json` 与 `library-compact-100k.json` 使用生产store及Node structuredClone。100k快照约31.06MB，测量歌单变化约33.75KB；5次完整clone约1502.75ms，紧凑clone约0.86ms。20次搜索818.73→297.13ms，1000次尾部查找3407.80→0.29ms。上述为本轮模块样本，不包含Electron传输、React与绘制，JSON落盘中位160.44ms仍需后续优化。

`release/architecture-spatial-index.log` 在100k条、40次视口查询时逐项对照结果一致，线性查询46.44ms、索引查询1.73ms。此为Node几何查询样本，未将其当作整页FPS提高倍数。人物受控165Hz下空闲30次绘制/30次rAF，活动60次绘制/约75次rAF，timer数量另计，不能当作全机CPU降幅。

生产main的隔离IPC回归同时核对20k初始快照、实际紧凑handler返回、事件/返回同revision、单次广播及模型初始化阻塞隔离，日志为 `release/architecture-startup-readiness.log`。完整自动回归及本地目录包结果在最终收口后追加。
