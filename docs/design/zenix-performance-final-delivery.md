# Zenix 性能与架构收口交付

阶段为 `ZENIX-PERFORMANCE-20261202`。本阶段接续 Architecture v2、Zenbot 集成、K 歌链路和 UI 迁移工作，目标集中在底层链路、页面帧调度、搜索缓存和首页人物表现。没有新增用户业务功能，没有修改发行版本、签名、包名、更新清单或正式客户端资料。

## 当前架构

完整架构图、搜索与缓存时序图以及分阶段优化方案见 [zenix-architecture-v2.md](./zenix-architecture-v2.md) 第十节。

当前主要数据通路如下。

```text
React surfaces
  -> typed preload bridge
  -> Electron main service host
  -> library / sources / audio cache / source sandbox / model host
  -> version 1 protected JSON and media files
```

窗口先创建，更新入口不等待业务门禁。曲库、外观、个人资料、音源、歌词、桌面控制和既有缓存读属于核心门禁；助手、模型、统计和扩展任务属于完整门禁。第三方音源继续运行在 Chromium 沙箱，不使用已经撤回的 `worker_threads + node:vm` 路线。

## 已实施优化

| 链路 | 当前实现 |
| --- | --- |
| 首页人物 | 使用博客原版 24 帧 WebP 序列，帧序为 `0,23,22,...,1`。向右移动和 ArrowRight 按正面、观看者右侧、背面、观看者左侧再回到正面旋转。离屏、隐藏、聚焦、拖动和减少动效时停止自动调度。 |
| 应用内人物 | Canvas 使用绘制 deadline 和可取消 timer/rAF。空闲绘制预算约 30Hz，活动约 60Hz；DOM 物理保留刷新率提交，下落采用解析积分。 |
| 首页环形布局 | 自动旋转、惯性和位移按真实 elapsed time 积分，以 60Hz 旧手感标定；空闲不继续请求 rAF。 |
| 视频背景与 Shader | 窗口隐藏时暂停视频、色调采样和 Shader 自动变化，保留视频 DOM 与 `currentTime`。首页及暂停状态不持续绘制 Shader 动画。 |
| 启动门禁 | 核心服务与可选服务分离。模型初始化阻塞不会阻止曲库、外观、音源和更新入口。 |
| 曲库读取 | 主进程维护 ID Map 和排序快照缓存。renderer 维护 ID Map 与搜索文本索引，曲目追加和大量本地搜索不再持续线性扫描完整数组。 |
| 曲库通知 | 四种歌单编辑使用 epoch/revision 紧凑增量，不重复传输全量曲目。旧 revision 去重，缺口触发一次受控重同步，初始加载期间事件可重放。 |
| 写盘一致性 | 歌单编辑和 M3U 导入先生成候选数组，临时文件写入和 rename 成功后才切换内存状态与 revision。失败不会污染内存或下一次保存。 |
| 搜索响应 | 源配置变化建立新代际，旧请求不能覆盖新查询。网络结果通过低优先级 transition 提交，键盘追加带请求锁。本地搜索复用文本索引并在 50 条命中后早停。 |
| 搜索错误 | IME 组合期间 Enter 不提交；源错误与真实空结果分开；追加失败保留已有结果。离屏结果行使用 `content-visibility: auto`。 |
| 搜索缓存 | 只缓存通过取消检查和格式校验的成功目录页。缓存上限为 32 页、4 MiB、60 秒 TTL，按平台、关键词、页码和条数隔离。 |
| 贴纸空间 | 12 格空间桶索引查询视口与 overscan，保持原顺序、闭区间和展开几何。选中贴纸即使不在视口内仍挂载，immersive 只挂载选中项。 |
| 音频缓存启动 | 文件校验最多 8 项并行，并按持久化索引原顺序提交有效项，保留缺失、大小和重复 key 语义。 |
| 视觉系统 | 按个人前端 Skill 保留黑红 Neon、Bento、像素网格转场、五类按钮语义和博客按钮轻触声。 |

## 最新性能证据

### 曲库与搜索

20k 合成曲库最新模块级结果如下。

| 指标 | 旧路径 | 当前路径 |
| --- | ---: | ---: |
| 20 次本地搜索 | 231.98 ms | 99.44 ms |
| 1000 次尾部 ID 查找 | 416.97 ms | 0.25 ms |
| 5 次歌单变化 structured clone | 319.85 ms | 0.97 ms |
| 歌单变化 JSON 载荷 | 6,238,352 bytes | 33,751 bytes |

这些数据使用生产 store 和 Node `structuredClone`，不包含 Electron IPC、React commit 和 paint，不能表述为完整页面 FPS 提升倍数。20k JSON 落盘仍约 46.51 ms 中位，100k 下仍存在明显写盘成本，SQLite WAL 继续保留为有证据后再迁移的候选。

### 贴纸空间

全量回归在 100k 条、40 次查询中逐项对照空间索引与原线性结果。本次运行为约 81.99 ms 对 3.32 ms，仅表示视口几何候选查询，不包含索引构建、React 和 paint。索引构建、焦点变化和签名更新仍为 O(N)。

### 缓存启动

2,048 条缓存索引，同一目录暖文件系统 A-B-A 三轮结果如下。

| 轮次 | 原路径 | 有界并发 |
| --- | ---: | ---: |
| 1 | 234.93 ms | 71.27 ms |
| 2 | 158.54 ms | 51.72 ms |
| 3 | 125.57 ms | 45.24 ms |

该结果包含索引持久化和 prune，不包含网络缓存捕获与播放。

### 人物调度

受控 165Hz 调度下，空闲约 30 次绘制、30 次 rAF，行走约 60 次绘制、75 次 rAF。此结果证明绘制与唤醒预算，不能直接表示全机 CPU、GPU 或功耗降幅。

### 启动

20k 合成曲库的最新隔离启动测量为：窗口创建 419.75 ms、首屏 shown 1,254.86 ms、更新处理器可用 1,432.61 ms、核心外观 IPC 可用 1,524.66 ms。测量起点在 Electron 脚本开始执行后，不包含操作系统进程创建。门禁拆分没有使 T0 `<30 ms` 目标成立，该目标仍是后续预算。

## 自动验证

- 完整 `npm test`：510 项，510 通过，0 失败，0 取消。
- 受影响定向回归：129 项，129 通过。
- `npx tsc --noEmit`：通过。
- 搜索缓存、取消和平台分页隔离通过。
- 20k 曲库增量、revision 缺口重放、旧桥兼容和写盘失败通过。
- 原生视觉可见性、人物跨刷新率、隐藏恢复和销毁通过。
- 黑红 Neon、按钮五态、声音静音/触屏/键盘边界与窄屏布局通过。
- 首页旋转人物的帧序、方向、素材哈希和停止条件通过。

完整日志位于 `release/architecture-optimization-final-full.log`，定向性能结果位于 `release/arch-v2-measurements/library-final-20k.json` 和 `release/architecture-cache-startup.json`。

## 构建与本地包

生产构建通过。

| 产物 | 原始大小 | gzip |
| --- | ---: | ---: |
| 主入口 JS | 370.75 kB | 124.74 kB |
| 主入口 CSS | 274.36 kB | 50.52 kB |
| React vendor | 221.85 kB | 69.04 kB |
| Lottie | 169.13 kB | 48.27 kB |
| 助手引擎 | 144.25 kB | 49.96 kB |
| Motion | 129.74 kB | 42.67 kB |

设置、队列、工作台、K 歌、本地曲库、Shaders 和 Icons 已拆成独立块。Vite 仍报告部分模块同时被静态和动态导入，现有入口体积尚未达到 `<180 KB` 的早期预算。

本地目录包位于：

```text
release/architecture-optimization-final-20261202/win-unpacked
```

隔离资料启动脚本位于：

```text
release/Start-Zenix-Performance-Final.cmd
```

`resources/app.asar` SHA-256：

```text
54BB6252267308C3A0B5AF4F65A1683ED4F7576EE18091A133CCE801A33EE8AA
```

该包使用当前版本 `1.3.0`、内部构建 `59`，只作本地验证，不是正式发布物。

隔离实包烟测输出 `ZENBOT_PACKAGED_PASS`。烟测覆盖设置、搜索、各桌面导航、单主窗、底部人物、附件导入、会话草稿，以及首页 24 帧旋转素材的实际加载、背景尺寸、ArrowRight 方向和转场结束。截图位于 `release/native-destinations/packaged-home-spin.png`。

## 审批结论与后续优先级

保留：窗口先创建、更新入口旁路、播放元数据与高频时钟拆分、曲库 ID Map 与快照缓存、下一首提前解析、Chromium 音源沙箱、贴纸空间索引和紧凑歌单 revision。

撤回：第三方音源 `worker_threads + node:vm`。该路线存在宿主逃逸风险，不能为了本地模块速度牺牲音源隔离。

后续按证据顺序推进：

1. 用一个渲染器级 VisualScheduler 合并人物 DOM 物理、Canvas 和首页动画的隐藏/失焦生命周期。
2. 拆分每个服务的独立门禁，继续降低冷启动串行等待。
3. 将曲目扫描和删除也做成明确 delta，并把 JSON 写入移出主线程。
4. 只有真实 IPC 和磁盘证据继续显示写盘瓶颈时，再迁移可信存储 worker 与 SQLite WAL。
5. 用固定硬件、三轮 30 秒 A-B-A 记录 rAF 尾部、renderer 长任务、GPU 利用率和功耗，再决定后台节流与音频焦点策略。

## 尚未验证

- 真实 GPU 利用率、Paint/Composite、功耗和 30–60 秒热稳定。
- 可见 165Hz 高刷新窗口的完整帧尾部分布。
- 100k 曲库从真实 IPC 到 React paint 的端到端 P50/P95。
- Android 真机图文、语音和正式签名覆盖升级。
- 正式发布、推送、PR、标签、更新清单和远端构建。
