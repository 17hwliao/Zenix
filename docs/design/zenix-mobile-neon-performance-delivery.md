# Zenix 手机端 Neon UI 与底层性能交付

阶段标识为 `ZENIX-MOBILE-NEON-R60`。本阶段处理 `release/v1.4.0` 上的手机端视觉重构、移动端性能收口、Android 生命周期修复、全量 Review 与 r60 候选构建。仓库版本已经提升到 `1.4.0`，Android `versionCode`、Windows build 和 iOS build number 均为 `60`。稳定与预览更新清单仍停留在 r59，本次没有推送正式 Release、标签或更新清单。

## 手机端 UI

- 首页、音乐空间、音源与设置统一使用黑红 Neon、Bento 网格和低反光玻璃层级，背景基色固定为 `#070708` 附近，强调色继续读取应用主题的 `--primary-500`。
- 顶栏、底部导航、播放器、队列、贴纸空间、设置分类、助手和音源页统一使用 `MobileButton`。组件暴露 `primary`、`secondary`、`ghost`、`danger`、`icon` 五类语义，并覆盖默认、悬停、按下、聚焦、禁用与加载状态。
- 顶层页面切换由单一 `MobileRouteTransition` 负责，使用像素网格 `cover → swap → reveal`。隐藏页面时立即停止动画，减少双页面同时绘制。
- 首页小人物在 320–430px 宽度下保持完整比例，所有主操作按钮均为单行全宽。首页旋转人物使用博客素材的修正方向，离屏、隐藏、拖拽与减少动态效果状态下停止调度。
- 按钮与按钮式链接继续使用博客轻触声。声音遵守静音、减少动态效果、禁用、键盘、触摸、页面隐藏与卸载边界，界面上仍保留独立的视觉操作状态。
- 设置、助手、工作台、队列、音源与播放等次级代码按需加载。首屏不再预加载 `MobileSettings`、`FeatureHost` 与博客旋转人物资源。
- 首页 320、360、390 与 430px 的真实 Chromium 截图位于 `release/regression/`，其中 `mobile-neon-home-360.png`、`mobile-neon-home-390.png` 和 `mobile-neon-home-430.png` 保留本轮验收画面。

## 移动端性能链路

- 本地曲库搜索按不可变快照数组建立弱引用规范化索引，重复输入不再重建标题、艺人与专辑拼接文本。
- 网络搜索使用在途请求锁，旧请求结果不能覆盖新查询。成功页按平台、关键词、页码与条数隔离缓存，取消和格式校验失败不会进入缓存。
- 手机播放进度只让进度叶节点按 80ms 刷新，队列、封面和贴纸空间不跟随高频时钟重渲染。
- 手机贴纸空间保留空间索引、视口 overscan 和手势节流。页面隐藏时暂停持久媒体与装饰动画，返回时恢复当前播放状态。
- 原生冷启动分享参数在 `super.onCreate(state)` 后触发，WebView 尚未就绪时仍可接收分享。Android 返回键只会在 WebView 明确注册处理器后接管，未就绪时保留系统默认行为。
- 手机端共享的视频背景、Shaders 和非必要装饰在窄屏降低绘制预算。滚动列表使用 `content-visibility` 限制离屏布局与绘制。
- PC 与 Android 共用紧凑曲库通知、ID Map、播放时钟拆分、下一首预解析、贴纸空间索引和受控缓存路径。手机端没有引入独立的数据协议。

## Review 与修复

全量 Review 分为手机/Android、PC 核心和发布链路三路完成。

| 范围 | 结论 | 本轮处理 |
| --- | --- | --- |
| 手机/Android | 发现 3 个 P2 | 修复冷启动分享丢失、WebView 返回键吞键、320/360px 首页按钮折行 |
| PC 核心 | 未发现 P0/P1/P2 产品缺陷 | 修复两个真实 UI 测试等待竞态 |
| 发布链路 | 正式发布被门禁阻塞 | 确认 Windows 正式签名材料与 Android 真机升级证据缺失 |

修复后新增了真实 Chromium 手机控件尺寸、单行布局、生命周期和按需加载断言。手机播放器真实夹具本轮打开约 `272ms`、关闭约 `197ms`，在 240 行歌词和 40ms 播放更新压力下通过。

## 自动验证

- 最终全量回归结果为 `516` 项，`516` 通过，`0` 失败，`0` 取消。
- 定向发布与移动回归为 `126` 项，`126` 通过，`0` 失败。
- `npm run build`、`npm run android:build`、`npm run ios:web`、`npm run android:release` 与 `npm run package:win` 均通过。
- `git diff --check` 无空白错误，仅有仓库既存 CRLF 提示。
- Android APK 使用原正式证书签名，证书 SHA-256 为 `b40080130e2186eba857ea2778350b88fe896c33cc9e0116493022e5adb8514a`。

完整回归日志位于 `release/regression/mobile-final-full-20261202.log`。该目录被 `.gitignore` 排除，只保留在本机供审计。

## r60 本地候选

本阶段生成两份候选工件，详情记录在 `release/v1.4.0-r60/CANDIDATE.json`，校验清单位于 `release/v1.4.0-r60/SHA256SUMS-1.4.0-r60.txt`。

| 平台 | 文件 | 结论 |
| --- | --- | --- |
| Android | `Zenix-Android-1.4.0-r60.apk` | 原正式证书签名，APK Signature Scheme v2 验证通过 |
| Windows | `Zenix-Setup-1.4.0-r60-x64-unsigned.exe` | 本地测试候选，Authenticode 为 NotSigned |

Android 候选大小为 `28,333,183` bytes，SHA-256 为 `9A42FB94B735F3B5AA8BCEBE73AF56384FDEA28A2434FCA0E1BDB484FB391040`。

Windows 候选大小为 `115,694,283` bytes，SHA-256 为 `4A7052C68717CFCAD806188EAECF618D956EBE19C3F8EFE8021C1D3E0CC5BD21`。本机缺少 `CSC_LINK`、`CSC_KEY_PASSWORD` 和 Windows publisher 证书，因此该包不能作为正式 Windows 更新。

## 尚未通过的门禁

- `adb devices` 为空，本机没有已配置 AVD，因此没有完成 r59 到 r60 的 Android 真机覆盖安装、用户资料保留和安装后继续获取下一构建的验收。
- Windows 候选未签名，不能切换正式更新清单，也不能冒充已验收正式更新。
- iOS 只完成 Web 资源构建。没有 Apple 签名、TestFlight 或真机安装证据。
- 真实 Android 设备上的触感、低端机帧时间、功耗和长时热稳定仍需后续设备证据。

源码、测试与设计文档可以提交到 `release/v1.4.0` 并创建评审 PR。正式标签、稳定 Release、`updates/stable.json` 与 `updates/preview.json` 必须等签名身份和真机升级门禁补齐后另行发布。
