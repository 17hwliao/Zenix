# 首页旋转小人自动转动异常 · 交接文档（2026-12-03）

## 任务

用户反馈：个人首页的小人（Zenbot 旋转转台）不会自己转动了，要求恢复。本次会话完成了排查与验证，尚未改动转轮逻辑，原因锁定范围见下文。

## 现场状态（接手前必读）

- 仓库：`C:\Users\17hwliao\Documents\ChatGPT\Zenix-worktrees\ui-refresh-karaoke`，分支 `fix/appearance-product-surface`，存在大量未提交改动（含本轮 intro 重写），**不要 reset / revert / 提交 / 推送**。
- 本轮会话改动的文件：`src/ui/ZenixIntro.tsx`、`src/ui/ZenixIntro.css`（首次进入动画重写为像素网格揭示）、`src/App.tsx` 与 `src/mobile/MobileApp.tsx`（ZenixIntro 调用点移除已删除的 `background` prop）。已通过 `npm run build`、390px 视口几何检查、跳过路径与 reduced-motion 实测。
- 常驻进程：vite android dev（`http://127.0.0.1:5175/index.android.html`）与 vite preview（`http://127.0.0.1:4180/`，服务 `dist/` 生产构建）。接手后如需复测可直接使用；不再使用时记得释放 5175/4180 端口。

## 已核实的事实

1. **移动端 dev 预览正常**：390×780 下 `.zx-blog-turntable` 自动旋转正常（`autoplay=true`、`spriteReady=true`、帧号持续推进 6→14→21…），hover 暂停、移开恢复均正常。
2. **生产构建桌面首页正常**：用 `vite preview` 加载 `dist/`（构建时间 15:42），桌面 1280×800 下自动旋转正常（17→0→7），hover 后移开鼠标恢复正常。
3. **桌面 dev 入口挂载失败（独立缺陷，与本任务无直接因果但挡路）**：`http://127.0.0.1:5175/` 下 React 树不挂载，报 `The requested module '/electron/roaming-engine.cjs?import' does not provide an export named 'default'`。根因：`src/core/roamingEngine.ts` 用默认导入引 CommonJS 文件，vite dev 下无 default 互操作；生产构建有互操作所以不受影响。
4. **用户真实环境的偏好设置未开"减少动态"**：读取 `AppData/Roaming/Zenix Music Player/Local Storage`，`zenix.ui-appearance.v1` 中 `motion:true`，`zenix.assistant.ui.v10` 中 `reduced:false`，空间演示为 sticker 模式。即用户侧没有把动效设置为 reduced。

## 原因锁定范围（按优先级）

转轮的自动播放开关在 `src/ui/blog-turntable.ts` 的 `canPlay()`，任一条件为真即暂停：

1. **`zenixWindowHidden === 'true'`（首要嫌疑）**。`src/core/useDocumentVisible.ts` 在 `3bb2f54`（UI 刷新提交）中新增了原生窗口可见性跟踪：订阅 `yzqxy.window.onVisibilityChanged` / 调 `isVisible()`，把结果写进 `documentElement.dataset.zenixWindowHidden`。用户环境未开 reduced、桌面生产构建又正常，最可能是真实 Electron 会话里该标记被卡在 `'true'`（例如：窗口隐藏到托盘期间渲染层重载；`main.cjs` 只在 `show/hide/minimize/restore` 四个事件上广播可见性，`close-to-tray` 恢复路径或启动时 `isVisible()` 返回 false 后没有后续 `show` 事件兜底）。
2. **`inView` 为 false**：`IntersectionObserver` 判定不可见。真实窗口里若首页小人所在区域被遮挡/离屏（例如窗口比例极小、异常布局）会触发，但用户截图显示小人正常可见，优先级低。
3. **`focused` 卡住**：挂载时 `area.matches(':focus-visible')` 为 true 且之后没有收到 blur。可能性低，因为 blur/refresh 已挂事件。
4. **系统级 `prefers-reduced-motion: reduce`**：用户 Windows 若开启了"动画效果"减少，Playwright 无法替用户排除。接手后可让用户确认系统设置，或在复现时读 `matchMedia`。

## 建议的修复路径

1. **先修桌面 dev 入口的 cjs 互操作**（让桌面可验证）：把 `src/core/roamingEngine.ts` 的导入改为与 `src/features/space/state.ts` 相同的兜底模式：
   ```ts
   const imported = importedEngine as unknown as { default?: RoamingEngine };
   const globalEngine = (globalThis as { zenixRoaming?: RoamingEngine }).zenixRoaming;
   export const roamingEngine = imported.default ?? globalEngine ?? (importedEngine as RoamingEngine);
   ```
2. **在真实 Electron 里取证**：启动桌面 dev 或打包版，读取 `document.documentElement.dataset.zenixWindowHidden`、`data-ui-motion`、`.zx-blog-turntable` 的 `dataset.autoplay` 与 `dataset.frame`，并对照 `window:is-visible` IPC 返回值。若 `zenixWindowHidden === 'true'` 而窗口实际可见，即确认第 1 项。
3. **修复方向**：`useDocumentVisible` 的原生可见性初始化与托盘恢复路径补兜底——例如在 `visibilitychange`（document 层变为可见）时强制重查 `isVisible()`，或在主进程把 `focus`/`page-title-updated` 等事件也接入 `publishVisibility`；不要删除 `zenixWindowHidden` 检查本身（它是窗口隐藏省电逻辑的一部分，Bottom 陪伴人物也依赖这条链路）。
4. 若取证显示 `zenixWindowHidden` 正常，再按顺序查 `inView`、`focused`、系统 reduced-motion，并在 `canPlay()` 临时加 console 采样定位是哪个条件为真。

## 相关文件

- `src/ui/blog-turntable.ts`：转轮挂载逻辑，`canPlay()` 是全部暂停条件的汇聚点。
- `src/ui/BlogTurntable.tsx`：React 壳，`reduced` prop 来自各端的 reducedMotion 计算。
- `src/core/useDocumentVisible.ts`：`zenixWindowHidden` 的写入者（3bb2f54 新增）。
- `electron/main.cjs` L283-L286、L705：可见性广播与 IPC。
- `src/core/roamingEngine.ts`：桌面 dev 入口挂载失败的根因文件。
- 素材：`public/assistant/zenbot/spin/`（manifest：24 帧、cycleMs 2400、pixelsPerFrame 14，勿改动方向与登记信息）。

## 验收口径

修复后需同时满足：桌面 dev 与生产构建首页小人自动旋转、hover/拖拽/键盘暂停且移开恢复、窗口隐藏到托盘再恢复后自动旋转恢复；移动端 390px 与桌面 1280×800 双端实测；`npm run build` 与 `git diff --check` 通过。移动端此前已验证正常，修复不应使其回退。
