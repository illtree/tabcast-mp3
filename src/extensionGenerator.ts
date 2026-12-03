export type ExtensionMode = 'one-click' | 'popup';
export type Mp3Bitrate = 128 | 192 | 320;

export interface ExtensionConfig {
  name: string;
  mode: ExtensionMode;
  bitrate: Mp3Bitrate;
  autoTrimSilence: boolean;
  keepAudioAudible: boolean;
}

export interface GeneratedFile {
  path: string;
  language: 'json' | 'javascript' | 'html' | 'css' | 'markdown';
  description: string;
  content: string;
}

export function generateExtensionFiles(config: ExtensionConfig): GeneratedFile[] {
  const safeName = config.name.trim() || 'TabCast MP3 Recorder';

  const manifestObj: Record<string, unknown> = {
    manifest_version: 3,
    name: safeName,
    version: '1.0.0',
    description:
      config.mode === 'one-click'
        ? '在播放音视频时点击扩展图标即可将当前标签页音频实时录制为 MP3 文件。'
        : '在播放音视频时打开控制面板，将当前标签页音频实时录制为 MP3 文件。',
    permissions: ['tabCapture', 'offscreen', 'downloads', 'activeTab'],
    icons: {
      '16': 'icons/icon16.png',
      '48': 'icons/icon48.png',
      '128': 'icons/icon128.png',
    },
    action: {
      default_title:
        config.mode === 'one-click'
          ? '点击开始录制标签页音频 (MP3)'
          : '打开 TabCast MP3 录音面板',
      default_icon: {
        '16': 'icons/icon16.png',
        '48': 'icons/icon48.png',
        '128': 'icons/icon128.png',
      },
      ...(config.mode === 'popup' ? { default_popup: 'popup.html' } : {}),
    },
    background: {
      service_worker: 'background.js',
    },
  };

  const manifestContent = JSON.stringify(manifestObj, null, 2);

  const backgroundContent = `// TabCast MP3 - Background Service Worker (${config.mode} mode)
let recordingState = {
  isRecording: false,
  tabId: null,
  tabTitle: '',
  elapsedSec: 0,
  level: 0,
};

const pendingBlobUrls = new Map();

function formatBadgeTime(sec) {
  if (sec < 60) return sec + 's';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m + ':' + String(s).padStart(2, '0');
}

function sanitizeFilename(title) {
  const clean = (title || 'tab-audio')
    .replace(/[\\\\/:*?"<>|]+/g, '-')
    .replace(/\\s+/g, ' ')
    .trim()
    .slice(0, 48);
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('');
  return (clean || 'tab-audio') + '_' + stamp + '.mp3';
}

async function ensureOffscreenDocument() {
  const hasDoc = await chrome.offscreen.hasDocument();
  if (!hasDoc) {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['USER_MEDIA'],
      justification: 'Capture active tab audio stream and encode PCM to MP3',
    });
  }
}

async function setBadge(text, color = '#DC2626') {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
}

async function clearRecordingUI() {
  recordingState = {
    isRecording: false,
    tabId: null,
    tabTitle: '',
    elapsedSec: 0,
    level: 0,
  };
  await chrome.action.setBadgeText({ text: '' });
  await chrome.action.setTitle({
    title: ${JSON.stringify(
      config.mode === 'one-click'
        ? '点击开始录制标签页音频 (MP3)'
        : '打开 TabCast MP3 录音面板'
    )},
  });
}

async function startCapture(tab) {
  if (!tab || !tab.id) return { ok: false, error: '未找到可用标签页' };
  if (tab.url && /^(chrome|edge|about|chrome-extension):/i.test(tab.url)) {
    await setBadge('ERR', '#B91C1C');
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500);
    return { ok: false, error: '浏览器内置页面不支持音频捕获' };
  }

  try {
    await ensureOffscreenDocument();
    const streamId = await chrome.tabCapture.getMediaStreamId({
      targetTabId: tab.id,
    });

    recordingState = {
      isRecording: true,
      tabId: tab.id,
      tabTitle: tab.title || 'tab-audio',
      elapsedSec: 0,
      level: 0,
    };

    await setBadge('REC', '#DC2626');
    await chrome.action.setTitle({
      title: '正在录制 MP3 — 再次点击停止并保存',
    });

    await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_START',
      streamId,
      tabTitle: recordingState.tabTitle,
    });
    return { ok: true };
  } catch (err) {
    console.error('[TabCast] Start capture failed:', err);
    await clearRecordingUI();
    await setBadge('ERR', '#B91C1C');
    setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500);
    return { ok: false, error: err?.message || '启动录音失败' };
  }
}

async function stopCapture() {
  if (!recordingState.isRecording) return;
  await setBadge('...', '#475569');
  try {
    await chrome.runtime.sendMessage({ type: 'OFFSCREEN_STOP' });
  } catch (err) {
    console.error('[TabCast] Stop capture failed:', err);
    await clearRecordingUI();
  }
}
${
  config.mode === 'one-click'
    ? `
// 一键开关模式：点击图标即开始，再点即停止并保存 MP3
chrome.action.onClicked.addListener(async (tab) => {
  if (!recordingState.isRecording) {
    await startCapture(tab);
  } else {
    await stopCapture();
  }
});
`
    : ''
}
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'GET_STATE') {
    sendResponse(recordingState);
    return false;
  }

  if (msg.type === 'POPUP_START') {
    chrome.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => startCapture(tab))
      .then((res) => sendResponse(res));
    return true;
  }

  if (msg.type === 'POPUP_STOP') {
    stopCapture().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'POPUP_DISCARD') {
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_DISCARD' }).catch(() => {});
    clearRecordingUI().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'RECORDING_TICK') {
    if (recordingState.isRecording) {
      recordingState.elapsedSec = msg.elapsedSec;
      recordingState.level = msg.level || 0;
      setBadge(formatBadgeTime(msg.elapsedSec), '#DC2626');
    }
    return false;
  }

  if (msg.type === 'RECORDING_ERROR') {
    clearRecordingUI().then(async () => {
      await setBadge('ERR', '#B91C1C');
      setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500);
    });
    return false;
  }

  if (msg.type === 'DOWNLOAD_MP3') {
    const filename = sanitizeFilename(msg.tabTitle || recordingState.tabTitle);
    chrome.downloads.download(
      {
        url: msg.blobUrl,
        filename,
        saveAs: false,
      },
      (downloadId) => {
        if (downloadId) {
          pendingBlobUrls.set(downloadId, msg.blobUrl);
        } else {
          chrome.runtime
            .sendMessage({ type: 'REVOKE_BLOB_URL', blobUrl: msg.blobUrl })
            .catch(() => {});
        }
        clearRecordingUI();
      }
    );
    return false;
  }

  return false;
});

chrome.downloads.onChanged.addListener((delta) => {
  if (
    delta.state &&
    (delta.state.current === 'complete' || delta.state.current === 'interrupted')
  ) {
    const blobUrl = pendingBlobUrls.get(delta.id);
    if (blobUrl) {
      pendingBlobUrls.delete(delta.id);
      chrome.runtime
        .sendMessage({ type: 'REVOKE_BLOB_URL', blobUrl })
        .catch(() => {});
    }
  }
});
`;

  const offscreenHtml = `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>TabCast Offscreen Encoder</title>
  </head>
  <body>
    <script src="lame.min.js"></script>
    <script src="offscreen.js"></script>
  </body>
</html>
`;

  const pcmProcessorContent = `// AudioWorkletProcessor: 从音频渲染线程采集无损 Float32 PCM 样本
class PcmProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0 && input[0].length > 0) {
      const left = new Float32Array(input[0]);
      const right = input[1] ? new Float32Array(input[1]) : new Float32Array(input[0]);
      this.port.postMessage({ left, right }, [left.buffer, right.buffer]);
    }
    return true;
  }
}

registerProcessor('pcm-processor', PcmProcessor);
`;

  const offscreenJs = `// TabCast MP3 - Offscreen Audio Capture & Real-time MP3 Encoder
const TARGET_BITRATE = ${config.bitrate};
const AUTO_TRIM_SILENCE = ${config.autoTrimSilence};
const KEEP_AUDIO_AUDIBLE = ${config.keepAudioAudible};

let audioCtx = null;
let mediaStream = null;
let workletNode = null;
let mp3Encoder = null;
let mp3Chunks = [];
let tickTimer = null;
let startTimeMs = 0;
let currentTabTitle = '';
let hasDetectedAudio = !AUTO_TRIM_SILENCE;
let peakLevel = 0;
let isStopping = false;

function floatTo16BitPCM(float32) {
  const output = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    output[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return output;
}

function cleanupAudioGraph() {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  if (workletNode) {
    workletNode.port.onmessage = null;
    workletNode.disconnect();
    workletNode = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
  if (audioCtx) {
    audioCtx.close().catch(() => {});
    audioCtx = null;
  }
}

async function startEncoding(streamId, tabTitle) {
  cleanupAudioGraph();
  isStopping = false;
  currentTabTitle = tabTitle || 'tab-audio';
  mp3Chunks = [];
  hasDetectedAudio = !AUTO_TRIM_SILENCE;
  peakLevel = 0;

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
        },
      },
      video: false,
    });

    const audioTrack = mediaStream.getAudioTracks()[0];
    if (audioTrack) {
      // 如果用户在录制期间关闭了音视频标签页，自动完成收尾并保存 MP3
      audioTrack.onended = () => {
        if (!isStopping && mp3Encoder) {
          finishAndExport();
        }
      };
    }

    audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(mediaStream);

    if (KEEP_AUDIO_AUDIBLE) {
      // 将音频流直连到扬声器，保证边录边听不静音
      source.connect(audioCtx.destination);
    }

    mp3Encoder = new lamejs.Mp3Encoder(2, audioCtx.sampleRate, TARGET_BITRATE);

    await audioCtx.audioWorklet.addModule('pcm-processor.js');
    workletNode = new AudioWorkletNode(audioCtx, 'pcm-processor');

    workletNode.port.onmessage = (event) => {
      if (!mp3Encoder || isStopping) return;
      const { left, right } = event.data;

      let localPeak = 0;
      for (let i = 0; i < left.length; i += 4) {
        const v = Math.max(Math.abs(left[i]), Math.abs(right[i]));
        if (v > localPeak) localPeak = v;
      }
      peakLevel = Math.max(localPeak, peakLevel * 0.7);

      if (!hasDetectedAudio) {
        // 超过约 -54dB 才开始写入 MP3，跳过播放前的空白等待
        if (localPeak > 0.002) {
          hasDetectedAudio = true;
          startTimeMs = Date.now();
        } else {
          return;
        }
      }

      const left16 = floatTo16BitPCM(left);
      const right16 = floatTo16BitPCM(right);
      const mp3buf = mp3Encoder.encodeBuffer(left16, right16);
      if (mp3buf.length > 0) {
        mp3Chunks.push(new Uint8Array(mp3buf));
      }
    };

    // 使用零增益节点驱动 AudioWorklet 拉取数据，同时避免叠加回声
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    source.connect(workletNode);
    workletNode.connect(silentGain);
    silentGain.connect(audioCtx.destination);

    startTimeMs = Date.now();
    tickTimer = setInterval(() => {
      const elapsedSec = hasDetectedAudio
        ? Math.floor((Date.now() - startTimeMs) / 1000)
        : 0;
      chrome.runtime
        .sendMessage({
          type: 'RECORDING_TICK',
          elapsedSec,
          level: Number(peakLevel.toFixed(3)),
        })
        .catch(() => {});
    }, 500);
  } catch (err) {
    console.error('[TabCast Offscreen] Capture error:', err);
    cleanupAudioGraph();
    mp3Encoder = null;
    chrome.runtime
      .sendMessage({ type: 'RECORDING_ERROR', error: err?.message })
      .catch(() => {});
  }
}

function finishAndExport() {
  if (isStopping || !mp3Encoder) return;
  isStopping = true;

  const tail = mp3Encoder.flush();
  if (tail.length > 0) {
    mp3Chunks.push(new Uint8Array(tail));
  }

  const blob = new Blob(mp3Chunks, { type: 'audio/mp3' });
  const blobUrl = URL.createObjectURL(blob);

  cleanupAudioGraph();
  mp3Encoder = null;
  mp3Chunks = [];

  chrome.runtime
    .sendMessage({
      type: 'DOWNLOAD_MP3',
      blobUrl,
      tabTitle: currentTabTitle,
    })
    .catch(() => {
      URL.revokeObjectURL(blobUrl);
    });
}

function discardRecording() {
  isStopping = true;
  cleanupAudioGraph();
  mp3Encoder = null;
  mp3Chunks = [];
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'OFFSCREEN_START') {
    startEncoding(msg.streamId, msg.tabTitle);
  } else if (msg.type === 'OFFSCREEN_STOP') {
    finishAndExport();
  } else if (msg.type === 'OFFSCREEN_DISCARD') {
    discardRecording();
  } else if (msg.type === 'REVOKE_BLOB_URL' && msg.blobUrl) {
    URL.revokeObjectURL(msg.blobUrl);
  }
});
`;

  const files: GeneratedFile[] = [
    {
      path: 'manifest.json',
      language: 'json',
      description: 'Manifest V3 权限声明（tabCapture / offscreen / downloads）与交互模式入口配置',
      content: manifestContent,
    },
    {
      path: 'background.js',
      language: 'javascript',
      description: 'Service Worker：管理流 ID 获取、角标计时刷新与 MP3 文件下载',
      content: backgroundContent,
    },
    {
      path: 'offscreen.html',
      language: 'html',
      description: '离屏音频宿主页面，在本地加载 lame.min.js 满足 MV3 CSP 安全策略',
      content: offscreenHtml,
    },
    {
      path: 'offscreen.js',
      language: 'javascript',
      description: '核心音频管线：捕获标签页流、直连扬声器防静音、实时编码 MP3 并导出',
      content: offscreenJs,
    },
    {
      path: 'pcm-processor.js',
      language: 'javascript',
      description: 'AudioWorklet 线程脚本：低延迟提取立体声 Float32 PCM 样本',
      content: pcmProcessorContent,
    },
  ];

  if (config.mode === 'popup') {
    const popupHtml = `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeName}</title>
    <link rel="stylesheet" href="popup.css" />
  </head>
  <body>
    <main class="panel">
      <header class="header">
        <span class="title">${safeName}</span>
        <span class="meta">${config.bitrate} kbps · MP3</span>
      </header>

      <section class="meter-box">
        <div class="timer" id="timer">00:00</div>
        <div class="status-text" id="statusText">准备录制当前播放的标签页音频</div>
        <div class="bar-track">
          <div class="bar-fill" id="levelBar"></div>
        </div>
      </section>

      <div class="actions">
        <button id="toggleBtn" class="btn-primary">开始录制 MP3</button>
        <button id="discardBtn" class="btn-secondary" hidden>丢弃</button>
      </div>
    </main>
    <script src="popup.js"></script>
  </body>
</html>
`;

    const popupCss = `* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}
body {
  width: 300px;
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif;
  background: #ffffff;
  color: #0f172a;
}
.panel {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid #e2e8f0;
  padding-bottom: 10px;
}
.title {
  font-size: 13px;
  font-weight: 600;
}
.meta {
  font-size: 11px;
  color: #64748b;
  font-variant-numeric: tabular-nums;
}
.meter-box {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.timer {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 26px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
}
.status-text {
  font-size: 12px;
  color: #475569;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bar-track {
  height: 4px;
  background: #e2e8f0;
  border-radius: 2px;
  overflow: hidden;
  margin-top: 4px;
}
.bar-fill {
  height: 100%;
  width: 0%;
  background: #dc2626;
  transition: width 120ms ease-out;
}
.actions {
  display: flex;
  gap: 8px;
}
.btn-primary {
  flex: 1;
  border: none;
  border-radius: 6px;
  padding: 9px 12px;
  font-size: 13px;
  font-weight: 600;
  color: #ffffff;
  background: #0f172a;
  cursor: pointer;
}
.btn-primary.recording {
  background: #dc2626;
}
.btn-secondary {
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  padding: 9px 12px;
  font-size: 13px;
  font-weight: 500;
  color: #334155;
  background: #ffffff;
  cursor: pointer;
}
`;

    const popupJs = `const timerEl = document.getElementById('timer');
const statusEl = document.getElementById('statusText');
const levelEl = document.getElementById('levelBar');
const toggleBtn = document.getElementById('toggleBtn');
const discardBtn = document.getElementById('discardBtn');

let isRecording = false;

function formatTimer(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

function renderState(state) {
  isRecording = Boolean(state.isRecording);
  timerEl.textContent = formatTimer(state.elapsedSec || 0);
  if (isRecording) {
    statusEl.textContent = '正在录制：' + (state.tabTitle || '当前标签页');
    toggleBtn.textContent = '停止并保存 MP3';
    toggleBtn.classList.add('recording');
    discardBtn.hidden = false;
    const pct = Math.min(100, Math.round((state.level || 0) * 180));
    levelEl.style.width = pct + '%';
  } else {
    statusEl.textContent = '准备录制当前播放的标签页音频';
    toggleBtn.textContent = '开始录制 MP3';
    toggleBtn.classList.remove('recording');
    discardBtn.hidden = true;
    levelEl.style.width = '0%';
  }
}

chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
  if (res) renderState(res);
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'RECORDING_TICK') {
    timerEl.textContent = formatTimer(msg.elapsedSec || 0);
    const pct = Math.min(100, Math.round((msg.level || 0) * 180));
    levelEl.style.width = pct + '%';
  }
});

toggleBtn.addEventListener('click', () => {
  if (!isRecording) {
    toggleBtn.disabled = true;
    chrome.runtime.sendMessage({ type: 'POPUP_START' }, (res) => {
      toggleBtn.disabled = false;
      if (res && res.ok) {
        chrome.runtime.sendMessage({ type: 'GET_STATE' }, (s) => s && renderState(s));
      } else if (res && res.error) {
        statusEl.textContent = res.error;
      }
    });
  } else {
    chrome.runtime.sendMessage({ type: 'POPUP_STOP' }, () => {
      renderState({ isRecording: false, elapsedSec: 0, level: 0 });
    });
  }
});

discardBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'POPUP_DISCARD' }, () => {
    renderState({ isRecording: false, elapsedSec: 0, level: 0 });
  });
});
`;

    files.push(
      {
        path: 'popup.html',
        language: 'html',
        description: '扩展程序弹窗控制面板（实时计时、电平条、保存/丢弃操作）',
        content: popupHtml,
      },
      {
        path: 'popup.css',
        language: 'css',
        description: '弹窗控制面板样式',
        content: popupCss,
      },
      {
        path: 'popup.js',
        language: 'javascript',
        description: '弹窗交互逻辑：同步后台录制状态，控制起停',
        content: popupJs,
      }
    );
  }

  return files;
}
