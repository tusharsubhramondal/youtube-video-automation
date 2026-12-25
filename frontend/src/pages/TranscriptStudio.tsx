import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  FileText,
  Film,
  Sparkles,
  Download,
  Trash2,
  Music,
  Upload,
  Loader2,
  Play,
  CheckCircle2,
  AlertTriangle,
  Smartphone,
  Monitor,
  Square,
  Copy,
  Check,
  Hash,
  Scissors,
} from 'lucide-react';
import {
  transcriptStudioService,
  OutroChannel,
  TranscriptJobState,
  TranscriptSocialMetadata,
  TranscriptVideoItem,
} from '../services/api';
import { Card } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';

function formatSecMmSs(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function parseTimeToSec(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  const parts = trimmed.split(':').map((p) => p.trim());
  if (parts.length === 2 && parts.every((p) => /^\d+(\.\d+)?$/.test(p))) {
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    return Number.isFinite(mins) && Number.isFinite(secs) ? mins * 60 + secs : null;
  }
  if (parts.length === 3 && parts.every((p) => /^\d+(\.\d+)?$/.test(p))) {
    const hrs = Number(parts[0]);
    const mins = Number(parts[1]);
    const secs = Number(parts[2]);
    return Number.isFinite(hrs) && Number.isFinite(mins) && Number.isFinite(secs)
      ? hrs * 3600 + mins * 60 + secs
      : null;
  }
  return null;
}

const STYLE_OPTIONS = [
  { id: 'lofi_anime', label: 'Warm Lofi Anime 2D', desc: 'Golden sunset + twilight aesthetic' },
  { id: 'modern_anime', label: 'Modern Anime', desc: 'Clean cel-shaded anime scenes' },
  { id: 'ink_explainer', label: 'Ink Explainer', desc: 'Black ink sketch + red accent' },
  { id: 'cinematic', label: 'Cinematic Film', desc: 'Volumetric moody lighting' },
  { id: 'photorealistic', label: 'Photorealistic 8K', desc: 'Natural golden-hour photography' },
  { id: 'documentary', label: 'Dark Documentary', desc: 'Investigative realism + moody grade' },
];

const SAMPLE_BENGALI_TRANSCRIPT = `আমি জানি তোমাকে সব কিছু দিতে পারবো না
কিন্তু আশা করি আমার থাকাটা তোমার জীবনকে একটু সুন্দর করে তুলবে
যখন মন খারাপ থাকবে, আমি তোমার হাসির কারণ হতে চাই
কঠিন দিনগুলোকে একটু হালকা করে দিতে চাই
অনেক বছর পর পেছনে ফিরে তাকালে যেন মনে হয়
আমাকে ভালোবাসাটা তোমার জীবনের সুন্দর একটা অধ্যায় ছিল`;

export const TranscriptStudio: React.FC = () => {
  const location = useLocation();
  const [transcript, setTranscript] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [style, setStyle] = useState<string>('lofi_anime');
  const [documentaryMode, setDocumentaryMode] = useState<boolean>(false);
  const [watermark, setWatermark] = useState<string>('');
  const [captionPosition, setCaptionPosition] = useState<'center' | 'bottom' | 'none'>('center');
  const [transition, setTransition] = useState<'fade' | 'cut'>('fade');
  const [secondsPerScene, setSecondsPerScene] = useState<string>('');
  const [respectTimestamps, setRespectTimestamps] = useState<boolean>(true);
  const [stripRomanized, setStripRomanized] = useState<boolean>(true);
  const [audioMode, setAudioMode] = useState<'bgm' | 'tts'>('bgm');
  const [voiceStyle, setVoiceStyle] = useState<string>('bn-IN-TanishaaNeural');
  const [fitToAudio, setFitToAudio] = useState<boolean>(true);
  const [outroChannel, setOutroChannel] = useState<OutroChannel>('none');
  const [bgmUrl, setBgmUrl] = useState<string | null>(null);
  const [bgmName, setBgmName] = useState<string>('Soft Ambient Lofi Pad (Built-in)');
  const [bgmDuration, setBgmDuration] = useState<number | null>(null);
  const [bgmVolume, setBgmVolume] = useState<number>(0.25);
  const [isUploadingBgm, setIsUploadingBgm] = useState(false);

  // Post-render Audio / Music Remix controls for activeVideo
  const [remixMusicUrl, setRemixMusicUrl] = useState<string | null>(null);
  const [remixMusicName, setRemixMusicName] = useState<string>('Soft Ambient Lofi Pad (Built-in)');
  const [remixMusicDuration, setRemixMusicDuration] = useState<number | null>(null);
  const [remixMode, setRemixMode] = useState<'mix' | 'replace'>('mix');
  const [remixVolume, setRemixVolume] = useState<number>(0.2);
  const [isUploadingRemixMusic, setIsUploadingRemixMusic] = useState(false);
  const [isRemixing, setIsRemixing] = useState(false);
  const [remixWatermarkText, setRemixWatermarkText] = useState<string>('');
  const [isRemixingWatermark, setIsRemixingWatermark] = useState(false);
  const [verticalFitMode, setVerticalFitMode] = useState<
    'blur_fit' | 'crop_fill' | 'blur_landscape' | 'keep'
  >('blur_fit');
  const [trimStartText, setTrimStartText] = useState<string>('00:00');
  const [trimEndText, setTrimEndText] = useState<string>('');
  const [trimOutroChannel, setTrimOutroChannel] = useState<OutroChannel>('none');
  const [trimCaptionMode, setTrimCaptionMode] = useState<'auto' | 'center' | 'bottom' | 'none'>('auto');
  const [isStartingConvert, setIsStartingConvert] = useState(false);
  const [isUploadingCustomVideo, setIsUploadingCustomVideo] = useState(false);

  // On-demand Title, Description (<= 200 words) & Hashtags (<= 8)
  const [socialMeta, setSocialMeta] = useState<TranscriptSocialMetadata | null>(null);
  const [isGeneratingSocial, setIsGeneratingSocial] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [activeJob, setActiveJob] = useState<TranscriptJobState | null>(null);
  const [activeVideo, setActiveVideo] = useState<TranscriptVideoItem | null>(null);
  const [history, setHistory] = useState<TranscriptVideoItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const remixInputRef = useRef<HTMLInputElement | null>(null);
  const customVideoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    loadHistory();
    const state = location.state as {
      prefillTranscript?: string;
      prefillBgmUrl?: string;
      prefillBgmName?: string;
      prefillBgmDuration?: number;
    } | null;
    if (state?.prefillTranscript) {
      setTranscript(state.prefillTranscript);
      setRespectTimestamps(true);
    }
    if (state?.prefillBgmUrl) {
      setAudioMode('bgm');
      setBgmUrl(state.prefillBgmUrl);
      setBgmName(state.prefillBgmName || 'Cut Audio');
      setBgmDuration(state.prefillBgmDuration || null);
      setBgmVolume(1);
      setFitToAudio(true);
    }
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, []);

  useEffect(() => {
    setSocialMeta(activeVideo?.socialMetadata || null);
    setRemixWatermarkText(activeVideo?.watermark || watermark || '');
    if (activeVideo) {
      const mainDur = activeVideo.scenes?.length
        ? activeVideo.scenes.reduce((sum, s) => sum + (Number(s.durationSeconds) || 0), 0)
        : activeVideo.totalDuration || 0;
      setTrimStartText('00:00');
      setTrimEndText(formatSecMmSs(mainDur || activeVideo.totalDuration || 0));
      setTrimOutroChannel(
        activeVideo.outroChannel || (activeVideo.includeOutro ? 'fisfisbangla' : 'none')
      );
      setVerticalFitMode(activeVideo.aspectRatio === '9:16' ? 'blur_landscape' : 'blur_fit');
      setTrimCaptionMode(activeVideo.captionPosition === 'none' ? 'none' : 'auto');
    }
  }, [activeVideo?.id, activeVideo?.socialMetadata, activeVideo?.watermark]);

  const loadHistory = async () => {
    try {
      const items = await transcriptStudioService.getHistory();
      setHistory(items);
      if (items.length > 0 && !activeVideo) {
        setActiveVideo(items[0]);
      }
    } catch (err) {
      console.error('Failed to load transcript studio history:', err);
    }
  };

  const handleUploadBgm = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingBgm(true);
    setErrorMsg(null);
    try {
      const uploaded = await transcriptStudioService.uploadBgm(file);
      setBgmUrl(uploaded.url);
      setBgmName(uploaded.originalName || uploaded.filename);
      setBgmDuration(uploaded.durationSeconds || null);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to upload audio');
    } finally {
      setIsUploadingBgm(false);
    }
  };

  const startPollingJob = (job: TranscriptJobState) => {
    if (pollRef.current) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
    setActiveJob(job);

    pollRef.current = window.setInterval(async () => {
      try {
        const latest = await transcriptStudioService.getJob(job.id);
        setActiveJob(latest);

        if (latest.status === 'completed' && latest.result) {
          if (pollRef.current) window.clearInterval(pollRef.current);
          pollRef.current = null;
          setActiveVideo(latest.result);
          setHistory((prev) => [latest.result!, ...prev.filter((v) => v.id !== latest.result!.id)]);
        } else if (latest.status === 'failed') {
          if (pollRef.current) window.clearInterval(pollRef.current);
          pollRef.current = null;
          setErrorMsg(latest.error || 'Generation failed');
        }
      } catch (pollErr: any) {
        console.error('Polling error:', pollErr);
      }
    }, 1500);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transcript.trim()) return;

    setErrorMsg(null);
    try {
      const job = await transcriptStudioService.generate({
        transcript,
        aspectRatio,
        style,
        secondsPerScene: secondsPerScene ? Number(secondsPerScene) : '',
        respectTimestamps,
        stripRomanized,
        watermark,
        captionPosition,
        transition,
        audioMode,
        voiceStyle: audioMode === 'tts' ? voiceStyle : undefined,
        fitToAudio,
        includeOutro: outroChannel !== 'none',
        outroChannel,
        bgmUrl,
        bgmVolume,
        documentaryMode: documentaryMode || style === 'documentary',
      });
      startPollingJob(job);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to start generation');
    }
  };

  const handleConvertVertical = async () => {
    if (!activeVideo) return;
    const mainDur = activeVideo.scenes?.length
      ? activeVideo.scenes.reduce((sum, s) => sum + (Number(s.durationSeconds) || 0), 0)
      : activeVideo.totalDuration || 0;
    const parsedStart = trimStartText.trim() ? parseTimeToSec(trimStartText) : 0;
    const parsedEnd = trimEndText.trim() ? parseTimeToSec(trimEndText) : mainDur;

    if (parsedStart === null || parsedEnd === null) {
      setErrorMsg('Invalid trim time format. Use MM:SS (e.g. 00:00 and 01:45).');
      return;
    }
    const clampedStart = Math.max(0, parsedStart);
    const clampedEnd = Math.min(mainDur || activeVideo.totalDuration || parsedEnd, parsedEnd);
    if (clampedEnd - clampedStart < 2) {
      setErrorMsg('Trim range must be at least 2 seconds long.');
      return;
    }
    const isTrimmed =
      clampedStart > 0.25 || clampedEnd < Math.max(0, mainDur - 0.25);

    setIsStartingConvert(true);
    setErrorMsg(null);
    try {
      const job = await transcriptStudioService.convertToVertical(activeVideo.id, {
        fitMode: verticalFitMode,
        ...(isTrimmed ? { startTime: clampedStart, endTime: clampedEnd } : {}),
        outroChannel: trimOutroChannel,
        ...(trimCaptionMode !== 'auto' ? { captionPosition: trimCaptionMode } : {}),
        documentaryMode: activeVideo.style === 'documentary' || documentaryMode,
      });
      startPollingJob(job);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to trim/convert video');
    } finally {
      setIsStartingConvert(false);
    }
  };

  const handleUploadCustomVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingCustomVideo(true);
    setErrorMsg(null);
    try {
      const imported = await transcriptStudioService.importCustomVideo(file, {
        watermark: watermark.trim() || undefined,
      });
      setHistory((prev) => [imported, ...prev]);
      setActiveVideo(imported);
    } catch (err: any) {
      setErrorMsg(
        err?.response?.data?.error || err?.message || 'Failed to upload custom video (max 2GB MP4/MOV/WEBM)'
      );
    } finally {
      setIsUploadingCustomVideo(false);
      if (customVideoInputRef.current) customVideoInputRef.current.value = '';
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await transcriptStudioService.deleteVideo(id);
      setHistory((prev) => {
        const next = prev.filter((item) => item.id !== id);
        if (activeVideo?.id === id) {
          setActiveVideo(next[0] || null);
        }
        return next;
      });
    } catch (err) {
      console.error('Failed to delete video:', err);
    }
  };

  const handleUploadRemixMusic = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingRemixMusic(true);
    setErrorMsg(null);
    try {
      const uploaded = await transcriptStudioService.uploadBgm(file);
      setRemixMusicUrl(uploaded.url);
      setRemixMusicName(uploaded.originalName || uploaded.filename);
      setRemixMusicDuration(uploaded.durationSeconds || null);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to upload music file');
    } finally {
      setIsUploadingRemixMusic(false);
    }
  };

  const handleApplyRemix = async (modeOverride?: 'mix' | 'replace' | 'restore') => {
    if (!activeVideo) return;
    setIsRemixing(true);
    setErrorMsg(null);
    try {
      const updated = await transcriptStudioService.remixAudio(activeVideo.id, {
        mode: modeOverride || remixMode,
        musicUrl: remixMusicUrl,
        musicVolume: remixVolume,
      });
      setActiveVideo(updated);
      setHistory((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to remix audio');
    } finally {
      setIsRemixing(false);
    }
  };

  const handleApplyWatermarkRemix = async (clear?: boolean) => {
    if (!activeVideo) return;
    const nextWm = clear ? '' : remixWatermarkText.trim();
    if (!clear && !nextWm) {
      setErrorMsg('Please enter a watermark handle (e.g. @fisfisbangla)');
      return;
    }
    setIsRemixingWatermark(true);
    setErrorMsg(null);
    try {
      const updated = await transcriptStudioService.remixWatermark(activeVideo.id, {
        watermark: nextWm,
      });
      setActiveVideo(updated);
      setRemixWatermarkText(updated.watermark || '');
      setHistory((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to apply watermark');
    } finally {
      setIsRemixingWatermark(false);
    }
  };

  const handleGenerateSocial = async () => {
    const sourceTranscript = activeVideo?.transcript || transcript.trim();
    if (!sourceTranscript) return;

    setIsGeneratingSocial(true);
    setErrorMsg(null);
    try {
      if (activeVideo) {
        const updated = await transcriptStudioService.generateSocialMetadataForVideo(activeVideo.id, {
          outroChannel: outroChannel !== 'none' ? outroChannel : activeVideo.outroChannel,
        });
        setActiveVideo(updated);
        setHistory((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        setSocialMeta(updated.socialMetadata || null);
      } else {
        const meta = await transcriptStudioService.generateSocialMetadataFromText({
          transcript: sourceTranscript,
          outroChannel,
        });
        setSocialMeta(meta);
      }
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to generate title, description & hashtags');
    } finally {
      setIsGeneratingSocial(false);
    }
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      window.setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 1800);
    } catch { }
  };

  const isRunning =
    activeJob !== null &&
    ['queued', 'planning', 'generating_images', 'stitching'].includes(activeJob.status);

  return (
    <div className="w-full space-y-6 pb-12">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2">
            <Film className="w-6 h-6 text-brand-400" />
            Transcript Video Studio
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Paste your Bengali, Hindi, or English transcript — generates matching illustrations, burns centered captions + watermark, and stitches an MP4 with background music.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setTranscript(SAMPLE_BENGALI_TRANSCRIPT)}
        >
          Load Bengali Sample
        </Button>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-sm flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Transcript Input & Options */}
        <form onSubmit={handleGenerate} className="lg:col-span-6 xl:col-span-5 space-y-5">
          <Card className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-brand-400" />
                1. Paste Transcript
              </h3>
              <span className="text-xs text-slate-400">
                {transcript.trim() ? `${transcript.trim().split('\n').filter(Boolean).length} lines` : 'Supports বাংলা / हिंदी / English'}
              </span>
            </div>

            <textarea
              required
              rows={9}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder={`Paste your lines or story transcript here...\n\nExample:\nআমি জানি তোমাকে সব কিছু দিতে পারবো না\nকিন্তু আশা করি আমার থাকাটা তোমার জীবনকে একটু সুন্দর করে তুলবে`}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3.5 text-sm text-white leading-relaxed focus:outline-none focus:ring-2 focus:ring-brand-500 font-sans"
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {[
                { id: '9:16' as const, label: '9:16 Vertical', sub: 'Shorts / Reels', icon: Smartphone },
                { id: '16:9' as const, label: '16:9 Landscape', sub: 'YouTube HD', icon: Monitor },
                { id: '1:1' as const, label: '1:1 Square', sub: 'Instagram Feed', icon: Square },
              ].map((r) => {
                const Icon = r.icon;
                const active = aspectRatio === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setAspectRatio(r.id)}
                    className={`p-3 rounded-xl border text-left transition-all flex items-center gap-2.5 ${active
                      ? 'bg-brand-950/40 border-brand-500 text-white ring-1 ring-brand-500'
                      : 'bg-slate-950/50 border-slate-800 text-slate-400 hover:border-slate-700'
                      }`}
                  >
                    <Icon className={`w-4 h-4 ${active ? 'text-brand-400' : 'text-slate-500'}`} />
                    <div>
                      <div className="text-xs font-semibold text-white">{r.label}</div>
                      <div className="text-[10px] text-slate-400">{r.sub}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>

          <Card className="space-y-4">
            <h3 className="text-base font-semibold text-white border-b border-slate-800 pb-2">
              2. Visuals, Captions & Music
            </h3>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-2">Artwork Style</label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setStyle(opt.id);
                      if (opt.id === 'documentary') {
                        setDocumentaryMode(true);
                      }
                    }}
                    className={`p-2.5 rounded-lg border text-left transition-all ${style === opt.id
                      ? 'bg-brand-950/40 border-brand-500 text-white'
                      : 'bg-slate-950/50 border-slate-800 text-slate-400 hover:border-slate-700'
                      }`}
                  >
                    <div className="text-xs font-semibold text-white">{opt.label}</div>
                    <div className="text-[10px] text-slate-400 mt-0.5">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-950/20 border border-amber-500/30 flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                  🎬 Documentary Mode (Dates, Stats &amp; Dark Grade)
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Auto-extracts dates, years &amp; stats into top-left callout badges with cinematic dark grading.
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDocumentaryMode((v) => !v)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all shrink-0 ${
                  documentaryMode || style === 'documentary'
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {documentaryMode || style === 'documentary' ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Watermark Handle (Optional)
                </label>
                <input
                  type="text"
                  value={watermark}
                  onChange={(e) => setWatermark(e.target.value)}
                  placeholder="@YourChannelName"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Seconds per Scene (Optional)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="2.5"
                  max="12"
                  value={secondsPerScene}
                  onChange={(e) => setSecondsPerScene(e.target.value)}
                  placeholder="Auto (3.5s - 6s)"
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
            </div>

            {/* Transcript Parsing Toggles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-950/70 border border-slate-800 cursor-pointer hover:border-slate-700 transition-colors">
                <input
                  type="checkbox"
                  checked={respectTimestamps}
                  onChange={(e) => setRespectTimestamps(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-700 accent-brand-500 cursor-pointer"
                />
                <div>
                  <div className="text-xs font-semibold text-white">
                    Use MM:SS – MM:SS Timestamps
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    Reads time ranges (e.g. 00:15 – 00:26) as exact scene durations and hides timestamp labels.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-950/70 border border-slate-800 cursor-pointer hover:border-slate-700 transition-colors">
                <input
                  type="checkbox"
                  checked={stripRomanized}
                  onChange={(e) => setStripRomanized(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-700 accent-brand-500 cursor-pointer"
                />
                <div>
                  <div className="text-xs font-semibold text-white">
                    Hide (Romanized) Lines
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    Strips parenthesized transliterations like (Ami jani...) so only Bengali shows on screen.
                  </div>
                </div>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Caption Position</label>
                <select
                  value={captionPosition}
                  onChange={(e) => setCaptionPosition(e.target.value as 'center' | 'bottom' | 'none')}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-brand-500"
                >
                  <option value="center">Center Screen (Like Sample)</option>
                  <option value="bottom">Bottom Safe Zone</option>
                  <option value="none">No Subtitles (Clean Video)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Scene Transition</label>
                <select
                  value={transition}
                  onChange={(e) => setTransition(e.target.value as 'fade' | 'cut')}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm text-white focus:ring-2 focus:ring-brand-500"
                >
                  <option value="fade">Smooth Crossfade</option>
                  <option value="cut">Clean Cut</option>
                </select>
              </div>
            </div>

            {/* Audio & Sync Controls */}
            <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-1">Audio Mode</label>
                  <select
                    value={audioMode}
                    onChange={(e) => setAudioMode(e.target.value as 'bgm' | 'tts')}
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-white focus:ring-2 focus:ring-brand-500"
                  >
                    <option value="bgm">Music / Uploaded Audio Only</option>
                    <option value="tts">Auto-Generate Voiceover + Music (Synced)</option>
                  </select>
                </div>

                {audioMode === 'tts' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">Voiceover Actor</label>
                    <select
                      value={voiceStyle}
                      onChange={(e) => setVoiceStyle(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-2 text-xs text-white focus:ring-2 focus:ring-brand-500"
                    >
                      <option value="gemini:Kira">Google AI Speech • Kira (Female)</option>
                      <option value="gemini:Aoede">Google AI Speech • Aoede (Female)</option>
                      <option value="gemini:Kore">Google AI Speech • Kore (Female)</option>
                      <option value="gemini:Charon">Google AI Speech • Charon (Deep Male)</option>
                      <option value="gemini:Orus">Google AI Speech • Orus (Male)</option>
                      <option value="gemini:Puck">Google AI Speech • Puck (Lively Male)</option>
                      <option value="bn-IN-BashkarNeural">Bengali Male (Bashkar - বাংলা)</option>
                      <option value="bn-IN-TanishaaNeural">Bengali Female (Tanishaa - বাংলা)</option>
                      <option value="bn-BD-PradeepNeural">Bengali BD Male (Pradeep)</option>
                      <option value="bn-BD-NabanitaNeural">Bengali BD Female (Nabanita)</option>
                      <option value="hi-IN-MadhurNeural">Hindi Male (Madhur)</option>
                      <option value="en-US-ChristopherNeural">English Male (Christopher)</option>
                      <option value="en-US-AriaNeural">English Female (Aria)</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs text-slate-200 font-medium">
                  <Music className="w-4 h-4 text-brand-400" />
                  <span>
                    {audioMode === 'tts' ? 'BGM: ' : 'Audio/BGM: '}
                    {bgmName}
                    {bgmDuration ? ` (${bgmDuration}s)` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg"
                    onChange={handleUploadBgm}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploadingBgm}
                  >
                    {isUploadingBgm ? (
                      <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5 mr-1" />
                    )}
                    Upload MP3/WAV
                  </Button>
                  {bgmUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setBgmUrl(null);
                        setBgmDuration(null);
                        setBgmName('Soft Ambient Lofi Pad (Built-in)');
                      }}
                      className="text-xs text-slate-400 hover:text-white"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              {audioMode === 'bgm' && bgmUrl && (
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={fitToAudio}
                    onChange={(e) => setFitToAudio(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-700 accent-brand-500"
                  />
                  <span>
                    Match video length to uploaded audio{bgmDuration ? ` (${bgmDuration}s)` : ''} so audio never cuts off
                  </span>
                </label>
              )}

              <div className="flex items-center gap-3">
                <span className="text-[11px] text-slate-400 w-24">
                  {audioMode === 'tts' ? 'BGM Vol' : 'Volume'}: {Math.round(bgmVolume * 100)}%
                </span>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={bgmVolume}
                  onChange={(e) => setBgmVolume(Number(e.target.value))}
                  className="flex-1 accent-brand-500 cursor-pointer"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-950/20 border border-amber-500/30 space-y-2">
              <label className="block text-xs font-semibold text-amber-200">
                Channel Outro Card &amp; Voiceover (Optional)
              </label>
              <select
                value={outroChannel}
                onChange={(e) => setOutroChannel(e.target.value as OutroChannel)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:ring-2 focus:ring-amber-500"
              >
                <option value="none">None — Do not add channel outro</option>
                <option value="fisfisbangla">ফিসফিস (@fisfisbangla) — Cover + Voice Outro</option>
                <option value="rongintoon">রঙিনটুন (@rongintoon) — Cover + Voice Outro</option>
              </select>
              <p className="text-[11px] text-slate-400">
                {outroChannel === 'none'
                  ? 'No channel cover card or outro voiceover will be added.'
                  : outroChannel === 'fisfisbangla'
                    ? 'Appends the ফিসফিস (@fisfisbangla) cover thumbnail and Bengali outro voiceover at the end.'
                    : 'Appends the রঙিনটুন (RonginToon) cover banner and Bengali cartoon outro voiceover at the end.'}
              </p>
            </div>

            <Button type="submit" disabled={isRunning || !transcript.trim()} className="w-full py-3">
              {isRunning ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {activeJob?.message || 'Generating Video...'}
                </>
              ) : (
                <>
                  Generate Images & Stitch Video
                </>
              )}
            </Button>
          </Card>
        </form>

        {/* Center: Live Progress, Video Player & Recent History */}
        <div className="lg:col-span-6 xl:col-span-4 space-y-5">
          {activeJob && isRunning && (
            <Card className="space-y-3 border-brand-500/40">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-brand-300 flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {activeJob.message}
                </span>
                <span className="font-mono text-slate-300">{activeJob.progress}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-brand-500 to-indigo-400 transition-all duration-300"
                  style={{ width: `${activeJob.progress}%` }}
                />
              </div>

              {activeJob.scenes.length > 0 && (
                <div className="grid grid-cols-3 gap-2 pt-1">
                  {activeJob.scenes.map((sc) => (
                    <div
                      key={sc.sceneNumber}
                      className="aspect-[9/16] rounded-lg bg-slate-900 border border-slate-800 overflow-hidden relative flex items-center justify-center"
                    >
                      {sc.imageUrl ? (
                        <img
                          src={sc.imageUrl}
                          alt={`Scene ${sc.sceneNumber}`}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[10px] text-slate-500">Scene {sc.sceneNumber}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          <Card className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <Play className="w-4 h-4 text-emerald-400" />
                Video Preview
              </h3>
              {activeVideo && (
                <Badge variant="success">
                  {activeVideo.aspectRatio} • {activeVideo.totalDuration}s
                </Badge>
              )}
            </div>

            {activeVideo ? (
              <div className="space-y-4">
                <div className="rounded-xl overflow-hidden bg-black border border-slate-800 flex items-center justify-center max-h-[520px]">
                  <video
                    key={activeVideo.videoUrl}
                    src={activeVideo.videoUrl}
                    controls
                    className="max-h-[500px] w-auto"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{activeVideo.title}</p>
                    <p className="text-xs text-slate-400">
                      {activeVideo.scenes.length} scenes • {activeVideo.width}×{activeVideo.height}
                      {activeVideo.watermark ? ` • ${activeVideo.watermark}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {!activeVideo.isCustomVideo && (
                      <button
                        type="button"
                        onClick={async () => {
                          setIsStartingConvert(true);
                          setErrorMsg(null);
                          try {
                            const job = await transcriptStudioService.convertToVertical(activeVideo.id, {
                              fitMode: 'keep',
                              documentaryMode: activeVideo.style === 'documentary' || documentaryMode,
                            });
                            startPollingJob(job);
                          } catch (err: any) {
                            setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to re-render video');
                          } finally {
                            setIsStartingConvert(false);
                          }
                        }}
                        disabled={
                          isStartingConvert ||
                          Boolean(
                            activeJob &&
                              activeJob.status !== 'completed' &&
                              activeJob.status !== 'failed'
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-semibold transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {isStartingConvert ? 'Starting...' : 'Re-render (No AI)'}
                      </button>
                    )}
                    <a
                      href={activeVideo.videoUrl}
                      download={`${activeVideo.id}.mp4`}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-brand-600 hover:bg-brand-500 text-white text-xs font-semibold transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download MP4
                    </a>
                  </div>
                </div>

                {/* Trim & Create New Reels / Shorts Version without regenerating AI images */}
                {(() => {
                  const mainDur = activeVideo.scenes?.length
                    ? activeVideo.scenes.reduce((sum, s) => sum + (Number(s.durationSeconds) || 0), 0)
                    : activeVideo.totalDuration || 0;
                  const sSec = parseTimeToSec(trimStartText) ?? 0;
                  const eSec = parseTimeToSec(trimEndText) ?? mainDur;
                  let acc = 0;
                  let matchingScenes = 0;
                  activeVideo.scenes?.forEach((sc) => {
                    const d = Math.max(1, Number(sc.durationSeconds) || 4.5);
                    const ov = Math.min(acc + d, eSec) - Math.max(acc, sSec);
                    if (ov >= 0.7) matchingScenes++;
                    acc += d;
                  });
                  const clipLen = Math.max(0, Math.min(mainDur, eSec) - Math.max(0, sSec));
                  const isTrimmed = sSec > 0.25 || eSec < Math.max(0, mainDur - 0.25);

                  return (
                    <div className="p-3.5 rounded-xl bg-indigo-950/30 border border-indigo-500/30 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 text-xs font-semibold text-indigo-200">
                          <Scissors className="w-4 h-4 text-indigo-400" />
                          <span>Trim &amp; Create Reels / Shorts Video</span>
                        </div>
                        <span className="text-[10px] text-indigo-300/80">
                          Reuses AI scenes • Saves as new video
                        </span>
                      </div>

                      {activeVideo.aspectRatio === '9:16' ? (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setVerticalFitMode('blur_landscape')}
                            className={`px-2.5 py-2 rounded-lg border text-left transition-all ${
                              verticalFitMode === 'blur_landscape'
                                ? 'border-indigo-400 bg-indigo-500/20 text-white'
                                : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-white'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">16:9 Blur Frame (YouTube)</div>
                            <div className="text-[10px] text-slate-400">Blurred sides, full art</div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setVerticalFitMode('keep')}
                            className={`px-2.5 py-2 rounded-lg border text-left transition-all ${
                              verticalFitMode === 'keep'
                                ? 'border-indigo-400 bg-indigo-500/20 text-white'
                                : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-white'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">Keep 9:16</div>
                            <div className="text-[10px] text-slate-400">Trim / keep vertical</div>
                          </button>
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-2">
                          <button
                            type="button"
                            onClick={() => setVerticalFitMode('blur_fit')}
                            className={`px-2 py-2 rounded-lg border text-left transition-all ${
                              verticalFitMode === 'blur_fit'
                                ? 'border-indigo-400 bg-indigo-500/20 text-white'
                                : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-white'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">9:16 Blur Frame</div>
                            <div className="text-[10px] text-slate-400">No chars cut off</div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setVerticalFitMode('crop_fill')}
                            className={`px-2 py-2 rounded-lg border text-left transition-all ${
                              verticalFitMode === 'crop_fill'
                                ? 'border-indigo-400 bg-indigo-500/20 text-white'
                                : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-white'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">9:16 Full Crop</div>
                            <div className="text-[10px] text-slate-400">Edge-to-edge fill</div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setVerticalFitMode('keep')}
                            className={`px-2 py-2 rounded-lg border text-left transition-all ${
                              verticalFitMode === 'keep'
                                ? 'border-indigo-400 bg-indigo-500/20 text-white'
                                : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-white'
                            }`}
                          >
                            <div className="text-[11px] font-semibold">Keep {activeVideo.aspectRatio}</div>
                            <div className="text-[10px] text-slate-400">Trim same ratio</div>
                          </button>
                        </div>
                      )}

                      {/* Trim Range Inputs + Presets */}
                      <div className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-[11px] font-medium text-slate-300">
                            Cut Range (MM:SS)
                          </span>
                          <span className="text-[10px] text-indigo-300">
                            {isTrimmed ? 'Trimmed: ' : 'Full: '}
                            {formatSecMmSs(clipLen)} ({matchingScenes} scenes)
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">Start</label>
                            <input
                              type="text"
                              value={trimStartText}
                              onChange={(e) => setTrimStartText(e.target.value)}
                              placeholder="00:00"
                              className="w-full bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1.5 text-xs text-white focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-1">End</label>
                            <input
                              type="text"
                              value={trimEndText}
                              onChange={(e) => setTrimEndText(e.target.value)}
                              placeholder={formatSecMmSs(mainDur)}
                              className="w-full bg-slate-950 border border-slate-700 rounded-md px-2.5 py-1.5 text-xs text-white focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setTrimStartText('00:00');
                              setTrimEndText(formatSecMmSs(mainDur));
                            }}
                            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200"
                          >
                            Full ({formatSecMmSs(mainDur)})
                          </button>
                          {mainDur > 110 && (
                            <button
                              type="button"
                              onClick={() => {
                                setTrimStartText('00:00');
                                setTrimEndText('01:45');
                              }}
                              className="px-2 py-0.5 rounded bg-indigo-900/60 hover:bg-indigo-800/70 text-[10px] text-indigo-200 border border-indigo-500/30"
                            >
                              First 01:45 (FB / YT Hook)
                            </button>
                          )}
                          {mainDur > 65 && (
                            <button
                              type="button"
                              onClick={() => {
                                setTrimStartText('00:00');
                                setTrimEndText('01:00');
                              }}
                              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200"
                            >
                              First 01:00 (YT Shorts)
                            </button>
                          )}
                          {mainDur > 40 && (
                            <button
                              type="button"
                              onClick={() => {
                                setTrimStartText('00:00');
                                setTrimEndText('00:35');
                              }}
                              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200"
                            >
                              First 00:35 (IG Reels)
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Optional Outro Selector for the new Reel */}
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[11px] text-slate-300 shrink-0">
                          Outro Card at End
                        </label>
                        <select
                          value={trimOutroChannel}
                          onChange={(e) => setTrimOutroChannel(e.target.value as OutroChannel)}
                          className="bg-slate-900 border border-slate-700 rounded-md px-2.5 py-1 text-[11px] text-white focus:ring-2 focus:ring-indigo-500"
                        >
                          <option value="none">None (Clean cut)</option>
                          <option value="fisfisbangla">ফিসফিস (@fisfisbangla)</option>
                          <option value="rongintoon">রঙিনটুন (@rongintoon)</option>
                        </select>
                      </div>

                      {!activeVideo.isCustomVideo && (
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[11px] text-slate-300 shrink-0">
                            Subtitles on Video
                          </label>
                          <select
                            value={trimCaptionMode}
                            onChange={(e) =>
                              setTrimCaptionMode(
                                e.target.value as 'auto' | 'center' | 'bottom' | 'none'
                              )
                            }
                            className="bg-slate-900 border border-slate-700 rounded-md px-2.5 py-1 text-[11px] text-white focus:ring-2 focus:ring-indigo-500"
                          >
                            <option value="auto">Auto (Match layout)</option>
                            <option value="bottom">Bottom Subtitles</option>
                            <option value="center">Center Text</option>
                            <option value="none">No Subtitles (Clean Video)</option>
                          </select>
                        </div>
                      )}

                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        onClick={handleConvertVertical}
                        disabled={
                          isStartingConvert ||
                          Boolean(
                            activeJob &&
                              activeJob.status !== 'completed' &&
                              activeJob.status !== 'failed'
                          )
                        }
                        className="w-full"
                      >
                        {isStartingConvert ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                            Creating New Reels Video...
                          </>
                        ) : (
                          <>
                            <Smartphone className="w-3.5 h-3.5 mr-1.5" />
                            {isTrimmed
                              ? `Create New ${verticalFitMode === 'blur_landscape' ? '16:9' : verticalFitMode === 'keep' ? activeVideo.aspectRatio : '9:16'} Trimmed Video`
                              : verticalFitMode === 'blur_landscape'
                                ? 'Create 16:9 YouTube Version'
                                : verticalFitMode === 'keep'
                                  ? `Re-render Same ${activeVideo.aspectRatio} (Effects + Documentary + Thumbnail, No AI)`
                                  : 'Create 9:16 Version'}
                          </>
                        )}
                      </Button>

                      {!isTrimmed && verticalFitMode !== 'keep' && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={async () => {
                            setIsStartingConvert(true);
                            setErrorMsg(null);
                            try {
                              const job = await transcriptStudioService.convertToVertical(activeVideo.id, {
                                fitMode: 'keep',
                                outroChannel: trimOutroChannel,
                                ...(trimCaptionMode !== 'auto' ? { captionPosition: trimCaptionMode } : {}),
                                documentaryMode: activeVideo.style === 'documentary' || documentaryMode,
                              });
                              startPollingJob(job);
                            } catch (err: any) {
                              setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to re-render video');
                            } finally {
                              setIsStartingConvert(false);
                            }
                          }}
                          disabled={
                            isStartingConvert ||
                            Boolean(
                              activeJob &&
                                activeJob.status !== 'completed' &&
                                activeJob.status !== 'failed'
                            )
                          }
                          className="w-full"
                        >
                          <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                          Re-render Same Images &amp; Audio (With New Effects, No AI)
                        </Button>
                      )}
                    </div>
                  );
                })()}

                {/* Add / Mix Background Music without regenerating visuals */}
                <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Music className="w-4 h-4 text-brand-400" />
                      <span>Add / Mix Background Music (Keeps Visuals)</span>
                    </div>
                    {activeVideo.hasOriginalAudioBackup && (
                      <button
                        type="button"
                        onClick={() => handleApplyRemix('restore')}
                        disabled={isRemixing}
                        className="text-[11px] text-amber-300 hover:text-amber-200 underline disabled:opacity-50"
                      >
                        Restore Original Audio
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-[11px] text-slate-300 truncate max-w-[230px]">
                      Track: <span className="font-medium text-white">{remixMusicName}</span>
                      {remixMusicDuration ? ` (${remixMusicDuration}s)` : ''}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={remixInputRef}
                        type="file"
                        accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/mp4"
                        onChange={handleUploadRemixMusic}
                        className="hidden"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => remixInputRef.current?.click()}
                        disabled={isUploadingRemixMusic || isRemixing}
                      >
                        {isUploadingRemixMusic ? (
                          <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5 mr-1" />
                        )}
                        Upload Music
                      </Button>
                      {remixMusicUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setRemixMusicUrl(null);
                            setRemixMusicDuration(null);
                            setRemixMusicName('Soft Ambient Lofi Pad (Built-in)');
                          }}
                          className="text-[11px] text-slate-400 hover:text-white"
                        >
                          Use Lofi Pad
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                    <select
                      value={remixMode}
                      onChange={(e) => setRemixMode(e.target.value as 'mix' | 'replace')}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:ring-2 focus:ring-brand-500"
                    >
                      <option value="mix">Mix under existing voice/audio</option>
                      <option value="replace">Replace video audio completely</option>
                    </select>

                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-400 whitespace-nowrap">
                        Vol: {Math.round(remixVolume * 100)}%
                      </span>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={remixVolume}
                        onChange={(e) => setRemixVolume(Number(e.target.value))}
                        className="flex-1 accent-brand-500 cursor-pointer"
                      />
                    </div>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    onClick={() => handleApplyRemix()}
                    disabled={isRemixing || isUploadingRemixMusic}
                    className="w-full"
                  >
                    {isRemixing ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                        Mixing Audio into Video...
                      </>
                    ) : (
                      <>
                        Apply Music to Video
                      </>
                    )}
                  </Button>
                </div>

                {/* Add / Update Watermark Handle without regenerating scenes or audio */}
                <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Sparkles className="w-4 h-4 text-brand-400" />
                      <span>Add / Update Watermark Handle (Keeps Audio &amp; Scenes)</span>
                    </div>
                    {activeVideo.hasPreWatermarkBackup && activeVideo.watermark && (
                      <button
                        type="button"
                        onClick={() => handleApplyWatermarkRemix(true)}
                        disabled={isRemixingWatermark}
                        className="text-[11px] text-amber-300 hover:text-amber-200 underline disabled:opacity-50"
                      >
                        Remove Watermark
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {['@fisfisbangla', '@rongintoon'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setRemixWatermarkText(preset)}
                        className={`px-2 py-0.5 rounded-md text-[11px] border transition-colors ${
                          remixWatermarkText.trim() === preset
                            ? 'border-brand-500 bg-brand-500/20 text-brand-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={remixWatermarkText}
                      onChange={(e) => setRemixWatermarkText(e.target.value)}
                      placeholder="@fisfisbangla or @rongintoon"
                      disabled={isRemixingWatermark}
                      className="flex-1 bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-brand-500"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() => handleApplyWatermarkRemix(false)}
                      disabled={isRemixingWatermark || !remixWatermarkText.trim()}
                    >
                      {isRemixingWatermark ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                          Applying...
                        </>
                      ) : (
                        'Apply Watermark'
                      )}
                    </Button>
                  </div>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {activeVideo.scenes.map((sc) => (
                    <div
                      key={sc.sceneNumber}
                      className="flex items-center gap-2.5 p-2 rounded-lg bg-slate-950/70 border border-slate-800/80"
                    >
                      {sc.imageUrl && (
                        <img
                          src={sc.imageUrl}
                          alt={`Scene ${sc.sceneNumber}`}
                          className="w-10 h-14 object-cover rounded border border-slate-800 shrink-0"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>Scene {sc.sceneNumber}</span>
                          <span>{sc.durationSeconds}s</span>
                        </div>
                        <p className="text-xs text-white truncate">{sc.captionText}</p>
                      </div>
                      <label
                        title="Replace this scene image"
                        className="cursor-pointer px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-200 shrink-0"
                      >
                        Replace
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (!f || !activeVideo) return;
                            try {
                              const updated = await transcriptStudioService.replaceSceneImage(
                                activeVideo.id,
                                sc.sceneNumber,
                                f
                              );
                              setActiveVideo(updated);
                              setHistory((prev) =>
                                prev.map((h) => (h.id === updated.id ? updated : h))
                              );
                            } catch (err: any) {
                              setErrorMsg(
                                err?.response?.data?.error || 'Failed to replace scene image'
                              );
                            }
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="py-16 text-center text-slate-500 text-sm space-y-2">
                <Film className="w-10 h-10 mx-auto text-slate-700" />
                <p>Paste a transcript on the left and click Generate to create your video.</p>
              </div>
            )}
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2 flex-wrap">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-brand-400" />
                Recent Transcript Videos ({history.length})
              </h3>
              <div>
                <input
                  ref={customVideoInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime"
                  onChange={handleUploadCustomVideo}
                  className="hidden"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => customVideoInputRef.current?.click()}
                  disabled={isUploadingCustomVideo}
                >
                  {isUploadingCustomVideo ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                      Uploading...
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5 mr-1" />
                      Upload Custom MP4
                    </>
                  )}
                </Button>
              </div>
            </div>
            {history.length > 0 ? (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border cursor-pointer transition-colors ${activeVideo?.id === item.id
                      ? 'bg-brand-950/30 border-brand-500/60'
                      : 'bg-slate-950/50 border-slate-800 hover:border-slate-700'
                      }`}
                    onClick={() => setActiveVideo(item)}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {item.thumbnailUrl && (
                        <img
                          src={item.thumbnailUrl}
                          alt={item.title}
                          className="w-9 h-12 rounded object-cover border border-slate-800 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{item.title}</p>
                        <p className="text-[11px] text-slate-400">
                          {item.aspectRatio} • {item.isCustomVideo ? 'Custom MP4' : `${item.scenes.length} scenes`} • {item.totalDuration}s
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(item.id);
                      }}
                      className="p-1.5 text-slate-500 hover:text-rose-400 transition-colors"
                      title="Delete video"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400 py-2">
                No videos yet. Generate one from a transcript or click Upload Custom MP4 to convert 16:9 ↔ 9:16.
              </p>
            )}
          </Card>
        </div>

        {/* Right Side Space: On-Demand Title, Description (<= 200 words) & Hashtags (<= 8) */}
        <div className="lg:col-span-12 xl:col-span-3 space-y-5 xl:sticky xl:top-6">
          <Card className="space-y-3.5">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5 flex-wrap">
              <div>
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Hash className="w-4 h-4 text-amber-400" />
                  Title, Description &amp; Hashtags
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  ~200 words description &bull; max 8 hashtags
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={handleGenerateSocial}
                disabled={isGeneratingSocial || (!activeVideo?.transcript && !transcript.trim())}
                className="w-full sm:w-auto"
              >
                {isGeneratingSocial ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    {socialMeta ? 'Regenerate' : 'Generate Post Details'}
                  </>
                )}
              </Button>
            </div>

            {socialMeta ? (
              <div className="space-y-3 text-xs">
                {/* Title */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-300">Title</span>
                    <button
                      type="button"
                      onClick={() => handleCopyText('title', socialMeta.title)}
                      className="inline-flex items-center gap-1 text-[11px] text-brand-400 hover:text-brand-300"
                    >
                      {copiedField === 'title' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedField === 'title' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={socialMeta.title}
                    onChange={(e) => setSocialMeta({ ...socialMeta, title: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white focus:ring-1 focus:ring-brand-500"
                  />
                </div>

                {/* Description */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-300">
                      Description{' '}
                      <span className="text-[10px] font-normal text-slate-400">
                        ({socialMeta.description.trim() ? socialMeta.description.trim().split(/\s+/).length : 0} / 200 words)
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyText('desc', socialMeta.description)}
                      className="inline-flex items-center gap-1 text-[11px] text-brand-400 hover:text-brand-300"
                    >
                      {copiedField === 'desc' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedField === 'desc' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <textarea
                    rows={9}
                    value={socialMeta.description}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSocialMeta({
                        ...socialMeta,
                        description: val,
                        wordCount: val.trim() ? val.trim().split(/\s+/).length : 0,
                      });
                    }}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-xs text-white leading-relaxed focus:ring-1 focus:ring-brand-500"
                  />
                </div>

                {/* Hashtags */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-300">
                      Hashtags{' '}
                      <span className="text-[10px] font-normal text-slate-400">
                        ({socialMeta.hashtags.length} / 8 max)
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyText('tags', socialMeta.hashtags.join(' '))}
                      className="inline-flex items-center gap-1 text-[11px] text-brand-400 hover:text-brand-300"
                    >
                      {copiedField === 'tags' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedField === 'tags' ? 'Copied' : 'Copy Hashtags'}
                    </button>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-brand-300 font-mono leading-relaxed break-words">
                    {socialMeta.hashtags.join(' ')}
                  </div>
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    handleCopyText(
                      'all',
                      `${socialMeta.description}\n\n${socialMeta.hashtags.join(' ')}`
                    )
                  }
                  className="w-full"
                >
                  {copiedField === 'all' ? (
                    <>
                      <Check className="w-3.5 h-3.5 mr-1.5 text-emerald-400" />
                      Copied Description + Hashtags!
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 mr-1.5" />
                      Copy Description + Hashtags
                    </>
                  )}
                </Button>
              </div>
            ) : (
              <p className="text-xs text-slate-500 py-2">
                Click <strong className="text-slate-300">Generate Post Details</strong> whenever you need a ready-to-post Title, ~200-word Description, and up to 8 Hashtags for {activeVideo ? 'this video' : 'your pasted transcript'}.
              </p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
};
