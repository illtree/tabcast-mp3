# TabCast MP3

**TabCast MP3** 是一个基于 Chrome Manifest V3 的浏览器标签页音频录制扩展程序（附带可视化扩展生成器与本地 MP3 实时编码测试台）。在网页播放音视频的同时点击扩展图标，即可将当前标签页声音实时编码并导出为 `.mp3` 文件。

## 核心特性

- **两种交互模式**
  - **一键开关模式（默认）**：点击工具栏扩展图标立即开始录制，再点一次停止并自动下载 MP3，工具栏角标实时显示录制时长。
  - **控制面板模式**：点击扩展图标弹出控制面板，支持查看实时计时、输入电平条及丢弃本次录音。
- **实时 MP3 编码（无需后端）**
  - 使用 `chrome.tabCapture` + `Offscreen Document` + `AudioWorklet` + 本地 `lamejs` 在浏览器本地完成 PCM 采集与 MP3 编码（支持 `128 / 192 / 320 kbps`），完全符合 MV3 CSP 安全策略。
- **边录边听不静音**
  - 自动将捕获的音频流回接至 `audioCtx.destination`，录制期间网页原声正常播放。
- **智能静音跳过**
  - 可选开启“自动跳过开头静音”，在检测到有效音频信号后再写入 MP3 帧。

---

## 快速安装 Chrome 扩展（无需编译）

本仓库根目录的 [`extension/`](./extension) 文件夹即为可直接加载的完整扩展程序：

1. **下载代码**：点击 GitHub 页面右上角 `Code -> Download ZIP` 并解压，或执行：
   ```bash
   git clone https://github.com/illtree/tabcast-mp3.git
   ```
2. **开启开发者模式**：在 Chrome 地址栏输入 `chrome://extensions/` 并回车，打开右上角 **开发者模式（Developer mode）**。
3. **加载扩展**：点击左上角 **加载已解压的扩展程序（Load unpacked）**，选择项目中的 `extension` 文件夹。
4. **固定图标并使用**：点击浏览器右上角拼图图标，将 **TabCast MP3 Recorder** 固定（Pin）到工具栏。打开任意音视频网页开始播放后，点击图标即可录音，再次点击自动保存 `.mp3`。

---

## 本地运行扩展生成器（Web 工作台）

如果你想自定义扩展名称、切换「一键开关 / 控制面板」模式、调整比特率或打包自定义 `.zip`：

```bash
npm install
npm run dev
```

浏览器访问本地开发服务地址即可使用在线配置器与 `AudioWorklet + lamejs` 实时编码测试台。

## 目录结构

```text
├── extension/              # 开箱即用的 Chrome MV3 扩展程序
│   ├── manifest.json       # MV3 权限与入口配置
│   ├── background.js       # Service Worker：流 ID 获取、角标计时、下载管理
│   ├── offscreen.html/js   # 离屏音频捕获与 lamejs 实时 MP3 编码
│   ├── pcm-processor.js    # AudioWorklet PCM 采样线程
│   ├── lame.min.js         # 本地 MP3 编码库
│   └── icons/              # 16/48/128 PNG 图标
├── src/                    # Web 扩展生成器与在线编码测试台源码
└── public/                 # 打包静态资源（lame.min.js 与扩展图标）
```

## License

[MIT](./LICENSE)
