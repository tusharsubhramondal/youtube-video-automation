import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Wand2,
  Sparkles,
  Download,
  Trash2,
  Copy,
  Check,
  Sliders,
  ArrowLeftRight,
  AlertTriangle,
  RefreshCw,
  Image as ImageIcon,
  Layers,
  Play,
  Square,
  RotateCcw,
  CheckCircle2,
  XCircle,
  Loader2,
  Upload,
  ShieldCheck,
  Move,
} from 'lucide-react';
import { imageGeneratorService, StudioGeneratedImage, StudioLogoPreset } from '../services/api';
import { Button } from '../components/common/Button';
import { Card } from '../components/common/Card';
import { Badge } from '../components/common/Badge';

interface RatioPreset {
  id: string;
  label: string;
  useCase: string;
  width: number;
  height: number;
}

const RATIO_PRESETS: RatioPreset[] = [
  { id: '1:1', label: '1:1', useCase: 'Square / IG', width: 1024, height: 1024 },
  { id: '16:9', label: '16:9', useCase: 'YouTube / HD', width: 1280, height: 720 },
  { id: '9:16', label: '9:16', useCase: 'Shorts / Reels', width: 720, height: 1280 },
  { id: '4:5', label: '4:5', useCase: 'IG Portrait', width: 896, height: 1120 },
  { id: '4:3', label: '4:3', useCase: 'Classic', width: 1152, height: 864 },
  { id: '3:4', label: '3:4', useCase: 'Portrait', width: 864, height: 1152 },
  { id: '3:2', label: '3:2', useCase: 'Photo', width: 1200, height: 800 },
  { id: '2:3', label: '2:3', useCase: 'Poster', width: 800, height: 1200 },
  { id: '21:9', label: '21:9', useCase: 'Ultrawide', width: 1512, height: 648 },
];

const STYLE_OPTIONS = [
  { id: 'None', label: 'Exact Prompt (No Override)' },
  { id: 'warm lofi anime 2D illustration, twilight teal sky and golden sunset glow, emotional atmospheric lighting, clean painterly digital art, no text', label: 'Warm Lofi Anime 2D' },
  { id: 'minimalist 2D hand-drawn black ink line-art illustration on clean off-white parchment paper, single red accent highlight', label: 'Ink Explainer (Sketch)' },
  { id: '2D bold comedy cartoon meme illustration, expressive character outlines, vibrant flat colors', label: '2D Cartoon Meme' },
  { id: 'cinematic movie still, volumetric lighting, 35mm film grain, sharp focus', label: 'Cinematic' },
  { id: 'photorealistic 8k photography, natural lighting, razor sharp details', label: 'Photorealistic 8K' },
  { id: 'modern Japanese anime illustration aesthetic, clean cel shading, vivid atmosphere', label: 'Modern Anime' },
  { id: 'cyberpunk sci-fi neon glow, futuristic reflections, dark moody contrast', label: 'Cyberpunk Sci-Fi' },
  { id: 'minimalist 3D isometric render, soft studio lighting, smooth matte textures', label: 'Minimalist 3D' },
];

export interface BatchPromptItem {
  id: string;
  index: number;
  prompt: string;
  status: 'queued' | 'generating' | 'done' | 'error';
  image?: StudioGeneratedImage;
  error?: string;
}

export function parseBatchPrompts(
  rawText: string,
  splitMode: 'line' | 'blankline',
  stripNumbering = true
): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const blocks =
    splitMode === 'blankline'
      ? normalized.split(/\n\s*\n+/).map((b) => b.replace(/\n+/g, ' ').trim())
      : normalized.split('\n').map((l) => l.trim());

  const cleanListPrefix = (line: string) =>
    stripNumbering
      ? line.replace(/^(?:(?:scene|prompt)\s*\d+\s*[:.-]\s*|\d+[.)]\s+|[-*•]\s+)/i, '').trim()
      : line.trim();

  return blocks.map(cleanListPrefix).filter((p) => p.length > 0).slice(0, 50);
}

function computeEvenPreviewSize(rw: number, rh: number): { width: number; height: number } {
  if (rw <= 0 || rh <= 0) return { width: 1024, height: 1024 };
  const scale = Math.sqrt((1024 * 1024) / (rw * rh));
  const clampEven = (val: number) => {
    const c = Math.max(256, Math.min(2048, Math.round(val)));
    return c % 2 === 0 ? c : c - 1;
  };
  let w = clampEven(rw * scale);
  let h = clampEven(rh * scale);
  const maxEdge = Math.max(w, h);
  if (maxEdge > 1536) {
    const shrink = 1536 / maxEdge;
    w = clampEven(w * shrink);
    h = clampEven(h * shrink);
  }
  return { width: w, height: h };
}

export const ImageGenerator: React.FC = () => {
  const [mode, setMode] = useState<'single' | 'batch' | 'brand'>('single');
  const [prompt, setPrompt] = useState('');
  const [batchRawText, setBatchRawText] = useState('');
  const [batchSplitMode, setBatchSplitMode] = useState<'line' | 'blankline'>('line');
  const [stripNumbering, setStripNumbering] = useState(true);
  const [batchItems, setBatchItems] = useState<BatchPromptItem[]>([]);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const stopBatchRef = useRef(false);

  // Brand & Clean Thumbnail state
  const [logoPresets, setLogoPresets] = useState<StudioLogoPreset[]>([]);
  const [brandFile, setBrandFile] = useState<File | null>(null);
  const [brandFilePreviewUrl, setBrandFilePreviewUrl] = useState<string>('');
  const [brandSourceId, setBrandSourceId] = useState<string>('');
  const [brandSourceUrl, setBrandSourceUrl] = useState<string>('');
  const [brandSourceLabel, setBrandSourceLabel] = useState<string>('');
  const [stripMetadata, setStripMetadata] = useState<boolean>(true);
  const [logoPreset, setLogoPreset] = useState<string>('fisfisbangla');
  const [customLogoFile, setCustomLogoFile] = useState<File | null>(null);
  const [customLogoPreviewUrl, setCustomLogoPreviewUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('imageStudio_customLogoDataUrl') || '';
    } catch {
      return '';
    }
  });
  const [customLogoName, setCustomLogoName] = useState<string>(() => {
    try {
      return localStorage.getItem('imageStudio_customLogoName') || '';
    } catch {
      return '';
    }
  });
  const [logoXPercent, setLogoXPercent] = useState<number>(85);
  const [logoYPercent, setLogoYPercent] = useState<number>(86);
  const [logoSizePercent, setLogoSizePercent] = useState<number>(18);
  const [logoShape, setLogoShape] = useState<'original' | 'rounded' | 'circle'>('rounded');
  const [logoOpacity, setLogoOpacity] = useState<number>(1);
  const [brandOutputFormat, setBrandOutputFormat] = useState<'png' | 'jpg'>('png');
  const [isBranding, setIsBranding] = useState<boolean>(false);
  const [isDraggingLogo, setIsDraggingLogo] = useState<boolean>(false);
  const brandCanvasRef = useRef<HTMLDivElement | null>(null);

  const [selectedRatio, setSelectedRatio] = useState<string>('16:9');
  const [customMode, setCustomMode] = useState<'ratio' | 'pixels'>('ratio');
  const [customRatioW, setCustomRatioW] = useState<number>(16);
  const [customRatioH, setCustomRatioH] = useState<number>(10);
  const [customWidth, setCustomWidth] = useState<number>(1280);
  const [customHeight, setCustomHeight] = useState<number>(720);
  const [style, setStyle] = useState<string>('None');
  const [steps, setSteps] = useState<number>(4);

  const [isConfigured, setIsConfigured] = useState<boolean>(true);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeImage, setActiveImage] = useState<StudioGeneratedImage | null>(null);
  const [history, setHistory] = useState<StudioGeneratedImage[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    loadInitialData();
  }, []);

  const loadInitialData = async () => {
    try {
      const [status, items, presets] = await Promise.all([
        imageGeneratorService.getStatus(),
        imageGeneratorService.getHistory(),
        imageGeneratorService.getLogoPresets().catch(() => []),
      ]);
      setIsConfigured(status.isConfigured);
      setHistory(items);
      setLogoPresets(presets);
      if (presets.length > 0 && !presets.some((p) => p.id === logoPreset)) {
        setLogoPreset(presets[0].id);
      }
      if (items.length > 0) {
        setActiveImage(items[0]);
      }
    } catch (err) {
      console.error('Failed to initialize Image Generator Studio:', err);
    }
  };

  useEffect(() => {
    return () => {
      if (brandFilePreviewUrl) URL.revokeObjectURL(brandFilePreviewUrl);
    };
  }, [brandFilePreviewUrl]);

  const handleSelectBrandFile = (file?: File | null) => {
    if (!file) return;
    if (brandFilePreviewUrl) URL.revokeObjectURL(brandFilePreviewUrl);
    setBrandFile(file);
    setBrandFilePreviewUrl(URL.createObjectURL(file));
    setBrandSourceId('');
    setBrandSourceUrl('');
    setBrandSourceLabel(file.name);
  };

  const handleUseStudioImageForBrand = (item: StudioGeneratedImage) => {
    if (brandFilePreviewUrl) URL.revokeObjectURL(brandFilePreviewUrl);
    setBrandFile(null);
    setBrandFilePreviewUrl('');
    setBrandSourceId(item.id);
    setBrandSourceUrl(item.url);
    setBrandSourceLabel(item.rawPrompt || item.filename);
    setMode('brand');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectCustomLogoFile = (file?: File | null) => {
    if (!file) return;
    setCustomLogoFile(file);
    setCustomLogoName(file.name);
    setLogoPreset('custom');
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      setCustomLogoPreviewUrl(dataUrl);
      try {
        if (dataUrl.length < 1_500_000) {
          localStorage.setItem('imageStudio_customLogoDataUrl', dataUrl);
          localStorage.setItem('imageStudio_customLogoName', file.name);
        }
      } catch {}
    };
    reader.readAsDataURL(file);
  };

  const updateLogoPositionFromPointer = (clientX: number, clientY: number) => {
    const el = brandCanvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pctX = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
    const pctY = Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100));
    setLogoXPercent(Math.round(pctX));
    setLogoYPercent(Math.round(pctY));
  };

  const activeBrandBaseUrl = brandFilePreviewUrl || brandSourceUrl;
  const activeLogoPreviewUrl =
    logoPreset === 'none'
      ? ''
      : logoPreset === 'custom'
        ? customLogoPreviewUrl
        : logoPresets.find((p) => p.id === logoPreset)?.url || '';

  const handleBrandThumbnailSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isBranding) return;
    if (!brandFile && !brandSourceId) {
      setErrorMsg('Please upload an AI thumbnail image or pick one from your studio gallery.');
      return;
    }

    setIsBranding(true);
    setErrorMsg(null);
    try {
      const fd = new FormData();
      if (brandFile) {
        fd.append('image', brandFile);
      } else {
        fd.append('sourceImageId', brandSourceId);
      }
      fd.append('stripMetadata', String(stripMetadata));
      fd.append('logoPreset', logoPreset);
      fd.append('logoXPercent', String(logoXPercent));
      fd.append('logoYPercent', String(logoYPercent));
      fd.append('logoSizePercent', String(logoSizePercent));
      fd.append('logoShape', logoShape);
      fd.append('logoOpacity', String(logoOpacity));
      fd.append('outputFormat', brandOutputFormat);

      if (logoPreset === 'custom') {
        if (customLogoFile) {
          fd.append('logo', customLogoFile);
        } else if (customLogoPreviewUrl) {
          const blob = await fetch(customLogoPreviewUrl).then((r) => r.blob());
          fd.append('logo', blob, customLogoName || 'custom-logo.png');
        } else {
          setErrorMsg('Please upload a custom channel logo file first.');
          setIsBranding(false);
          return;
        }
      }

      const result = await imageGeneratorService.brandThumbnail(fd);
      setActiveImage(result);
      setHistory((prev) => [result, ...prev.filter((item) => item.id !== result.id)]);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || err?.message || 'Failed to clean & brand thumbnail');
    } finally {
      setIsBranding(false);
    }
  };

  const resolvedOutputSpec = useMemo(() => {
    if (selectedRatio !== 'custom') {
      const preset = RATIO_PRESETS.find((p) => p.id === selectedRatio) || RATIO_PRESETS[0];
      return { ratio: preset.id, width: preset.width, height: preset.height };
    }
    if (customMode === 'ratio') {
      const { width, height } = computeEvenPreviewSize(customRatioW, customRatioH);
      return { ratio: `${customRatioW}:${customRatioH}`, width, height };
    }
    const clampEven = (n: number) => {
      const c = Math.max(256, Math.min(2048, Math.round(n || 1024)));
      return c % 2 === 0 ? c : c - 1;
    };
    const w = clampEven(customWidth);
    const h = clampEven(customHeight);
    return { ratio: `${w}x${h}`, width: w, height: h };
  }, [selectedRatio, customMode, customRatioW, customRatioH, customWidth, customHeight]);

  const handleSwapCustom = () => {
    if (customMode === 'ratio') {
      setCustomRatioW(customRatioH);
      setCustomRatioH(customRatioW);
    } else {
      setCustomWidth(customHeight);
      setCustomHeight(customWidth);
    }
  };

  const buildGeneratePayload = (rawPromptText: string) => {
    const trimmed = rawPromptText.trim().slice(0, 2048);
    return selectedRatio === 'custom' && customMode === 'pixels'
      ? {
          prompt: trimmed,
          aspectRatio: 'custom',
          customWidth: resolvedOutputSpec.width,
          customHeight: resolvedOutputSpec.height,
          style,
          steps,
        }
      : {
          prompt: trimmed,
          aspectRatio: resolvedOutputSpec.ratio,
          style,
          steps,
        };
  };

  const parsedBatchPrompts = useMemo(
    () => parseBatchPrompts(batchRawText, batchSplitMode, stripNumbering),
    [batchRawText, batchSplitMode, stripNumbering]
  );

  const runSequentialBatch = async (itemsToRun: BatchPromptItem[]) => {
    stopBatchRef.current = false;
    setIsBatchRunning(true);
    setErrorMsg(null);

    let working = [...itemsToRun];
    setBatchItems(working);

    for (let i = 0; i < working.length; i++) {
      if (stopBatchRef.current) break;
      const current = working[i];
      if (current.status === 'done') continue;

      working = working.map((it, idx) =>
        idx === i ? { ...it, status: 'generating', error: undefined } : it
      );
      setBatchItems(working);

      try {
        const generated = await imageGeneratorService.generateImage(
          buildGeneratePayload(current.prompt)
        );
        working = working.map((it, idx) =>
          idx === i ? { ...it, status: 'done', image: generated } : it
        );
        setBatchItems(working);
        setActiveImage(generated);
        setHistory((prev) => [generated, ...prev.filter((item) => item.id !== generated.id)]);
      } catch (err: any) {
        const msg = err?.response?.data?.error || err?.message || 'Generation failed';
        working = working.map((it, idx) =>
          idx === i ? { ...it, status: 'error', error: msg } : it
        );
        setBatchItems(working);
      }
    }

    setIsBatchRunning(false);
  };

  const handleStartBatch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isBatchRunning || isGenerating) return;
    if (parsedBatchPrompts.length === 0) return;

    const initialQueue: BatchPromptItem[] = parsedBatchPrompts.map((p, idx) => ({
      id: `batch_${Date.now()}_${idx}`,
      index: idx + 1,
      prompt: p,
      status: 'queued',
    }));

    await runSequentialBatch(initialQueue);
  };

  const handleRetryFailedBatch = async () => {
    if (isBatchRunning || batchItems.length === 0) return;
    const resetErrors = batchItems.map((it) =>
      it.status === 'error' ? { ...it, status: 'queued' as const, error: undefined } : it
    );
    await runSequentialBatch(resetErrors);
  };

  const handleStopBatch = () => {
    stopBatchRef.current = true;
  };

  const handleDownloadAllBatch = () => {
    const completed = batchItems.filter((it) => it.status === 'done' && it.image);
    completed.forEach((it, idx) => {
      if (!it.image) return;
      window.setTimeout(() => {
        const link = document.createElement('a');
        link.href = it.image!.url;
        link.download = `batch_${String(it.index).padStart(2, '0')}_${it.image!.filename}`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }, idx * 200);
    });
  };

  const handleGenerate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (mode === 'batch') {
      await handleStartBatch();
      return;
    }
    if (!prompt.trim() || isGenerating || isBatchRunning) return;

    setIsGenerating(true);
    setErrorMsg(null);

    try {
      const generated = await imageGeneratorService.generateImage(buildGeneratePayload(prompt));
      setActiveImage(generated);
      setHistory((prev) => [generated, ...prev.filter((item) => item.id !== generated.id)]);
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || 'Image generation failed';
      setErrorMsg(msg);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await imageGeneratorService.deleteImage(id);
      const next = history.filter((item) => item.id !== id);
      setHistory(next);
      if (activeImage?.id === id) {
        setActiveImage(next[0] || null);
      }
    } catch (err) {
      console.error('Failed to delete image:', err);
    }
  };

  const handleCopyUrl = (item: StudioGeneratedImage) => {
    const fullUrl = `${window.location.origin}${item.url}`;
    navigator.clipboard.writeText(fullUrl);
    setCopiedId(item.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleReusePrompt = (item: StudioGeneratedImage) => {
    setPrompt(item.rawPrompt || item.prompt);
    const matchingPreset = RATIO_PRESETS.find((p) => p.id === item.aspectRatio);
    if (matchingPreset) {
      setSelectedRatio(matchingPreset.id);
    } else {
      setSelectedRatio('custom');
      setCustomMode('pixels');
      setCustomWidth(item.width);
      setCustomHeight(item.height);
    }
    if (item.steps) setSteps(item.steps);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Wand2 className="w-5 h-5 text-brand-400" />
            <h1 className="text-2xl font-bold text-white tracking-tight">AI Image Studio</h1>
            <Badge variant="info" size="sm">
              FLUX.1 Schnell
            </Badge>
          </div>
          <p className="text-xs text-slate-400">
            Standalone prompt-to-image generator powered by Black Forest Labs FLUX.1 Schnell with dynamic aspect ratio sizing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Single vs Batch Mode Switcher */}
          <div className="flex rounded-xl bg-slate-900 p-1 border border-slate-800">
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                mode === 'single'
                  ? 'bg-brand-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5" />
              Single Prompt
            </button>
            <button
              type="button"
              onClick={() => setMode('batch')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                mode === 'batch'
                  ? 'bg-brand-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Batch Queue
            </button>
            <button
              type="button"
              onClick={() => setMode('brand')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                mode === 'brand'
                  ? 'bg-brand-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Logo &amp; Clean
            </button>
          </div>

          <Badge variant={isConfigured ? 'success' : 'warning'}>
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isConfigured ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
              }`}
            />
            {isConfigured ? 'Cloudflare FLUX.1 Schnell Ready' : 'Cloudflare Credentials Unset'}
          </Badge>
        </div>
      </div>

      {!isConfigured && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
            <p className="text-xs text-amber-200">
              Cloudflare Workers AI credentials are not configured yet. Add your Cloudflare Account ID & API Token to generate with FLUX.1 Schnell.
            </p>
          </div>
          <Link
            to="/settings/providers"
            className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 whitespace-nowrap text-center"
          >
            Configure in AI Provider Matrix →
          </Link>
        </div>
      )}

      {/* Main Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Prompt & Dynamic Ratio Controls OR Logo & Metadata Cleaner */}
        {mode === 'brand' ? (
          <form onSubmit={handleBrandThumbnailSubmit} className="lg:col-span-5 space-y-5">
            <Card className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                    1. Upload AI Thumbnail *
                  </label>
                  {activeImage && (
                    <button
                      type="button"
                      onClick={() => handleUseStudioImageForBrand(activeImage)}
                      className="text-[11px] font-medium text-brand-400 hover:text-brand-300"
                    >
                      Use Active Output
                    </button>
                  )}
                </div>

                <label className="flex flex-col items-center justify-center gap-1.5 border border-dashed border-slate-700 hover:border-brand-500/60 rounded-xl p-4 bg-slate-950/80 cursor-pointer transition-colors text-center">
                  <Upload className="w-5 h-5 text-brand-400" />
                  <span className="text-xs font-medium text-slate-200 truncate max-w-full">
                    {brandSourceLabel || 'Click to upload any AI thumbnail (PNG, JPG, WEBP)'}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Works with Gemini, Flow, Midjourney, ChatGPT, or Canva images
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => handleSelectBrandFile(e.target.files?.[0] || null)}
                  />
                </label>
              </div>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-emerald-950/20 border border-emerald-500/30 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-emerald-200">Erase EXIF &amp; AI Metadata</p>
                    <p className="text-[10px] text-emerald-300/70">
                      Re-encodes via FFmpeg (`-map_metadata -1`) to strip generator signatures
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={stripMetadata}
                  onChange={(e) => setStripMetadata(e.target.checked)}
                  className="accent-emerald-500 w-4 h-4"
                />
              </label>

              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-200 uppercase tracking-wider block">
                  2. Channel Logo
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setLogoPreset('none')}
                    className={`px-2.5 py-2 rounded-lg text-xs font-medium border text-left transition-all ${
                      logoPreset === 'none'
                        ? 'bg-brand-600/20 border-brand-500 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    Clean Metadata Only
                  </button>
                  {logoPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setLogoPreset(preset.id)}
                      className={`px-2.5 py-2 rounded-lg text-xs font-medium border text-left transition-all truncate ${
                        logoPreset === preset.id
                          ? 'bg-brand-600/20 border-brand-500 text-white'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setLogoPreset('custom')}
                    className={`px-2.5 py-2 rounded-lg text-xs font-medium border text-left transition-all ${
                      logoPreset === 'custom'
                        ? 'bg-brand-600/20 border-brand-500 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    + Custom Logo Upload
                  </button>
                </div>

                {logoPreset === 'custom' && (
                  <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-950 border border-slate-700 hover:border-brand-500/60 cursor-pointer">
                    <span className="text-xs text-slate-300 truncate">
                      {customLogoName || 'Choose custom logo (.png / .jpg)...'}
                    </span>
                    <span className="text-[11px] font-semibold text-brand-400 shrink-0">Browse</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handleSelectCustomLogoFile(e.target.files?.[0] || null)}
                    />
                  </label>
                )}
              </div>

              {logoPreset !== 'none' && (
                <div className="space-y-3 pt-1 border-t border-slate-800">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                      <Move className="w-3.5 h-3.5 text-brand-400" />
                      3. Position &amp; Style
                    </label>
                    <span className="text-[10px] text-slate-400">Drag logo on preview →</span>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { label: 'Top-Left', x: 14, y: 12 },
                      { label: 'Top-Center', x: 50, y: 10 },
                      { label: 'Top-Right', x: 86, y: 12 },
                      { label: 'Bottom-Left', x: 14, y: 88 },
                      { label: 'Bottom-Center', x: 50, y: 90 },
                      { label: 'Bottom-Right', x: 86, y: 88 },
                    ].map((snap) => (
                      <button
                        key={snap.label}
                        type="button"
                        onClick={() => {
                          setLogoXPercent(snap.x);
                          setLogoYPercent(snap.y);
                        }}
                        className="px-2 py-1 rounded bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-300"
                      >
                        {snap.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                        <span>X Position</span>
                        <span className="font-mono text-white">{logoXPercent}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={logoXPercent}
                        onChange={(e) => setLogoXPercent(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                        <span>Y Position</span>
                        <span className="font-mono text-white">{logoYPercent}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={logoYPercent}
                        onChange={(e) => setLogoYPercent(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                        <span>Logo Size</span>
                        <span className="font-mono text-white">{logoSizePercent}%</span>
                      </div>
                      <input
                        type="range"
                        min={6}
                        max={45}
                        value={logoSizePercent}
                        onChange={(e) => setLogoSizePercent(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                        <span>Opacity</span>
                        <span className="font-mono text-white">{Math.round(logoOpacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.25}
                        max={1}
                        step={0.05}
                        value={logoOpacity}
                        onChange={(e) => setLogoOpacity(Number(e.target.value))}
                        className="w-full accent-brand-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'original', label: 'Original' },
                        { id: 'rounded', label: 'Rounded' },
                        { id: 'circle', label: 'Circle' },
                      ] as const
                    ).map((sp) => (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => setLogoShape(sp.id)}
                        className={`py-1.5 rounded-lg text-xs font-medium border ${
                          logoShape === sp.id
                            ? 'bg-brand-600/20 border-brand-500 text-white'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {sp.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-xs text-slate-400">Output Format</span>
                <div className="flex rounded-lg bg-slate-950 p-0.5 border border-slate-800">
                  {(['png', 'jpg'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setBrandOutputFormat(fmt)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold uppercase ${
                        brandOutputFormat === fmt ? 'bg-brand-600 text-white' : 'text-slate-400'
                      }`}
                    >
                      {fmt === 'jpg' ? 'JPG (<2MB)' : 'PNG'}
                    </button>
                  ))}
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200">
                  {errorMsg}
                </div>
              )}

              <Button
                type="submit"
                size="lg"
                className="w-full"
                isLoading={isBranding}
                disabled={!activeBrandBaseUrl}
                icon={<ShieldCheck className="w-4 h-4" />}
              >
                {isBranding ? 'Processing Thumbnail...' : 'Clean Metadata & Apply Logo'}
              </Button>
            </Card>
          </form>
        ) : (
        <form onSubmit={handleGenerate} className="lg:col-span-5 space-y-5">
          <Card className="space-y-4">
            {mode === 'single' ? (
              <>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                    1. Paste Image Prompt *
                  </label>
                  <span className="text-[11px] font-mono text-slate-400">
                    {prompt.length} / 2048
                  </span>
                </div>

                <textarea
                  required
                  rows={5}
                  maxLength={2048}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      handleGenerate();
                    }
                  }}
                  placeholder="Paste your prompt here (e.g., 2D hand-drawn comedy cartoon illustration of a tactical mosquito wearing neon night-vision goggles...)"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-brand-500 resize-y"
                />
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                    1. Paste Multiple Prompts *
                  </label>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-brand-500/15 text-brand-300 border border-brand-500/30">
                    {parsedBatchPrompts.length} {parsedBatchPrompts.length === 1 ? 'prompt' : 'prompts'} detected
                  </span>
                </div>

                <textarea
                  required
                  rows={7}
                  value={batchRawText}
                  onChange={(e) => setBatchRawText(e.target.value)}
                  placeholder={`Paste multiple prompts here (up to 50):\n1. A boy sitting beside a vintage motorbike under a starry twilight sky\n2. A young couple sitting on a car hood under warm string lights\n3. Rain reflecting glowing orange streetlamps on a quiet Kolkata street`}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-brand-500 resize-y"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex rounded-lg bg-slate-900 p-0.5 border border-slate-800">
                    <button
                      type="button"
                      onClick={() => setBatchSplitMode('line')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                        batchSplitMode === 'line' ? 'bg-brand-500 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      1 Prompt / Line
                    </button>
                    <button
                      type="button"
                      onClick={() => setBatchSplitMode('blankline')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                        batchSplitMode === 'blankline' ? 'bg-brand-500 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Blank-Line Blocks
                    </button>
                  </div>

                  <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={stripNumbering}
                      onChange={(e) => setStripNumbering(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-700 accent-brand-500"
                    />
                    <span>Strip numbering (1., Scene 1:)</span>
                  </label>
                </div>
              </div>
            )}

            {/* Dynamic Aspect Ratio Picker */}
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                  2. Aspect Ratio (Dynamic)
                </label>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-brand-500/15 text-brand-300 border border-brand-500/30">
                  {resolvedOutputSpec.ratio} • {resolvedOutputSpec.width}×{resolvedOutputSpec.height}
                </span>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-3 gap-2">
                {RATIO_PRESETS.map((preset) => {
                  const isActive = selectedRatio === preset.id;
                  const boxScale = 16 / Math.max(preset.width, preset.height);
                  const iconW = Math.max(8, Math.round(preset.width * boxScale));
                  const iconH = Math.max(8, Math.round(preset.height * boxScale));
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setSelectedRatio(preset.id)}
                      className={`p-2 rounded-lg border text-left transition-all flex items-center gap-2 ${
                        isActive
                          ? 'bg-brand-500/20 border-brand-500 text-white ring-1 ring-brand-500/50'
                          : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      <div className="w-5 h-5 flex items-center justify-center shrink-0">
                        <span
                          style={{ width: `${iconW}px`, height: `${iconH}px` }}
                          className={`block rounded-[2px] border ${
                            isActive ? 'border-brand-400 bg-brand-400/20' : 'border-slate-500'
                          }`}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold leading-tight">{preset.label}</div>
                        <div className="text-[10px] text-slate-400 truncate">{preset.useCase}</div>
                      </div>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setSelectedRatio('custom')}
                  className={`p-2 rounded-lg border text-left transition-all flex items-center gap-2 col-span-3 sm:col-span-1 lg:col-span-3 ${
                    selectedRatio === 'custom'
                      ? 'bg-brand-500/20 border-brand-500 text-white ring-1 ring-brand-500/50'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  <Sliders className="w-4 h-4 text-brand-400 shrink-0" />
                  <div>
                    <div className="text-xs font-bold leading-tight">Custom Ratio / Exact Size</div>
                    <div className="text-[10px] text-slate-400">Set any W:H ratio or pixel resolution dynamically</div>
                  </div>
                </button>
              </div>

              {selectedRatio === 'custom' && (
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-3 animate-fadeIn">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex rounded-lg bg-slate-900 p-0.5 border border-slate-800">
                      <button
                        type="button"
                        onClick={() => setCustomMode('ratio')}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                          customMode === 'ratio' ? 'bg-brand-500 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        By Ratio (W:H)
                      </button>
                      <button
                        type="button"
                        onClick={() => setCustomMode('pixels')}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                          customMode === 'pixels' ? 'bg-brand-500 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        By Pixels (px)
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleSwapCustom}
                      title="Swap Width / Height"
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>Flip</span>
                    </button>
                  </div>

                  {customMode === 'ratio' ? (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Width Ratio</label>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          step="0.5"
                          value={customRatioW}
                          onChange={(e) => setCustomRatioW(Math.max(1, Number(e.target.value)))}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm text-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Height Ratio</label>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          step="0.5"
                          value={customRatioH}
                          onChange={(e) => setCustomRatioH(Math.max(1, Number(e.target.value)))}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm text-white font-mono"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Width (px, 256–2048)</label>
                        <input
                          type="number"
                          min={256}
                          max={2048}
                          step={16}
                          value={customWidth}
                          onChange={(e) => setCustomWidth(Number(e.target.value))}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm text-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Height (px, 256–2048)</label>
                        <input
                          type="number"
                          min={256}
                          max={2048}
                          step={16}
                          value={customHeight}
                          onChange={(e) => setCustomHeight(Number(e.target.value))}
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm text-white font-mono"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Optional Style & Steps */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Style Suffix (Optional)
                </label>
                <select
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-white focus:ring-2 focus:ring-brand-500"
                >
                  {STYLE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-300">Schnell Steps</label>
                  <span className="text-xs font-mono text-brand-400">{steps} / 8</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={8}
                  value={steps}
                  onChange={(e) => setSteps(Number(e.target.value))}
                  className="w-full accent-brand-500 cursor-pointer mt-1.5"
                />
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                {errorMsg}
              </div>
            )}

            {mode === 'single' ? (
              <>
                <Button
                  type="submit"
                  size="lg"
                  className="w-full"
                  isLoading={isGenerating}
                  disabled={!prompt.trim() || isBatchRunning}
                  icon={<Sparkles className="w-4 h-4" />}
                >
                  {isGenerating ? 'Generating with FLUX.1 Schnell...' : 'Generate Image'}
                </Button>
                <p className="text-[11px] text-center text-slate-500">
                  Tip: Press <span className="font-mono text-slate-400">Ctrl + Enter</span> to generate faster
                </p>
              </>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Button
                    type="submit"
                    size="lg"
                    className="flex-1"
                    isLoading={isBatchRunning}
                    disabled={parsedBatchPrompts.length === 0 || isGenerating}
                    icon={<Play className="w-4 h-4" />}
                  >
                    {isBatchRunning
                      ? `Generating (${batchItems.filter((b) => b.status === 'done').length}/${batchItems.length})...`
                      : `Run Batch (${parsedBatchPrompts.length} Images)`}
                  </Button>

                  {isBatchRunning && (
                    <Button
                      type="button"
                      size="lg"
                      variant="outline"
                      onClick={handleStopBatch}
                      icon={<Square className="w-4 h-4 text-rose-400" />}
                      className="border-rose-500/40 text-rose-300 hover:bg-rose-500/10"
                    >
                      Stop
                    </Button>
                  )}
                </div>

                {!isBatchRunning && batchItems.some((b) => b.status === 'error') && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleRetryFailedBatch}
                    icon={<RotateCcw className="w-3.5 h-3.5" />}
                    className="w-full"
                  >
                    Retry Failed ({batchItems.filter((b) => b.status === 'error').length})
                  </Button>
                )}
              </div>
            )}
          </Card>
        </form>
        )}

        {/* Right: Live Output Preview & Batch Progress */}
        <div className="lg:col-span-7 space-y-5">
          {mode === 'brand' && (
            <Card className="space-y-3 border-brand-500/40">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5 flex-wrap">
                <div className="flex items-center gap-2">
                  <Move className="w-4 h-4 text-brand-400" />
                  <h2 className="text-sm font-semibold text-white">
                    Interactive Logo Placement Preview
                  </h2>
                </div>
                {logoPreset !== 'none' && activeLogoPreviewUrl && (
                  <Badge variant="info" size="sm">
                    X: {logoXPercent}% • Y: {logoYPercent}% • Size: {logoSizePercent}%
                  </Badge>
                )}
              </div>

              <div className="w-full min-h-[260px] rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center p-3 overflow-hidden">
                {activeBrandBaseUrl ? (
                  <div
                    ref={brandCanvasRef}
                    onPointerDown={(e) => {
                      if (logoPreset === 'none' || !activeLogoPreviewUrl) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setIsDraggingLogo(true);
                      updateLogoPositionFromPointer(e.clientX, e.clientY);
                    }}
                    onPointerMove={(e) => {
                      if (!isDraggingLogo) return;
                      updateLogoPositionFromPointer(e.clientX, e.clientY);
                    }}
                    onPointerUp={() => setIsDraggingLogo(false)}
                    onPointerCancel={() => setIsDraggingLogo(false)}
                    className="relative inline-block select-none touch-none max-w-full cursor-crosshair rounded-lg overflow-hidden border border-slate-800"
                  >
                    <img
                      src={activeBrandBaseUrl}
                      alt="Thumbnail base preview"
                      draggable={false}
                      className="max-h-[420px] w-auto h-auto block pointer-events-none"
                    />
                    {logoPreset !== 'none' && activeLogoPreviewUrl && (
                      <img
                        src={activeLogoPreviewUrl}
                        alt="Channel logo overlay"
                        draggable={false}
                        style={{
                          left: `${logoXPercent}%`,
                          top: `${logoYPercent}%`,
                          width: `${logoSizePercent}%`,
                          opacity: logoOpacity,
                          transform: 'translate(-50%, -50%)',
                        }}
                        className={`absolute pointer-events-none shadow-lg ring-1 ring-white/40 ${
                          logoShape === 'circle'
                            ? 'aspect-square object-cover rounded-full'
                            : logoShape === 'rounded'
                              ? 'rounded-xl'
                              : ''
                        }`}
                      />
                    )}
                  </div>
                ) : (
                  <div className="text-center space-y-2 py-8 max-w-sm">
                    <Upload className="w-8 h-8 text-slate-600 mx-auto" />
                    <p className="text-sm font-medium text-slate-300">No thumbnail loaded yet</p>
                    <p className="text-xs text-slate-500">
                      Upload an AI thumbnail on the left or click &quot;Use Active Output&quot; / &quot;Brand &amp; Clean Logo&quot; on any gallery image, then drag your logo anywhere on it.
                    </p>
                  </div>
                )}
              </div>
            </Card>
          )}
          {mode === 'batch' && batchItems.length > 0 && (
            <Card className="space-y-3 border-brand-500/40">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5 flex-wrap">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-brand-400" />
                  <h2 className="text-sm font-semibold text-white">
                    Batch Progress ({batchItems.filter((b) => b.status === 'done').length}/{batchItems.length})
                  </h2>
                </div>
                {batchItems.some((b) => b.status === 'done' && b.image) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleDownloadAllBatch}
                    icon={<Download className="w-3.5 h-3.5" />}
                  >
                    Download All ({batchItems.filter((b) => b.status === 'done').length})
                  </Button>
                )}
              </div>

              <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-brand-500 to-emerald-400 transition-all duration-300"
                  style={{
                    width: `${Math.round(
                      (batchItems.filter((b) => b.status === 'done' || b.status === 'error').length /
                        batchItems.length) *
                        100
                    )}%`,
                  }}
                />
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {batchItems.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => {
                      if (item.image) setActiveImage(item.image);
                    }}
                    className={`flex items-center gap-3 p-2 rounded-lg border transition-colors ${
                      item.image ? 'cursor-pointer hover:border-slate-600' : ''
                    } ${
                      item.status === 'generating'
                        ? 'bg-brand-950/30 border-brand-500/50'
                        : item.status === 'error'
                          ? 'bg-rose-950/20 border-rose-500/30'
                          : 'bg-slate-950/70 border-slate-800'
                    }`}
                  >
                    <div className="w-11 h-11 rounded-md bg-slate-900 border border-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                      {item.image ? (
                        <img
                          src={item.image.url}
                          alt={item.prompt}
                          className="w-full h-full object-cover"
                        />
                      ) : item.status === 'generating' ? (
                        <Loader2 className="w-4 h-4 text-brand-400 animate-spin" />
                      ) : item.status === 'error' ? (
                        <XCircle className="w-4 h-4 text-rose-400" />
                      ) : (
                        <span className="text-[11px] font-mono text-slate-500">#{item.index}</span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono text-slate-400">Prompt #{item.index}</span>
                        {item.status === 'done' && (
                          <span className="text-[10px] text-emerald-400 flex items-center gap-1 font-medium">
                            <CheckCircle2 className="w-3 h-3" /> Done
                          </span>
                        )}
                        {item.status === 'generating' && (
                          <span className="text-[10px] text-brand-300 font-medium">Generating...</span>
                        )}
                        {item.status === 'queued' && (
                          <span className="text-[10px] text-slate-500">Queued</span>
                        )}
                        {item.status === 'error' && (
                          <span className="text-[10px] text-rose-400 font-medium">Failed</span>
                        )}
                      </div>
                      <p className="text-xs text-slate-200 truncate">{item.prompt}</p>
                      {item.error && <p className="text-[10px] text-rose-400 truncate">{item.error}</p>}
                    </div>

                    {item.image && (
                      <a
                        href={item.image.url}
                        download={`batch_${String(item.index).padStart(2, '0')}_${item.image.filename}`}
                        onClick={(e) => e.stopPropagation()}
                        className="p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 shrink-0"
                        title="Download PNG"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}
          <Card className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-brand-400" />
                <h2 className="text-sm font-semibold text-white">Generated Output Preview</h2>
              </div>
              {activeImage && (
                <div className="flex items-center gap-2">
                  <Badge variant="default" size="sm">
                    {activeImage.aspectRatio} • {activeImage.width}×{activeImage.height}
                  </Badge>
                  <Badge variant="info" size="sm">
                    {Math.round(activeImage.fileSizeBytes / 1024)} KB
                  </Badge>
                </div>
              )}
            </div>

            <div className="w-full min-h-[240px] max-h-[340px] rounded-xl bg-slate-950 border border-slate-800/90 flex items-center justify-center p-3 overflow-hidden relative">
              {isGenerating || (isBatchRunning && !activeImage) ? (
                <div className="flex flex-col items-center gap-3 text-center">
                  <div className="w-9 h-9 rounded-full border-2 border-brand-500 border-t-transparent animate-spin" />
                  <p className="text-sm font-medium text-white">Synthesizing via FLUX.1 Schnell...</p>
                  <p className="text-xs text-slate-400 font-mono">
                    Target: {resolvedOutputSpec.ratio} ({resolvedOutputSpec.width}×{resolvedOutputSpec.height})
                  </p>
                </div>
              ) : activeImage ? (
                <img
                  src={activeImage.url}
                  alt={activeImage.prompt}
                  className="max-h-[300px] w-auto h-auto rounded-lg shadow-2xl object-contain border border-slate-800"
                />
              ) : (
                <div className="text-center space-y-2 max-w-sm">
                  <Wand2 className="w-8 h-8 text-slate-600 mx-auto" />
                  <p className="text-sm font-medium text-slate-300">No image generated yet</p>
                  <p className="text-xs text-slate-500">
                    Paste your prompt on the left, pick any aspect ratio, and generate directly with FLUX.1 Schnell.
                  </p>
                </div>
              )}
            </div>

            {activeImage && (
              <div className="space-y-3">
                <p className="text-xs text-slate-300 bg-slate-950 border border-slate-800 rounded-lg p-3 leading-relaxed">
                  <span className="text-slate-500 font-semibold mr-1.5">Prompt:</span>
                  {activeImage.prompt}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={activeImage.url}
                      download={activeImage.filename}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-500 text-white text-xs font-semibold transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PNG</span>
                    </a>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleCopyUrl(activeImage)}
                      icon={copiedId === activeImage.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    >
                      {copiedId === activeImage.id ? 'Copied URL' : 'Copy Image URL'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleReusePrompt(activeImage)}
                      icon={<RefreshCw className="w-3.5 h-3.5" />}
                    >
                      Reuse Settings
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleUseStudioImageForBrand(activeImage)}
                      icon={<ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />}
                    >
                      Add Logo / Clean
                    </Button>
                  </div>

                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleDelete(activeImage.id)}
                    icon={<Trash2 className="w-3.5 h-3.5 text-rose-400" />}
                    className="text-rose-400 hover:bg-rose-500/10"
                  >
                    Delete
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Standalone Gallery History */}
      {history.length > 0 && (
        <Card className="space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="text-sm font-semibold text-white">
              Recent Generated Images ({history.length})
            </h3>
            <span className="text-xs text-slate-400">Saved locally in uploads/image-generator</span>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-2.5">
            {history.map((item) => (
              <div
                key={item.id}
                onClick={() => setActiveImage(item)}
                className={`group rounded-lg overflow-hidden border cursor-pointer transition-all bg-slate-950 ${
                  activeImage?.id === item.id
                    ? 'border-brand-500 ring-2 ring-brand-500/30'
                    : 'border-slate-800 hover:border-slate-600'
                }`}
              >
                <div className="aspect-square bg-slate-900 overflow-hidden relative">
                  <img
                    src={item.url}
                    alt={item.prompt}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                  <span className="absolute top-1 right-1 text-[9px] font-mono px-1 py-0.5 rounded bg-slate-950/80 text-white border border-slate-700 leading-none">
                    {item.aspectRatio}
                  </span>
                </div>
                <div className="p-1.5 space-y-0.5">
                  <p className="text-[10px] text-slate-300 truncate leading-tight" title={item.rawPrompt || item.prompt}>
                    {item.rawPrompt || item.prompt}
                  </p>
                  <div className="flex items-center justify-between text-[9px] text-slate-500 font-mono">
                    <span className="truncate">
                      {item.width}×{item.height}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(item.id);
                      }}
                      className="text-slate-500 hover:text-rose-400 transition-colors shrink-0 ml-1"
                      title="Delete image"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
};
