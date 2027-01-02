<p align="center">
  <img src="https://raw.githubusercontent.com/17hwliao/Zenix/main/docs/assets/readme-mark.svg" width="88" height="88" alt="Zenix Music Player 标志" />
</p>

<h1 align="center">Zenix Music Player · Windows &amp; Android 开源个性化音乐空间</h1>

<p align="center"><strong>Your music. Your own universe.</strong></p>

<p align="center">
  <a href="https://github.com/17hwliao/Zenix/releases/latest"><img alt="Latest Release v1.5.0" src="https://img.shields.io/github/v/release/17hwliao/Zenix?label=release&amp;style=flat&amp;color=18745a&amp;labelColor=232a28" /></a>
  <a href="#download"><img alt="Platforms Windows x64 and Android" src="https://img.shields.io/badge/platform-Windows%20%7C%20Android-18745a?style=flat&amp;labelColor=232a28" /></a>
  <a href="DISCLAIMER.md"><img alt="Zero Bundled Sources" src="https://img.shields.io/badge/sources-zero%20bundled-0f766e?style=flat&amp;labelColor=232a28" /></a>
  <a href="LICENSE"><img alt="License Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-18745a?style=flat&amp;labelColor=232a28" /></a>
  <a href="https://github.com/17hwliao/Zenix/stargazers"><img alt="GitHub Stars" src="https://img.shields.io/github/stars/17hwliao/Zenix?style=flat&amp;color=18745a&amp;labelColor=232a28" /></a>
</p>

**Zenix** 是一款面向 **Windows x64** 与 **Android** 的开源本地音乐播放器与可扩展插件宿主：默认 **0 内置商业音源**，围绕个人本地音频库与用户自备合规音源构建自由贴纸音乐空间、全向 360° 3D 棱镜音乐卡片、灵动岛全屏画布、系统自适应多字体体系、纯净歌词与节奏音游、个人 K 歌练唱及局域网双端协同接力。

<p align="center">
  <strong><a href="#download">下载 v1.5.0（Win / Android）</a></strong>
  &nbsp;·&nbsp; <a href="#disclaimer">合规声明</a>
  &nbsp;·&nbsp; <a href="#highlights">核心亮点</a>
  &nbsp;·&nbsp; <a href="docs/index.html">项目展示官网</a>
  &nbsp;·&nbsp; <a href="#start">快速开发</a>
  &nbsp;·&nbsp; <a href="#faq">常见问题（FAQ）</a>
  &nbsp;·&nbsp; <a href="#english">English Overview</a>
</p>

---

<a id="disclaimer"></a>

## 合规与免责声明 / Disclaimer

> **重要合规与免责声明 / Important Legal Notice** — 完整条款见 [DISCLAIMER.md](DISCLAIMER.md)。
>
> - **默认零内置音源（Zero bundled or recommended sources）**：Zenix 是开源本地音频播放器、歌词可视化工具与可扩展插件宿主。本仓库与官方安装包均不内置、不推荐、不托管、不分发任何第三方商业音源脚本、商业音乐平台接口或受版权保护的音频/歌词/封面资源。
> - **无破解与无商业流回退（No circumvention）**：Zenix 不包含任何付费解锁、DRM 绕过或商业平台直连音频流回退代码。
> - **纯开源非商业（Strictly non-commercial）**：以 **Apache-2.0** 协议完全免费开源，无广告、无内购、无商业化变现。
> - **用户合规责任与权利人响应**：用户对其本地音频文件及自行导入的自定义脚本的合法性与版权合规承担全部责任；权利人如有合理诉求，可通过 Issue 联系核实处理。

---

### 产品与视觉概览

<p align="center">
  <img src="https://raw.githubusercontent.com/17hwliao/Zenix/main/docs/assets/social-preview.png" width="840" alt="Zenix Music Player 产品概览：Windows 与 Android 开源本地音乐播放器、零内置音源、3D 棱镜卡片、灵动岛画布与跨端无缝接力" />
</p>

> 仓库内置零依赖静态项目展示官网：[docs/index.html](docs/index.html)（采用抽象漫画折角分镜视觉与像素网格切屏，支持启用 GitHub Pages `/docs` 一键托管，内置 3D 棱镜卡片互动演示、双端下载校验与完整 SEO 元数据）。

---

<a id="download"></a>

## 下载发行版 / Download

### Version 1.5.0 · build 84

| 平台 | 下载地址 |
| :--- | :--- |
| **Windows x64** | [Installer · r84](https://github.com/17hwliao/Zenix/releases/download/v1.5.0/Zenix-Setup-1.5.0-x64.exe) |
| **Android** | [APK (release signed) · r84](https://github.com/17hwliao/Zenix/releases/download/v1.5.0/Zenix-Android-1.5.0-r84.apk) |
| **校验文件** | [SHA256SUMS · r84](https://github.com/17hwliao/Zenix/releases/download/v1.5.0/SHA256SUMS-r84.txt) |

**v1.5.0 (r84)** 及最新双端升级要点：
- **零内置音源与 Apache-2.0 开源合规**：彻底移除全部商业平台预设与抓取回退，附带双语 [DISCLAIMER.md](DISCLAIMER.md) 与自动化全仓合规扫描。
- **全向 360° 3D 棱镜音乐卡片**：基于单位四元数 Trackball 旋转、帧率无关阻尼惯性与动态投影边界约束，保留原卡片尺寸并支持工坊正反面联动导出。
- **双端字体系统与移动端顺滑触控**：默认跟随系统/手机字体，内置 5 款 SIL OFL 1.1 免费商用字体与自定义本地字体导入；修复移动端歌词字号滑块直接手指拖拽与多指隔离。
- **灵动岛画布、纯净歌词音游与跨端协同**：全屏图片/视频壁纸裁剪取色、10 套纯净歌词视效、3K/4K/6K 自动节拍音游、K 歌练唱、播放快捷面板（A-B 循环/倍速/定时）、桌面托盘浮窗、Android 媒体栏与快捷磁贴、局域网配对同步与无缝播放接力。

> Windows x64 与 Android 为当前正式分发目标。Windows 安装包未购买商业 Authenticode 代码签名，SmartScreen 可能弹出未知发布者提示，可通过上方 `SHA256SUMS` 核验或本地自编译。仓库保留 iOS 工程（暂未分发），暂不提供 Linux/macOS 安装包。

---

<a id="highlights"></a>

## 核心亮点

| 使用场景 | 提供的能力与设计 |
| :--- | :--- |
| **全向 3D 棱镜音乐卡片** | 基于单位四元数 Trackball 的 360° 自由立体旋转、SLERP 插值、阻尼惯性与动态投影防越界，配金属边厚、立体视差、背面全息光泽与工坊正反面同步导出。 |
| **双端字体与触控体验** | 默认自动跟随 Windows / 手机系统原生字体，内置 5 款合规 SIL OFL 1.1 字体与实时预览、自定义本地字体导入；移动端歌词字号滑块支持直接手指拖拽与多指 `pointerId` 隔离。 |
| **自由贴纸与灵动岛空间** | 贴纸拼贴、环绕轨道与极简列表三种音乐空间视图；全屏图片/视频壁纸裁剪与自适应取色，桌面与移动端统一配备可扩展灵动岛控制中心。 |
| **歌词、桌面悬浮词与音游** | 支持内嵌及 `.lrc/.vtt/.ttml/.qrc/.yrc/.krc` 歌词、10 套纯净歌词视效、五句景深透明桌面悬浮词（锁屏防误触/单窗白锁）、Android 快捷磁贴与 3K/4K/6K 自动节拍音游。 |
| **播放快捷面板与系统集成** | 内建 A-B 循环（切歌自动重置）、倍速播放、定时关闭、桌面托盘迷你浮窗、Android 通知栏收藏/悬浮词真实回执指令与蓝牙断开自动暂停。 |
| **跨端局域网协同与完整备份** | 支持 PC/Android 局域网配对、选择性同步（发送前按勾选裁剪隐私字段）、跨端播放接力，以及保留分时听歌统计与撤销快照的本地备份恢复（无云端账号依赖）。 |
| **本地音频库与插件宿主** | 原生播放 MP3/FLAC/M4A/WAV/OGG/Opus/AAC，管理喜欢/收藏/历史/M3U/`.zenixlist` 歌单，本地智能漫游不调用外部推荐 API，可按需导入用户自备合规自定义源脚本。 |

更多专项文档见：[音乐工具指南](docs/music-tools.md) · [移动端播放与手势](docs/mobile-playback-and-gestures.md) · [本地智能漫游](docs/music-roaming.md) · [自定义源协议](docs/zenix-source-protocol.md) · [自动更新与签名](docs/automatic-updates.md)。

---

<a id="start"></a>

## 快速上手与本地开发

开发环境需要 **Windows、Node.js 22.12+ 与 npm**（Android 打包另需 JDK 与 Android SDK）。

```powershell
git clone https://github.com/17hwliao/Zenix.git
cd Zenix
npm ci
npm run build
npm start
```

常用开发、打包与验证命令：

```powershell
# 启动 Vite + Electron 联合开发
npm run dev

# 构建 Windows x64 安装包（输出至 release/，不自动发布）
npm run package:win

# 构建并同步 Android Capacitor 工程
npm run android:build

# 运行 TypeScript、全仓合规与自动化测试
npx tsc --noEmit
npm test
```

---

<a id="boundaries"></a>

## 工程边界与可核验保证

| 环节 | 可核对的证据 | 异常与安全兜底 |
| :--- | :--- | :--- |
| **零内置商业音源** | `scripts/Test-ComplianceClean.cjs` 扫描全仓 1000+ 文本文件，`lxPresets.ts` 恒为空数组 | 仅播放本地音频与用户显式确认导入的合规自定义脚本，拒绝商业抓取 |
| **凭据与同步隐私隔离** | Windows 系统加密保护 + Android 私有存储原子迁移，选择性同步在发送前按勾选裁剪 payload | 解密失败保留原文件并停止写入，撤销配对立即中止并清理未完成上传缓存 |
| **发行签名与升级契约** | 固定 Android 正式证书身份与递增构建号，发布清单核验 SHA-256、包名与签名 | 覆盖安装保留本地歌单、喜欢、统计与设置，不以卸载清空代替正常升级 |
| **缓存与本地数据边界** | 默认 1 GiB 音频缓存（支持 512 MiB – 5 GiB），LRU 自动淘汰，数据备份支持撤销快照 | 清空缓存不删本地曲库索引；备份排除音频文件、源凭据与系统权限 |
| **发版防密钥泄漏打包** | 提供 `tools/release_guard.py` 扫描 `sk-*` / `ghp_*` / 私钥块并输出双层 `SHA256SUMS.txt` | 检测到疑似凭据或重复版本收据时中止打包 |

---

## 项目结构与技术文档

React 19、TypeScript 与 Vite 构建跨端界面，Electron 承载 Windows 桌面宿主，Capacitor + 原生 Java 服务承载 Android 后台播放、悬浮歌词与通知栏交互。

```text
src/              跨端界面、播放状态、3D 棱镜卡片、歌词、主题与移动端视图
electron/         桌面主进程、preload、曲库、托盘浮窗、协作与媒体代理
android/          Capacitor Android 工程、原生播放/悬浮词/磁贴与统计备份服务
public/           内置 SIL OFL 1.1 字体、Zenbot 渲染器与音频 Worklet
docs/             协议设计、发布记录、展示官网（docs/index.html）与视觉资产
scripts/          自动化测试、合规扫描、签名校验与双端构建脚本
tools/            防密钥泄漏与可复现 SHA-256 发版守卫（release_guard.py）
licenses/         第三方开源与字体原始许可文本
```

| 主题 | 文档入口 |
| :--- | :--- |
| 自定义源协议与集成 | [集成设计](docs/custom-source-design.md) · [Zenix 源协议](docs/zenix-source-protocol.md) · [源包分享](docs/source-sharing.md) |
| 架构、性能与测试 | [技术栈说明](docs/technical-stack.md) · [性能架构](docs/performance-architecture.md) · [安全修复记录](docs/security-repair.md) |
| 平台与发行说明 | [分发与存储配置](docs/distribution-config.md) · [Android 指南](docs/android.md) · [iOS 说明](docs/ios.md) · [历史归档](docs/archive/readme-before-english.zh-CN.md) |
| 致谢与第三方许可 | [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [licenses/](licenses/) |

---

<a id="faq"></a>

## 常见问题（FAQ）

**Zenix 为什么不内置在线音乐源，打开后如何开始听歌？**

为了严格遵守开源合规与版权边界，Zenix 默认零内置、零推荐任何第三方商业音乐源脚本（详见 [DISCLAIMER.md](DISCLAIMER.md)）。你可以直接导入本地音频文件或文件夹（支持 MP3/FLAC/M4A/WAV/OGG/Opus/AAC）离线播放，或在 **播放器设置 → 音乐源** 中导入自行准备的合规自定义源脚本。

**Zenix 支持哪些平台，Windows 和 Android 数据可以互通吗？**

当前正式发布目标为 **Windows x64** 与 **Android**（无云端账号体系）。双端可通过同一局域网配对实现选择性数据同步、壁纸同步与跨端播放接力，也支持导出/恢复包含歌单、收藏、配置与分时听歌统计的本地备份文件。

**如何在 PC 和手机上切换字体，3D 棱镜卡片支持哪些交互？**

应用默认自动跟随 Windows 与手机系统原生字体风格，并可在外观设置中实时预览切换 5 款内置 SIL OFL 1.1 免费商用字体或导入本地自定义字体。首页与工坊中的 3D 棱镜卡片支持在卡片边界内全向 360° 拖拽旋转、惯性回弹、点击翻转与正反面导出。

**Android 悬浮歌词、通知栏控制和覆盖升级需要注意什么？**

开启悬浮歌词需授予系统悬浮窗权限，并支持通过系统下拉快捷磁贴或媒体通知栏一键切换。从正式版（v1.0.0 及以后）覆盖安装新正式版时会自动验证签名与 SHA-256，保留全部本地歌单、喜欢记录与配置，无需卸载旧版。

**Windows 安装包出现 SmartScreen 提示安全吗，如何核验文件完整性？**

由于 Windows 安装包未购买商业 Authenticode 签名证书，SmartScreen 可能显示未知发布者警告。你可以从 [GitHub Releases](https://github.com/17hwliao/Zenix/releases/latest) 获取对应版本的 `SHA256SUMS` 文件核对哈希，或克隆源码执行 `npm ci && npm run package:win` 自行构建。

---

<a id="english"></a>

## English Overview

**Zenix Music Player** is an open-source (**Apache-2.0**), local-first music space and extensible plugin host for **Windows x64** and **Android**, built with Electron, React, TypeScript, Vite, and Capacitor.

- **Zero Bundled Sources**: Neither this repository nor official installers bundle, recommend, or host third-party commercial music source scripts or copyrighted assets (see [DISCLAIMER.md](DISCLAIMER.md)).
- **3D Prism Music Cards & Dynamic Island Canvas**: Full 360-degree quaternion trackball rotation with strict card-box projection bounds, custom image/video wallpaper framing, and adaptive tinting across desktop and mobile.
- **Dual-Platform Typography & Touch Polish**: System-default font adaptation with 5 bundled SIL OFL 1.1 fonts, live preview, custom font import, and multi-touch-isolated mobile lyric sliders.
- **Lyrics, Rhythm Game, Karaoke & System Controls**: Embedded and external multi-format lyrics, transparent five-line desktop lyrics, 3K/4K/6K auto-sync rhythm game, karaoke practice, A-B loop quick panel, desktop tray popover, and Android Quick Settings tile & media shade controls.
- **Local-First LAN Sync & Full Backup**: Account-free LAN pairing, pre-filtered selective sync, cross-device playback handoff, and backup/restore preserving hourly listening stats.

Download signed releases at [GitHub Releases](https://github.com/17hwliao/Zenix/releases/latest) or build locally with `npm ci && npm run build && npm start`.

---

## Credits & Attribution

Zenix builds on open-source frameworks and references including [Electron](https://github.com/electron/electron), [React](https://github.com/react/react), [Motion](https://github.com/motiondivision/motion), [lottie-web](https://github.com/airbnb/lottie-web), [Lucide](https://github.com/lucide-icons/lucide), [music-metadata](https://github.com/Borewit/music-metadata), [Capacitor](https://github.com/ionic-team/capacitor), design/layout references from [Folia Major](https://github.com/chthollyphile/folia-major), and plugin protocol references from [LX Music Desktop](https://github.com/lyswhut/lx-music-desktop). Full third-party and bundled font attributions are maintained in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [licenses/](licenses/).

## License

Copyright (C) 2026 17hwliao.

Original Zenix code that the developer is entitled to license is released under the **Apache License 2.0 (`Apache-2.0`)**. See [LICENSE](LICENSE) for complete terms.
