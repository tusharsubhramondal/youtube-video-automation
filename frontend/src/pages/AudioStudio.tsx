import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Scissors,
  Upload,
  Play,
  Pause,
  Plus,
  Trash2,
  Download,
  Loader2,
  Sparkles,
  FileText,
  Copy,
  Check,
  ArrowRight,
  Music,
  Clock,
  AlertTriangle,
  Layers,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import {
  audioStudioService,
  AudioSegmentSpec,
  AudioStudioItem,
} from '../services/api';
import { Card } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';

function formatMmSs(sec: number, showDecimal = false): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  if (showDecimal) {
    return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
  }
  const rounded = Math.round(safe);
  return `${String(Math.floor(rounded / 60)).padStart(2, '0')}:${String(rounded % 60).padStart(2, '0')}`;
}

function parseTimeInput(raw: string): number | null {
  const clean = raw.trim();
  if (!clean) return null;
  if (/^\d+(\.\d+)?$/.test(clean)) {
    return Number(clean);
  }
  const parts = clean.split(':').map((p) => Number(p.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

export const AudioStudio: React.FC = () => {
  const navigate = useNavigate();
  const [studioMode, setStudioMode] = useState<'cut' | 'merge'>('cut');
  const [history, setHistory] = useState<AudioStudioItem[]>([]);
  const [activeAudio, setActiveAudio] = useState<AudioStudioItem | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Merge queue state
  type MergeQueueEntry =
    | { uid: string; type: 'upload'; file: File; title: string; sizeBytes: number }
    | { uid: string; type: 'history'; item: AudioStudioItem; title: string; sizeBytes: number };
  const [mergeQueue, setMergeQueue] = useState<MergeQueueEntry[]>([]);
  const mergeFilesInputRef = useRef<HTMLInputElement | null>(null);
  const [mergeTitle, setMergeTitle] = useState('');
  const [mergeGapSec, setMergeGapSec] = useState<number>(0.5);
  const [mergeNormalize, setMergeNormalize] = useState<boolean>(true);
  const [mergeOutputFormat, setMergeOutputFormat] = useState<'wav' | 'mp3'>('wav');
  const [isMerging, setIsMerging] = useState<boolean>(false);
  const [mergeSuccessMsg, setMergeSuccessMsg] = useState<string | null>(null);

  // Audio player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [previewStopAt, setPreviewStopAt] = useState<number | null>(null);

  // Cutter state
  const [segments, setSegments] = useState<AudioSegmentSpec[]>([{ startSec: 0, endSec: 90 }]);
  const [segmentInputs, setSegmentInputs] = useState<{ start: string; end: string }[]>([
    { start: '00:00', end: '01:30' },
  ]);
  const [cutTitle, setCutTitle] = useState('');
  const [outputFormat, setOutputFormat] = useState<'wav' | 'mp3'>('wav');
  const [fadeOut, setFadeOut] = useState(true);
  const [isCutting, setIsCutting] = useState(false);

  // Free transcription + silence detection state
  const [maxScenes, setMaxScenes] = useState<number>(20);
  const [referenceScript, setReferenceScript] = useState('');
  const [showRefScript, setShowRefScript] = useState(false);
  const [transcriptText, setTranscriptText] = useState('');
  const [isDetectingPauses, setIsDetectingPauses] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [copiedTranscript, setCopiedTranscript] = useState(false);

  useEffect(() => {
    loadHistory();
  }, []);

  const syncSegments = (nextSegs: AudioSegmentSpec[]) => {
    setSegments(nextSegs);
    setSegmentInputs(
      nextSegs.map((s) => ({
        start: formatMmSs(s.startSec, s.startSec % 1 !== 0),
        end: formatMmSs(s.endSec, s.endSec % 1 !== 0),
      }))
    );
  };

  useEffect(() => {
    if (!activeAudio) return;
    setCurrentTime(0);
    setIsPlaying(false);
    setPreviewStopAt(null);
    const dur = Math.max(1, activeAudio.durationSeconds || 60);
    const defaultEnd = Math.min(dur, 150);
    syncSegments([{ startSec: 0, endSec: Number(defaultEnd.toFixed(2)) }]);
    setCutTitle(`${activeAudio.title} - Reels Cut`);
    setTranscriptText(activeAudio.transcript || '');
  }, [activeAudio?.id]);

  const loadHistory = async () => {
    try {
      const items = await audioStudioService.getHistory();
      setHistory(items);
      if (items.length > 0 && !activeAudio) {
        setActiveAudio(items[0]);
      }
    } catch (err) {
      console.error('Failed to load audio studio history:', err);
    }
  };

  const handleUploadAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    setErrorMsg(null);
    try {
      const created = await audioStudioService.upload(file);
      setHistory((prev) => [created, ...prev.filter((i) => i.id !== created.id)]);
      setActiveAudio(created);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to upload audio');
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  const handleAddMergeFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const added: MergeQueueEntry[] = Array.from(fileList).map((file, idx) => ({
      uid: `u_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'upload',
      file,
      title: file.name,
      sizeBytes: file.size,
    }));
    setMergeQueue((prev) => [...prev, ...added]);
    setMergeSuccessMsg(null);
    e.target.value = '';
  };

  const handleAddHistoryToMerge = (item: AudioStudioItem) => {
    setMergeQueue((prev) => [
      ...prev,
      {
        uid: `h_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'history',
        item,
        title: item.title,
        sizeBytes: item.fileSizeBytes,
      },
    ]);
    setMergeSuccessMsg(null);
    setStudioMode('merge');
  };

  const moveMergeItem = (index: number, dir: -1 | 1) => {
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= mergeQueue.length) return;
    setMergeQueue((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  const sortMergeByName = () => {
    setMergeQueue((prev) =>
      [...prev].sort((a, b) =>
        a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
      )
    );
  };

  const handleMergeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mergeQueue.length < 2 || isMerging) return;

    setIsMerging(true);
    setErrorMsg(null);
    setMergeSuccessMsg(null);

    try {
      const fd = new FormData();
      const orderSpec: Array<{ type: 'upload' | 'history'; fileIndex?: number; id?: string }> = [];
      let uploadIdx = 0;

      for (const entry of mergeQueue) {
        if (entry.type === 'upload') {
          fd.append('audios', entry.file);
          orderSpec.push({ type: 'upload', fileIndex: uploadIdx });
          uploadIdx++;
        } else {
          orderSpec.push({ type: 'history', id: entry.item.id });
        }
      }

      fd.append('orderJson', JSON.stringify(orderSpec));
      if (mergeTitle.trim()) fd.append('title', mergeTitle.trim());
      fd.append('gapSeconds', String(mergeGapSec));
      fd.append('normalizeVolume', String(mergeNormalize));
      fd.append('outputFormat', mergeOutputFormat);

      const mergedItem = await audioStudioService.merge(fd);
      setHistory((prev) => [mergedItem, ...prev.filter((i) => i.id !== mergedItem.id)]);
      setActiveAudio(mergedItem);
      setMergeSuccessMsg(
        `Merged ${mergeQueue.length} clips into "${mergedItem.title}" (${formatMmSs(mergedItem.durationSeconds)})!`
      );
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to merge audio clips');
    } finally {
      setIsMerging(false);
    }
  };

  const handleTimeUpdate = () => {
    const el = audioRef.current;
    if (!el) return;
    setCurrentTime(el.currentTime);
    if (previewStopAt !== null && el.currentTime >= previewStopAt) {
      el.pause();
      setPreviewStopAt(null);
      setIsPlaying(false);
    }
  };

  const togglePlayPause = () => {
    const el = audioRef.current;
    if (!el) return;
    setPreviewStopAt(null);
    if (el.paused) {
      el.play().catch(() => {});
      setIsPlaying(true);
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const playSegment = (seg: AudioSegmentSpec) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, seg.startSec);
    setPreviewStopAt(seg.endSec);
    el.play().catch(() => {});
    setIsPlaying(true);
  };

  const updateSegmentValue = (idx: number, field: 'start' | 'end', rawStr: string) => {
    const nextInputs = segmentInputs.map((inp, i) => (i === idx ? { ...inp, [field]: rawStr } : inp));
    setSegmentInputs(nextInputs);

    const parsed = parseTimeInput(rawStr);
    if (parsed !== null && activeAudio) {
      const maxDur = activeAudio.durationSeconds || 99999;
      const clamped = Math.max(0, Math.min(maxDur, Number(parsed.toFixed(2))));
      const nextSegs = segments.map((s, i) =>
        i === idx ? { ...s, [field === 'start' ? 'startSec' : 'endSec']: clamped } : s
      );
      setSegments(nextSegs);
    }
  };

  const setBoundaryToCurrentTime = (idx: number, field: 'startSec' | 'endSec') => {
    const snapped = Number(currentTime.toFixed(2));
    const nextSegs = segments.map((s, i) => (i === idx ? { ...s, [field]: snapped } : s));
    syncSegments(nextSegs);
  };

  const applyPresetRange = (secondsLimit: number) => {
    if (!activeAudio) return;
    const total = activeAudio.durationSeconds || secondsLimit;
    syncSegments([{ startSec: 0, endSec: Number(Math.min(total, secondsLimit).toFixed(2)) }]);
  };

  const handleCutAndSave = async () => {
    if (!activeAudio) return;
    const validSegs = segments.filter((s) => s.endSec - s.startSec >= 0.4);
    if (validSegs.length === 0) {
      setErrorMsg('End time must be at least 0.4s after Start time.');
      return;
    }

    setIsCutting(true);
    setErrorMsg(null);
    try {
      const cutItem = await audioStudioService.cut({
        sourceId: activeAudio.id,
        segments: validSegs,
        outputFormat,
        title: cutTitle.trim() || undefined,
        fadeOut,
      });
      setHistory((prev) => [cutItem, ...prev.filter((i) => i.id !== cutItem.id)]);
      setActiveAudio(cutItem);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Audio cut failed');
    } finally {
      setIsCutting(false);
    }
  };

  const handleDetectPauses = async () => {
    if (!activeAudio) return;
    setIsDetectingPauses(true);
    setErrorMsg(null);
    try {
      const updated = await audioStudioService.detectPauses(activeAudio.id);
      setActiveAudio(updated);
      setHistory((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Silence detection failed');
    } finally {
      setIsDetectingPauses(false);
    }
  };

  const handleTranscribe = async () => {
    if (!activeAudio) return;
    setIsTranscribing(true);
    setErrorMsg(null);
    try {
      const updated = await audioStudioService.transcribe(activeAudio.id, {
        maxScenes,
        referenceScript: referenceScript.trim() || undefined,
      });
      setActiveAudio(updated);
      setTranscriptText(updated.transcript || '');
      setHistory((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
    } catch (err: any) {
      const fallbackData = err?.response?.data?.data;
      if (fallbackData?.detectedPauses && activeAudio) {
        const patched = { ...activeAudio, detectedPauses: fallbackData.detectedPauses };
        setActiveAudio(patched);
      }
      setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to transcribe audio');
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await audioStudioService.deleteAudio(id);
      setHistory((prev) => {
        const next = prev.filter((i) => i.id !== id);
        if (activeAudio?.id === id) {
          setActiveAudio(next[0] || null);
        }
        return next;
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to delete audio');
    }
  };

  const handleSendToTranscriptStudio = () => {
    if (!activeAudio) return;
    navigate('/transcript-studio', {
      state: {
        prefillTranscript: transcriptText.trim(),
        prefillBgmUrl: activeAudio.url,
        prefillBgmName: activeAudio.filename,
        prefillBgmDuration: activeAudio.durationSeconds,
      },
    });
  };

  const handleCopyTranscript = async () => {
    if (!transcriptText.trim()) return;
    try {
      await navigator.clipboard.writeText(transcriptText);
      setCopiedTranscript(true);
      window.setTimeout(() => setCopiedTranscript(false), 1800);
    } catch {}
  };

  const totalKeepDuration = segments.reduce(
    (acc, s) => acc + Math.max(0, s.endSec - s.startSec),
    0
  );

  return (
    <div className="space-y-6 pb-10">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold text-white tracking-tight">Audio Cutter &amp; Transcript Studio</h1>
            <Badge variant="success" size="sm">100% Free</Badge>
          </div>
          <p className="text-slate-400 text-sm mt-1">
            Cut long voiceovers into Reels/Shorts clips locally via FFmpeg &amp; generate free{' '}
            <span className="font-mono text-slate-300">MM:SS – MM:SS</span> timestamps with pause detection.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex rounded-xl bg-slate-900 p-1 border border-slate-800">
            <button
              type="button"
              onClick={() => setStudioMode('cut')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                studioMode === 'cut'
                  ? 'bg-brand-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Scissors className="w-3.5 h-3.5" />
              Cut &amp; Transcribe
            </button>
            <button
              type="button"
              onClick={() => setStudioMode('merge')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                studioMode === 'merge'
                  ? 'bg-brand-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Merge / Join Audios
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            onChange={handleUploadAudio}
            className="hidden"
          />
          <Button
            type="button"
            variant="primary"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            icon={isUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          >
            {isUploading ? 'Uploading Audio...' : 'Select / Upload Audio'}
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-sm flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Saved Audios List */}
        <div className="lg:col-span-4 space-y-4">
          <Card className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2">
                <Music className="w-4 h-4 text-brand-400" />
                <h2 className="text-sm font-semibold text-white">Your Audios ({history.length})</h2>
              </div>
              <span className="text-[11px] text-slate-500">Original + Cut</span>
            </div>

            {history.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <Upload className="w-7 h-7 text-slate-600 mx-auto" />
                <p className="text-xs text-slate-400">
                  No audio uploaded yet. Click <strong>Select / Upload Audio</strong> above to start cutting or transcribing.
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
                {history.map((item) => {
                  const selected = activeAudio?.id === item.id;
                  return (
                    <div
                      key={item.id}
                      onClick={() => {
                        setActiveAudio(item);
                      }}
                      className={`p-2.5 rounded-xl border cursor-pointer transition-all ${
                        selected
                          ? 'bg-brand-950/30 border-brand-500 ring-1 ring-brand-500/40'
                          : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-white truncate">{item.title}</span>
                            <Badge
                              variant={
                                item.kind === 'merged'
                                  ? 'success'
                                  : item.kind === 'cut'
                                    ? 'info'
                                    : 'default'
                              }
                              size="sm"
                            >
                              {item.kind === 'merged' ? 'Merged' : item.kind === 'cut' ? 'Cut Clip' : 'Full'}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono mt-1">
                            <span>{formatMmSs(item.durationSeconds)}</span>
                            <span>•</span>
                            <span className="uppercase">{item.format}</span>
                            <span>•</span>
                            <span>{(item.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleAddHistoryToMerge(item);
                            }}
                            className="px-1.5 py-1 rounded-md bg-slate-900 hover:bg-brand-950/60 text-[10px] font-medium text-brand-300 border border-slate-800"
                            title="Add to Merge Queue"
                          >
                            +Merge
                          </button>
                          <a
                            href={item.url}
                            download={item.filename}
                            onClick={(e) => e.stopPropagation()}
                            className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800"
                            title="Download Audio"
                          >
                            <Download className="w-3 h-3" />
                          </a>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(item.id);
                            }}
                            className="p-1.5 rounded-md bg-slate-900 hover:bg-rose-950/60 text-slate-400 hover:text-rose-400 border border-slate-800"
                            title="Delete Audio"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>

        {/* Right: Merge Queue OR Cutter + Free Timestamped Transcript */}
        <div className="lg:col-span-8 space-y-6">
          {studioMode === 'merge' ? (
            <Card className="space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-brand-400" />
                  <h2 className="text-sm font-semibold text-white">
                    Join / Merge Multiple Google AI Speech Clips ({mergeQueue.length})
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  {mergeQueue.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={sortMergeByName}
                    >
                      Sort 1→9
                    </Button>
                  )}
                  {mergeQueue.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setMergeQueue([])}
                      className="text-rose-400 hover:bg-rose-500/10"
                    >
                      Clear
                    </Button>
                  )}
                </div>
              </div>

              <input
                ref={mergeFilesInputRef}
                type="file"
                multiple
                accept="audio/*"
                onChange={handleAddMergeFiles}
                className="hidden"
              />

              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => mergeFilesInputRef.current?.click()}
                  icon={<Upload className="w-3.5 h-3.5" />}
                >
                  Select Multiple `.wav` / `.mp3` Files
                </Button>
                <span className="text-xs text-slate-400">
                  or click <strong className="text-brand-300">+Merge</strong> on any saved audio on the left
                </span>
              </div>

              {mergeQueue.length === 0 ? (
                <div className="py-10 rounded-xl border border-dashed border-slate-800 bg-slate-950/60 text-center space-y-2">
                  <Layers className="w-8 h-8 text-slate-600 mx-auto" />
                  <p className="text-sm font-medium text-slate-300">No clips in merge queue yet</p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Select Scene 1, Scene 2, Scene 3... audio files from Google AI Speech, reorder with ↑ / ↓, set your pause gap, and join into 1 final audio file.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleMergeSubmit} className="space-y-4">
                  <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                    {mergeQueue.map((entry, idx) => (
                      <div
                        key={entry.uid}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-950 border border-slate-800"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span className="text-xs font-mono px-2 py-0.5 rounded bg-brand-500/20 text-brand-300 border border-brand-500/30 shrink-0">
                            #{idx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium text-white truncate">{entry.title}</p>
                            <p className="text-[10px] text-slate-500 font-mono">
                              {entry.type === 'upload' ? 'Uploaded File' : 'Saved Studio Audio'} •{' '}
                              {(entry.sizeBytes / 1024).toFixed(0)} KB
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveMergeItem(idx, -1)}
                            className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 disabled:opacity-30"
                            title="Move Up"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === mergeQueue.length - 1}
                            onClick={() => moveMergeItem(idx, 1)}
                            className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 disabled:opacity-30"
                            title="Move Down"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setMergeQueue((prev) => prev.filter((it) => it.uid !== entry.uid))}
                            className="p-1.5 rounded-md bg-slate-900 hover:bg-rose-950/60 text-slate-400 hover:text-rose-400 border border-slate-800"
                            title="Remove"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end pt-1">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Final Title</label>
                      <input
                        type="text"
                        value={mergeTitle}
                        onChange={(e) => setMergeTitle(e.target.value)}
                        placeholder="Sonar Padma Full Audio"
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Pause Gap Between Clips
                      </label>
                      <select
                        value={mergeGapSec}
                        onChange={(e) => setMergeGapSec(Number(e.target.value))}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white"
                      >
                        <option value={0}>0.0s (No Gap)</option>
                        <option value={0.4}>0.4s (Quick)</option>
                        <option value={0.5}>0.5s (Natural Story Pause)</option>
                        <option value={0.8}>0.8s (Scene Break)</option>
                        <option value={1.2}>1.2s (Dramatic Break)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Output Format</label>
                      <select
                        value={mergeOutputFormat}
                        onChange={(e) => setMergeOutputFormat(e.target.value as 'wav' | 'mp3')}
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white"
                      >
                        <option value="wav">WAV (Lossless)</option>
                        <option value="mp3">MP3 (Smaller Size)</option>
                      </select>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mergeNormalize}
                      onChange={(e) => setMergeNormalize(e.target.checked)}
                      className="accent-brand-500"
                    />
                    Auto-normalize volume across all speakers (`loudnorm` — recommended for multi-character clips)
                  </label>

                  {mergeSuccessMsg && (
                    <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/40 text-xs text-emerald-200 flex items-center justify-between gap-2 flex-wrap">
                      <span>{mergeSuccessMsg}</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setStudioMode('cut')}
                        icon={<ArrowRight className="w-3.5 h-3.5" />}
                      >
                        Open &amp; Extract Timestamps
                      </Button>
                    </div>
                  )}

                  <Button
                    type="submit"
                    size="lg"
                    className="w-full"
                    isLoading={isMerging}
                    disabled={mergeQueue.length < 2}
                    icon={<Layers className="w-4 h-4" />}
                  >
                    {isMerging
                      ? `Merging ${mergeQueue.length} Clips via FFmpeg...`
                      : `Merge ${mergeQueue.length} Clips & Save Final Audio`}
                  </Button>
                </form>
              )}
            </Card>
          ) : !activeAudio ? (
            <Card className="py-16 text-center space-y-3">
              <Scissors className="w-10 h-10 text-slate-600 mx-auto" />
              <p className="text-sm font-medium text-slate-300">Select or upload an audio file to begin</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Upload `.wav` or `.mp3` files from Google AI Speech, trim segments cleanly for Reels/Shorts, and extract free timestamped transcripts.
              </p>
            </Card>
          ) : (
            <>
              {/* Audio Player + Range Cutter */}
              <Card className="space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Scissors className="w-4 h-4 text-brand-400" />
                    <h2 className="text-sm font-semibold text-white">1. Listen &amp; Cut Audio for Reels / Shorts</h2>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-mono text-slate-300">
                    <span>{formatMmSs(currentTime, true)}</span>
                    <span className="text-slate-600">/</span>
                    <span className="text-brand-300">{formatMmSs(activeAudio.durationSeconds)}</span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                  <audio
                    ref={audioRef}
                    src={activeAudio.url}
                    controls
                    onTimeUpdate={handleTimeUpdate}
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => setIsPlaying(false)}
                    onEnded={() => {
                      setIsPlaying(false);
                      setPreviewStopAt(null);
                    }}
                    className="w-full h-10"
                  />

                  {/* Visual timeline showing keep ranges and detected silence points */}
                  <div className="space-y-1.5">
                    <div className="relative h-4 rounded-md bg-slate-900 border border-slate-800 overflow-hidden">
                      {segments.map((seg, idx) => {
                        const total = Math.max(1, activeAudio.durationSeconds || 1);
                        const left = Math.max(0, Math.min(100, (seg.startSec / total) * 100));
                        const width = Math.max(1, Math.min(100 - left, ((seg.endSec - seg.startSec) / total) * 100));
                        return (
                          <div
                            key={idx}
                            className="absolute top-0 bottom-0 bg-brand-500/45 border-x border-brand-400"
                            style={{ left: `${left}%`, width: `${width}%` }}
                          />
                        );
                      })}
                      {(activeAudio.detectedPauses || []).map((p, idx) => {
                        const total = Math.max(1, activeAudio.durationSeconds || 1);
                        const left = (p.midSec / total) * 100;
                        return (
                          <div
                            key={idx}
                            title={`Pause at ${p.label} (${p.durationSec}s)`}
                            className="absolute top-0 bottom-0 w-0.5 bg-emerald-400/75"
                            style={{ left: `${left}%` }}
                          />
                        );
                      })}
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-white shadow"
                        style={{
                          left: `${Math.min(100, (currentTime / Math.max(1, activeAudio.durationSeconds || 1)) * 100)}%`,
                        }}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11px] text-slate-400">Quick Cut:</span>
                        {[
                          { label: '0:00 → 1:00', sec: 60 },
                          { label: '0:00 → 1:30', sec: 90 },
                          { label: '0:00 → 2:25', sec: 145 },
                          { label: 'Full', sec: activeAudio.durationSeconds || 999 },
                        ].map((p) => (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() => applyPresetRange(p.sec)}
                            className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300"
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={handleDetectPauses}
                        disabled={isDetectingPauses}
                        icon={isDetectingPauses ? <Loader2 className="w-3 h-3 animate-spin" /> : <Clock className="w-3 h-3" />}
                      >
                        {isDetectingPauses ? 'Scanning Pauses...' : 'Detect Pauses (Free)'}
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Clickable Detected Pauses to jump & snap cuts cleanly */}
                {activeAudio.detectedPauses && activeAudio.detectedPauses.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-emerald-950/20 border border-emerald-500/30 space-y-1.5">
                    <div className="text-[11px] font-semibold text-emerald-300">
                      Detected Natural Pauses ({activeAudio.detectedPauses.length}) — Click any pause to seek player:
                    </div>
                    <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                      {activeAudio.detectedPauses
                        .filter((p) => p.durationSec >= 0.5)
                        .map((p, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => {
                              if (audioRef.current) {
                                audioRef.current.currentTime = p.midSec;
                                setCurrentTime(p.midSec);
                              }
                            }}
                            className="px-2 py-0.5 rounded bg-slate-900 hover:bg-emerald-900/40 border border-emerald-500/30 text-[10px] font-mono text-emerald-200"
                            title={`Jump to ${p.label} (${p.durationSec}s pause)`}
                          >
                            {p.label}
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                {/* Segments List (supports single cut OR multi-part stitch e.g. skip intro) */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-300">
                      Segments to Keep (Output Length: <span className="text-brand-300 font-mono">{formatMmSs(totalKeepDuration)}</span>)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const lastEnd = segments[segments.length - 1]?.endSec || 0;
                        const total = activeAudio.durationSeconds || lastEnd + 30;
                        const nextStart = Math.min(total - 1, lastEnd + 5);
                        const nextEnd = Math.min(total, nextStart + 30);
                        syncSegments([
                          ...segments,
                          { startSec: Number(nextStart.toFixed(2)), endSec: Number(nextEnd.toFixed(2)) },
                        ]);
                      }}
                      className="inline-flex items-center gap-1 text-xs text-brand-400 hover:text-brand-300 font-medium"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Another Part
                    </button>
                  </div>

                  {segments.map((seg, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center"
                    >
                      <div className="sm:col-span-4 space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] text-slate-400">Start (MM:SS)</label>
                          <button
                            type="button"
                            onClick={() => setBoundaryToCurrentTime(idx, 'startSec')}
                            className="text-[10px] text-brand-400 hover:text-brand-300 underline"
                          >
                            Set Current ({formatMmSs(currentTime)})
                          </button>
                        </div>
                        <input
                          type="text"
                          value={segmentInputs[idx]?.start ?? formatMmSs(seg.startSec)}
                          onChange={(e) => updateSegmentValue(idx, 'start', e.target.value)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                        />
                      </div>

                      <div className="sm:col-span-4 space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] text-slate-400">End (MM:SS)</label>
                          <button
                            type="button"
                            onClick={() => setBoundaryToCurrentTime(idx, 'endSec')}
                            className="text-[10px] text-brand-400 hover:text-brand-300 underline"
                          >
                            Set Current ({formatMmSs(currentTime)})
                          </button>
                        </div>
                        <input
                          type="text"
                          value={segmentInputs[idx]?.end ?? formatMmSs(seg.endSec)}
                          onChange={(e) => updateSegmentValue(idx, 'end', e.target.value)}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                        />
                      </div>

                      <div className="sm:col-span-4 flex items-center justify-end gap-2 pt-3 sm:pt-4">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => (isPlaying && previewStopAt === seg.endSec ? togglePlayPause() : playSegment(seg))}
                          icon={
                            isPlaying && previewStopAt === seg.endSec ? (
                              <Pause className="w-3 h-3" />
                            ) : (
                              <Play className="w-3 h-3" />
                            )
                          }
                        >
                          Preview
                        </Button>
                        {segments.length > 1 && (
                          <button
                            type="button"
                            onClick={() => syncSegments(segments.filter((_, i) => i !== idx))}
                            className="p-2 rounded-lg bg-slate-900 hover:bg-rose-950/60 text-slate-400 hover:text-rose-400 border border-slate-800"
                            title="Remove segment"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Output Options & Save */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end pt-1">
                  <div className="sm:col-span-1">
                    <label className="block text-[11px] text-slate-400 mb-1">Clip Title</label>
                    <input
                      type="text"
                      value={cutTitle}
                      onChange={(e) => setCutTitle(e.target.value)}
                      placeholder="My Reels Audio"
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Save Format</label>
                    <select
                      value={outputFormat}
                      onChange={(e) => setOutputFormat(e.target.value as 'wav' | 'mp3')}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white"
                    >
                      <option value="wav">WAV (Original Quality)</option>
                      <option value="mp3">MP3 (Small 128k)</option>
                    </select>
                  </div>
                  <label className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fadeOut}
                      onChange={(e) => setFadeOut(e.target.checked)}
                      className="accent-brand-500 h-4 w-4"
                    />
                    <span className="text-xs text-slate-200">Smooth End Fade-Out</span>
                  </label>
                </div>

                <Button
                  type="button"
                  variant="primary"
                  onClick={handleCutAndSave}
                  disabled={isCutting}
                  className="w-full"
                  icon={isCutting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Scissors className="w-4 h-4" />}
                >
                  {isCutting ? 'Cutting Audio Locally...' : 'Cut & Save as New Audio (Free)'}
                </Button>
              </Card>

              {/* Free Timestamp-Wise Transcript Card */}
              <Card className="space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-emerald-400" />
                    <h2 className="text-sm font-semibold text-white">
                      2. Free Timestamp-Wise Transcript (<span className="font-mono text-emerald-300">MM:SS – MM:SS</span>)
                    </h2>
                  </div>
                  <Badge variant="success" size="sm">FFmpeg + Free Gemini</Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Target Scenes / Blocks (max 45)
                    </label>
                    <input
                      type="number"
                      min={4}
                      max={45}
                      value={maxScenes}
                      onChange={(e) => setMaxScenes(Math.min(45, Math.max(4, Number(e.target.value) || 20)))}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div className="flex items-end justify-start sm:justify-end pt-4">
                    <button
                      type="button"
                      onClick={() => setShowRefScript((v) => !v)}
                      className="text-xs text-brand-400 hover:text-brand-300 underline"
                    >
                      {showRefScript ? 'Hide Optional Reference Script' : '+ Paste Original Script (Optional, boosts Bengali accuracy)'}
                    </button>
                  </div>
                </div>

                {showRefScript && (
                  <textarea
                    rows={4}
                    value={referenceScript}
                    onChange={(e) => setReferenceScript(e.target.value)}
                    placeholder="If you already have the written Bengali/English script, paste it here so spelling stays 100% exact..."
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-white placeholder-slate-500"
                  />
                )}

                <Button
                  type="button"
                  variant="primary"
                  onClick={handleTranscribe}
                  disabled={isTranscribing}
                  className="w-full"
                  icon={isTranscribing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                >
                  {isTranscribing
                    ? 'Detecting Pauses & Transcribing Audio...'
                    : 'Generate Timestamp-Wise Transcript (Free)'}
                </Button>

                {transcriptText && (
                  <div className="space-y-2.5">
                    <textarea
                      rows={10}
                      value={transcriptText}
                      onChange={(e) => setTranscriptText(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-slate-100 font-sans leading-relaxed"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleCopyTranscript}
                        icon={copiedTranscript ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      >
                        {copiedTranscript ? 'Copied!' : 'Copy Transcript'}
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        onClick={handleSendToTranscriptStudio}
                        icon={<ArrowRight className="w-3.5 h-3.5" />}
                      >
                        Open in Transcript Video Studio
                      </Button>
                    </div>
                  </div>
                )}

                {!transcriptText && activeAudio && (
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleSendToTranscriptStudio}
                      icon={<ArrowRight className="w-3.5 h-3.5" />}
                    >
                      Send Selected Audio to Transcript Video Studio
                    </Button>
                  </div>
                )}
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
