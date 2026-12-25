import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Player } from '@remotion/player';
import {
  Clapperboard,
  Upload,
  Sparkles,
  CheckCircle2,
  Play,
  Download,
  Loader2,
  Volume2,
  AlertTriangle,
  Film,
  UserCheck,
  Image as ImageIcon,
  Save,
  Trash2,
  Wand2,
  ShieldCheck,
} from 'lucide-react';
import {
  CartoonBackgroundTheme,
  CartoonCamera,
  CartoonCharacterRig,
  CartoonCompositionProps,
  CartoonEffects,
  CartoonExpression,
  CartoonFormat,
  CartoonGenre,
  CartoonHairStyle,
  CartoonSfxType,
  CartoonShot,
  getFormatDimensions,
  getTotalFrames,
} from '../remotion/types';
import { CartoonComposition } from '../remotion/CartoonComposition';
import { CartoonCharacterSvg } from '../remotion/CartoonCharacterSvg';
import { CartoonProject, cartoonStudioService } from '../services/api';
import { Card } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';

const DEFAULT_SCRIPT = `রাহুল: ভাই, আজকে চায়ে চিনি একটু বেশি হয়ে গেছে মনে হয়!
মিনা: আরে না! তুই তো ঘুম থেকে উঠেই ব্রাশ না করে চা খাচ্ছিস!
রাহুল: কী?! সত্যি বলছিস?
মিনা: হাহা! তোর মুখ দেখেই বোঝা যাচ্ছে ভাই!
রাহুল: ধ্যাত! আগে বলবি তো, পুরো মান-সম্মান শেষ!`;

const DEFAULT_CHARACTERS: CartoonCharacterRig[] = [
  {
    id: 'char-1',
    name: 'রাহুল',
    role: 'lead',
    skinColor: '#F3C6A5',
    hairColor: '#1E293B',
    hairStyle: 'spiky',
    shirtColor: '#3B82F6',
    accentColor: '#F97316',
    glasses: false,
    mustache: false,
    side: 'left',
    voiceStyle: 'bn-BD-PradeepNeural',
  },
  {
    id: 'char-2',
    name: 'মিনা',
    role: 'friend',
    skinColor: '#F5CBA7',
    hairColor: '#27272A',
    hairStyle: 'bob',
    shirtColor: '#10B981',
    accentColor: '#F59E0B',
    glasses: true,
    mustache: false,
    side: 'right',
    voiceStyle: 'bn-BD-NabanitaNeural',
  },
];

const CHANNEL_PRESETS = [
  { id: 'rongintoon', label: 'রঙিনটুন (@RonginToonOfficial)', channelName: 'রঙিনটুন (@RonginToonOfficial)' },
  { id: 'antaralfiles', label: 'Antaral Files (@AntaralFiles)', channelName: 'Antaral Files (@AntaralFiles)' },
  { id: 'fisfisbangla', label: 'ফিসফিস (@FisfisBangla)', channelName: 'ফিসফিস (@FisfisBangla)' },
  { id: 'none', label: 'None (No Channel Name)', channelName: '' },
] as const;

type ChannelPresetId = (typeof CHANNEL_PRESETS)[number]['id'];

const EXPRESSIONS: CartoonExpression[] = [
  'neutral',
  'happy',
  'surprised',
  'angry',
  'sad',
  'thinking',
  'laughing',
];

const CAMERAS: CartoonCamera[] = ['wide', 'medium', 'close'];
const SFX_OPTIONS: CartoonSfxType[] = ['none', 'pop', 'whoosh', 'boing', 'chime', 'sting'];
const HAIR_STYLES: CartoonHairStyle[] = ['short', 'curly', 'bun', 'spiky', 'bob', 'bald'];
const BG_THEMES: { id: CartoonBackgroundTheme; label: string }[] = [
  { id: 'tea-stall', label: 'Tea Stall (চায়ের দোকান)' },
  { id: 'neighborhood', label: 'Neighborhood Street' },
  { id: 'living-room', label: 'Living Room (ঘর)' },
  { id: 'campus', label: 'Campus Courtyard' },
  { id: 'park', label: 'Park (পার্ক)' },
  { id: 'haunted-house', label: 'Haunted House (ভূতের বাড়ি)' },
  { id: 'dark-forest', label: 'Dark Forest (ভুতুড়ে জঙ্গল)' },
];

const GENRE_PRESETS: {
  id: CartoonGenre;
  label: string;
  defaultBg: CartoonBackgroundTheme;
  defaultHookSub: string;
}[] = [
  { id: 'comedy', label: 'Comedy / আড্ডা (রঙিনটুন)', defaultBg: 'tea-stall', defaultHookSub: 'শেষ পর্যন্ত দেখুন 😂' },
  { id: 'horror', label: 'Horror / ভূতের গল্প (Antaral / ফিসফিস)', defaultBg: 'haunted-house', defaultHookSub: 'রাতের অন্ধকারে কী ঘটলো? 👻' },
  { id: 'mystery', label: 'Mystery / রহস্য গল্প', defaultBg: 'dark-forest', defaultHookSub: 'রহস্য উন্মোচন 🔍' },
  { id: 'moral', label: 'Moral / শিক্ষামূলক গল্প', defaultBg: 'neighborhood', defaultHookSub: 'দারুণ শিক্ষণীয় গল্প ✨' },
];

const BENGALI_VOICES = [
  { id: 'gemini:Kira', label: 'Google AI Speech • Kira (Female)' },
  { id: 'gemini:Aoede', label: 'Google AI Speech • Aoede (Female)' },
  { id: 'gemini:Kore', label: 'Google AI Speech • Kore (Female)' },
  { id: 'gemini:Orus', label: 'Google AI Speech • Orus (Male)' },
  { id: 'gemini:Charon', label: 'Google AI Speech • Charon (Deep Male)' },
  { id: 'gemini:Puck', label: 'Google AI Speech • Puck (Lively Male)' },
  { id: 'bn-BD-PradeepNeural', label: 'EdgeTTS • Pradeep (BD Male)' },
  { id: 'bn-BD-NabanitaNeural', label: 'EdgeTTS • Nabanita (BD Female)' },
  { id: 'bn-IN-BashkarNeural', label: 'EdgeTTS • Bashkar (IN Male)' },
  { id: 'bn-IN-TanishaaNeural', label: 'EdgeTTS • Tanishaa (IN Female)' },
  { id: 'en-US-GuyNeural', label: 'EdgeTTS • Guy (EN Male)' },
  { id: 'en-US-JennyNeural', label: 'EdgeTTS • Jenny (EN Female)' },
];

export const CartoonStudio: React.FC = () => {
  const [projects, setProjects] = useState<CartoonProject[]>([]);
  const [projectId, setProjectId] = useState<string>('');
  const [title, setTitle] = useState('চায়ের দোকানে মজার আড্ডা');
  const [format, setFormat] = useState<CartoonFormat>('short');
  const [genre, setGenre] = useState<CartoonGenre>('comedy');
  const [channelPreset, setChannelPreset] = useState<ChannelPresetId>('rongintoon');
  const [channelName, setChannelName] = useState('রঙিনটুন (@RonginToonOfficial)');
  const [hookTitle, setHookTitle] = useState('চায়ের দোকানে ভয়াবহ কাণ্ড!');
  const [hookSubtitle, setHookSubtitle] = useState('শেষ পর্যন্ত দেখুন 😂');
  const [endCardText, setEndCardText] = useState(
    'ভিডিওটি ভালো লাগলে লাইক, কমেন্ট ও সাবস্ক্রাইব করুন!'
  );
  const [backgroundTheme, setBackgroundTheme] =
    useState<CartoonBackgroundTheme>('tea-stall');
  const [customBackgroundUrl, setCustomBackgroundUrl] = useState<string>('');
  const [effects, setEffects] = useState<CartoonEffects>({
    fog: false,
    smoke: false,
    darkNight: false,
    fire: false,
  });
  const [isUploadingBg, setIsUploadingBg] = useState(false);
  const bgFileInputRef = useRef<HTMLInputElement | null>(null);
  const [scriptText, setScriptText] = useState(DEFAULT_SCRIPT);
  const [characters, setCharacters] = useState<CartoonCharacterRig[]>(DEFAULT_CHARACTERS);
  const [shots, setShots] = useState<CartoonShot[]>([]);
  const [shotListApproved, setShotListApproved] = useState(false);

  const [warnings, setWarnings] = useState<string[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [isGeneratingVoices, setIsGeneratingVoices] = useState(false);
  const [isUploadingVoices, setIsUploadingVoices] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [renderJobId, setRenderJobId] = useState<string | null>(null);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderMessage, setRenderMessage] = useState('');
  const [renderStatus, setRenderStatus] = useState<
    'idle' | 'bundling' | 'rendering' | 'extracting_qa' | 'completed' | 'failed'
  >('idle');
  const [renderedVideoUrl, setRenderedVideoUrl] = useState<string | null>(null);
  const [qaFrames, setQaFrames] = useState<
    { label: string; timestampSec: number; url: string }[]
  >([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const batchVoiceInputRef = useRef<HTMLInputElement | null>(null);
  const scriptFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    cartoonStudioService
      .listProjects()
      .then((list) => setProjects(list))
      .catch(() => {});
  }, []);

  // Parse default script on first load so preview works immediately
  useEffect(() => {
    if (shots.length === 0) {
      handleParseScript(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll render status
  useEffect(() => {
    if (!renderJobId || renderStatus === 'completed' || renderStatus === 'failed') return;
    const timer = setInterval(async () => {
      try {
        const st = await cartoonStudioService.getRenderStatus(renderJobId);
        setRenderStatus(st.status);
        setRenderProgress(st.progress);
        setRenderMessage(st.message);
        if (st.status === 'completed') {
          setRenderedVideoUrl(st.videoUrl || null);
          setQaFrames(st.qaFrames || []);
          clearInterval(timer);
        } else if (st.status === 'failed') {
          setErrorMsg(st.error || 'Render failed');
          clearInterval(timer);
        }
      } catch {
        // ignore transient poll error
      }
    }, 1200);
    return () => clearInterval(timer);
  }, [renderJobId, renderStatus]);

  const handleParseScript = async (silent = false) => {
    if (!scriptText.trim()) return;
    setIsParsing(true);
    if (!silent) setErrorMsg(null);
    try {
      const res = await cartoonStudioService.parseScript(scriptText, channelName);
      setShots(res.shots);
      setWarnings(res.warnings || []);
      setShotListApproved(false);

      // Ensure each speaker has a character rig
      setCharacters((prev) => {
        const next = [...prev];
        res.speakers.forEach((sp, idx) => {
          const exists = next.some(
            (c) => c.name.trim().toLowerCase() === sp.trim().toLowerCase()
          );
          if (!exists) {
            next.push({
              id: `char-${Date.now()}-${idx}`,
              name: sp,
              role: idx % 2 === 0 ? 'lead' : 'friend',
              skinColor: idx % 2 === 0 ? '#F3C6A5' : '#E8B896',
              hairColor: '#1E293B',
              hairStyle: HAIR_STYLES[idx % HAIR_STYLES.length],
              shirtColor: ['#3B82F6', '#10B981', '#EC4899', '#8B5CF6'][idx % 4],
              accentColor: '#F97316',
              side: idx % 2 === 0 ? 'left' : 'right',
              voiceStyle:
                idx % 2 === 0 ? 'bn-BD-PradeepNeural' : 'bn-BD-NabanitaNeural',
            });
          }
        });
        return next;
      });
    } catch (err: any) {
      if (!silent) setErrorMsg(err?.response?.data?.error || 'Failed to parse script');
    } finally {
      setIsParsing(false);
    }
  };

  const handleScriptFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setScriptText(text);
    e.target.value = '';
  };

  const handleBatchVoiceUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setIsUploadingVoices(true);
    setErrorMsg(null);
    try {
      const uploaded = await cartoonStudioService.uploadVoices(files);
      setShots((prev) =>
        prev.map((shot, idx) => {
          const match =
            uploaded.find((u) => u.shotIndex === idx) ||
            (uploaded.length === prev.length ? uploaded[idx] : undefined);
          if (!match) return shot;
          return {
            ...shot,
            audioUrl: match.audioUrl,
            seconds: match.durationSeconds,
            volumeEnvelope: match.volumeEnvelope,
          };
        })
      );
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'Voice upload failed');
    } finally {
      setIsUploadingVoices(false);
      e.target.value = '';
    }
  };

  const handleSingleVoiceUpload = async (shotIdx: number, file: File) => {
    setIsUploadingVoices(true);
    try {
      const uploaded = await cartoonStudioService.uploadVoices([file], shotIdx);
      if (uploaded[0]) {
        setShots((prev) =>
          prev.map((s, i) =>
            i === shotIdx
              ? {
                  ...s,
                  audioUrl: uploaded[0].audioUrl,
                  seconds: uploaded[0].durationSeconds,
                  volumeEnvelope: uploaded[0].volumeEnvelope,
                }
              : s
          )
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'Single voice upload failed');
    } finally {
      setIsUploadingVoices(false);
    }
  };

  const handleGenerateMissingVoices = async () => {
    setIsGeneratingVoices(true);
    setErrorMsg(null);
    try {
      const speakerVoices: Record<string, string> = {};
      characters.forEach((c) => {
        if (c.voiceStyle) speakerVoices[c.name] = c.voiceStyle;
      });
      const updated = await cartoonStudioService.generateVoices(shots, speakerVoices);
      setShots((prev) =>
        prev.map((s) => {
          const match = updated.find((u) => u.id === s.id);
          if (!match) return s;
          return {
            ...s,
            audioUrl: match.audioUrl,
            seconds: match.durationSeconds,
            volumeEnvelope: match.volumeEnvelope,
          };
        })
      );
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'TTS voice generation failed');
    } finally {
      setIsGeneratingVoices(false);
    }
  };

  const handleSaveProject = async () => {
    setIsSaving(true);
    try {
      const saved = await cartoonStudioService.saveProject({
        id: projectId || undefined,
        title,
        format,
        channelName,
        hookTitle,
        hookSubtitle,
        endCardText,
        backgroundTheme,
        customBackgroundUrl: customBackgroundUrl || undefined,
        effects,
        genre,
        scriptText,
        shotListApproved,
        characters,
        shots,
        renderedVideoUrl: renderedVideoUrl || undefined,
        qaFrames,
      });
      setProjectId(saved.id);
      const list = await cartoonStudioService.listProjects();
      setProjects(list);
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.error || 'Save failed');
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadProject = (p: CartoonProject) => {
    setProjectId(p.id);
    setTitle(p.title);
    setFormat(p.format);
    const matchedPreset = CHANNEL_PRESETS.find((c) => c.channelName === p.channelName);
    setChannelPreset(matchedPreset ? matchedPreset.id : p.channelName ? 'rongintoon' : 'none');
    setChannelName(p.channelName);
    setHookTitle(p.hookTitle);
    setHookSubtitle(p.hookSubtitle || '');
    setEndCardText(p.endCardText || '');
    setBackgroundTheme(p.backgroundTheme);
    setCustomBackgroundUrl(p.customBackgroundUrl || '');
    setEffects(p.effects || { fog: false, smoke: false, darkNight: false, fire: false });
    if (p.genre) setGenre(p.genre);
    setScriptText(p.scriptText);
    setShotListApproved(p.shotListApproved);
    setCharacters(p.characters || DEFAULT_CHARACTERS);
    setShots(p.shots || []);
    setRenderedVideoUrl(p.renderedVideoUrl || null);
    setQaFrames(p.qaFrames || []);
  };

  const handleAddCharacter = () => {
    const idx = characters.length;
    const colors = ['#8B5CF6', '#EC4899', '#14B8A6', '#F59E0B', '#EF4444'];
    setCharacters((prev) => [
      ...prev,
      {
        id: `char-${Date.now()}-${idx}`,
        name: `চরিত্র ${idx + 1}`,
        role: 'friend',
        skinColor: idx % 2 === 0 ? '#F3C6A5' : '#E2B49A',
        hairColor: '#1E293B',
        hairStyle: HAIR_STYLES[idx % HAIR_STYLES.length],
        shirtColor: colors[idx % colors.length],
        accentColor: '#F97316',
        glasses: false,
        mustache: false,
        side: idx % 2 === 0 ? 'left' : 'right',
        voiceStyle: idx % 2 === 0 ? 'bn-BD-PradeepNeural' : 'bn-BD-NabanitaNeural',
      },
    ]);
  };

  const handleStartRender = async () => {
    if (!shotListApproved) {
      setErrorMsg('Please review and approve the Shot List before rendering.');
      return;
    }
    setErrorMsg(null);
    setRenderedVideoUrl(null);
    setQaFrames([]);
    setRenderStatus('bundling');
    setRenderProgress(5);
    setRenderMessage('Starting Remotion render...');

    try {
      const { jobId } = await cartoonStudioService.startRender({
        projectId: projectId || `cartoon_${Date.now()}`,
        format,
        genre,
        channelName,
        hookTitle,
        hookSubtitle,
        endCardText,
        backgroundTheme,
        customBackgroundUrl: customBackgroundUrl || undefined,
        effects,
        characters,
        shots,
      });
      setRenderJobId(jobId);
    } catch (err: any) {
      setRenderStatus('failed');
      setErrorMsg(err?.response?.data?.error || 'Failed to start render');
    }
  };

  const compositionProps: CartoonCompositionProps = useMemo(
    () => ({
      format,
      genre,
      channelName,
      hookTitle,
      hookSubtitle,
      endCardText,
      backgroundTheme,
      customBackgroundUrl: customBackgroundUrl || undefined,
      effects,
      characters,
      shots,
      fps: 30,
      hookDurationSec: 1.5,
      endCardDurationSec: 2.5,
    }),
    [
      format,
      genre,
      channelName,
      hookTitle,
      hookSubtitle,
      endCardText,
      backgroundTheme,
      customBackgroundUrl,
      effects,
      characters,
      shots,
    ]
  );

  const dims = getFormatDimensions(format);
  const totalFrames = getTotalFrames(compositionProps);
  const totalSeconds = (totalFrames / 30).toFixed(1);

  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-lg shadow-orange-500/20">
              <Clapperboard className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-bold text-white tracking-tight">
                  Cartoon Studio
                </h1>
                <Badge variant="warning">SHORT & LONG</Badge>
              </div>
              <p className="text-sm text-slate-400">
                Original SVG character rigs, layered backgrounds, Remotion lip-sync & Bangla captions
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Format Toggle */}
          <div className="flex bg-slate-900 border border-slate-800 rounded-xl p-1">
            <button
              onClick={() => setFormat('short')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                format === 'short'
                  ? 'bg-orange-500 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Short (9:16 • 1080×1920)
            </button>
            <button
              onClick={() => setFormat('long')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                format === 'long'
                  ? 'bg-orange-500 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Long (16:9 • 1920×1080)
            </button>
          </div>

          <Button variant="secondary" onClick={handleSaveProject} disabled={isSaving}>
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : <Save className="w-4 h-4 mr-1.5" />}
            Save Project
          </Button>
        </div>
      </div>

      {/* Saved Projects Bar */}
      {projects.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <span className="text-xs font-semibold text-slate-400 shrink-0">Saved:</span>
          {projects.map((p) => (
            <div
              key={p.id}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs cursor-pointer shrink-0 ${
                projectId === p.id
                  ? 'bg-orange-500/15 border-orange-500/50 text-orange-300'
                  : 'bg-slate-900/80 border-slate-800 text-slate-300 hover:border-slate-700'
              }`}
              onClick={() => handleLoadProject(p)}
            >
              <span className="font-medium">{p.title}</span>
              <span className="text-[10px] uppercase opacity-70">{p.format}</span>
              <button
                onClick={async (e) => {
                  e.stopPropagation();
                  await cartoonStudioService.deleteProject(p.id);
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

      {/* Rules & Safety Banner */}
      <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-300">
        <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-400" />
        <span>
          <strong>Originality & Content Rules:</strong> Original characters, jokes & channel name only.
          Do not copy another creator's characters/watermark or mock any religion/community.
        </span>
      </div>

      {warnings.length > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-sm space-y-1">
          {warnings.map((w, i) => (
            <div key={i} className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
              <span>{w}</span>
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

      {/* Main Grid: Left (Inputs, Shot List, Characters) & Right (Live Remotion Preview + Render + QA) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN (7 cols) */}
        <div className="xl:col-span-7 space-y-6">
          {/* 1. Inputs Card */}
          <Card>
            <h2 className="text-base font-semibold text-white mb-4">
              1. Inputs (Script, Channel & Background)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Project Title
                </label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Channel Selection
                </label>
                <select
                  value={channelPreset}
                  onChange={(e) => {
                    const id = e.target.value as ChannelPresetId;
                    setChannelPreset(id);
                    const preset = CHANNEL_PRESETS.find((c) => c.id === id);
                    setChannelName(preset ? preset.channelName : '');
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white"
                >
                  {CHANNEL_PRESETS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  1.5s Hook Card Title
                </label>
                <input
                  value={hookTitle}
                  onChange={(e) => setHookTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Cartoon Type / Skill Genre
                </label>
                <select
                  value={genre}
                  onChange={(e) => {
                    const g = e.target.value as CartoonGenre;
                    setGenre(g);
                    const preset = GENRE_PRESETS.find((x) => x.id === g);
                    if (preset) {
                      setBackgroundTheme(preset.defaultBg);
                      setHookSubtitle(preset.defaultHookSub);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white"
                >
                  {GENRE_PRESETS.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Layered SVG Background
                </label>
                <select
                  value={backgroundTheme}
                  onChange={(e) => setBackgroundTheme(e.target.value as CartoonBackgroundTheme)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white"
                >
                  {BG_THEMES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Custom Background Image & Atmospheric Effects (কুয়াশা, ধোঁয়া, গভীর রাত, আগুন) */}
            <div className="mb-4 p-3.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-300">
                  Custom Background Image & Atmosphere Effects
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={bgFileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setIsUploadingBg(true);
                      try {
                        const res = await cartoonStudioService.uploadBackground(file);
                        setCustomBackgroundUrl(res.backgroundUrl);
                      } catch (err: any) {
                        setErrorMsg(err?.response?.data?.error || 'Background upload failed');
                      } finally {
                        setIsUploadingBg(false);
                        e.target.value = '';
                      }
                    }}
                  />
                  <button
                    onClick={() => bgFileInputRef.current?.click()}
                    disabled={isUploadingBg}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white flex items-center gap-1.5"
                  >
                    {isUploadingBg ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ImageIcon className="w-3.5 h-3.5 text-orange-400" />
                    )}
                    {customBackgroundUrl ? 'Change BG Image' : 'Upload BG Image'}
                  </button>
                  {customBackgroundUrl && (
                    <button
                      onClick={() => setCustomBackgroundUrl('')}
                      className="px-2 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-xs text-rose-300"
                    >
                      Use SVG BG
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                {(
                  [
                    { key: 'fog', label: '🌫️ কুয়াশা (Fog)' },
                    { key: 'smoke', label: '💨 ধোঁয়া (Smoke)' },
                    { key: 'darkNight', label: '🌙 গভীর রাত (Dark Night)' },
                    { key: 'fire', label: '🔥 আগুন (Fire)' },
                  ] as const
                ).map((fx) => {
                  const active = Boolean(effects[fx.key]);
                  return (
                    <button
                      key={fx.key}
                      type="button"
                      onClick={() =>
                        setEffects((prev) => ({ ...prev, [fx.key]: !prev[fx.key] }))
                      }
                      className={`px-3 py-1.5 rounded-lg border font-medium transition-all ${
                        active
                          ? 'bg-orange-500/20 border-orange-500 text-orange-200'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {fx.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mb-3">
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-400">
                  script.txt (speaker: line)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    ref={scriptFileInputRef}
                    type="file"
                    accept=".txt"
                    onChange={handleScriptFileUpload}
                    className="hidden"
                  />
                  <button
                    onClick={() => scriptFileInputRef.current?.click()}
                    className="text-xs text-orange-400 hover:text-orange-300 flex items-center gap-1"
                  >
                    <Upload className="w-3.5 h-3.5" /> Import .txt
                  </button>
                </div>
              </div>
              <textarea
                rows={5}
                value={scriptText}
                onChange={(e) => setScriptText(e.target.value)}
                placeholder="রাহুল: ভাই, আজকে কী হলো জানিস?"
                className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-white font-sans leading-relaxed"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button onClick={() => handleParseScript(false)} disabled={isParsing}>
                {isParsing ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : (
                  <Sparkles className="w-4 h-4 mr-1.5" />
                )}
                Generate Shot List
              </Button>

              <input
                ref={batchVoiceInputRef}
                type="file"
                accept="audio/*"
                multiple
                onChange={handleBatchVoiceUpload}
                className="hidden"
              />
              <Button
                variant="secondary"
                onClick={() => batchVoiceInputRef.current?.click()}
                disabled={isUploadingVoices || shots.length === 0}
              >
                {isUploadingVoices ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : (
                  <Upload className="w-4 h-4 mr-1.5" />
                )}
                Upload voice/ Folder Files
              </Button>

              <Button
                variant="secondary"
                onClick={handleGenerateMissingVoices}
                disabled={isGeneratingVoices || shots.length === 0}
              >
                {isGeneratingVoices ? (
                  <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
                ) : (
                  <Wand2 className="w-4 h-4 mr-1.5" />
                )}
                Auto-Generate Missing Voices
              </Button>
            </div>
          </Card>

          {/* 2. Shot List & Approval Gate */}
          <Card>
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-base font-semibold text-white">
                2. Shot List & Approval
              </h2>
              <button
                onClick={() => setShotListApproved((v) => !v)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                  shotListApproved
                    ? 'bg-emerald-500 text-white shadow shadow-emerald-500/20'
                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                {shotListApproved ? 'Shot List Approved' : 'Approve Shot List'}
              </button>
            </div>
            {shots.length === 0 ? (
              <p className="text-sm text-slate-400">
                Click "Generate Shot List" above to build your shot-by-shot breakdown.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                {shots.map((shot, idx) => (
                  <div
                    key={shot.id}
                    className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                          #{idx + 1}
                        </span>
                        <input
                          value={shot.speaker}
                          onChange={(e) => {
                            const val = e.target.value;
                            setShots((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, speaker: val } : s))
                            );
                          }}
                          className="w-28 px-2 py-1 rounded bg-slate-950 border border-slate-800 text-xs font-semibold text-orange-300"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          value={shot.expression}
                          onChange={(e) => {
                            const val = e.target.value as CartoonExpression;
                            setShots((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, expression: val } : s))
                            );
                          }}
                          className="px-2 py-1 rounded bg-slate-950 border border-slate-800 text-xs text-slate-200"
                        >
                          {EXPRESSIONS.map((ex) => (
                            <option key={ex} value={ex}>
                              {ex}
                            </option>
                          ))}
                        </select>

                        <select
                          value={shot.camera}
                          onChange={(e) => {
                            const val = e.target.value as CartoonCamera;
                            setShots((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, camera: val } : s))
                            );
                          }}
                          className="px-2 py-1 rounded bg-slate-950 border border-slate-800 text-xs text-sky-300"
                        >
                          {CAMERAS.map((cam) => (
                            <option key={cam} value={cam}>
                              cam: {cam}
                            </option>
                          ))}
                        </select>

                        <select
                          value={shot.sfx || 'none'}
                          onChange={(e) => {
                            const val = e.target.value as CartoonSfxType;
                            setShots((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, sfx: val } : s))
                            );
                          }}
                          className="px-2 py-1 rounded bg-slate-950 border border-slate-800 text-xs text-purple-300"
                        >
                          {SFX_OPTIONS.map((sf) => (
                            <option key={sf} value={sf}>
                              sfx: {sf}
                            </option>
                          ))}
                        </select>

                        <select
                          value={shot.backgroundTheme || ''}
                          onChange={(e) => {
                            const val = e.target.value as CartoonBackgroundTheme | '';
                            setShots((prev) =>
                              prev.map((s, i) =>
                                i === idx
                                  ? { ...s, backgroundTheme: val || undefined }
                                  : s
                              )
                            );
                          }}
                          title="Scene-wise background override"
                          className="px-2 py-1 rounded bg-slate-950 border border-slate-800 text-xs text-emerald-300"
                        >
                          <option value="">bg: default</option>
                          {BG_THEMES.map((t) => (
                            <option key={t.id} value={t.id}>
                              bg: {t.id}
                            </option>
                          ))}
                        </select>

                        <label
                          title="Upload scene-specific background image"
                          className="cursor-pointer px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1"
                        >
                          <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
                          <span>{shot.customBackgroundUrl ? 'BG ✓' : 'BG Img'}</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={async (e) => {
                              const f = e.target.files?.[0];
                              if (!f) return;
                              try {
                                const res = await cartoonStudioService.uploadBackground(f);
                                setShots((prev) =>
                                  prev.map((s, i) =>
                                    i === idx
                                      ? { ...s, customBackgroundUrl: res.backgroundUrl }
                                      : s
                                  )
                                );
                              } catch (err: any) {
                                setErrorMsg(err?.response?.data?.error || 'Scene BG upload failed');
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>

                        <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded px-2 py-1">
                          <input
                            type="number"
                            step="0.1"
                            min="0.8"
                            value={shot.seconds}
                            onChange={(e) => {
                              const val = Number(e.target.value) || 2;
                              setShots((prev) =>
                                prev.map((s, i) => (i === idx ? { ...s, seconds: val } : s))
                              );
                            }}
                            className="w-12 bg-transparent text-xs text-white text-right focus:outline-none"
                          />
                          <span className="text-[10px] text-slate-400">s</span>
                        </div>

                        <label className="cursor-pointer px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 flex items-center gap-1">
                          <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span>{shot.audioUrl ? 'Replace' : 'Audio'}</span>
                          <input
                            type="file"
                            accept="audio/*"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) handleSingleVoiceUpload(idx, f);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    <input
                      value={shot.line}
                      onChange={(e) => {
                        const val = e.target.value;
                        setShots((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, line: val } : s))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded bg-slate-950 border border-slate-800 text-sm text-white"
                    />
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* 3. Original Flat-Vector SVG Characters */}
          <Card>
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-base font-semibold text-white">
                3. Original Flat-Vector Characters ({characters.length} Cast)
              </h2>
              <Button variant="secondary" onClick={handleAddCharacter}>
                + Add Character
              </Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {characters.map((char, cIdx) => (
                <div
                  key={char.id}
                  className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 flex gap-3 items-center"
                >
                  <div className="w-24 h-36 bg-slate-950 rounded-xl border border-slate-800 flex items-center justify-center shrink-0 overflow-hidden">
                    <CartoonCharacterSvg
                      character={char}
                      expression="happy"
                      mouthOpen={0.25}
                      isBlinking={false}
                      isSpeaking={false}
                      frame={12}
                      scale={0.36}
                    />
                  </div>

                  <div className="flex-1 space-y-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <input
                        value={char.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCharacters((prev) =>
                            prev.map((c, i) => (i === cIdx ? { ...c, name: val } : c))
                          );
                        }}
                        className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-800 text-white font-semibold"
                      />
                      {characters.length > 1 && (
                        <button
                          onClick={() =>
                            setCharacters((prev) => prev.filter((_, i) => i !== cIdx))
                          }
                          title="Remove character"
                          className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-slate-800"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={char.hairStyle}
                        onChange={(e) => {
                          const val = e.target.value as CartoonHairStyle;
                          setCharacters((prev) =>
                            prev.map((c, i) => (i === cIdx ? { ...c, hairStyle: val } : c))
                          );
                        }}
                        className="px-2 py-1 rounded bg-slate-950 border border-slate-800 text-slate-200"
                      >
                        {HAIR_STYLES.map((hs) => (
                          <option key={hs} value={hs}>
                            hair: {hs}
                          </option>
                        ))}
                      </select>
                      <select
                        value={char.side}
                        onChange={(e) => {
                          const val = e.target.value as 'left' | 'right';
                          setCharacters((prev) =>
                            prev.map((c, i) => (i === cIdx ? { ...c, side: val } : c))
                          );
                        }}
                        className="px-2 py-1 rounded bg-slate-950 border border-slate-800 text-slate-200"
                      >
                        <option value="left">Left</option>
                        <option value="right">Right</option>
                      </select>
                    </div>
                    <select
                      value={char.voiceStyle || 'bn-BD-NabanitaNeural'}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCharacters((prev) =>
                          prev.map((c, i) => (i === cIdx ? { ...c, voiceStyle: val } : c))
                        );
                      }}
                      className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-800 text-slate-200"
                    >
                      {BENGALI_VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-3 pt-1">
                      <label className="flex items-center gap-1 text-slate-300">
                        <input
                          type="color"
                          value={char.shirtColor}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCharacters((prev) =>
                              prev.map((c, i) => (i === cIdx ? { ...c, shirtColor: val } : c))
                            );
                          }}
                          className="w-5 h-5 rounded bg-transparent border-0 cursor-pointer"
                        />
                        Shirt
                      </label>
                      <label className="flex items-center gap-1 text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(char.glasses)}
                          onChange={(e) => {
                            const val = e.target.checked;
                            setCharacters((prev) =>
                              prev.map((c, i) => (i === cIdx ? { ...c, glasses: val } : c))
                            );
                          }}
                        />
                        Glasses
                      </label>
                      <label className="flex items-center gap-1 text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(char.mustache)}
                          onChange={(e) => {
                            const val = e.target.checked;
                            setCharacters((prev) =>
                              prev.map((c, i) => (i === cIdx ? { ...c, mustache: val } : c))
                            );
                          }}
                        />
                        Mustache
                      </label>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* RIGHT COLUMN (5 cols): Live Remotion Player + Render + Frame QA */}
        <div className="xl:col-span-5 space-y-6 xl:sticky xl:top-6">
          <Card>
            <h2 className="text-base font-semibold text-white mb-4">
              {`4. Remotion Live Preview (${dims.width}×${dims.height} • 30fps • ${totalSeconds}s)`}
            </h2>
            <div className="flex justify-center bg-slate-950 rounded-xl border border-slate-800 p-3 overflow-hidden">
              <Player
                component={CartoonComposition as React.FC<any>}
                inputProps={compositionProps}
                durationInFrames={totalFrames}
                compositionWidth={dims.width}
                compositionHeight={dims.height}
                fps={30}
                controls
                style={{
                  width: format === 'short' ? 300 : '100%',
                  aspectRatio: format === 'short' ? '9 / 16' : '16 / 9',
                  borderRadius: 12,
                  overflow: 'hidden',
                }}
              />
            </div>

            <div className="mt-4 space-y-3">
              <Button
                className="w-full"
                onClick={handleStartRender}
                disabled={
                  !shotListApproved ||
                  renderStatus === 'bundling' ||
                  renderStatus === 'rendering' ||
                  renderStatus === 'extracting_qa'
                }
              >
                {renderStatus === 'bundling' ||
                renderStatus === 'rendering' ||
                renderStatus === 'extracting_qa' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin mr-2" />
                    {renderMessage || 'Rendering...'}
                  </>
                ) : (
                  <>
                    <Film className="w-4 h-4 mr-2" />
                    Render {format === 'long' ? 'long.mp4' : 'short.mp4'} (Remotion)
                  </>
                )}
              </Button>

              {!shotListApproved && (
                <p className="text-xs text-amber-400 text-center flex items-center justify-center gap-1">
                  <UserCheck className="w-3.5 h-3.5" />
                  Approve the Shot List in Step 2 to unlock MP4 rendering.
                </p>
              )}

              {(renderStatus === 'bundling' ||
                renderStatus === 'rendering' ||
                renderStatus === 'extracting_qa') && (
                <div className="w-full bg-slate-900 rounded-full h-2.5 overflow-hidden border border-slate-800">
                  <div
                    className="bg-gradient-to-r from-orange-500 to-amber-400 h-full transition-all duration-300"
                    style={{ width: `${renderProgress}%` }}
                  />
                </div>
              )}
            </div>
          </Card>

          {/* Rendered Output & Frame QA Inspector */}
          {renderedVideoUrl && (
            <Card>
              <h2 className="text-base font-semibold text-white mb-4">
                5. Rendered MP4 & Frame QA Check
              </h2>
              <video
                src={renderedVideoUrl}
                controls
                className="w-full rounded-xl border border-slate-800 bg-black mb-3 max-h-[380px]"
              />
              <a
                href={renderedVideoUrl}
                download={format === 'long' ? 'long.mp4' : 'short.mp4'}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-colors mb-4"
              >
                <Download className="w-4 h-4" />
                Download {format === 'long' ? 'long.mp4' : 'short.mp4'}
              </a>

              {qaFrames.length > 0 && (
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300 mb-2">
                    <ImageIcon className="w-4 h-4 text-orange-400" />
                    Extracted QA Frames (Check Bangla letters, cropping & lip timing):
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {qaFrames.map((f, i) => (
                      <a
                        key={i}
                        href={f.url}
                        target="_blank"
                        rel="noreferrer"
                        className="group block rounded-lg overflow-hidden border border-slate-800 bg-slate-950"
                      >
                        <img
                          src={f.url}
                          alt={f.label}
                          className="w-full h-28 object-cover group-hover:scale-105 transition-transform"
                        />
                        <div className="px-2 py-1 text-[10px] text-slate-300 truncate">
                          {f.label} ({f.timestampSec}s)
                        </div>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};
