import React, { useEffect, useRef, useState } from 'react';
import {
  Film,
  Upload,
  Sparkles,
  Search,
  Wand2,
  Download,
  Loader2,
  Save,
  Trash2,
  AlertTriangle,
  Volume2,
  Music,
  Video as VideoIcon,
  Image as ImageIcon,
  Globe,
  Play,
  Pause,
} from 'lucide-react';
import {
  DocumentaryProject,
  DocumentaryScene,
  documentaryStudioService,
} from '../services/api';
import { Card } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';

const GENRE_OPTIONS: { id: DocumentaryProject['genre']; label: string; desc: string }[] = [
  { id: 'historical', label: 'Historical / Archival', desc: 'Muted sepia & film grain' },
  { id: 'mystery', label: 'Mystery / Investigation', desc: 'Antaral Files dark dossier mood' },
  { id: 'geopolitics', label: 'Geopolitics / Explainer', desc: 'Crisp high-contrast newsroom look' },
  { id: 'true-crime', label: 'True Crime / Dark Case', desc: 'Noir contrast & deep shadows' },
];

const CHANNEL_OPTIONS = [
  'Antaral Files (@AntaralFiles)',
  'ফিসফিস (@FisfisBangla)',
  'রঙিনটুন (@RonginToonOfficial)',
  'None',
];

function formatSrtTime(sec: number): string {
  const s = Math.max(0, sec);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(
    2,
    '0'
  )},${String(ms).padStart(3, '0')}`;
}

function buildSrtFromScenes(scenes: DocumentaryScene[]): string {
  let cursor = 0;
  return scenes
    .map((sc, idx) => {
      const dur = Math.max(0.5, Number(sc.durationSeconds) || 5);
      const start = cursor;
      const end = cursor + dur;
      cursor = end;
      return `${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${sc.narrationText.trim()}`;
    })
    .join('\n\n');
}

function formatMmSsShort(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export const DocumentaryStudio: React.FC = () => {
  const [projects, setProjects] = useState<DocumentaryProject[]>([]);
  const [projectId, setProjectId] = useState('');
  const [title, setTitle] = useState('Pre-1971 Bengal Documentary');
  const [genre, setGenre] = useState<DocumentaryProject['genre']>('historical');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [channelName, setChannelName] = useState(CHANNEL_OPTIONS[0]);
  const [scriptText, setScriptText] = useState('');
  const [targetSceneCount, setTargetSceneCount] = useState(40);

  const [narrationAudioUrl, setNarrationAudioUrl] = useState<string>('');
  const [narrationName, setNarrationName] = useState<string>('');
  const [narrationDurationSec, setNarrationDurationSec] = useState<number>(0);
  const [bgmUrl, setBgmUrl] = useState<string>('');
  const [bgmName, setBgmName] = useState<string>('');
  const [bgmVolume, setBgmVolume] = useState<number>(0.14);

  const [scenes, setScenes] = useState<DocumentaryScene[]>([]);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isFetchingBroll, setIsFetchingBroll] = useState(false);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [generatingSceneId, setGeneratingSceneId] = useState<string | null>(null);
  const [fetchingSceneId, setFetchingSceneId] = useState<string | null>(null);
  const [isUploadingAudio, setIsUploadingAudio] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [renderJobId, setRenderJobId] = useState<string | null>(null);
  const [renderStatus, setRenderStatus] = useState<
    'idle' | 'preparing' | 'rendering_scenes' | 'concatenating' | 'completed' | 'failed'
  >('idle');
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderMessage, setRenderMessage] = useState('');
  const [renderedVideoUrl, setRenderedVideoUrl] = useState<string | null>(null);

  const narrationInputRef = useRef<HTMLInputElement | null>(null);
  const bgmInputRef = useRef<HTMLInputElement | null>(null);

  // Live Timeline Preview state
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewTime, setPreviewTime] = useState(0);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewBgmRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    documentaryStudioService
      .listProjects()
      .then(setProjects)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!renderJobId || renderStatus === 'completed' || renderStatus === 'failed') return;
    const t = setInterval(async () => {
      try {
        const st = await documentaryStudioService.getRenderStatus(renderJobId);
        setRenderStatus(st.status);
        setRenderProgress(st.progress);
        setRenderMessage(st.message);
        if (st.status === 'completed') {
          setRenderedVideoUrl(st.videoUrl || null);
          clearInterval(t);
        } else if (st.status === 'failed') {
          setErrorMsg(st.error || 'Documentary render failed');
          clearInterval(t);
        }
      } catch {
        // ignore
      }
    }, 1500);
    return () => clearInterval(t);
  }, [renderJobId, renderStatus]);

  const handleUploadNarration = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setIsUploadingAudio(true);
    setErrorMsg(null);
    try {
      const res = await documentaryStudioService.uploadAudio(f);
      setNarrationAudioUrl(res.url);
      setNarrationName(res.originalName);
      setNarrationDurationSec(res.durationSeconds);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'Audio upload failed');
    } finally {
      setIsUploadingAudio(false);
      e.target.value = '';
    }
  };

  const handleUploadBgm = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const res = await documentaryStudioService.uploadAudio(f);
      setBgmUrl(res.url);
      setBgmName(res.originalName);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'BGM upload failed');
    } finally {
      e.target.value = '';
    }
  };

  const handlePlanScenes = async () => {
    if (!scriptText.trim()) {
      setErrorMsg('Please paste your documentary script first.');
      return;
    }
    setIsPlanning(true);
    setErrorMsg(null);
    try {
      const res = await documentaryStudioService.planScenes({
        scriptText,
        genre,
        audioDurationSec: narrationDurationSec || undefined,
        targetSceneCount,
      });
      setScenes(res.scenes);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'Scene planning failed');
    } finally {
      setIsPlanning(false);
    }
  };

  const handleAutoFetchBroll = async () => {
    if (scenes.length === 0) return;
    setIsFetchingBroll(true);
    setErrorMsg(null);
    try {
      const updated = await documentaryStudioService.autoFetchBroll(scenes, true);
      setScenes(updated);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'Auto B-roll search failed');
    } finally {
      setIsFetchingBroll(false);
    }
  };

  const handleGenerateAiRemaining = async () => {
    if (scenes.length === 0) return;
    setIsGeneratingAi(true);
    setErrorMsg(null);
    try {
      const updated = await documentaryStudioService.generateAiImages(scenes, aspectRatio);
      setScenes(updated);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'AI image generation failed');
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const saved = await documentaryStudioService.saveProject({
        id: projectId || undefined,
        title,
        genre,
        aspectRatio,
        channelName,
        scriptText,
        narrationAudioUrl: narrationAudioUrl || undefined,
        narrationDurationSec: narrationDurationSec || undefined,
        bgmUrl: bgmUrl || undefined,
        bgmVolume,
        scenes,
        renderedVideoUrl: renderedVideoUrl || undefined,
      });
      setProjectId(saved.id);
      setProjects(await documentaryStudioService.listProjects());
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'Save failed');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRender = async () => {
    if (scenes.length === 0) {
      setErrorMsg('Plan scenes and attach visuals before rendering.');
      return;
    }
    setErrorMsg(null);
    setRenderedVideoUrl(null);
    setRenderStatus('preparing');
    setRenderProgress(5);
    setRenderMessage('Starting documentary render...');
    try {
      const { jobId } = await documentaryStudioService.startRender({
        id: projectId || `doc_${Date.now()}`,
        title,
        genre,
        aspectRatio,
        channelName,
        narrationAudioUrl: narrationAudioUrl || undefined,
        bgmUrl: bgmUrl || undefined,
        bgmVolume,
        scenes,
      });
      setRenderJobId(jobId);
    } catch (err: any) {
      setRenderStatus('failed');
      setErrorMsg(err?.response?.data?.error || 'Render start failed');
    }
  };

  const totalSceneSec = scenes.reduce((s, x) => s + (Number(x.durationSeconds) || 0), 0);
  const mediaFilledCount = scenes.filter((s) => Boolean(s.mediaUrl)).length;
  const videoCount = scenes.filter((s) => s.mediaType === 'video' && s.mediaUrl).length;
  const imageCount = scenes.filter((s) => s.mediaType !== 'video' && s.mediaUrl).length;
  const missingCount = Math.max(0, scenes.length - mediaFilledCount);

  // Precompute start/end timecodes for every scene
  const sceneTimings = React.useMemo(() => {
    let cursor = 0;
    return scenes.map((sc) => {
      const dur = Math.max(0.5, Number(sc.durationSeconds) || 0);
      const start = cursor;
      const end = cursor + dur;
      cursor = end;
      return { start, end, dur };
    });
  }, [scenes]);

  const activePreviewIndex = React.useMemo(() => {
    if (scenes.length === 0) return -1;
    const idx = sceneTimings.findIndex((t) => previewTime >= t.start && previewTime < t.end);
    return idx >= 0 ? idx : scenes.length - 1;
  }, [scenes.length, sceneTimings, previewTime]);

  const activePreviewScene = activePreviewIndex >= 0 ? scenes[activePreviewIndex] : null;

  // Drive preview clock (synced to narration audio if available, else timer)
  useEffect(() => {
    if (!isPreviewPlaying) return;
    if (narrationAudioUrl && previewAudioRef.current) {
      const audio = previewAudioRef.current;
      audio.play().catch(() => {});
      if (bgmUrl && previewBgmRef.current) {
        previewBgmRef.current.volume = bgmVolume;
        previewBgmRef.current.play().catch(() => {});
      }
      const onTime = () => setPreviewTime(audio.currentTime);
      const onEnded = () => setIsPreviewPlaying(false);
      audio.addEventListener('timeupdate', onTime);
      audio.addEventListener('ended', onEnded);
      return () => {
        audio.removeEventListener('timeupdate', onTime);
        audio.removeEventListener('ended', onEnded);
        audio.pause();
        previewBgmRef.current?.pause();
      };
    } else {
      const interval = setInterval(() => {
        setPreviewTime((prev) => {
          const next = prev + 0.1;
          if (next >= totalSceneSec) {
            setIsPreviewPlaying(false);
            return 0;
          }
          return next;
        });
      }, 100);
      return () => clearInterval(interval);
    }
  }, [isPreviewPlaying, narrationAudioUrl, bgmUrl, bgmVolume, totalSceneSec]);

  const seekPreviewTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(totalSceneSec || 0, sec));
    setPreviewTime(clamped);
    if (previewAudioRef.current) {
      previewAudioRef.current.currentTime = clamped;
    }
    if (previewBgmRef.current) {
      previewBgmRef.current.currentTime = clamped % Math.max(1, previewBgmRef.current.duration || 30);
    }
  };

  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 text-white shadow-lg shadow-indigo-500/20">
            <Globe className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Documentary Studio
              </h1>
              <Badge variant="info">REAL CLIPS + ARCHIVE</Badge>
            </div>
            <p className="text-sm text-slate-400">
              Auto-search free real video clips (Internet Archive, Pexels, Pixabay) + Wikimedia + AI Archival B-Roll
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex bg-slate-900 border border-slate-800 rounded-xl p-1">
            {(['16:9', '9:16'] as const).map((ar) => (
              <button
                key={ar}
                onClick={() => setAspectRatio(ar)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  aspectRatio === ar
                    ? 'bg-indigo-500 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {ar === '16:9' ? '16:9 Documentary' : '9:16 Short Doc'}
              </button>
            ))}
          </div>
          <Button variant="secondary" onClick={handleSave} disabled={isSaving}>
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : <Save className="w-4 h-4 mr-1.5" />}
            Save
          </Button>
        </div>
      </div>

      {/* Saved Projects */}
      {projects.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <span className="text-xs font-semibold text-slate-400 shrink-0">Saved:</span>
          {projects.map((p) => (
            <div
              key={p.id}
              onClick={() => {
                setProjectId(p.id);
                setTitle(p.title);
                setGenre(p.genre);
                setAspectRatio(p.aspectRatio);
                setChannelName(p.channelName);
                setScriptText(p.scriptText);
                setNarrationAudioUrl(p.narrationAudioUrl || '');
                setNarrationDurationSec(p.narrationDurationSec || 0);
                setBgmUrl(p.bgmUrl || '');
                setBgmVolume(p.bgmVolume ?? 0.14);
                setScenes(p.scenes || []);
                setRenderedVideoUrl(p.renderedVideoUrl || null);
              }}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs cursor-pointer shrink-0 ${
                projectId === p.id
                  ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-300'
                  : 'bg-slate-900 border-slate-800 text-slate-300'
              }`}
            >
              <span>{p.title}</span>
              <button
                onClick={async (e) => {
                  e.stopPropagation();
                  await documentaryStudioService.deleteProject(p.id);
                  setProjects((prev) => prev.filter((x) => x.id !== p.id));
                }}
                className="text-slate-500 hover:text-rose-400"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-sm flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT: Setup + Scenes */}
        <div className="xl:col-span-7 space-y-6">
          <Card>
            <h2 className="text-base font-semibold text-white mb-4">
              1. Documentary Type, Audio & Script
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Project Title</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Documentary Style</label>
                <select
                  value={genre}
                  onChange={(e) => setGenre(e.target.value as DocumentaryProject['genre'])}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white"
                >
                  {GENRE_OPTIONS.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Channel</label>
                <select
                  value={channelName}
                  onChange={(e) => setChannelName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white"
                >
                  {CHANNEL_OPTIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Audio Uploads */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4 p-3 rounded-xl bg-slate-900/70 border border-slate-800">
              <div>
                <div className="text-xs font-medium text-slate-300 mb-1.5 flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                  Narration Audio (e.g. Google AI Studio 8:04)
                </div>
                <input
                  ref={narrationInputRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={handleUploadNarration}
                />
                <Button
                  variant="secondary"
                  className="w-full"
                  onClick={() => narrationInputRef.current?.click()}
                  disabled={isUploadingAudio}
                >
                  {isUploadingAudio ? (
                    <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                  ) : (
                    <Upload className="w-4 h-4 mr-1.5" />
                  )}
                  {narrationDurationSec > 0
                    ? `${narrationName || 'Audio'} (${narrationDurationSec}s)`
                    : 'Upload Voiceover Audio'}
                </Button>
              </div>

              <div>
                <div className="text-xs font-medium text-slate-300 mb-1.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <Music className="w-3.5 h-3.5 text-indigo-400" />
                    Ambient BGM ({Math.round(bgmVolume * 100)}%)
                  </span>
                  <input
                    type="range"
                    min="0.05"
                    max="0.35"
                    step="0.01"
                    value={bgmVolume}
                    onChange={(e) => setBgmVolume(Number(e.target.value))}
                    className="w-20"
                  />
                </div>
                <input
                  ref={bgmInputRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={handleUploadBgm}
                />
                <Button
                  variant="secondary"
                  className="w-full"
                  onClick={() => bgmInputRef.current?.click()}
                >
                  <Upload className="w-4 h-4 mr-1.5" />
                  {bgmName ? bgmName : 'Optional BGM Track'}
                </Button>
              </div>
            </div>

            <div className="mb-3">
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs text-slate-400">
                  Documentary Script (English or বাংলা)
                </label>
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>Target Scenes:</span>
                  <input
                    type="number"
                    min={8}
                    max={120}
                    value={targetSceneCount}
                    onChange={(e) => setTargetSceneCount(Number(e.target.value) || 40)}
                    className="w-16 px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-white text-center"
                  />
                </div>
              </div>
              <textarea
                rows={5}
                value={scriptText}
                onChange={(e) => setScriptText(e.target.value)}
                placeholder="Paste your clean documentary narration script here..."
                className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-white"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={handlePlanScenes} disabled={isPlanning}>
                {isPlanning ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : (
                  <Sparkles className="w-4 h-4 mr-1.5" />
                )}
                1. Plan Scenes (Fit to Audio)
              </Button>

              <Button
                variant="secondary"
                onClick={handleAutoFetchBroll}
                disabled={isFetchingBroll || scenes.length === 0}
              >
                {isFetchingBroll ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : (
                  <Search className="w-4 h-4 mr-1.5" />
                )}
                2. Auto-Fetch Free Real Clips & Archive
              </Button>

              <Button
                variant="secondary"
                onClick={handleGenerateAiRemaining}
                disabled={isGeneratingAi || scenes.length === 0}
              >
                {isGeneratingAi ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : (
                  <Wand2 className="w-4 h-4 mr-1.5" />
                )}
                3. Fill Missing with AI Images
              </Button>
            </div>
          </Card>

          {/* Pro Documentary Timeline */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-semibold text-white">
                  2. Documentary Timeline
                </h2>
                <p className="text-xs text-slate-400">
                  {scenes.length} Scenes • {formatMmSsShort(totalSceneSec)} Total
                </p>
              </div>
              {scenes.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-medium">
                    🎬 {videoCount} Video Clips
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-medium">
                    🖼️ {imageCount} Images
                  </span>
                  {missingCount > 0 && (
                    <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 font-medium">
                      ⏳ {missingCount} Missing
                    </span>
                  )}
                </div>
              )}
            </div>

            {scenes.length === 0 ? (
              <p className="text-sm text-slate-400">
                Paste your script above and click "Plan Scenes" to break it into dynamic documentary cuts.
              </p>
            ) : (
              <div className="space-y-4">
                {/* NLE Horizontal Filmstrip & Timecode Track */}
                <div className="p-3 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                    <span>00:00</span>
                    <span>{formatMmSsShort(totalSceneSec * 0.25)}</span>
                    <span>{formatMmSsShort(totalSceneSec * 0.5)}</span>
                    <span>{formatMmSsShort(totalSceneSec * 0.75)}</span>
                    <span>{formatMmSsShort(totalSceneSec)}</span>
                  </div>
                  <div className="relative flex h-7 rounded-lg overflow-hidden bg-slate-900 border border-slate-800 gap-px">
                    {scenes.map((sc, idx) => {
                      const pct = Math.max(
                        1.2,
                        ((Number(sc.durationSeconds) || 1) / Math.max(1, totalSceneSec)) * 100
                      );
                      const isCurrent = idx === activePreviewIndex;
                      const bgClass = !sc.mediaUrl
                        ? 'bg-slate-800 hover:bg-slate-700'
                        : sc.mediaType === 'video'
                        ? 'bg-emerald-600/80 hover:bg-emerald-500'
                        : 'bg-indigo-600/80 hover:bg-indigo-500';
                      return (
                        <button
                          key={sc.id}
                          type="button"
                          onClick={() => {
                            seekPreviewTo(sceneTimings[idx]?.start || 0);
                            document
                              .getElementById(`doc-scene-row-${sc.id}`)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                          }}
                          style={{ width: `${pct}%` }}
                          title={`#${sc.sceneNumber} (${formatMmSsShort(
                            sceneTimings[idx]?.start || 0
                          )} - ${formatMmSsShort(sceneTimings[idx]?.end || 0)}) • ${
                            sc.sourceLabel || 'No Media'
                          }`}
                          className={`${bgClass} ${
                            isCurrent ? 'ring-2 ring-amber-400 z-10' : ''
                          } h-full transition-colors relative group`}
                        />
                      );
                    })}
                    {/* Live Playhead Indicator */}
                    {totalSceneSec > 0 && (
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)] pointer-events-none z-20"
                        style={{
                          left: `${Math.min(100, (previewTime / Math.max(1, totalSceneSec)) * 100)}%`,
                        }}
                      />
                    )}
                  </div>
                  {narrationDurationSec > 0 && (
                    <div className="h-2.5 rounded bg-emerald-500/20 border border-emerald-500/30 flex items-center px-2 text-[9px] font-mono text-emerald-300">
                      VOICE TRACK • {formatMmSsShort(narrationDurationSec)} ({narrationName || 'Audio'})
                    </div>
                  )}
                </div>

                {/* Scene Cards */}
                <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                  {scenes.map((sc, idx) => {
                    const timing = sceneTimings[idx] || { start: 0, end: 0, dur: sc.durationSeconds };
                    return (
                      <div
                        id={`doc-scene-row-${sc.id}`}
                        key={sc.id}
                        className="p-3 rounded-xl bg-slate-900/90 hover:bg-slate-900 border border-slate-800 hover:border-slate-700 transition-colors flex flex-col sm:flex-row gap-3.5 items-start"
                      >
                        {/* 16:9 Thumbnail Preview with Corner Type Badge */}
                        <div className="relative w-full sm:w-40 h-24 rounded-lg bg-slate-950 border border-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                          {sc.mediaUrl ? (
                            sc.mediaType === 'video' ? (
                              <video
                                src={sc.mediaUrl}
                                muted
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <img
                                src={sc.mediaUrl}
                                alt={`Scene ${sc.sceneNumber}`}
                                className="w-full h-full object-cover"
                              />
                            )
                          ) : (
                            <span className="text-[11px] text-slate-500">No Media</span>
                          )}
                          <span
                            className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide shadow ${
                              !sc.mediaUrl
                                ? 'bg-slate-800/90 text-slate-400'
                                : sc.mediaType === 'video'
                                ? 'bg-emerald-600/90 text-white'
                                : 'bg-indigo-600/90 text-white'
                            }`}
                          >
                            {!sc.mediaUrl ? 'EMPTY' : sc.mediaType === 'video' ? 'MP4' : 'IMG'}
                          </span>
                          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-white">
                            {sc.durationSeconds}s
                          </span>
                        </div>

                        <div className="flex-1 min-w-0 w-full space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 border border-indigo-500/30 font-bold text-indigo-300">
                                Scene #{sc.sceneNumber}
                              </span>
                              <span className="font-mono text-[11px] text-slate-400">
                                {formatMmSsShort(timing.start)} → {formatMmSsShort(timing.end)}
                              </span>
                              {sc.sourceLabel && (
                                <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] text-emerald-300 flex items-center gap-1">
                                  {sc.mediaType === 'video' ? (
                                    <VideoIcon className="w-3 h-3" />
                                  ) : (
                                    <ImageIcon className="w-3 h-3" />
                                  )}
                                  {sc.sourceLabel}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={fetchingSceneId === sc.id}
                                onClick={async () => {
                                  setFetchingSceneId(sc.id);
                                  setErrorMsg(null);
                                  try {
                                    const res = await documentaryStudioService.fetchSceneBroll(
                                      sc.sceneNumber,
                                      sc.brollQuery,
                                      true
                                    );
                                    setScenes((prev) =>
                                      prev.map((x, i) =>
                                        i === idx
                                          ? {
                                              ...x,
                                              prevMedia: x.mediaUrl
                                                ? {
                                                    mediaType: x.mediaType,
                                                    mediaUrl: x.mediaUrl,
                                                    sourceLabel: x.sourceLabel,
                                                  }
                                                : x.prevMedia,
                                              mediaType: res.mediaType,
                                              mediaUrl: res.mediaUrl,
                                              sourceLabel: res.sourceLabel,
                                            }
                                          : x
                                      )
                                    );
                                  } catch (err: any) {
                                    setErrorMsg(
                                      err?.response?.data?.error || 'Scene clip fetch failed'
                                    );
                                  } finally {
                                    setFetchingSceneId(null);
                                  }
                                }}
                                title="Search & fetch real clip/archive for this scene's keywords"
                                className="px-2 py-1 rounded-md bg-emerald-600/80 hover:bg-emerald-500 text-[11px] font-medium text-white flex items-center gap-1"
                              >
                                {fetchingSceneId === sc.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Search className="w-3 h-3" />
                                )}
                                Fetch Clip
                              </button>

                              <button
                                type="button"
                                disabled={generatingSceneId === sc.id}
                                onClick={async () => {
                                  setGeneratingSceneId(sc.id);
                                  setErrorMsg(null);
                                  try {
                                    const res = await documentaryStudioService.generateSceneAiImage(
                                      sc.sceneNumber,
                                      sc.imagePrompt,
                                      aspectRatio
                                    );
                                    setScenes((prev) =>
                                      prev.map((x, i) =>
                                        i === idx
                                          ? {
                                              ...x,
                                              prevMedia: x.mediaUrl
                                                ? {
                                                    mediaType: x.mediaType,
                                                    mediaUrl: x.mediaUrl,
                                                    sourceLabel: x.sourceLabel,
                                                  }
                                                : x.prevMedia,
                                              mediaType: res.mediaType,
                                              mediaUrl: res.mediaUrl,
                                              sourceLabel: res.sourceLabel,
                                            }
                                          : x
                                      )
                                    );
                                  } catch (err: any) {
                                    setErrorMsg(
                                      err?.response?.data?.error || 'AI scene image generation failed'
                                    );
                                  } finally {
                                    setGeneratingSceneId(null);
                                  }
                                }}
                                title="Generate AI archival image for this scene"
                                className="px-2 py-1 rounded-md bg-indigo-600/80 hover:bg-indigo-500 text-[11px] font-medium text-white flex items-center gap-1"
                              >
                                {generatingSceneId === sc.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Wand2 className="w-3 h-3" />
                                )}
                                AI Gen
                              </button>

                              {sc.prevMedia?.mediaUrl && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setScenes((prev) =>
                                      prev.map((x, i) => {
                                        if (i !== idx || !x.prevMedia) return x;
                                        const current = x.mediaUrl
                                          ? {
                                              mediaType: x.mediaType,
                                              mediaUrl: x.mediaUrl,
                                              sourceLabel: x.sourceLabel,
                                            }
                                          : undefined;
                                        return {
                                          ...x,
                                          mediaType: x.prevMedia.mediaType,
                                          mediaUrl: x.prevMedia.mediaUrl,
                                          sourceLabel: x.prevMedia.sourceLabel,
                                          prevMedia: current,
                                        };
                                      })
                                    );
                                  }}
                                  title="Restore previous video/image"
                                  className="px-2 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-[11px] font-medium text-amber-300"
                                >
                                  Restore Prev
                                </button>
                              )}

                              <label className="cursor-pointer px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-white">
                                Replace
                                <input
                                  type="file"
                                  accept="video/*,image/*"
                                  className="hidden"
                                  onChange={async (e) => {
                                    const f = e.target.files?.[0];
                                    if (!f) return;
                                    try {
                                      const res = await documentaryStudioService.uploadSceneMedia(f);
                                      setScenes((prev) =>
                                        prev.map((x, i) =>
                                          i === idx
                                            ? {
                                                ...x,
                                                prevMedia: x.mediaUrl
                                                  ? {
                                                      mediaType: x.mediaType,
                                                      mediaUrl: x.mediaUrl,
                                                      sourceLabel: x.sourceLabel,
                                                    }
                                                  : x.prevMedia,
                                                mediaType: res.mediaType,
                                                mediaUrl: res.mediaUrl,
                                                sourceLabel: res.sourceLabel,
                                              }
                                            : x
                                        )
                                      );
                                    } catch (err: any) {
                                      setErrorMsg(err?.response?.data?.error || 'Upload failed');
                                    }
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                            </div>
                          </div>

                          <p className="text-xs text-slate-200 leading-relaxed line-clamp-2">
                            {sc.narrationText}
                          </p>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-md px-2 py-1">
                              <Search className="w-3 h-3 text-sky-400 shrink-0" />
                              <input
                                value={sc.brollQuery}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setScenes((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, brollQuery: val } : x))
                                  );
                                }}
                                placeholder="B-roll keywords"
                                className="w-full bg-transparent text-[11px] text-sky-300 focus:outline-none"
                              />
                            </div>
                            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-md px-2 py-1">
                              <span className="text-[10px] font-semibold text-amber-400 shrink-0">
                                BADGE:
                              </span>
                              <input
                                value={sc.calloutText}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setScenes((prev) =>
                                    prev.map((x, i) => (i === idx ? { ...x, calloutText: val } : x))
                                  );
                                }}
                                placeholder="Date / Location badge"
                                className="w-full bg-transparent text-[11px] text-amber-300 focus:outline-none"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </Card>
        </div>

        {/* RIGHT: Live Timeline Preview + Render & Output */}
        <div className="xl:col-span-5 space-y-6 xl:sticky xl:top-6">
          {/* Live Timeline Preview Player */}
          {scenes.length > 0 && (
            <Card>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-semibold text-white">
                  Live Timeline Preview
                </h2>
                <span className="text-xs font-mono text-amber-300">
                  {formatMmSsShort(previewTime)} / {formatMmSsShort(totalSceneSec)}
                </span>
              </div>

              {narrationAudioUrl && (
                <audio ref={previewAudioRef} src={narrationAudioUrl} preload="metadata" />
              )}
              {bgmUrl && <audio ref={previewBgmRef} src={bgmUrl} loop preload="metadata" />}

              <div
                className={`relative w-full ${
                  aspectRatio === '9:16' ? 'max-w-[260px] mx-auto aspect-[9/16]' : 'aspect-video'
                } rounded-xl overflow-hidden bg-slate-950 border border-slate-800 mb-3`}
              >
                {activePreviewScene?.mediaUrl ? (
                  activePreviewScene.mediaType === 'video' ? (
                    <video
                      key={activePreviewScene.id}
                      src={activePreviewScene.mediaUrl}
                      autoPlay={isPreviewPlaying}
                      loop
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <img
                      key={activePreviewScene.id}
                      src={activePreviewScene.mediaUrl}
                      alt={`Preview ${activePreviewScene.sceneNumber}`}
                      className={`w-full h-full object-cover transition-transform duration-1000 ${
                        isPreviewPlaying ? 'scale-105' : 'scale-100'
                      }`}
                    />
                  )
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
                    Scene #{activePreviewScene?.sceneNumber || 1} (No Media)
                  </div>
                )}

                {/* Vignette overlay */}
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    background:
                      'radial-gradient(circle, transparent 45%, rgba(2, 6, 23, 0.72) 100%)',
                  }}
                />

                {/* Callout Badge */}
                {activePreviewScene?.calloutText && (
                  <div className="absolute top-3 left-3 px-2.5 py-1 rounded bg-black/75 border border-amber-400/50 text-[11px] font-semibold text-amber-300">
                    {activePreviewScene.calloutText}
                  </div>
                )}

                {/* Scene Counter */}
                <div className="absolute top-3 right-3 px-2 py-0.5 rounded bg-black/70 text-[10px] font-mono text-slate-200">
                  Scene #{activePreviewScene?.sceneNumber}
                </div>
              </div>

              {/* Narration Subtitle Preview */}
              {activePreviewScene?.narrationText && (
                <p className="text-xs text-slate-300 bg-slate-900/90 border border-slate-800 rounded-lg p-2.5 mb-3 line-clamp-2">
                  {activePreviewScene.narrationText}
                </p>
              )}

              {/* Play/Pause & Scrubber */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsPreviewPlaying((p) => !p)}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                >
                  {isPreviewPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5" /> Pause
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" /> Play
                    </>
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, totalSceneSec)}
                  step={0.1}
                  value={previewTime}
                  onChange={(e) => seekPreviewTo(Number(e.target.value))}
                  className="w-full accent-indigo-500"
                />
              </div>
            </Card>
          )}

          <Card>
            <h2 className="text-base font-semibold text-white mb-3">
              3. Render Documentary MP4
            </h2>
            <p className="text-xs text-slate-400 mb-4">
              Combines real `.mp4` B-roll clips, Ken Burns archival images, genre color grading, your narration audio, and ambient BGM.
            </p>

            <Button
              className="w-full"
              onClick={handleRender}
              disabled={
                scenes.length === 0 ||
                renderStatus === 'preparing' ||
                renderStatus === 'rendering_scenes' ||
                renderStatus === 'concatenating'
              }
            >
              {renderStatus === 'preparing' ||
              renderStatus === 'rendering_scenes' ||
              renderStatus === 'concatenating' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin mr-2" />
                  {renderMessage}
                </>
              ) : (
                <>
                  <Film className="w-4 h-4 mr-2" />
                  Render Documentary ({aspectRatio})
                </>
              )}
            </Button>

            {(renderStatus === 'preparing' ||
              renderStatus === 'rendering_scenes' ||
              renderStatus === 'concatenating') && (
              <div className="mt-3 w-full bg-slate-900 rounded-full h-2.5 overflow-hidden border border-slate-800">
                <div
                  className="bg-gradient-to-r from-indigo-500 to-cyan-400 h-full transition-all duration-300"
                  style={{ width: `${renderProgress}%` }}
                />
              </div>
            )}

            {renderedVideoUrl && (
              <div className="mt-5 space-y-3">
                <video
                  src={renderedVideoUrl}
                  controls
                  className="w-full rounded-xl border border-slate-800 bg-black"
                />
                <a
                  href={renderedVideoUrl}
                  download={`${title.replace(/[^a-zA-Z0-9_-]/g, '_')}.mp4`}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold"
                >
                  <Download className="w-4 h-4" />
                  Download Documentary MP4
                </a>
                <button
                  type="button"
                  onClick={() => {
                    const srt = buildSrtFromScenes(scenes);
                    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${title.replace(/[^a-zA-Z0-9_-]/g, '_')}.srt`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5 text-indigo-400" />
                  Download .srt Subtitles (YouTube CC)
                </button>
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
};
