// TabCast MP3 - Background Service Worker (one-click mode)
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
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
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
    title: "点击开始录制标签页音频 (MP3)",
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

// 一键开关模式：点击图标即开始，再点即停止并保存 MP3
chrome.action.onClicked.addListener(async (tab) => {
  if (!recordingState.isRecording) {
    await startCapture(tab);
  } else {
    await stopCapture();
  }
});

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
