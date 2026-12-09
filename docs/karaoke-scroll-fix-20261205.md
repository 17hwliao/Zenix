# PC K 歌页面滚动修复（r75）

用户验收 r74 反馈：鼠标在 K 歌内容上时无法上下滚动。

原因：内嵌 K 歌面板使用 `overflow:hidden`，同时继承独立工作台的 `overscroll-behavior:contain`。该内层滚动边界不能被用户滚动，却截住了应交给外层 `.zenix-workspace-body` 的滚轮；flex 收缩也可能裁掉后续内容。

修复仅作用于桌面内嵌面板：使用非滚动容器 `overflow:clip` 保留圆角裁切，恢复 `overscroll-behavior:auto`，内容按自身高度展开且不收缩。滚动由原来的页面容器统一承担。独立弹窗和移动端样式没有修改。

新增 `Test-KaraokeScroll.cjs`，通过现有侧栏真实入口进入 K 歌，再用 Chromium 实际滚轮输入测试向下、向上、到底及底部可达。已加入默认回归入口。

| 视口 | 到底时 scrollTop | 内容高度 | 最底内容 / 播放条上沿 | 横向溢出 |
| --- | ---: | ---: | --- | ---: |
| 1440×900 | 395 | 1002 | 817.625 / 819px | 0 |
| 860×720 | 613 | 1051 | 638.25 / 639px | 0 |

旧代码实际失败于“滚轮后 scrollTop > 100”；修复后同一测试通过。截图与几何：`release/regression/karaoke-scroll.png`、`karaoke-scroll.json`。原始失败与通过日志：`release/karaoke-scroll-before.log`、`karaoke-scroll-after.log`。类型检查和 PC 生产构建通过；没有重跑全量测试。

本次 PC 本地安装包放在 `release/scroll-r75/`，不覆盖 r74。内部构建号递增为 75，源码中的 Android versionCode 同步保持一致；本轮修复不涉及移动端，原 Android r74 验收包保持原样，未重复打包。未操作用户正式客户端、资料或远端发行。
