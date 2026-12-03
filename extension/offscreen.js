// TabCast MP3 - Offscreen Audio Capture & Real-time MP3 Encoder
const TARGET_BITRATE = 192;
const AUTO_TRIM_SILENCE = true;
const KEEP_AUDIO_AUDIBLE = true;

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
