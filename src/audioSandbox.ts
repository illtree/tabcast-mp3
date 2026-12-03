import { Mp3Bitrate } from './extensionGenerator';

declare global {
  interface Window {
    lamejs?: {
      Mp3Encoder: new (
        channels: number,
        sampleRate: number,
        kbps: number
      ) => {
        encodeBuffer(left: Int16Array, right?: Int16Array): Int8Array;
        flush(): Int8Array;
      };
    };
  }
}

let lamePromise: Promise<void> | null = null;

export function ensureLameLoaded(): Promise<void> {
  if (window.lamejs) return Promise.resolve();
  if (lamePromise) return lamePromise;

  lamePromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/lame.min.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('加载 lame.min.js 失败'));
    document.head.appendChild(script);
  });
  return lamePromise;
}

const WORKLET_CODE = `
class SandboxPcmProcessor extends AudioWorkletProcessor {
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
registerProcessor('sandbox-pcm-processor', SandboxPcmProcessor);
`;

function floatTo16BitPCM(float32: Float32Array): Int16Array {
  const out = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export interface SandboxRecorderCallbacks {
  onProgress: (stats: { elapsedSec: number; encodedBytes: number; level: number; waitingForAudio: boolean }) => void;
}

export class SandboxAudioSession {
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private encoder: { encodeBuffer(l: Int16Array, r?: Int16Array): Int8Array; flush(): Int8Array } | null = null;
  private chunks: Uint8Array[] = [];
  private encodedBytes = 0;
  private tickTimer: number | null = null;
  private startedAt = 0;
  private peak = 0;
  private hasAudio = false;
  private demoTimer: number | null = null;
  private demoGain: GainNode | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private workletBlobUrl: string | null = null;

  async initGraph(audioElement: HTMLAudioElement | null, keepAudible: boolean) {
    if (!this.ctx) {
      this.ctx = new AudioContext();
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (audioElement && !this.mediaSource) {
      this.mediaSource = this.ctx.createMediaElementSource(audioElement);
      if (keepAudible) {
        this.mediaSource.connect(this.ctx.destination);
      }
    }
    return this.ctx;
  }

  startDemoSynth(keepAudible: boolean) {
    if (!this.ctx) return;
    this.stopDemoSynth();

    const master = this.ctx.createGain();
    master.gain.value = 0.22;
    this.demoGain = master;

    if (keepAudible) {
      master.connect(this.ctx.destination);
    }
    if (this.workletNode) {
      master.connect(this.workletNode);
    }

    const chords = [
      [261.63, 329.63, 392.0, 493.88],
      [220.0, 261.63, 329.63, 392.0],
      [174.61, 220.0, 261.63, 349.23],
      [196.0, 246.94, 293.66, 392.0],
    ];
    let step = 0;

    const triggerNote = () => {
      if (!this.ctx || !this.demoGain) return;
      const now = this.ctx.currentTime;
      const chord = chords[Math.floor(step / 4) % chords.length];
      const freq = chord[step % chord.length];
      step++;

      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);

      env.gain.setValueAtTime(0.001, now);
      env.gain.exponentialRampToValueAtTime(0.45, now + 0.03);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

      osc.connect(env);
      env.connect(this.demoGain);
      osc.start(now);
      osc.stop(now + 0.45);
    };

    triggerNote();
    this.demoTimer = window.setInterval(triggerNote, 360);
  }

  stopDemoSynth() {
    if (this.demoTimer !== null) {
      clearInterval(this.demoTimer);
      this.demoTimer = null;
    }
    if (this.demoGain) {
      this.demoGain.disconnect();
      this.demoGain = null;
    }
  }

  async startRecording(
    bitrate: Mp3Bitrate,
    autoTrimSilence: boolean,
    callbacks: SandboxRecorderCallbacks
  ) {
    await ensureLameLoaded();
    if (!this.ctx || !window.lamejs) {
      throw new Error('音频上下文或编码器尚未就绪');
    }

    const workletBlob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
    this.workletBlobUrl = URL.createObjectURL(workletBlob);
    await this.ctx.audioWorklet.addModule(this.workletBlobUrl);

    this.workletNode = new AudioWorkletNode(this.ctx, 'sandbox-pcm-processor');
    this.encoder = new window.lamejs.Mp3Encoder(2, this.ctx.sampleRate, bitrate);
    this.chunks = [];
    this.encodedBytes = 0;
    this.peak = 0;
    this.hasAudio = !autoTrimSilence;
    this.startedAt = Date.now();

    this.workletNode.port.onmessage = (e: MessageEvent<{ left: Float32Array; right: Float32Array }>) => {
      if (!this.encoder) return;
      const { left, right } = e.data;
      let localPeak = 0;
      for (let i = 0; i < left.length; i += 4) {
        const v = Math.max(Math.abs(left[i]), Math.abs(right[i]));
        if (v > localPeak) localPeak = v;
      }
      this.peak = Math.max(localPeak, this.peak * 0.72);

      if (!this.hasAudio) {
        if (localPeak > 0.002) {
          this.hasAudio = true;
          this.startedAt = Date.now();
        } else {
          return;
        }
      }

      const buf = this.encoder.encodeBuffer(floatTo16BitPCM(left), floatTo16BitPCM(right));
      if (buf.length > 0) {
        const copy = new Uint8Array(buf);
        this.chunks.push(copy);
        this.encodedBytes += copy.byteLength;
      }
    };

    const silentGain = this.ctx.createGain();
    silentGain.gain.value = 0;
    this.workletNode.connect(silentGain);
    silentGain.connect(this.ctx.destination);

    if (this.mediaSource) {
      this.mediaSource.connect(this.workletNode);
    }
    if (this.demoGain) {
      this.demoGain.connect(this.workletNode);
    }

    this.tickTimer = window.setInterval(() => {
      const elapsedSec = this.hasAudio ? Math.floor((Date.now() - this.startedAt) / 1000) : 0;
      callbacks.onProgress({
        elapsedSec,
        encodedBytes: this.encodedBytes,
        level: this.peak,
        waitingForAudio: !this.hasAudio,
      });
    }, 150);
  }

  stopRecording(): Blob | null {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    if (!this.encoder) return null;

    const tail = this.encoder.flush();
    if (tail.length > 0) {
      const tailCopy = new Uint8Array(tail);
      this.chunks.push(tailCopy);
      this.encodedBytes += tailCopy.byteLength;
    }

    const blob = new Blob(this.chunks.map((c) => c.buffer as ArrayBuffer), { type: 'audio/mp3' });

    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }
    this.encoder = null;
    this.chunks = [];
    return blob;
  }

  dispose() {
    this.stopDemoSynth();
    this.stopRecording();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.mediaSource = null;
  }
}
