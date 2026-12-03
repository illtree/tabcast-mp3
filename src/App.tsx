import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  Mic,
  Music,
  Pause,
  Play,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ExtensionConfig,
  ExtensionMode,
  generateExtensionFiles,
  Mp3Bitrate,
} from './extensionGenerator';
import { buildExtensionZip } from './zipBuilder';
import { SandboxAudioSession } from './audioSandbox';

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatBadgeTime(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function App() {
  const [config, setConfig] = useState<ExtensionConfig>({
    name: 'TabCast MP3 Recorder',
    mode: 'one-click',
    bitrate: 192,
    autoTrimSilence: true,
    keepAudioAudible: true,
  });

  const files = useMemo(() => generateExtensionFiles(config), [config]);
  const [selectedPath, setSelectedPath] = useState<string>('manifest.json');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [isZipping, setIsZipping] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);

  // Ensure selected file exists when mode switches
  useEffect(() => {
    if (!files.some((f) => f.path === selectedPath)) {
      setSelectedPath('manifest.json');
    }
  }, [files, selectedPath]);

  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0];

  // Live MP3 Sandbox & Chrome Toolbar Simulator state
  const sessionRef = useRef<SandboxAudioSession | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [audioSourceKind, setAudioSourceKind] = useState<'synth' | 'file'>('synth');
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [uploadedFileUrl, setUploadedFileUrl] = useState<string>('');
  const [isPlayingDemo, setIsPlayingDemo] = useState(false);

  const [isPopupOpen, setIsPopupOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [waitingForAudio, setWaitingForAudio] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [encodedBytes, setEncodedBytes] = useState(0);
  const [level, setLevel] = useState(0);
  const [recordedMp3Url, setRecordedMp3Url] = useState<string | null>(null);
  const [recordedSize, setRecordedSize] = useState<number>(0);
  const [simError, setSimError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      sessionRef.current?.dispose();
      if (uploadedFileUrl) URL.revokeObjectURL(uploadedFileUrl);
      if (recordedMp3Url) URL.revokeObjectURL(recordedMp3Url);
    };
  }, []);

  const getSession = () => {
    if (!sessionRef.current) {
      sessionRef.current = new SandboxAudioSession();
    }
    return sessionRef.current;
  };

  const handleTogglePlayback = async () => {
    setSimError(null);
    try {
      const session = getSession();
      await session.initGraph(
        audioSourceKind === 'file' ? audioElRef.current : null,
        config.keepAudioAudible
      );

      if (audioSourceKind === 'synth') {
        if (isPlayingDemo) {
          session.stopDemoSynth();
          setIsPlayingDemo(false);
        } else {
          session.startDemoSynth(config.keepAudioAudible);
          setIsPlayingDemo(true);
        }
      } else if (audioElRef.current) {
        if (audioElRef.current.paused) {
          await audioElRef.current.play();
          setIsPlayingDemo(true);
        } else {
          audioElRef.current.pause();
          setIsPlayingDemo(false);
        }
      }
    } catch (err) {
      setSimError(err instanceof Error ? err.message : '音频播放初始化失败');
    }
  };

  const handleLocalFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (uploadedFileUrl) URL.revokeObjectURL(uploadedFileUrl);
    const nextUrl = URL.createObjectURL(file);
    sessionRef.current?.stopDemoSynth();
    setIsPlayingDemo(false);
    setAudioSourceKind('file');
    setUploadedFileName(file.name);
    setUploadedFileUrl(nextUrl);
  };

  const handleStartSimRecording = async () => {
    setSimError(null);
    try {
      const session = getSession();
      await session.initGraph(
        audioSourceKind === 'file' ? audioElRef.current : null,
        config.keepAudioAudible
      );

      if (recordedMp3Url) {
        URL.revokeObjectURL(recordedMp3Url);
        setRecordedMp3Url(null);
      }

      setElapsedSec(0);
      setEncodedBytes(0);
      setLevel(0);
      setWaitingForAudio(config.autoTrimSilence);
      setIsRecording(true);

      await session.startRecording(config.bitrate, config.autoTrimSilence, {
        onProgress: (stats) => {
          setElapsedSec(stats.elapsedSec);
          setEncodedBytes(stats.encodedBytes);
          setLevel(stats.level);
          setWaitingForAudio(stats.waitingForAudio);
        },
      });
    } catch (err) {
      setIsRecording(false);
      setSimError(err instanceof Error ? err.message : '启动 MP3 编码器失败');
    }
  };

  const handleStopSimRecording = (discard = false) => {
    const session = sessionRef.current;
    if (!session) return;
    const blob = session.stopRecording();
    setIsRecording(false);
    setWaitingForAudio(false);
    setLevel(0);

    if (!discard && blob && blob.size > 0) {
      const url = URL.createObjectURL(blob);
      setRecordedMp3Url(url);
      setRecordedSize(blob.size);
    } else if (discard) {
      setElapsedSec(0);
      setEncodedBytes(0);
    }
  };

  const handleToolbarIconClick = () => {
    if (config.mode === 'one-click') {
      if (!isRecording) {
        handleStartSimRecording();
      } else {
        handleStopSimRecording(false);
      }
    } else {
      setIsPopupOpen((prev) => !prev);
    }
  };

  const handleDownloadZip = async () => {
    setZipError(null);
    setIsZipping(true);
    try {
      const blob = await buildExtensionZip(config);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tabcast-mp3-${config.mode}-${config.bitrate}k.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setZipError(err instanceof Error ? err.message : '打包扩展压缩包失败');
    } finally {
      setIsZipping(false);
    }
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopiedPath(activeFile.path);
      setTimeout(() => setCopiedPath(null), 1800);
    } catch {
      setCopiedPath(null);
    }
  };

  const totalZipFiles = files.length + 4; // + lame.min.js + 3 PNG icons
  const codeLines = activeFile.content.split('\n');

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-8 px-6 py-3.5">
          <a
            href="#builder"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            TabCast MP3
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a
              href="#builder"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              构建配置
            </a>
            <a
              href="#simulator"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              交互演示
            </a>
            <a
              href="#source"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              源码审查
            </a>
            <a
              href="#install"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              安装步骤
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleDownloadZip}
              disabled={isZipping}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{isZipping ? '正在打包...' : '下载扩展包 (.zip)'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-6 py-10 space-y-16">
        {/* Section 1: Builder & Live Chrome Toolbar Simulator */}
        <section id="builder" className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left: Configuration Controls */}
          <div className="lg:col-span-5 flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
            <div className="space-y-6">
              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-500">
                  Manifest V3 · tabCapture + Offscreen + lamejs
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
                  网页音视频一键录制为 MP3
                </h1>
                <p className="text-sm leading-relaxed text-slate-600">
                  已为你生成完整的 Chrome 扩展程序源码，并已在工作区{' '}
                  <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded text-slate-800">
                    extension/
                  </code>{' '}
                  目录就绪。你也可以调整下方参数后直接打包下载加载使用。
                </p>
              </div>

              {/* Config Form */}
              <div className="space-y-5 border-t border-slate-100 pt-5">
                <div>
                  <label
                    htmlFor="ext-name"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    扩展名称
                  </label>
                  <input
                    id="ext-name"
                    type="text"
                    value={config.name}
                    onChange={(e) => setConfig({ ...config, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-slate-400 focus:bg-white focus:outline-none"
                    placeholder="TabCast MP3 Recorder"
                  />
                </div>

                <div>
                  <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                    操作模式
                  </span>
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                    {(
                      [
                        { id: 'one-click', label: '一键开关模式' },
                        { id: 'popup', label: '控制面板模式' },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setIsPopupOpen(false);
                          setConfig({ ...config, mode: item.id as ExtensionMode });
                        }}
                        className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          config.mode === item.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1.5 text-xs text-slate-500">
                    {config.mode === 'one-click'
                      ? '点一下扩展图标立即开始录音，再点一下停止并保存 MP3。'
                      : '点扩展图标弹出状态面板，可查看实时计时、电平条或选择丢弃录音。'}
                  </p>
                </div>

                <div>
                  <span className="block text-xs font-semibold text-slate-700 mb-1.5">
                    MP3 输出比特率
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
                    {([128, 192, 320] as Mp3Bitrate[]).map((kbps) => (
                      <button
                        key={kbps}
                        type="button"
                        onClick={() => setConfig({ ...config, bitrate: kbps })}
                        className={`rounded-md px-3 py-1.5 text-xs font-mono font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          config.bitrate === kbps
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {kbps} kbps
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-3 pt-1">
                  <label className="flex items-start justify-between gap-4 cursor-pointer">
                    <div>
                      <span className="block text-xs font-semibold text-slate-800">
                        自动跳过开头静音
                      </span>
                      <span className="block text-xs text-slate-500">
                        先点录音再按播放时，检测到有效音频再开始编码
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.autoTrimSilence}
                      onChange={(e) =>
                        setConfig({ ...config, autoTrimSilence: e.target.checked })
                      }
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-slate-900 cursor-pointer"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-4 cursor-pointer">
                    <div>
                      <span className="block text-xs font-semibold text-slate-800">
                        录制时保持网页正常发声
                      </span>
                      <span className="block text-xs text-slate-500">
                        将捕获流回接到扬声器，防止 tabCapture 导致页面静音
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.keepAudioAudible}
                      onChange={(e) =>
                        setConfig({ ...config, keepAudioAudible: e.target.checked })
                      }
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-slate-900 cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="mt-6 border-t border-slate-100 pt-5 space-y-2.5">
              <button
                type="button"
                onClick={handleDownloadZip}
                disabled={isZipping}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Download className="h-4 w-4" />
                <span>{isZipping ? '正在打包扩展文件...' : '下载 Chrome 扩展压缩包 (.zip)'}</span>
              </button>
              {zipError && <p className="text-xs text-red-600">{zipError}</p>}
              <p className="text-center text-xs text-slate-500 font-mono tabular-nums">
                {config.mode === 'one-click' ? '一键开关' : '弹窗面板'} · {config.bitrate} kbps · 共{' '}
                {totalZipFiles} 个打包文件
              </p>
            </div>
          </div>

          {/* Right: Interactive Chrome Toolbar & Live MP3 Encoder Testbench */}
          <div
            id="simulator"
            className="lg:col-span-7 flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden"
          >
            {/* Simulated Chrome Toolbar */}
            <div className="relative border-b border-slate-200 bg-slate-100 px-4 py-3">
              <div className="flex items-center gap-3">
                <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                  <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                  <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                  <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                </div>

                <div className="flex-1 min-w-0 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 font-mono truncate">
                  https://media.example.com/playback-session
                </div>

                {/* Simulated Pinned Extension Action Button */}
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={handleToolbarIconClick}
                    title={
                      config.mode === 'one-click'
                        ? isRecording
                          ? '点击停止并导出 MP3'
                          : '点击立即开始录制当前页面音频'
                        : '打开扩展控制面板'
                    }
                    className={`relative flex h-9 w-9 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                      isRecording
                        ? 'border-red-300 bg-red-50 text-red-700'
                        : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <Mic className="h-4 w-4" />
                    {isRecording && (
                      <span className="absolute -bottom-1 -right-1 rounded bg-red-600 px-1 py-0.5 text-[10px] font-mono font-semibold leading-none text-white tabular-nums">
                        {waitingForAudio ? 'REC' : formatBadgeTime(elapsedSec)}
                      </span>
                    )}
                  </button>

                  {/* Simulated Popup Window when mode === 'popup' */}
                  {config.mode === 'popup' && isPopupOpen && (
                    <div className="absolute right-0 top-11 z-20 w-[290px] rounded-xl border border-slate-200 bg-white p-4 shadow-lg">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 mb-3">
                        <span className="text-xs font-semibold text-slate-900 truncate max-w-[170px]">
                          {config.name || 'TabCast MP3'}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                          {config.bitrate} kbps · MP3
                        </span>
                      </div>

                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 mb-3 space-y-1.5">
                        <div className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                          {formatClock(elapsedSec)}
                        </div>
                        <div className="text-xs text-slate-600 truncate">
                          {isRecording
                            ? waitingForAudio
                              ? '等待网页音频信号...'
                              : '正在录制模拟标签页音频'
                            : '点击下方按钮开始录制'}
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className="h-full bg-red-600 transition-[width] duration-150"
                            style={{ width: `${Math.min(100, Math.round(level * 220))}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            isRecording
                              ? handleStopSimRecording(false)
                              : handleStartSimRecording()
                          }
                          className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                            isRecording
                              ? 'bg-red-600 hover:bg-red-700'
                              : 'bg-slate-900 hover:bg-slate-800'
                          }`}
                        >
                          {isRecording ? '停止并保存 MP3' : '开始录制 MP3'}
                        </button>
                        {isRecording && (
                          <button
                            type="button"
                            onClick={() => handleStopSimRecording(true)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                            title="丢弃本次录音"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Simulated Media Page Body */}
            <div className="flex-1 flex flex-col justify-between p-6 space-y-6">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      在线编码管线测试台
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      先点击下方播放测试音频，再点击右上角扩展图标，体验与真实扩展相同的 AudioWorklet + lamejs 实时 MP3 编码。
                    </p>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (isPlayingDemo && audioElRef.current) {
                          audioElRef.current.pause();
                          setIsPlayingDemo(false);
                        }
                        setAudioSourceKind('synth');
                      }}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        audioSourceKind === 'synth'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      内置合成音轨
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        audioSourceKind === 'file'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Upload className="h-3 w-3" />
                      <span>本地音视频</span>
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="audio/*,video/*"
                      onChange={handleLocalFileChange}
                      className="hidden"
                    />
                  </div>
                </div>

                {/* Mock Media Player Surface */}
                <div className="rounded-xl border border-slate-200 bg-slate-900 p-5 text-white space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-800 text-slate-200 shrink-0">
                        <Music className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">
                          {audioSourceKind === 'synth'
                            ? 'Web Audio 实时和弦测试流'
                            : uploadedFileName || '未选择本地文件'}
                        </p>
                        <p className="text-xs text-slate-400">
                          {config.keepAudioAudible ? (
                            <span className="inline-flex items-center gap-1">
                              <Volume2 className="h-3 w-3" /> 扬声器直通已开启
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              <VolumeX className="h-3 w-3" /> 静默后台录制模式
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleTogglePlayback}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isPlayingDemo ? (
                          <>
                            <Pause className="h-3.5 w-3.5" />
                            <span>暂停播放</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5" />
                            <span>播放测试源</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          isRecording
                            ? handleStopSimRecording(false)
                            : handleStartSimRecording()
                        }
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isRecording
                            ? 'bg-red-600 hover:bg-red-700'
                            : 'bg-slate-700 hover:bg-slate-600'
                        }`}
                      >
                        {isRecording ? (
                          <>
                            <Square className="h-3.5 w-3.5" />
                            <span>停止并导出</span>
                          </>
                        ) : (
                          <>
                            <Mic className="h-3.5 w-3.5" />
                            <span>模拟点图标录音</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {uploadedFileUrl && (
                    <audio
                      ref={audioElRef}
                      src={uploadedFileUrl}
                      onEnded={() => setIsPlayingDemo(false)}
                      className="hidden"
                    />
                  )}

                  {/* Real-time Encoder Metrics Row */}
                  <div className="grid grid-cols-3 gap-4 border-t border-slate-800 pt-4">
                    <div>
                      <span className="block text-[11px] text-slate-400">录制时长</span>
                      <span className="font-mono text-lg font-semibold tabular-nums">
                        {formatClock(elapsedSec)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-slate-400">已编码 MP3 体积</span>
                      <span className="font-mono text-lg font-semibold tabular-nums">
                        {formatBytes(encodedBytes)}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11px] text-slate-400">输入电平</span>
                      <div className="mt-2 h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-red-500 transition-[width] duration-150"
                          style={{ width: `${Math.min(100, Math.round(level * 220))}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {isRecording && waitingForAudio && (
                    <p className="text-xs text-amber-300">
                      已开启“自动跳过开头静音”，正在等待音频信号进入后再写入 MP3 帧...
                    </p>
                  )}
                  {simError && <p className="text-xs text-red-400">{simError}</p>}
                </div>
              </div>

              {/* Recorded MP3 Output Box */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                {recordedMp3Url ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 flex-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                        <span>编码完成</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-slate-600 tabular-nums">
                          {formatBytes(recordedSize)}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-slate-600 tabular-nums">
                          {config.bitrate} kbps MP3
                        </span>
                      </div>
                      <audio controls src={recordedMp3Url} className="w-full h-9" />
                    </div>
                    <a
                      href={recordedMp3Url}
                      download={`sample-${config.bitrate}k.mp3`}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>下载试录 MP3</span>
                    </a>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    录音停止后，生成的真实 `.mp3` 试听播放器与下载链接会显示在这里。
                  </p>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Source File Inspector */}
        <section id="source" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-900">
                扩展源码审查
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                所有文件已根据左侧配置实时生成，与工作区 <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">extension/</code> 及下载的压缩包完全一致。
              </p>
            </div>
            <span className="text-xs text-slate-500 font-mono">
              另附本地依赖 lame.min.js 与 icons/icon&#123;16,48,128&#125;.png
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 rounded-xl border border-slate-200 bg-white overflow-hidden">
            {/* File List Sidebar */}
            <aside className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50 p-3 space-y-1">
              {files.map((file) => {
                const active = file.path === activeFile.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedPath(file.path)}
                    className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-mono transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white font-semibold'
                        : 'text-slate-700 hover:bg-slate-200/70'
                    }`}
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{file.path}</span>
                  </button>
                );
              })}
            </aside>

            {/* Code Viewport */}
            <div className="lg:col-span-9 flex flex-col bg-slate-950 text-slate-100">
              <div className="flex items-center justify-between gap-4 border-b border-slate-800 px-4 py-3">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold text-white truncate">
                    {activeFile.path}
                  </div>
                  <div className="text-xs text-slate-400 truncate mt-0.5">
                    {activeFile.description}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedPath === activeFile.path ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>复制源码</span>
                    </>
                  )}
                </button>
              </div>

              <div className="max-h-[480px] overflow-auto p-4 font-mono text-xs leading-6">
                <table className="w-full border-collapse">
                  <tbody>
                    {codeLines.map((line, idx) => (
                      <tr key={idx} className="hover:bg-slate-900/70">
                        <td className="select-none pr-4 text-right text-slate-600 tabular-nums w-10 align-top">
                          {idx + 1}
                        </td>
                        <td className="whitespace-pre text-slate-100">{line || ' '}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Installation Steps */}
        <section id="install" className="space-y-5 border-t border-slate-200 pt-10">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              在 Chrome 中加载并运行
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              无需上架商店，开启开发者模式即可在本地长期使用。
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
              <div className="text-xs font-mono font-semibold text-slate-500">01</div>
              <h3 className="text-sm font-semibold text-slate-900">准备扩展文件夹</h3>
              <p className="text-xs leading-relaxed text-slate-600">
                点击右上角「下载扩展包 (.zip)」并解压到本地文件夹，或直接使用本项目根目录中的{' '}
                <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">extension/</code>{' '}
                目录。
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
              <div className="text-xs font-mono font-semibold text-slate-500">02</div>
              <h3 className="text-sm font-semibold text-slate-900">加载已解压的扩展程序</h3>
              <p className="text-xs leading-relaxed text-slate-600">
                在 Chrome 地址栏访问{' '}
                <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">
                  chrome://extensions/
                </code>
                ，打开右上角「开发者模式」，点击「加载已解压的扩展程序」并选中该文件夹。
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2">
              <div className="text-xs font-mono font-semibold text-slate-500">03</div>
              <h3 className="text-sm font-semibold text-slate-900">固定图标并开始录音</h3>
              <p className="text-xs leading-relaxed text-slate-600">
                点击浏览器右上角拼图图标将扩展固定到工具栏。播放网页音视频时点击扩展图标即可开始录制，再次点击自动保存为{' '}
                <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">.mp3</code>。
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-6 py-5 text-xs text-slate-500">
          <span>TabCast MP3 · Chrome Manifest V3 音频录制扩展工作台</span>
          <span className="inline-flex items-center gap-1.5 font-mono">
            <FolderOpen className="h-3.5 w-3.5" />
            <span>本地扩展路径: /extension</span>
          </span>
        </div>
      </footer>
    </div>
  );
}
