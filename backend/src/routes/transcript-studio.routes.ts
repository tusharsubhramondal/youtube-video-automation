import { Router, Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { getLLMProvider } from '../providers/llm/index.js';
import { getImageProvider } from '../providers/image/index.js';
import { CloudflareImageProvider } from '../providers/image/cloudflare.image.provider.js';
import { EdgeTTSProvider } from '../providers/tts/edge.tts.provider.js';
import { GeminiTTSProvider } from '../providers/tts/gemini.tts.provider.js';
import { ffmpeg } from '../services/ffmpeg.service.js';
import { upload, videoUpload } from '../middlewares/upload.middleware.js';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import { safeParseJson } from '../utils/json.util.js';
import { resolveAssetLocalPath } from '../utils/storage.util.js';
import {
  renderCaptionPngOverlays,
  renderOutroCardPng,
  renderAutoThumbnailPng,
  renderDocumentaryCalloutOverlays,
  CaptionOverlaySpec,
  DocumentaryCalloutSpec,
} from '../utils/caption-overlay.util.js';

const router = Router();
const cloudflareImageProvider = new CloudflareImageProvider();
const edgeTtsProvider = new EdgeTTSProvider();
const geminiTtsProvider = new GeminiTTSProvider();
const MAX_STUDIO_SCENES = 45;

export interface TranscriptSceneItem {
  sceneNumber: number;
  captionText: string;
  visualPrompt: string;
  durationSeconds: number;
  imageUrl?: string;
}

export type OutroChannel = 'none' | 'fisfisbangla' | 'rongintoon';

const OUTRO_CHANNEL_CONFIGS: Record<
  Exclude<OutroChannel, 'none'>,
  {
    label: string;
    coverFile: string;
    voiceFile: string;
    defaultHandle: string;
    fallbackText: string;
  }
> = {
  fisfisbangla: {
    label: '@fisfisbangla',
    coverFile: 'fisfis_cover.jpg',
    voiceFile: 'fisfis_outro_voice.mp3',
    defaultHandle: '@fisfisbangla',
    fallbackText:
      'আরও এমন সুন্দর অডিও স্টোরি পেতে, প্লিজ লাইক, ফলো এবং শেয়ার করতে ভুলবেন না। ফিসফিস বাংলা!',
  },
  rongintoon: {
    label: 'রঙিনটুন (@rongintoon)',
    coverFile: 'rongintoon_cover.jpg',
    voiceFile: 'rongintoon_outro_voice.wav',
    defaultHandle: '@rongintoon',
    fallbackText:
      'এরকম আরও মজার কার্টুন গল্প পেতে রঙিনটুন পেজটা ফলো করুন! আর লাইক, কমেন্ট, শেয়ার করে ভালো থাকুন।',
  },
};

export interface TranscriptSocialMetadata {
  title: string;
  description: string;
  hashtags: string[];
  wordCount: number;
  generatedAt: string;
}

export interface TranscriptVideoItem {
  id: string;
  title: string;
  transcript: string;
  aspectRatio: '9:16' | '16:9' | '1:1';
  width: number;
  height: number;
  style: string;
  watermark: string;
  captionPosition: 'center' | 'bottom' | 'none';
  transition: 'fade' | 'cut';
  audioMode?: 'bgm' | 'tts';
  voiceStyle?: string;
  fitToAudio?: boolean;
  includeOutro?: boolean;
  outroChannel?: OutroChannel;
  bgmUrl?: string | null;
  bgmVolume: number;
  isCustomVideo?: boolean;
  hasOriginalAudioBackup?: boolean;
  hasPreWatermarkBackup?: boolean;
  socialMetadata?: TranscriptSocialMetadata;
  totalDuration: number;
  videoUrl: string;
  thumbnailUrl?: string;
  scenes: TranscriptSceneItem[];
  createdAt: string;
}

export interface TranscriptJobState {
  id: string;
  status: 'queued' | 'planning' | 'generating_images' | 'stitching' | 'completed' | 'failed';
  progress: number;
  message: string;
  totalScenes: number;
  completedScenes: number;
  scenes: TranscriptSceneItem[];
  result?: TranscriptVideoItem;
  error?: string;
}

const jobs = new Map<string, TranscriptJobState>();

const ASPECT_CONFIGS: Record<
  '9:16' | '16:9' | '1:1',
  { renderW: number; renderH: number; genRatio: string }
> = {
  '9:16': { renderW: 1080, renderH: 1920, genRatio: '9:16' },
  '16:9': { renderW: 1920, renderH: 1080, genRatio: '16:9' },
  '1:1': { renderW: 1080, renderH: 1080, genRatio: '1:1' },
};

const STYLE_PROMPTS: Record<string, { label: string; suffix: string }> = {
  lofi_anime: {
    label: 'Warm Lofi Anime 2D',
    suffix:
      'warm lofi anime 2D illustration, twilight teal sky and golden sunset glow, emotional atmospheric lighting, dreamy cozy aesthetics, painterly digital art, clean composition, no text, no letters, no watermark',
  },
  modern_anime: {
    label: 'Modern Anime',
    suffix:
      'modern Japanese anime illustration aesthetic, clean cel shading, expressive mood lighting, vibrant detailed scenery, no text, no watermark',
  },
  ink_explainer: {
    label: 'Ink Explainer (Sketch)',
    suffix:
      'minimalist 2D hand-drawn black ink line-art sketch on clean off-white parchment paper, single warm red accent highlight, simple uncluttered background, no text',
  },
  cinematic: {
    label: 'Cinematic Film',
    suffix:
      'cinematic movie still, volumetric warm lighting, shallow depth of field, 35mm film grain, moody emotional framing, no text',
  },
  photorealistic: {
    label: 'Photorealistic 8K',
    suffix:
      'photorealistic 8k photography, golden hour natural lighting, crisp details, rich atmosphere, no text',
  },
  documentary: {
    label: 'Dark Documentary',
    suffix:
      'dark investigative documentary cinematography, moody dramatic lighting, realistic archival and industrial atmosphere, high contrast shadows, 35mm film texture, serious journalistic tone, no text, no watermark',
  },
};

function getStoragePaths() {
  const dir = path.join(config.storage.uploadDir, 'transcript-studio');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const historyFile = path.join(dir, 'history.json');
  return { dir, historyFile };
}

function readHistory(): TranscriptVideoItem[] {
  const { historyFile } = getStoragePaths();
  if (!fs.existsSync(historyFile)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(historyFile, 'utf-8'));
    if (!Array.isArray(raw)) return [];
    return raw.filter((item: TranscriptVideoItem) => {
      if (!item?.videoUrl) return false;
      const local = resolveAssetLocalPath(item.videoUrl);
      return Boolean(local && fs.existsSync(local));
    });
  } catch {
    return [];
  }
}

function writeHistory(items: TranscriptVideoItem[]) {
  const { historyFile } = getStoragePaths();
  fs.writeFileSync(historyFile, JSON.stringify(items, null, 2), 'utf-8');
}

function escapeFfmpegPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function resolveCurrentVideoPath(
  target: TranscriptVideoItem,
  jobDir: string,
  safeId: string
): string {
  const fromUrl = target.videoUrl ? resolveAssetLocalPath(target.videoUrl) : null;
  if (fromUrl && fs.existsSync(fromUrl)) {
    return fromUrl;
  }
  return path.join(jobDir, `${safeId}.mp4`);
}

async function commitUpdatedVideoFile(
  tempOutPath: string,
  currentVideoPath: string,
  jobDir: string,
  safeId: string
): Promise<string> {
  const defaultDest = path.join(jobDir, `${safeId}.mp4`);
  const candidates = currentVideoPath === defaultDest ? [defaultDest] : [defaultDest, currentVideoPath];

  for (const dest of candidates) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        fs.renameSync(tempOutPath, dest);
        return `/uploads/transcript-studio/${safeId}/${path.basename(dest)}?v=${Date.now()}`;
      } catch (err: any) {
        if ((err?.code === 'EPERM' || err?.code === 'EBUSY') && attempt === 0) {
          await new Promise((r) => setTimeout(r, 150));
          continue;
        }
        if (err?.code === 'EPERM' || err?.code === 'EBUSY') {
          break;
        }
        throw err;
      }
    }
  }

  // Browser <video> preview holds an open read lock on Windows; serve the new versioned file cleanly instead.
  const finalName = path.basename(tempOutPath);
  try {
    for (const entry of fs.readdirSync(jobDir)) {
      if (
        entry.endsWith('.mp4') &&
        entry !== finalName &&
        entry !== 'pre_watermark_backup.mp4' &&
        entry !== `${safeId}.mp4`
      ) {
        try {
          fs.unlinkSync(path.join(jobDir, entry));
        } catch {}
      }
    }
  } catch {}
  return `/uploads/transcript-studio/${safeId}/${finalName}?v=${Date.now()}`;
}

function formatAssTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function wrapCaptionForAss(text: string, maxChars: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxChars) {
      current = next;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  return lines.join('\\N').replace(/[{}]/g, '');
}

function parseTimeToken(token: string): number | null {
  const parts = token.trim().split(':').map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function stripRomanizedLines(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
  const hasNonParenthesized = nonEmpty.some((l) => !/^\([^)]+\)$/.test(l));
  if (!hasNonParenthesized) return text.trim();

  const kept = lines.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    // Remove standalone parenthesized Latin/ASCII transliteration lines e.g. "(Ami jani...)"
    if (/^\([\x20-\x7E]+\)$/.test(trimmed)) {
      return false;
    }
    return true;
  });
  return kept.join('\n').trim();
}

export interface ParsedTranscriptInput {
  hasTimestamps: boolean;
  cleanedTranscript: string;
  blocks: {
    sceneNumber: number;
    captionText: string;
    contextText: string;
    durationSeconds: number;
  }[];
}

export function parseTimestampedTranscript(
  transcript: string,
  options: { respectTimestamps: boolean; stripRomanized: boolean }
): ParsedTranscriptInput {
  const normalized = transcript.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  const tsRegex = /^\s*\[?\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*(?:–|—|-|to)\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*\]?\s*(.*)$/i;

  const rawBlocks: { durationSeconds: number; bodyLines: string[] }[] = [];
  let currentBlock: { durationSeconds: number; bodyLines: string[] } | null = null;

  for (const line of rawLines) {
    const match = line.match(tsRegex);
    if (match) {
      const startSec = parseTimeToken(match[1]);
      const endSec = parseTimeToken(match[2]);
      if (startSec !== null && endSec !== null && endSec > startSec) {
        if (currentBlock) rawBlocks.push(currentBlock);
        const inlineText = (match[3] || '').trim();
        currentBlock = {
          durationSeconds: Number(Math.max(1.5, endSec - startSec).toFixed(2)),
          bodyLines: inlineText ? [inlineText] : [],
        };
        continue;
      }
    }
    if (currentBlock && line.trim()) {
      currentBlock.bodyLines.push(line.trim());
    }
  }
  if (currentBlock) rawBlocks.push(currentBlock);

  if (rawBlocks.length > 0 && options.respectTimestamps) {
    const blocks = rawBlocks
      .map((blk, idx) => {
        const rawText = blk.bodyLines.join('\n').trim();
        const captionText = (options.stripRomanized ? stripRomanizedLines(rawText) : rawText)
          .replace(/\n+/g, ' ')
          .trim();
        return {
          sceneNumber: idx + 1,
          captionText,
          contextText: rawText,
          durationSeconds: blk.durationSeconds,
        };
      })
      .filter((b) => b.captionText.length > 0);

    if (blocks.length > 0) {
      return {
        hasTimestamps: true,
        cleanedTranscript: blocks.map((b) => b.captionText).join('\n'),
        blocks,
      };
    }
  }

  // Strip timestamp header lines when respectTimestamps is off or as cleanup
  const withoutTimestamps = rawLines
    .map((line) => {
      const match = line.match(tsRegex);
      if (match) {
        const startSec = parseTimeToken(match[1]);
        const endSec = parseTimeToken(match[2]);
        if (startSec !== null && endSec !== null && endSec > startSec) {
          return (match[3] || '').trim();
        }
      }
      return line;
    })
    .join('\n');

  const cleanedTranscript = options.stripRomanized
    ? stripRomanizedLines(withoutTimestamps)
    : withoutTimestamps.trim();

  return {
    hasTimestamps: false,
    cleanedTranscript,
    blocks: [],
  };
}

function splitLongCaptionSegments(
  captionText: string,
  startTime: number,
  endTime: number,
  maxChars: number
): { captionText: string; startTime: number; endTime: number }[] {
  const clean = captionText.trim();
  const totalDur = endTime - startTime;
  if (clean.length <= maxChars * 2.5 || totalDur < 5.0) {
    return [{ captionText: clean, startTime, endTime }];
  }

  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < 6) {
    return [{ captionText: clean, startTime, endTime }];
  }

  // Prefer a comma/clause boundary near the middle
  const midChar = clean.length / 2;
  let bestSplitIdx = Math.floor(words.length / 2);
  let bestScore = Infinity;
  let runningChars = 0;

  for (let i = 0; i < words.length - 1; i++) {
    runningChars += words[i].length + 1;
    const dist = Math.abs(runningChars - midChar);
    const hasPunct = /[,;।!?]$/.test(words[i]);
    const score = hasPunct ? dist * 0.35 : dist;
    if (i >= 2 && i <= words.length - 3 && score < bestScore) {
      bestScore = score;
      bestSplitIdx = i + 1;
    }
  }

  const part1 = words.slice(0, bestSplitIdx).join(' ');
  const part2 = words.slice(bestSplitIdx).join(' ');
  const ratio = Math.min(0.68, Math.max(0.32, part1.length / (part1.length + part2.length)));
  const midTime = startTime + totalDur * ratio;

  return [
    { captionText: part1, startTime, endTime: midTime - 0.08 },
    { captionText: part2, startTime: midTime + 0.05, endTime },
  ];
}

function splitTranscriptFallback(
  transcript: string,
  styleSuffix: string,
  fixedDuration?: number
): TranscriptSceneItem[] {
  const rawLines = transcript
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const line of rawLines) {
    if (line.length <= 95) {
      chunks.push(line);
    } else {
      const sentences = line
        .split(/(?<=[।.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const s of sentences) {
        chunks.push(s);
      }
    }
  }

  // Merge overly tiny lines or cap at 36 scenes for fallback splitting
  const merged: string[] = [];
  for (const c of chunks) {
    if (merged.length >= 36) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${c}`.trim();
    } else if (c.length < 10 && merged.length > 0 && merged[merged.length - 1].length < 48) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${c}`.trim();
    } else {
      merged.push(c);
    }
  }

  const finalChunks = merged.length > 0 ? merged : [transcript.trim().slice(0, 120)];
  return finalChunks.map((captionText, idx) => {
    const words = captionText.split(/\s+/).length;
    const dur =
      fixedDuration && fixedDuration > 0
        ? fixedDuration
        : Math.min(6.5, Math.max(3.5, Number((2.2 + words * 0.32).toFixed(1))));

    return {
      sceneNumber: idx + 1,
      captionText,
      visualPrompt: `Atmospheric emotional illustration scene ${idx + 1} depicting calm solitude, evening sky, warm golden light and twilight blue shadows, ${styleSuffix}`,
      durationSeconds: dur,
    };
  });
}

async function planTranscriptScenes(
  transcript: string,
  styleKey: string,
  options: {
    fixedDuration?: number;
    respectTimestamps: boolean;
    stripRomanized: boolean;
  }
): Promise<{ title: string; scenes: TranscriptSceneItem[] }> {
  const styleCfg = STYLE_PROMPTS[styleKey] || STYLE_PROMPTS.lofi_anime;
  const parsedInput = parseTimestampedTranscript(transcript, {
    respectTimestamps: options.respectTimestamps,
    stripRomanized: options.stripRomanized,
  });

  // 1. Timestamp-driven mode: keep exact parsed block captions and durations
  if (parsedInput.hasTimestamps && parsedInput.blocks.length > 0) {
    const blocks = parsedInput.blocks.slice(0, MAX_STUDIO_SCENES);
    let title = blocks[0].captionText.slice(0, 42);
    const visualMap = new Map<number, string>();

    try {
      const llm = await getLLMProvider('SCRIPT');
      if (llm.generateText) {
        // Batch LLM prompt generation in chunks of 20 scenes so long stories never truncate
        const batchSize = 20;
        for (let start = 0; start < blocks.length; start += batchSize) {
          const chunk = blocks.slice(start, start + batchSize);
          const blockListText = chunk
            .map((b) => `Scene ${b.sceneNumber} (${b.durationSeconds}s): ${b.contextText}`)
            .join('\n\n');
          const prompt = `You are a visual director creating one English illustration prompt for each numbered transcript scene below.

SCENES:
${blockListText}

TARGET VISUAL STYLE:
${styleCfg.label} (${styleCfg.suffix})

RULES:
- Return exactly ${chunk.length} visual prompts matching Scene ${chunk[0].sceneNumber}..${chunk[chunk.length - 1].sceneNumber}.
- Each "visualPrompt" MUST BE IN ENGLISH, describing concrete emotional scenery, lighting, and characters fitting that scene, ending with: "${styleCfg.suffix}".
${start === 0 ? '- Suggest a short "title" (3-6 words) in the caption language.' : '- Omit "title" or repeat the same title.'}

Return ONLY valid JSON:
{
  "title": string,
  "scenes": [
    { "sceneNumber": number, "visualPrompt": string }
  ]
}`;
          const raw = await llm.generateText(prompt);
          const parsed = safeParseJson<any>(raw);
          if (start === 0 && parsed?.title) {
            title = String(parsed.title).trim() || title;
          }
          const rawScenes = Array.isArray(parsed) ? parsed : parsed?.scenes;
          if (Array.isArray(rawScenes)) {
            rawScenes.forEach((s: any, idx: number) => {
              const fallbackNum = chunk[idx]?.sceneNumber ?? start + idx + 1;
              const num = typeof s?.sceneNumber === 'number' ? s.sceneNumber : fallbackNum;
              const vp = String(s?.visualPrompt || '').trim();
              if (vp) visualMap.set(num, vp);
            });
          }
        }
      }
    } catch (err: any) {
      logger.warn(`[TranscriptStudio] Timestamp visual prompt LLM fallback: ${err.message}`);
    }

    return {
      title,
      scenes: blocks.map((b) => ({
        sceneNumber: b.sceneNumber,
        captionText: b.captionText,
        visualPrompt:
          visualMap.get(b.sceneNumber) ||
          `Atmospheric emotional illustration scene ${b.sceneNumber}, warm golden light and twilight shadows, ${styleCfg.suffix}`,
        durationSeconds: b.durationSeconds,
      })),
    };
  }

  // 2. Standard free-text mode (cleaned of timestamps / Romanized transliteration if toggled)
  const cleanText = parsedInput.cleanedTranscript || transcript.trim();
  const fixedDuration = options.fixedDuration;

  try {
    const llm = await getLLMProvider('SCRIPT');
    if (llm.generateText) {
      const prompt = `You are a visual director turning a pasted transcript (which may be in Bengali, Hindi, English, or any language) into a scene-by-scene illustrated caption video.

PASTED TRANSCRIPT:
"""
${cleanText}
"""

TARGET VISUAL STYLE:
${styleCfg.label} (${styleCfg.suffix})

STRICT RULES:
1. Keep 100% of the pasted transcript's meaning and EXACT original words/language in "captionText" — NEVER translate, rewrite, or paraphrase the user's words! Split naturally into poetic/readable 1-to-2 line caption beats (roughly 5 to 16 words per beat, between 2 and ${MAX_STUDIO_SCENES} scenes total; if the user wrote separate short lines, follow their line breaks cleanly).
2. For each scene, write a vivid "visualPrompt" ALWAYS IN ENGLISH describing a specific concrete visual setting, lighting, character pose or scenery that emotionally matches that exact line (e.g. a lone figure on a rooftop under starry twilight, rain reflecting orange streetlights, two silhouettes sitting by a warm lamp, etc.), ending with the style aesthetic: "${styleCfg.suffix}".
3. Suggest a concise short "title" (3-6 words) in the transcript's language.
4. Set "durationSeconds" between 3.5 and 6.0 based on reading pace.

Return ONLY valid JSON:
{
  "title": string,
  "scenes": [
    {
      "sceneNumber": number,
      "captionText": string,
      "visualPrompt": string,
      "durationSeconds": number
    }
  ]
}`;

      const raw = await llm.generateText(prompt);
      const parsed = safeParseJson<any>(raw);
      const rawScenes = Array.isArray(parsed) ? parsed : parsed?.scenes;

      if (Array.isArray(rawScenes) && rawScenes.length > 0) {
        const scenes: TranscriptSceneItem[] = rawScenes
          .slice(0, MAX_STUDIO_SCENES)
          .map((s: any, idx: number) => {
            const caption = String(s?.captionText || '').trim();
            const dur =
              fixedDuration && fixedDuration > 0
                ? fixedDuration
                : Math.min(7, Math.max(3, Number(s?.durationSeconds) || 4.5));
            const visualPrompt =
              String(s?.visualPrompt || '').trim() ||
              `Atmospheric illustration scene ${idx + 1}, ${styleCfg.suffix}`;
            return {
              sceneNumber: idx + 1,
              captionText: caption || `Scene ${idx + 1}`,
              visualPrompt,
              durationSeconds: dur,
            };
          })
          .filter((s) => s.captionText.length > 0);

        if (scenes.length > 0) {
          return {
            title: String(parsed?.title || '').trim() || scenes[0].captionText.slice(0, 42),
            scenes,
          };
        }
      }
    }
  } catch (err: any) {
    logger.warn(`[TranscriptStudio] LLM storyboard planning fallback triggered: ${err.message}`);
  }

  const fallbackScenes = splitTranscriptFallback(cleanText, styleCfg.suffix, fixedDuration);
  return {
    title: fallbackScenes[0]?.captionText.slice(0, 42) || 'Transcript Video',
    scenes: fallbackScenes,
  };
}

function resizeAndCropImage(
  inputPath: string,
  outputPath: string,
  width: number,
  height: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .videoFilters([
        `scale=${width}:${height}:force_original_aspect_ratio=increase`,
        `crop=${width}:${height}`,
        'setsar=1',
      ])
      .outputOptions(['-frames:v', '1'])
      .output(outputPath)
      .on('end', () => resolve())
      .on('error', (err, _stdout, stderr) => {
        logger.error('[TranscriptStudio] FFmpeg stderr:', stderr || err.message);
        reject(new Error(`${err.message}\n${stderr || ''}`));
      })
      .run();
  });
}

function convertImageToBlurVertical(
  inputPath: string,
  outputPath: string,
  width: number,
  height: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .complexFilter([
        '[0:v]split=2[bg][fg]',
        `[bg]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},boxblur=24:4,eq=brightness=-0.16:saturation=0.9[bgb]`,
        `[fg]scale=${width}:${height}:force_original_aspect_ratio=decrease[fgs]`,
        '[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1[vout]',
      ])
      .outputOptions(['-map', '[vout]', '-frames:v', '1'])
      .output(outputPath)
      .on('end', () => resolve())
      .on('error', (err, _stdout, stderr) => {
        logger.error('[TranscriptStudio] Blur vertical FFmpeg stderr:', stderr || err.message);
        reject(new Error(`${err.message}\n${stderr || ''}`));
      })
      .run();
  });
}

export function buildAssSubtitles(params: {
  scenes: { captionText: string; startTime: number; endTime: number }[];
  totalDuration: number;
  width: number;
  height: number;
  aspectRatio: '9:16' | '16:9' | '1:1';
  captionPosition: 'center' | 'bottom' | 'none';
  watermark: string;
}): string {
  const { scenes, totalDuration, width, height, aspectRatio, captionPosition, watermark } = params;
  const effectivePos: 'center' | 'bottom' = captionPosition === 'none' ? 'bottom' : captionPosition;
  const allText = scenes.map((s) => s.captionText).join(' ');
  const hasIndic = /[\u0980-\u09FF\u0900-\u097F]/.test(allText);

  // Nirmala UI renders Bengali/Devanagari conjuncts accurately on Windows; Segoe Print gives a warm poetic look for English
  const fontName = hasIndic ? 'Nirmala UI' : 'Segoe Print';
  const fontItalic = hasIndic ? 0 : -1;
  const fontSize = aspectRatio === '9:16' ? (hasIndic ? 54 : 58) : aspectRatio === '1:1' ? 46 : 48;
  const alignment = effectivePos === 'center' ? 5 : 2;
  const marginV = effectivePos === 'center' ? 20 : aspectRatio === '9:16' ? 210 : 75;
  const marginSide = aspectRatio === '9:16' ? 70 : 90;
  const maxChars = aspectRatio === '9:16' ? (hasIndic ? 24 : 26) : aspectRatio === '1:1' ? 30 : 44;

  const wmSize = aspectRatio === '9:16' ? 30 : 26;
  const wmMarginV =
    effectivePos === 'center' ? Math.round(height * 0.24) : Math.round(height * 0.045);

  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Caption,${fontName},${fontSize},&H00FFFFFF,&H000000FF,&H55000000,&H65000000,0,${fontItalic},0,0,100,100,0,0,1,2.5,2.5,${alignment},${marginSide},${marginSide},${marginV},1`,
    `Style: Watermark,Segoe Print,${wmSize},&H48FFFFFF,&H000000FF,&H60000000,&H00000000,0,-1,0,0,100,100,0.5,0,1,1.5,1.5,2,40,40,${wmMarginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  for (const scene of scenes) {
    const subSegments = splitLongCaptionSegments(
      scene.captionText,
      scene.startTime,
      scene.endTime,
      maxChars
    );
    for (const seg of subSegments) {
      const wrapped = wrapCaptionForAss(seg.captionText, maxChars);
      if (!wrapped) continue;
      lines.push(
        `Dialogue: 0,${formatAssTime(seg.startTime)},${formatAssTime(seg.endTime)},Caption,,0,0,0,,{\\fad(220,220)}${wrapped}`
      );
    }
  }

  const cleanWatermark = watermark.trim().replace(/[{}]/g, '').replace(/\r?\n/g, ' ');
  if (cleanWatermark) {
    lines.push(
      `Dialogue: 1,0:00:00.00,${formatAssTime(Math.max(0.5, totalDuration - 0.3))},Watermark,,0,0,0,,{\\fad(300,500)}${cleanWatermark}`
    );
  }

  return lines.join('\n');
}

function probeMediaInfo(
  filePath: string
): Promise<{ duration: number; hasAudio: boolean; width: number; height: number }> {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, meta) => {
      if (err) {
        resolve({ duration: 0, hasAudio: false, width: 0, height: 0 });
      } else {
        const streams = Array.isArray(meta?.streams) ? meta.streams : [];
        const hasAudio = streams.some((s: any) => s.codec_type === 'audio');
        const vStream = streams.find((s: any) => s.codec_type === 'video');
        resolve({
          duration: Number(meta?.format?.duration || 0),
          hasAudio,
          width: Number(vStream?.width || 0),
          height: Number(vStream?.height || 0),
        });
      }
    });
  });
}

function probeMediaDuration(filePath: string): Promise<number> {
  return probeMediaInfo(filePath).then((info) => info.duration);
}

async function synthesizeAlignedVoiceover(params: {
  scenes: TranscriptSceneItem[];
  voiceStyle?: string;
  jobDir: string;
}): Promise<{ unifiedVoicePath: string; durations: number[] }> {
  const { scenes, voiceStyle, jobDir } = params;
  const allText = scenes.map((s) => s.captionText).join(' ');
  const isBengali = /[\u0980-\u09FF]/.test(allText);
  const isHindi = /[\u0900-\u097F]/.test(allText);
  const detectedLang = isBengali ? 'Bengali' : isHindi ? 'Hindi' : 'English';
  const defaultVoice = isBengali
    ? 'bn-IN-BashkarNeural'
    : isHindi
      ? 'hi-IN-MadhurNeural'
      : 'en-US-ChristopherNeural';

  const wavSegments: string[] = [];
  const durations: number[] = [];

  for (let i = 0; i < scenes.length; i++) {
    const mp3Path = path.join(jobDir, `voice_${i + 1}.mp3`);
    const wavPath = path.join(jobDir, `voice_${i + 1}.wav`);

    const effectiveVoice = voiceStyle || defaultVoice;
    let ttsRes;
    if (effectiveVoice.startsWith('gemini:')) {
      try {
        ttsRes = await geminiTtsProvider.generateSpeech({
          text: scenes[i].captionText,
          voiceStyle: effectiveVoice,
          language: detectedLang,
          outputPath: mp3Path,
        });
      } catch (gemErr: any) {
        logger.warn(
          `[TranscriptStudio] Gemini TTS failed (${gemErr?.message}), falling back to EdgeTTS...`
        );
        ttsRes = await edgeTtsProvider.generateSpeech({
          text: scenes[i].captionText,
          voiceStyle: defaultVoice,
          language: detectedLang,
          outputPath: mp3Path,
        });
      }
    } else {
      ttsRes = await edgeTtsProvider.generateSpeech({
        text: scenes[i].captionText,
        voiceStyle: effectiveVoice,
        language: detectedLang,
        outputPath: mp3Path,
      });
    }

    const probedDur = await probeMediaDuration(ttsRes.localPath);
    const actualDur = Math.max(2.0, Number(((probedDur || ttsRes.durationSeconds) + 0.35).toFixed(2)));
    durations.push(actualDur);

    await new Promise<void>((resolve, reject) => {
      ffmpeg(ttsRes.localPath)
        .audioFilters(['apad'])
        .outputOptions(['-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', '-t', `${actualDur}`])
        .output(wavPath)
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .run();
    });

    wavSegments.push(wavPath);
  }

  const concatListPath = path.join(jobDir, 'voice_concat.txt');
  fs.writeFileSync(
    concatListPath,
    wavSegments.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'),
    'utf-8'
  );

  const unifiedVoicePath = path.join(jobDir, 'voice_unified.wav');
  await new Promise<void>((resolve, reject) => {
    ffmpeg()
      .input(concatListPath)
      .inputOptions(['-f', 'concat', '-safe', '0'])
      .outputOptions(['-c:a', 'pcm_s16le'])
      .output(unifiedVoicePath)
      .on('end', () => resolve())
      .on('error', (err) => reject(err))
      .run();
  });

  return { unifiedVoicePath, durations };
}

function resolveOutroAsset(filename: string): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'assets/outro', filename),
    path.resolve(process.cwd(), 'backend/assets/outro', filename),
    path.resolve(config.storage.uploadDir, '../assets/outro', filename),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export async function appendOutroVoiceToWav(params: {
  jobDir: string;
  mainWavPath: string;
  outroVoicePath: string;
  outroDuration: number;
}): Promise<string> {
  const { jobDir, mainWavPath, outroVoicePath, outroDuration } = params;
  const outroWav = path.join(jobDir, 'outro_audio.wav');
  const finalWav = path.join(jobDir, 'final_with_outro.wav');

  // Render Bengali outro audio (exact outroDuration, 0.2s lead-in pause)
  const outroFadeOut = Math.max(0, outroDuration - 0.35).toFixed(3);
  await new Promise<void>((resolve, reject) => {
    ffmpeg(outroVoicePath)
      .audioFilters(['adelay=200|200', 'apad', `afade=t=out:st=${outroFadeOut}:d=0.35`])
      .outputOptions(['-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', '-t', `${outroDuration.toFixed(3)}`])
      .output(outroWav)
      .on('end', () => resolve())
      .on('error', (err) => reject(err))
      .run();
  });

  // Concatenate main + outro audio cleanly
  const listPath = path.join(jobDir, 'final_audio_concat.txt');
  fs.writeFileSync(
    listPath,
    `file '${mainWavPath.replace(/\\/g, '/')}'\nfile '${outroWav.replace(/\\/g, '/')}'`,
    'utf-8'
  );
  await new Promise<void>((resolve, reject) => {
    ffmpeg()
      .input(listPath)
      .inputOptions(['-f', 'concat', '-safe', '0'])
      .outputOptions(['-c:a', 'pcm_s16le'])
      .output(finalWav)
      .on('end', () => resolve())
      .on('error', (err) => reject(err))
      .run();
  });

  return finalWav;
}

export async function buildCombinedMainAndOutroAudio(params: {
  jobDir: string;
  mainDuration: number;
  outroDuration: number;
  outroVoicePath: string;
  voiceAudioPath?: string | null;
  bgmPath?: string | null;
  bgmVolume: number;
}): Promise<string> {
  const { jobDir, mainDuration, outroDuration, outroVoicePath, voiceAudioPath, bgmPath, bgmVolume } =
    params;
  const mainWav = path.join(jobDir, 'main_audio.wav');

  const safeVol = Math.max(0, Math.min(1, bgmVolume));
  const mainFadeOut = Math.max(0, mainDuration - 0.55).toFixed(3);
  const hasVoice = Boolean(voiceAudioPath && fs.existsSync(voiceAudioPath));
  const hasCustomBgm = Boolean(bgmPath && fs.existsSync(bgmPath));

  // 1. Render main audio track (exact mainDuration)
  await new Promise<void>((resolve, reject) => {
    let cmd = ffmpeg();
    if (hasVoice) {
      cmd = cmd.input(voiceAudioPath!);
      if (hasCustomBgm) {
        cmd = cmd.input(bgmPath!).inputOptions(['-stream_loop', '-1']);
      } else {
        cmd = cmd
          .input(
            `aevalsrc=0.04*sin(2*PI*174.61*t)+0.03*sin(2*PI*220*t)+0.025*sin(2*PI*261.63*t)+0.02*sin(2*PI*329.63*t):d=${mainDuration}`
          )
          .inputFormat('lavfi');
      }
      const lowpass = hasCustomBgm ? '' : ',lowpass=f=480';
      cmd = cmd.complexFilter([
        '[0:a]volume=1.0,apad,asplit=2[vo_main][vo_sc]',
        `[1:a]volume=${(safeVol * 1.35).toFixed(3)}${lowpass},afade=t=in:st=0:d=0.4,afade=t=out:st=${mainFadeOut}:d=0.55[bgm_raw]`,
        '[bgm_raw][vo_sc]sidechaincompress=threshold=0.03:ratio=4:attack=80:release=450[bgm_ducked]',
        '[vo_main][bgm_ducked]amix=inputs=2:duration=first:dropout_transition=2[aout]',
      ]);
      cmd = cmd.outputOptions(['-map', '[aout]']);
    } else if (hasCustomBgm) {
      cmd = cmd.input(bgmPath!).inputOptions(['-stream_loop', '-1']);
      cmd = cmd.audioFilters([
        `volume=${safeVol}`,
        'afade=t=in:st=0:d=0.4',
        `afade=t=out:st=${mainFadeOut}:d=0.55`,
      ]);
    } else {
      cmd = cmd
        .input(
          `aevalsrc=0.04*sin(2*PI*174.61*t)+0.03*sin(2*PI*220*t)+0.025*sin(2*PI*261.63*t)+0.02*sin(2*PI*329.63*t):d=${mainDuration}`
        )
        .inputFormat('lavfi');
      cmd = cmd.audioFilters([
        `volume=${safeVol}`,
        'lowpass=f=480',
        'afade=t=in:st=0:d=0.4',
        `afade=t=out:st=${mainFadeOut}:d=0.55`,
      ]);
    }

    cmd
      .outputOptions(['-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', '-t', `${mainDuration.toFixed(3)}`])
      .output(mainWav)
      .on('end', () => resolve())
      .on('error', (err) => reject(err))
      .run();
  });

  // 2. Render & concatenate outro audio cleanly
  return appendOutroVoiceToWav({
    jobDir,
    mainWavPath: mainWav,
    outroVoicePath,
    outroDuration,
  });
}

export function stitchTranscriptVideo(params: {
  imagePaths: string[];
  durations: number[];
  sceneTexts?: string[];
  documentaryMode?: boolean;
  docCalloutOverlays?: DocumentaryCalloutSpec[];
  assPath?: string;
  captionOverlays?: CaptionOverlaySpec[];
  watermarkPngPath?: string;
  watermarkEndTime?: number;
  outputPath: string;
  width: number;
  height: number;
  transition: 'fade' | 'cut';
  prebuiltAudioPath?: string | null;
  voiceAudioPath?: string | null;
  bgmPath?: string | null;
  bgmVolume: number;
  onProgress?: (pct: number) => void;
}): Promise<number> {
  const {
    imagePaths,
    durations,
    sceneTexts = [],
    documentaryMode = false,
    docCalloutOverlays = [],
    assPath,
    captionOverlays = [],
    watermarkPngPath,
    watermarkEndTime,
    outputPath,
    width,
    height,
    transition,
    prebuiltAudioPath,
    voiceAudioPath,
    bgmPath,
    bgmVolume,
    onProgress,
  } = params;

  const fps = 30;
  const totalDur = durations.reduce((acc, d) => acc + d, 0);

  return new Promise((resolve, reject) => {
    let cmd = ffmpeg();
    let inputCounter = 0;

    const isOutroScene = (idx: number): boolean =>
      (typeof watermarkEndTime === 'number' &&
        watermarkEndTime > 0 &&
        idx === imagePaths.length - 1) ||
      path.basename(imagePaths[idx]).startsWith('outro_card');

    // 1. Scene background image inputs (outro uses static loop; scenes use single-frame input for smooth Ken Burns zoom)
    for (let i = 0; i < imagePaths.length; i++) {
      if (isOutroScene(i)) {
        cmd = cmd
          .input(imagePaths[i])
          .inputOptions(['-framerate', `${fps}`, '-loop', '1', '-t', `${durations[i]}`]);
      } else {
        cmd = cmd.input(imagePaths[i]);
      }
      inputCounter++;
    }

    // 2. Transparent caption PNG overlay inputs (crisp DirectWrite Unicode shaping)
    const overlayInputIndices: number[] = [];
    for (const cap of captionOverlays) {
      if (cap.pngPath && fs.existsSync(cap.pngPath)) {
        cmd = cmd.input(cap.pngPath);
        overlayInputIndices.push(inputCounter++);
      } else {
        overlayInputIndices.push(-1);
      }
    }

    // 2b. Optional Documentary Callout Badge PNG overlays
    const docInputIndices: number[] = [];
    for (const doc of docCalloutOverlays) {
      if (doc.pngPath && fs.existsSync(doc.pngPath)) {
        cmd = cmd.input(doc.pngPath);
        docInputIndices.push(inputCounter++);
      } else {
        docInputIndices.push(-1);
      }
    }

    // 3. Optional watermark PNG overlay input
    let watermarkInputIdx = -1;
    if (watermarkPngPath && fs.existsSync(watermarkPngPath)) {
      cmd = cmd.input(watermarkPngPath);
      watermarkInputIdx = inputCounter++;
    }

    // 4. Audio inputs (either prebuilt combined main+outro WAV, or separate voice + bgm)
    let prebuiltInputIdx = -1;
    const hasPrebuiltAudio = Boolean(prebuiltAudioPath && fs.existsSync(prebuiltAudioPath));
    let voiceInputIdx = -1;
    let bgmInputIdx = -1;
    const hasVoice = !hasPrebuiltAudio && Boolean(voiceAudioPath && fs.existsSync(voiceAudioPath));
    const hasCustomBgm = !hasPrebuiltAudio && Boolean(bgmPath && fs.existsSync(bgmPath));

    if (hasPrebuiltAudio) {
      cmd = cmd.input(prebuiltAudioPath!);
      prebuiltInputIdx = inputCounter++;
    } else {
      if (hasVoice) {
        cmd = cmd.input(voiceAudioPath!);
        voiceInputIdx = inputCounter++;
      }

      bgmInputIdx = inputCounter++;
      if (hasCustomBgm) {
        cmd = cmd.input(bgmPath!).inputOptions(['-stream_loop', '-1']);
      } else {
        cmd = cmd
          .input(
            `aevalsrc=0.04*sin(2*PI*174.61*t)+0.03*sin(2*PI*220*t)+0.025*sin(2*PI*261.63*t)+0.02*sin(2*PI*329.63*t):d=${totalDur}`
          )
          .inputFormat('lavfi');
      }
    }

    const detectSceneEffects = (
      text: string,
      idx: number
    ): {
      motion: 'zoom_in' | 'zoom_out' | 'pan_lr' | 'pan_rl' | 'shake' | 'zoom_punch';
      particle: 'none' | 'rain' | 'sparkles' | 'fog' | 'dust';
    } => {
      const t = (text || '').toLowerCase();
      const hasShock = documentaryMode
        ? /(বিস্ফোরণ|explosion)/i.test(t)
        : /(অবাক|হঠাৎ|চমকে|চিৎকার|ভূত|মাকড়সা|সাপ|গর্ত|আগুন|অপবাদ|ডিভোর্স|shock|scream|sudden|jumpscare|monster|ghost|spider|snake|surprise|twist|!)/i.test(
            t
          );
      const hasFear =
        !documentaryMode &&
        /(ভয়|কাঁপ|অন্ধকার|ধোঁয়া|ঝগড়া|রাগ|কান্না|পিছলে|আতঙ্ক|fear|tremble|fire|smoke|anger|danger|horror|scary)/i.test(
          t
        );
      const hasRain =
        /(বৃষ্টি|জল|কাদা|ভিজ|অশ্রু|rain|storm|wet|tears|water|puddle)/i.test(t);
      const hasSparkle =
        /(জাদু|গুপ্তধন|সোনা|আলো|তারা|স্বপ্ন|খুশি|বন্ধু|magic|treasure|gold|sparkle|glow|star|happy|light)/i.test(
          t
        );
      const hasFog =
        /(কুয়াশা|অন্ধকার|রাত|সুড়ঙ্গ|ভূত|ভয়|fog|mist|dark|night|tunnel|eerie|shadow|ghost)/i.test(
          t
        );
      const hasDust =
        /(ধুলো|গ্রাম|বাতাস|বাক্স|পুরনো|dust|village|sunlight|warm|cozy|forest|tree)/i.test(
          t
        );

      let motion: 'zoom_in' | 'zoom_out' | 'pan_lr' | 'pan_rl' | 'shake' | 'zoom_punch';
      if (hasShock && idx % 2 === 1) {
        motion = 'zoom_punch';
      } else if (hasFear) {
        motion = 'shake';
      } else if (hasShock) {
        motion = 'zoom_punch';
      } else {
        const base = idx % 4;
        motion =
          base === 0
            ? 'zoom_in'
            : base === 1
              ? 'pan_lr'
              : base === 2
                ? 'zoom_out'
                : 'pan_rl';
      }

      const particle = hasRain
        ? 'rain'
        : hasSparkle
          ? 'sparkles'
          : hasFog
            ? 'fog'
            : hasDust
              ? 'dust'
              : 'none';

      return { motion, particle };
    };

    const filters: string[] = [];
    for (let i = 0; i < imagePaths.length; i++) {
      const clipDur = Math.max(0.7, durations[i]);
      const frameCount = Math.max(1, Math.round(clipDur * fps));
      const upscaledW = width * 2;
      const upscaledH = height * 2;
      const outro = isOutroScene(i);
      const { motion, particle } = outro
        ? { motion: 'zoom_in' as const, particle: 'none' as const }
        : detectSceneEffects(sceneTexts[i] || '', i);

      let zoompanExpr: string;
      if (motion === 'zoom_punch') {
        zoompanExpr = `zoompan=z='if(lt(on,10),1+0.02*on,1.20-0.06*((on-10)/max(1,${frameCount}-10)))':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frameCount}:s=${width}x${height}:fps=${fps}`;
      } else if (motion === 'shake') {
        zoompanExpr = `zoompan=z='1.06':x='(iw-iw/zoom)/2+(iw*0.005)*sin(on*0.6)':y='(ih-ih/zoom)/2+(ih*0.004)*cos(on*0.8)':d=${frameCount}:s=${width}x${height}:fps=${fps}`;
      } else if (motion === 'zoom_in') {
        zoompanExpr = `zoompan=z='1+0.12*(on/${frameCount})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frameCount}:s=${width}x${height}:fps=${fps}`;
      } else if (motion === 'pan_lr') {
        zoompanExpr = `zoompan=z='1.10':x='(iw-iw/zoom)*(on/${frameCount})':y='ih/2-(ih/zoom/2)':d=${frameCount}:s=${width}x${height}:fps=${fps}`;
      } else if (motion === 'zoom_out') {
        zoompanExpr = `zoompan=z='1.12-0.12*(on/${frameCount})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frameCount}:s=${width}x${height}:fps=${fps}`;
      } else {
        zoompanExpr = `zoompan=z='1.10':x='(iw-iw/zoom)*(1-on/${frameCount})':y='ih/2-(ih/zoom/2)':d=${frameCount}:s=${width}x${height}:fps=${fps}`;
      }

      const clipFadeFilters: string[] = outro
        ? [`scale=${width}:${height}`, `fps=${fps}`, 'format=yuv420p', 'setsar=1']
        : [
            `scale=${upscaledW}:${upscaledH}:force_original_aspect_ratio=increase`,
            `crop=${upscaledW}:${upscaledH}`,
            zoompanExpr,
            ...(documentaryMode && particle !== 'fog'
              ? ['eq=contrast=1.08:saturation=0.88:brightness=-0.02', 'vignette=angle=PI/4']
              : []),
            ...(particle === 'fog' ? ['vignette=angle=PI/4', 'eq=contrast=1.05:brightness=-0.03'] : []),
            'noise=alls=4:allf=t+u',
            'format=yuv420p',
            'setsar=1',
          ];
      const effectiveDur = outro ? clipDur : frameCount / fps;
      if (transition === 'fade') {
        if (i > 0) {
          clipFadeFilters.push('fade=t=in:st=0:d=0.30');
        }
        const outDur = i === imagePaths.length - 1 ? 0.6 : 0.3;
        const outStart = Math.max(0, effectiveDur - outDur).toFixed(3);
        clipFadeFilters.push(`fade=t=out:st=${outStart}:d=${outDur}`);
      } else if (i === imagePaths.length - 1) {
        const outStart = Math.max(0, effectiveDur - 0.5).toFixed(3);
        clipFadeFilters.push(`fade=t=out:st=${outStart}:d=0.5`);
      }

      if (!outro && (particle === 'rain' || particle === 'sparkles' || particle === 'dust')) {
        const baseLabel = `vb${i}`;
        const pLabel = `vp${i}`;
        filters.push(`[${i}:v]${clipFadeFilters.join(',')}[${baseLabel}]`);
        if (particle === 'rain') {
          filters.push(
            `color=c=black:s=320x180:r=${fps}:d=${effectiveDur.toFixed(3)},noise=alls=90:allf=t,lutyuv=y='if(gt(val,236),210,0)':u=128:v=128,scale=320:900:flags=bilinear,crop=320:180:0:0,scale=${width}:${height}:flags=bilinear,format=yuv420p,setsar=1[${pLabel}]`,
            `[${baseLabel}][${pLabel}]blend=all_mode=screen:all_opacity=0.35:shortest=1[v${i}]`
          );
        } else if (particle === 'sparkles') {
          filters.push(
            `color=c=black:s=240x135:r=15:d=${effectiveDur.toFixed(3)},noise=alls=85:allf=t,lutyuv=y='if(gt(val,242),255,0)':u=115:v=145,scale=${width}:${height}:flags=bilinear,fps=${fps},format=yuv420p,setsar=1[${pLabel}]`,
            `[${baseLabel}][${pLabel}]blend=all_mode=screen:all_opacity=0.38:shortest=1[v${i}]`
          );
        } else {
          filters.push(
            `color=c=black:s=200x112:r=12:d=${effectiveDur.toFixed(3)},noise=alls=75:allf=t,lutyuv=y='if(gt(val,244),190,0)':u=124:v=134,scale=${width}:${height}:flags=bilinear,fps=${fps},format=yuv420p,setsar=1[${pLabel}]`,
            `[${baseLabel}][${pLabel}]blend=all_mode=screen:all_opacity=0.25:shortest=1[v${i}]`
          );
        }
      } else {
        filters.push(`[${i}:v]${clipFadeFilters.join(',')}[v${i}]`);
      }
    }

    let videoStageLabel = 'v0';
    if (imagePaths.length > 1) {
      const inputs = imagePaths.map((_, i) => `[v${i}]`).join('');
      filters.push(`${inputs}concat=n=${imagePaths.length}:v=1:a=0,noise=alls=4:allf=t+u[vchain]`);
      videoStageLabel = 'vchain';
    } else {
      filters.push('[v0]noise=alls=4:allf=t+u[vgrain]');
      videoStageLabel = 'vgrain';
    }

    // Apply DirectWrite PNG caption overlays (if enabled) and/or independent watermark overlay
    if (captionOverlays.length > 0 && overlayInputIndices.some((idx) => idx >= 0)) {
      for (let i = 0; i < captionOverlays.length; i++) {
        const idx = overlayInputIndices[i];
        if (idx < 0) continue;
        const nextLabel = `vc${i}`;
        const st = captionOverlays[i].startTime.toFixed(3);
        const en = captionOverlays[i].endTime.toFixed(3);
        filters.push(
          `[${videoStageLabel}][${idx}:v]overlay=0:0:eof_action=repeat:enable='between(t,${st},${en})'[${nextLabel}]`
        );
        videoStageLabel = nextLabel;
      }
    }

    if (docCalloutOverlays.length > 0 && docInputIndices.some((idx) => idx >= 0)) {
      for (let i = 0; i < docCalloutOverlays.length; i++) {
        const idx = docInputIndices[i];
        if (idx < 0) continue;
        const nextLabel = `vd${i}`;
        const st = docCalloutOverlays[i].startTime.toFixed(3);
        const en = docCalloutOverlays[i].endTime.toFixed(3);
        filters.push(
          `[${videoStageLabel}][${idx}:v]overlay=0:0:eof_action=repeat:enable='between(t,${st},${en})'[${nextLabel}]`
        );
        videoStageLabel = nextLabel;
      }
    }

    if (watermarkInputIdx >= 0) {
      const wmEnable =
        typeof watermarkEndTime === 'number' && watermarkEndTime > 0
          ? `:enable='between(t,0,${watermarkEndTime.toFixed(3)})'`
          : '';
      filters.push(
        `[${videoStageLabel}][${watermarkInputIdx}:v]overlay=0:0:eof_action=repeat${wmEnable}[vwm]`
      );
      videoStageLabel = 'vwm';
    }

    if (captionOverlays.length === 0 && watermarkInputIdx < 0 && assPath && fs.existsSync(assPath)) {
      const escapedAss = escapeFfmpegPath(assPath);
      filters.push(`[${videoStageLabel}]ass='${escapedAss}',setsar=1[vout]`);
    } else {
      filters.push(`[${videoStageLabel}]setsar=1[vout]`);
    }

    if (hasPrebuiltAudio && prebuiltInputIdx >= 0) {
      filters.push(`[${prebuiltInputIdx}:a]anull[aout]`);
    } else {
      const safeVol = Math.max(0, Math.min(1, bgmVolume));
      const audioFadeOutStart = Math.max(0, totalDur - 1.0).toFixed(3);
      const lowpass = hasCustomBgm ? '' : ',lowpass=f=480';
      if (hasVoice && voiceInputIdx >= 0) {
        filters.push(
          `[${bgmInputIdx}:a]volume=${safeVol}${lowpass},afade=t=in:st=0:d=0.5,afade=t=out:st=${audioFadeOutStart}:d=1.0[bgm]`,
          `[${voiceInputIdx}:a]volume=1.0[voice]`,
          '[voice][bgm]amix=inputs=2:duration=first:dropout_transition=2[aout]'
        );
      } else {
        filters.push(
          `[${bgmInputIdx}:a]volume=${safeVol}${lowpass},afade=t=in:st=0:d=0.5,afade=t=out:st=${audioFadeOutStart}:d=1.0[aout]`
        );
      }
    }

    const filterScriptPath = path.join(path.dirname(outputPath), 'filter_complex.txt');
    fs.writeFileSync(filterScriptPath, filters.join(';\n'), 'utf-8');

    cmd
      .outputOptions([
        '-filter_complex_script',
        filterScriptPath,
        '-map',
        '[vout]',
        '-map',
        '[aout]',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-t',
        `${totalDur.toFixed(3)}`,
        '-map_metadata',
        '-1',
        '-movflags',
        '+faststart',
      ])
      .output(outputPath)
      .on('progress', (p) => {
        if (onProgress && typeof p.percent === 'number') {
          onProgress(Math.min(99, Math.max(0, Math.round(p.percent))));
        }
      })
      .on('end', () => resolve(Number(totalDur.toFixed(2))))
      .on('error', (err, _stdout, stderr) => {
        logger.error('[TranscriptStudio] FFmpeg stderr:', stderr || err.message);
        reject(new Error(`${err.message}\n${stderr || ''}`));
      })
      .run();
  });
}

async function generateStudioSceneImage(params: {
  prompt: string;
  aspectRatio: string;
  outputPath: string;
}) {
  try {
    const cfCreds = await cloudflareImageProvider.getCredentials();
    if (cfCreds) {
      return await cloudflareImageProvider.generateImage({
        prompt: params.prompt,
        aspectRatio: params.aspectRatio,
        model: cfCreds.modelName || '@cf/black-forest-labs/flux-1-schnell',
        steps: 4,
        outputPath: params.outputPath,
      });
    }
  } catch (err: any) {
    logger.warn(`[TranscriptStudio] Cloudflare FLUX image generation fallback: ${err.message}`);
  }

  const fallbackProvider = getImageProvider('IMAGE');
  return await fallbackProvider.generateImage({
    prompt: params.prompt,
    aspectRatio: params.aspectRatio,
    model: '@cf/black-forest-labs/flux-1-schnell',
    steps: 4,
    outputPath: params.outputPath,
  });
}

async function processTranscriptJob(
  jobId: string,
  payload: {
    transcript: string;
    aspectRatio: '9:16' | '16:9' | '1:1';
    style: string;
    secondsPerScene?: number;
    respectTimestamps: boolean;
    stripRomanized: boolean;
    watermark: string;
    captionPosition: 'center' | 'bottom' | 'none';
    transition: 'fade' | 'cut';
    audioMode: 'bgm' | 'tts';
    voiceStyle?: string;
    fitToAudio: boolean;
    includeOutro: boolean;
    outroChannel: OutroChannel;
    bgmUrl?: string | null;
    bgmVolume: number;
    documentaryMode?: boolean;
  }
) {
  const job = jobs.get(jobId);
  if (!job) return;

  const { dir } = getStoragePaths();
  const jobDir = path.join(dir, jobId);
  if (!fs.existsSync(jobDir)) {
    fs.mkdirSync(jobDir, { recursive: true });
  }

  try {
    job.status = 'planning';
    job.progress = 8;
    job.message = 'Splitting transcript and designing scene visuals...';

    const { title, scenes } = await planTranscriptScenes(
      payload.transcript,
      payload.style,
      {
        fixedDuration: payload.secondsPerScene,
        respectTimestamps: payload.respectTimestamps,
        stripRomanized: payload.stripRomanized,
      }
    );

    job.scenes = scenes;
    job.totalScenes = scenes.length;
    job.status = 'generating_images';
    job.progress = 15;
    job.message = `Generating illustrations (0/${scenes.length})...`;

    const ratioCfg = ASPECT_CONFIGS[payload.aspectRatio] || ASPECT_CONFIGS['9:16'];
    const localSceneImages: string[] = [];

    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      const rawImgPath = path.join(jobDir, `scene_${i + 1}_raw.png`);
      const finalImgFilename = `scene_${i + 1}.png`;
      const finalImgPath = path.join(jobDir, finalImgFilename);

      job.message = `Generating image ${i + 1}/${scenes.length}...`;

      await generateStudioSceneImage({
        prompt: scene.visualPrompt,
        aspectRatio: ratioCfg.genRatio,
        outputPath: rawImgPath,
      });

      await resizeAndCropImage(rawImgPath, finalImgPath, ratioCfg.renderW, ratioCfg.renderH);
      try {
        fs.unlinkSync(rawImgPath);
      } catch {}

      scene.imageUrl = `/uploads/transcript-studio/${jobId}/${finalImgFilename}`;
      localSceneImages.push(finalImgPath);
      job.completedScenes = i + 1;
      job.progress = 15 + Math.round(((i + 1) / scenes.length) * 55);
    }

    job.status = 'stitching';
    job.progress = 72;

    const resolvedBgmPath = payload.bgmUrl ? resolveAssetLocalPath(payload.bgmUrl) : null;
    let durations = scenes.map((s) => Math.max(1.5, s.durationSeconds || 4.5));
    let voiceAudioPath: string | null = null;

    // Synchronize video duration with voiceover or uploaded audio
    if (payload.audioMode === 'tts') {
      job.message = 'Generating neural voiceover and syncing scene timings...';
      const voiceRes = await synthesizeAlignedVoiceover({
        scenes,
        voiceStyle: payload.voiceStyle,
        jobDir,
      });
      durations = voiceRes.durations;
      voiceAudioPath = voiceRes.unifiedVoicePath;
      scenes.forEach((s, idx) => {
        s.durationSeconds = durations[idx];
      });
    } else if (payload.fitToAudio && resolvedBgmPath && fs.existsSync(resolvedBgmPath)) {
      const uploadedAudioDur = await probeMediaDuration(resolvedBgmPath);
      const currentSum = durations.reduce((a, b) => a + b, 0);
      if (uploadedAudioDur > 2.0 && currentSum > 0) {
        const scale = uploadedAudioDur / currentSum;
        durations = durations.map((d) => Number(Math.max(1.5, d * scale).toFixed(2)));
        // Adjust final scene slightly so sum matches exact uploadedAudioDur
        const scaledSum = durations.reduce((a, b) => a + b, 0);
        const diff = Number((uploadedAudioDur - scaledSum).toFixed(2));
        durations[durations.length - 1] = Math.max(
          1.5,
          Number((durations[durations.length - 1] + diff).toFixed(2))
        );
        scenes.forEach((s, idx) => {
          s.durationSeconds = durations[idx];
        });
      }
    }

    job.progress = 78;
    job.message = 'Rendering crisp captions & stitching final MP4...';

    const totalDuration = durations.reduce((acc, d) => acc + d, 0);
    const maxChars = payload.aspectRatio === '9:16' ? 24 : payload.aspectRatio === '1:1' ? 30 : 44;

    // Align caption segments cleanly with scene durations (split long lines cleanly without dropping words)
    const timedOverlaySpecs: CaptionOverlaySpec[] = [];
    let cursor = 0;
    for (let i = 0; i < scenes.length; i++) {
      const sceneStart = cursor + 0.1;
      const sceneEnd = cursor + durations[i] - (i === scenes.length - 1 ? 0.25 : 0.1);
      const subSegments = splitLongCaptionSegments(
        scenes[i].captionText,
        sceneStart,
        Math.max(sceneStart + 0.8, sceneEnd),
        maxChars
      );
      subSegments.forEach((seg, subIdx) => {
        timedOverlaySpecs.push({
          id: `s${i + 1}_${subIdx + 1}`,
          text: seg.captionText,
          startTime: seg.startTime,
          endTime: seg.endTime,
        });
      });
      cursor += durations[i];
    }

    let captionOverlays: CaptionOverlaySpec[] = [];
    let watermarkPngPath: string | undefined;
    let assPath: string | undefined;

    const showSubtitles = payload.captionPosition !== 'none';
    if (process.platform === 'win32') {
      if (showSubtitles || payload.watermark.trim()) {
        const renderedOverlays = await renderCaptionPngOverlays({
          captions: showSubtitles ? timedOverlaySpecs : [],
          watermark: payload.watermark,
          width: ratioCfg.renderW,
          height: ratioCfg.renderH,
          captionPosition: payload.captionPosition,
          outputDir: path.join(jobDir, 'overlays'),
        });
        captionOverlays = renderedOverlays.captions;
        watermarkPngPath = renderedOverlays.watermarkPngPath;
      }
    } else if (showSubtitles || payload.watermark.trim()) {
      const assContent = buildAssSubtitles({
        scenes: showSubtitles
          ? scenes.map((s, idx) => ({
              captionText: s.captionText,
              startTime: timedOverlaySpecs.find((t) => t.id.startsWith(`s${idx + 1}_`))?.startTime || 0,
              endTime:
                [...timedOverlaySpecs].reverse().find((t) => t.id.startsWith(`s${idx + 1}_`))?.endTime ||
                totalDuration,
            }))
          : [],
        totalDuration,
        width: ratioCfg.renderW,
        height: ratioCfg.renderH,
        aspectRatio: payload.aspectRatio,
        captionPosition: payload.captionPosition,
        watermark: payload.watermark,
      });
      assPath = path.join(jobDir, 'captions.ass');
      fs.writeFileSync(assPath, `\uFEFF${assContent}`, 'utf-8');
    }

    const outputFilename = `${jobId}.mp4`;
    const outputPath = path.join(jobDir, outputFilename);

    let prebuiltAudioPath: string | null = null;
    let watermarkEndTime: number | undefined = undefined;
    const stitchImages = [...localSceneImages];
    const stitchDurations = [...durations];

    const activeOutroChannel: OutroChannel =
      payload.outroChannel && payload.outroChannel !== 'none'
        ? payload.outroChannel
        : payload.includeOutro
          ? 'fisfisbangla'
          : 'none';

    if (activeOutroChannel !== 'none') {
      const channelCfg = OUTRO_CHANNEL_CONFIGS[activeOutroChannel];
      const outroCover = resolveOutroAsset(channelCfg.coverFile);
      let outroVoice = resolveOutroAsset(channelCfg.voiceFile);

      if (!outroVoice) {
        try {
          const generatedOutroMp3 = path.join(jobDir, `${activeOutroChannel}_outro_voice.mp3`);
          await edgeTtsProvider.generateSpeech({
            text: channelCfg.fallbackText,
            voiceStyle: 'bn-IN-TanishaaNeural',
            language: 'Bengali',
            outputPath: generatedOutroMp3,
          });
          outroVoice = generatedOutroMp3;
        } catch (ttsErr: any) {
          logger.warn(`[TranscriptStudio] Could not synthesize fallback outro audio: ${ttsErr.message}`);
        }
      }

      if (outroCover && outroVoice && fs.existsSync(outroVoice)) {
        job.message = `Adding ${channelCfg.label} outro card & voiceover...`;
        const outroCardPath = path.join(jobDir, 'outro_card.png');
        await renderOutroCardPng({
          coverPath: outroCover,
          outputPath: outroCardPath,
          width: ratioCfg.renderW,
          height: ratioCfg.renderH,
          handleText: payload.watermark || channelCfg.defaultHandle,
          channel: activeOutroChannel,
        });

        const outroVoiceDur = await probeMediaDuration(outroVoice);
        const outroDur = Math.max(4.5, Number(((outroVoiceDur || 6.0) + 0.5).toFixed(2)));
        prebuiltAudioPath = await buildCombinedMainAndOutroAudio({
          jobDir,
          mainDuration: totalDuration,
          outroDuration: outroDur,
          outroVoicePath: outroVoice,
          voiceAudioPath,
          bgmPath: resolvedBgmPath,
          bgmVolume: payload.bgmVolume,
        });

        stitchImages.push(outroCardPath);
        stitchDurations.push(outroDur);
        watermarkEndTime = totalDuration;
      }
    }

    const isDocumentary = Boolean(payload.documentaryMode || payload.style === 'documentary');
    let docCalloutOverlays: DocumentaryCalloutSpec[] = [];
    if (isDocumentary && process.platform === 'win32') {
      const docSceneInputs = scenes.map((s, idx) => {
        const firstCap = timedOverlaySpecs.find((t) => t.id.startsWith(`s${idx + 1}_`));
        const lastCap = [...timedOverlaySpecs].reverse().find((t) => t.id.startsWith(`s${idx + 1}_`));
        return {
          captionText: s.captionText,
          startTime: firstCap?.startTime ?? 0,
          endTime: lastCap?.endTime ?? totalDuration,
        };
      });
      try {
        docCalloutOverlays = await renderDocumentaryCalloutOverlays({
          scenes: docSceneInputs,
          width: ratioCfg.renderW,
          height: ratioCfg.renderH,
          outputDir: path.join(jobDir, 'doc_overlays'),
        });
      } catch (docErr: any) {
        logger.warn('[TranscriptStudio] Documentary callout render skipped:', docErr?.message || docErr);
      }
    }

    const renderedDuration = await stitchTranscriptVideo({
      imagePaths: stitchImages,
      durations: stitchDurations,
      sceneTexts: scenes.map((s) => s.captionText),
      documentaryMode: isDocumentary,
      docCalloutOverlays,
      assPath,
      captionOverlays,
      watermarkPngPath,
      watermarkEndTime,
      outputPath,
      width: ratioCfg.renderW,
      height: ratioCfg.renderH,
      transition: payload.transition,
      prebuiltAudioPath,
      voiceAudioPath,
      bgmPath: resolvedBgmPath,
      bgmVolume: payload.bgmVolume,
      onProgress: (pct) => {
        job.progress = Math.min(99, 80 + Math.round((pct / 100) * 19));
      },
    });

    let thumbnailUrl = scenes[0]?.imageUrl;
    if (stitchImages[0] && fs.existsSync(stitchImages[0])) {
      try {
        const autoThumbPath = path.join(jobDir, 'thumbnail.png');
        await renderAutoThumbnailPng({
          imagePath: stitchImages[0],
          title,
          outputPath: autoThumbPath,
          width: ratioCfg.renderW,
          height: ratioCfg.renderH,
        });
        thumbnailUrl = `/uploads/transcript-studio/${jobId}/thumbnail.png`;
      } catch (thumbErr: any) {
        logger.warn('[TranscriptStudio] Auto thumbnail skipped:', thumbErr?.message || thumbErr);
      }
    }

    const item: TranscriptVideoItem = {
      id: jobId,
      title,
      transcript: payload.transcript,
      aspectRatio: payload.aspectRatio,
      width: ratioCfg.renderW,
      height: ratioCfg.renderH,
      style: payload.style,
      watermark: payload.watermark,
      captionPosition: payload.captionPosition,
      transition: payload.transition,
      audioMode: payload.audioMode,
      voiceStyle: payload.voiceStyle,
      fitToAudio: payload.fitToAudio,
      includeOutro: activeOutroChannel !== 'none',
      outroChannel: activeOutroChannel,
      bgmUrl: payload.bgmUrl || null,
      bgmVolume: payload.bgmVolume,
      totalDuration: renderedDuration,
      videoUrl: `/uploads/transcript-studio/${jobId}/${outputFilename}`,
      thumbnailUrl,
      scenes,
      createdAt: new Date().toISOString(),
    };

    const history = readHistory();
    history.unshift(item);
    writeHistory(history.slice(0, 50));

    job.status = 'completed';
    job.progress = 100;
    job.message = 'Video ready!';
    job.result = item;
  } catch (err: any) {
    logger.error(`[TranscriptStudio] Job ${jobId} failed:`, err);
    job.status = 'failed';
    job.error = err.message || 'Transcript video generation failed';
    job.message = job.error || 'Failed';
  }
}

function formatShortMmSs(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export interface ConvertVerticalOptions {
  fitMode: 'blur_fit' | 'crop_fill' | 'blur_landscape' | 'keep';
  startTime?: number;
  endTime?: number;
  outroChannel?: OutroChannel;
  captionPosition?: 'center' | 'bottom' | 'none';
  documentaryMode?: boolean;
}

async function processCustomVideoConvertOrTrim(params: {
  jobId: string;
  job: TranscriptJobState;
  sourceItem: TranscriptVideoItem;
  sourceVideoPath: string;
  jobDir: string;
  fitMode: 'blur_fit' | 'crop_fill' | 'blur_landscape' | 'keep';
  startTime?: number;
  endTime?: number;
  requestedOutroOverride?: OutroChannel;
}) {
  const {
    jobId,
    job,
    sourceItem,
    sourceVideoPath,
    jobDir,
    fitMode,
    startTime,
    endTime,
    requestedOutroOverride,
  } = params;

  const targetAspectRatio: '16:9' | '9:16' | '1:1' =
    fitMode === 'keep'
      ? sourceItem.aspectRatio
      : fitMode === 'blur_landscape'
        ? '16:9'
        : '9:16';
  const ratioCfg = ASPECT_CONFIGS[targetAspectRatio] || ASPECT_CONFIGS['9:16'];
  const W = ratioCfg.renderW;
  const H = ratioCfg.renderH;

  const { duration: sourceDur, hasAudio } = await probeMediaInfo(sourceVideoPath);
  if (!sourceDur || sourceDur <= 0.2) {
    throw new Error('Could not read uploaded video duration.');
  }

  const hasTrimInputs =
    (typeof startTime === 'number' && Number.isFinite(startTime)) ||
    (typeof endTime === 'number' && Number.isFinite(endTime));
  const trimStart =
    typeof startTime === 'number' && Number.isFinite(startTime)
      ? Math.max(0, Math.min(sourceDur - 1, startTime))
      : 0;
  const trimEnd =
    typeof endTime === 'number' && Number.isFinite(endTime)
      ? Math.min(sourceDur, Math.max(trimStart + 2, endTime))
      : sourceDur;
  const isTrimmed = hasTrimInputs && (trimStart > 0.25 || trimEnd < sourceDur - 0.25);
  const clipLen = Number((trimEnd - trimStart).toFixed(3));
  if (clipLen < 2.0) {
    throw new Error('Trim range must be at least 2 seconds long.');
  }

  const activeOutroChannel: OutroChannel =
    requestedOutroOverride !== undefined
      ? requestedOutroOverride
      : sourceItem.outroChannel && sourceItem.outroChannel !== 'none'
        ? sourceItem.outroChannel
        : sourceItem.includeOutro
          ? 'fisfisbangla'
          : 'none';

  job.status = 'stitching';
  job.progress = 20;
  job.totalScenes = 1;
  job.message = isTrimmed
    ? `Trimming & converting custom video (${formatShortMmSs(trimStart)}–${formatShortMmSs(trimEnd)}) → ${targetAspectRatio}...`
    : `Converting custom video → ${targetAspectRatio}...`;

  let watermarkPngPath: string | undefined;
  if (process.platform === 'win32' && sourceItem.watermark?.trim()) {
    const renderedWm = await renderCaptionPngOverlays({
      captions: [],
      watermark: sourceItem.watermark,
      width: W,
      height: H,
      captionPosition: 'bottom',
      outputDir: path.join(jobDir, 'overlays'),
    });
    watermarkPngPath = renderedWm.watermarkPngPath;
  }

  let outroCardPath: string | undefined;
  let outroWavPath: string | undefined;
  let outroDur = 0;

  if (activeOutroChannel !== 'none') {
    const channelCfg = OUTRO_CHANNEL_CONFIGS[activeOutroChannel];
    const outroCover = resolveOutroAsset(channelCfg.coverFile);
    let outroVoice = resolveOutroAsset(channelCfg.voiceFile);
    if (!outroVoice) {
      try {
        const genOutro = path.join(jobDir, `${activeOutroChannel}_outro_voice.mp3`);
        await edgeTtsProvider.generateSpeech({
          text: channelCfg.fallbackText,
          voiceStyle: 'bn-IN-TanishaaNeural',
          language: 'Bengali',
          outputPath: genOutro,
        });
        outroVoice = genOutro;
      } catch (ttsErr: any) {
        logger.warn(`[TranscriptStudio] Fallback outro TTS failed on custom video: ${ttsErr.message}`);
      }
    }
    if (outroCover && outroVoice && fs.existsSync(outroVoice)) {
      outroCardPath = path.join(jobDir, 'outro_card.png');
      await renderOutroCardPng({
        coverPath: outroCover,
        outputPath: outroCardPath,
        width: W,
        height: H,
        handleText: sourceItem.watermark || channelCfg.defaultHandle,
        channel: activeOutroChannel,
      });
      const outroVoiceDur = await probeMediaDuration(outroVoice);
      outroDur = Math.max(4.5, Number(((outroVoiceDur || 6.0) + 0.5).toFixed(2)));
      const outroFadeOut = Math.max(0, outroDur - 0.35).toFixed(3);
      outroWavPath = path.join(jobDir, 'outro_audio.wav');
      await new Promise<void>((resolve, reject) => {
        ffmpeg(outroVoice!)
          .audioFilters(['adelay=200|200', 'apad', `afade=t=out:st=${outroFadeOut}:d=0.35`])
          .outputOptions(['-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', '-t', `${outroDur.toFixed(3)}`])
          .output(outroWavPath!)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run();
      });
    }
  }

  const outputFilename = `${jobId}.mp4`;
  const outputPath = path.join(jobDir, outputFilename);

  const cmd = ffmpeg();
  let inputIdx = 0;

  // Input 0: source MP4 (seeked & trimmed if requested)
  if (isTrimmed) {
    cmd.input(sourceVideoPath).inputOptions(['-ss', `${trimStart.toFixed(3)}`, '-t', `${clipLen}`]);
  } else {
    cmd.input(sourceVideoPath);
  }
  const srcIdx = inputIdx++;

  let wmIdx = -1;
  if (watermarkPngPath && fs.existsSync(watermarkPngPath)) {
    cmd.input(watermarkPngPath);
    wmIdx = inputIdx++;
  }

  let outroImgIdx = -1;
  let outroAudIdx = -1;
  const hasOutro = Boolean(outroCardPath && outroWavPath && fs.existsSync(outroCardPath) && fs.existsSync(outroWavPath));
  if (hasOutro) {
    cmd.input(outroCardPath!).inputOptions(['-framerate', '30', '-loop', '1', '-t', `${outroDur}`]);
    outroImgIdx = inputIdx++;
    cmd.input(outroWavPath!);
    outroAudIdx = inputIdx++;
  }

  let silentIdx = -1;
  if (!hasAudio) {
    cmd.input(`aevalsrc=0:d=${clipLen}:s=44100:c=stereo`).inputFormat('lavfi');
    silentIdx = inputIdx++;
  }

  const filters: string[] = [];
  if (fitMode === 'blur_fit' || fitMode === 'blur_landscape') {
    filters.push(
      `[${srcIdx}:v]split=2[bg][fg]`,
      `[bg]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=24:4,eq=brightness=-0.16:saturation=0.9[bgb]`,
      `[fg]scale=${W}:${H}:force_original_aspect_ratio=decrease[fgs]`,
      `[bgb][fgs]overlay=(W-w)/2:(H-h)/2,fps=30,format=yuv420p,setsar=1[vframed]`
    );
  } else if (fitMode === 'crop_fill') {
    filters.push(
      `[${srcIdx}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=30,format=yuv420p,setsar=1[vframed]`
    );
  } else {
    filters.push(
      `[${srcIdx}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p,setsar=1[vframed]`
    );
  }

  let mainVideoLabel = 'vframed';
  if (wmIdx >= 0) {
    filters.push(`[${mainVideoLabel}][${wmIdx}:v]overlay=0:0:eof_action=repeat[vwm]`);
    mainVideoLabel = 'vwm';
  }

  if (hasAudio) {
    const fadeOutSt = Math.max(0, clipLen - 0.25).toFixed(3);
    const fadeFilter = isTrimmed ? `,afade=t=in:st=0:d=0.12,afade=t=out:st=${fadeOutSt}:d=0.25` : '';
    filters.push(
      `[${srcIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${fadeFilter}[amain]`
    );
  } else {
    filters.push(
      `[${silentIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[amain]`
    );
  }

  if (hasOutro) {
    filters.push(
      `[${outroImgIdx}:v]scale=${W}:${H},fps=30,format=yuv420p,setsar=1[voutro]`,
      `[${outroAudIdx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[aoutro]`,
      `[${mainVideoLabel}][voutro]concat=n=2:v=1:a=0[vout]`,
      `[amain][aoutro]concat=n=2:v=0:a=1[aout]`
    );
  } else {
    filters.push(`[${mainVideoLabel}]setsar=1[vout]`, `[amain]anull[aout]`);
  }

  const filterScriptPath = path.join(jobDir, 'filter_complex.txt');
  fs.writeFileSync(filterScriptPath, filters.join(';\n'), 'utf-8');

  await new Promise<void>((resolve, reject) => {
    cmd
      .outputOptions([
        '-filter_complex_script',
        filterScriptPath,
        '-map',
        '[vout]',
        '-map',
        '[aout]',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-map_metadata',
        '-1',
        '-movflags',
        '+faststart',
      ])
      .output(outputPath)
      .on('progress', (p) => {
        if (typeof p.percent === 'number') {
          job.progress = Math.min(95, 25 + Math.round((p.percent / 100) * 65));
        }
      })
      .on('end', () => resolve())
      .on('error', (err, _stdout, stderr) => {
        logger.error('[TranscriptStudio] Custom video convert/trim error:', stderr || err.message);
        reject(new Error(`Custom video conversion failed: ${err.message}`));
      })
      .run();
  });

  const thumbPath = path.join(jobDir, 'scene_1.png');
  const thumbSeek = Math.min(1.0, Math.max(0.1, clipLen / 2));
  await new Promise<void>((resolve) => {
    ffmpeg(outputPath)
      .screenshots({
        timestamps: [thumbSeek],
        filename: 'scene_1.png',
        folder: jobDir,
        size: `${W}x${H}`,
      })
      .on('end', () => resolve())
      .on('error', () => resolve());
  });

  const finalDur = await probeMediaDuration(outputPath);
  const baseTitle = sourceItem.title
    .replace(/\s*\((9:16|16:9)\)\s*$/i, '')
    .replace(/\s*\(Short [^)]+\)\s*$/i, '')
    .trim();
  const newTitle = isTrimmed
    ? `${baseTitle} (Short ${formatShortMmSs(trimStart)}–${formatShortMmSs(trimEnd)})`
    : targetAspectRatio === '9:16' && sourceItem.aspectRatio !== '9:16'
      ? `${baseTitle} (9:16)`
      : targetAspectRatio === '16:9' && sourceItem.aspectRatio !== '16:9'
        ? `${baseTitle} (16:9)`
        : `${baseTitle} (Copy)`;

  const thumbUrl = fs.existsSync(thumbPath) ? `/uploads/transcript-studio/${jobId}/scene_1.png` : sourceItem.thumbnailUrl;
  const newItem: TranscriptVideoItem = {
    ...sourceItem,
    id: jobId,
    title: newTitle,
    aspectRatio: targetAspectRatio,
    width: W,
    height: H,
    captionPosition: 'none',
    includeOutro: hasOutro,
    outroChannel: hasOutro ? activeOutroChannel : 'none',
    totalDuration: Number((finalDur || clipLen + outroDur).toFixed(2)),
    videoUrl: `/uploads/transcript-studio/${jobId}/${outputFilename}`,
    thumbnailUrl: thumbUrl,
    scenes: [
      {
        sceneNumber: 1,
        durationSeconds: Number(clipLen.toFixed(2)),
        visualPrompt: 'Custom uploaded video',
        captionText: '',
        imageUrl: thumbUrl,
      },
    ],
    isCustomVideo: true,
    hasOriginalAudioBackup: false,
    hasPreWatermarkBackup: false,
    createdAt: new Date().toISOString(),
  };

  const history = readHistory();
  history.unshift(newItem);
  writeHistory(history.slice(0, 50));

  job.completedScenes = 1;
  job.status = 'completed';
  job.progress = 100;
  job.message = isTrimmed ? `Trimmed ${targetAspectRatio} video ready!` : `${targetAspectRatio} version ready!`;
  job.result = newItem;
}

async function processConvertVerticalJob(
  jobId: string,
  sourceItem: TranscriptVideoItem,
  options: ConvertVerticalOptions
) {
  const {
    fitMode,
    startTime,
    endTime,
    outroChannel: requestedOutroOverride,
    captionPosition: requestedCaptionOverride,
  } = options;
  const job = jobs.get(jobId);
  if (!job) return;

  const { dir } = getStoragePaths();
  const sourceId = path.basename(sourceItem.id);
  const sourceDir = path.join(dir, sourceId);
  const sourceVideoPath = resolveCurrentVideoPath(sourceItem, sourceDir, sourceId);
  const jobDir = path.join(dir, jobId);

  if (!fs.existsSync(jobDir)) {
    fs.mkdirSync(jobDir, { recursive: true });
  }

  try {
    if (!fs.existsSync(sourceVideoPath)) {
      throw new Error('Source MP4 file not found on disk');
    }

    if (sourceItem.isCustomVideo) {
      await processCustomVideoConvertOrTrim({
        jobId,
        job,
        sourceItem,
        sourceVideoPath,
        jobDir,
        fitMode,
        startTime,
        endTime,
        requestedOutroOverride,
      });
      return;
    }

    const targetAspectRatio: '16:9' | '9:16' | '1:1' =
      fitMode === 'keep'
        ? sourceItem.aspectRatio
        : fitMode === 'blur_landscape'
          ? '16:9'
          : '9:16';
    const ratioCfg = ASPECT_CONFIGS[targetAspectRatio] || ASPECT_CONFIGS['9:16'];

    const { duration: sourceDur, hasAudio } = await probeMediaInfo(sourceVideoPath);

    // Build source scene timeline intervals so trim accurately slices scenes & captions
    let cursorAcc = 0;
    const sceneIntervals = sourceItem.scenes.map((sc) => {
      const dur = Math.max(1.0, Number(sc.durationSeconds) || 4.5);
      const sStart = cursorAcc;
      const sEnd = cursorAcc + dur;
      cursorAcc = sEnd;
      return { sc, sStart, sEnd, dur };
    });
    const maxMainBound = cursorAcc > 0 ? cursorAcc : sourceDur;

    const hasTrimInputs =
      (typeof startTime === 'number' && Number.isFinite(startTime)) ||
      (typeof endTime === 'number' && Number.isFinite(endTime));
    const trimStart =
      typeof startTime === 'number' && Number.isFinite(startTime)
        ? Math.max(0, Math.min(maxMainBound - 1, startTime))
        : 0;
    const trimEnd =
      typeof endTime === 'number' && Number.isFinite(endTime)
        ? Math.min(maxMainBound, Math.max(trimStart + 2, endTime))
        : maxMainBound;

    const isTrimmed =
      hasTrimInputs && (trimStart > 0.25 || trimEnd < maxMainBound - 0.25);

    if (isTrimmed && trimEnd - trimStart < 2.0) {
      throw new Error('Trim range must be at least 2 seconds long.');
    }

    const selectedEntries = isTrimmed
      ? sceneIntervals
          .map((item) => {
            const ovStart = Math.max(item.sStart, trimStart);
            const ovEnd = Math.min(item.sEnd, trimEnd);
            const clippedDur = Number((ovEnd - ovStart).toFixed(2));
            return { ...item, clippedDur };
          })
          .filter((item) => item.clippedDur >= 0.7)
      : sceneIntervals.map((item) => ({ ...item, clippedDur: item.dur }));

    if (selectedEntries.length === 0) {
      throw new Error('No scenes fall within the selected trim range.');
    }

    const convertedScenes: TranscriptSceneItem[] = [];
    const localSceneImages: string[] = [];

    job.status = 'planning';
    job.progress = 10;
    job.totalScenes = selectedEntries.length;
    job.message = isTrimmed
      ? `Trimming ${selectedEntries.length} scenes (${formatShortMmSs(trimStart)}–${formatShortMmSs(trimEnd)}) → ${targetAspectRatio}...`
      : `Reframing ${selectedEntries.length} scenes to ${targetAspectRatio} (${fitMode === 'blur_fit' || fitMode === 'blur_landscape' ? 'Blurred Frame' : fitMode === 'crop_fill' ? 'Full-Screen Crop' : 'Original Ratio'})...`;

    for (let i = 0; i < selectedEntries.length; i++) {
      const { sc, clippedDur } = selectedEntries[i];
      const byUrl = sc.imageUrl ? resolveAssetLocalPath(sc.imageUrl) : null;
      const byName = path.join(sourceDir, `scene_${sc.sceneNumber}.png`);
      const srcImgPath = byUrl && fs.existsSync(byUrl) ? byUrl : fs.existsSync(byName) ? byName : null;
      if (!srcImgPath) {
        throw new Error(`Scene image #${sc.sceneNumber} not found for conversion`);
      }

      const newSceneNum = i + 1;
      const outFilename = `scene_${newSceneNum}.png`;
      const outImgPath = path.join(jobDir, outFilename);
      if (fitMode === 'keep') {
        fs.copyFileSync(srcImgPath, outImgPath);
      } else if (fitMode === 'blur_fit' || fitMode === 'blur_landscape') {
        await convertImageToBlurVertical(srcImgPath, outImgPath, ratioCfg.renderW, ratioCfg.renderH);
      } else {
        await resizeAndCropImage(srcImgPath, outImgPath, ratioCfg.renderW, ratioCfg.renderH);
      }

      localSceneImages.push(outImgPath);
      convertedScenes.push({
        ...sc,
        sceneNumber: newSceneNum,
        durationSeconds: clippedDur,
        imageUrl: `/uploads/transcript-studio/${jobId}/${outFilename}`,
      });
      job.completedScenes = i + 1;
      job.progress = 10 + Math.round(((i + 1) / Math.max(1, selectedEntries.length)) * 35);
    }

    job.scenes = convertedScenes;
    job.status = 'stitching';
    job.progress = 50;
    job.message = isTrimmed
      ? 'Extracting trimmed audio & syncing captions...'
      : `Extracting audio & rendering ${targetAspectRatio} captions...`;

    let extractedAudioPath: string | null = null;
    if (hasAudio) {
      extractedAudioPath = path.join(jobDir, 'converted_audio.wav');
      await new Promise<void>((resolve, reject) => {
        let cmd = ffmpeg(sourceVideoPath).noVideo();
        if (isTrimmed) {
          const clipLen = Number((trimEnd - trimStart).toFixed(3));
          const fadeOutSt = Math.max(0, clipLen - 0.25).toFixed(3);
          cmd = cmd
            .setStartTime(trimStart)
            .setDuration(clipLen)
            .audioFilters(['afade=t=in:st=0:d=0.12', `afade=t=out:st=${fadeOutSt}:d=0.25`]);
        }
        cmd
          .outputOptions(['-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2'])
          .output(extractedAudioPath!)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run();
      });
    }

    let durations = convertedScenes.map((s) => Math.max(0.7, Number(s.durationSeconds) || 4.5));
    const stitchImages = [...localSceneImages];
    const stitchDurations = [...durations];
    let mainSceneSum = durations.reduce((a, b) => a + b, 0);
    const actualAudioDur = extractedAudioPath
      ? await probeMediaDuration(extractedAudioPath)
      : isTrimmed
        ? trimEnd - trimStart
        : sourceDur;

    const sourceOutroChannel: OutroChannel =
      sourceItem.outroChannel && sourceItem.outroChannel !== 'none'
        ? sourceItem.outroChannel
        : sourceItem.includeOutro
          ? 'fisfisbangla'
          : 'none';
    const activeOutroChannel: OutroChannel =
      requestedOutroOverride !== undefined ? requestedOutroOverride : sourceOutroChannel;

    let watermarkEndTime: number | undefined;
    const outroExtraDur =
      !isTrimmed && actualAudioDur > 0 && mainSceneSum > 0 ? actualAudioDur - mainSceneSum : 0;

    if (!isTrimmed && activeOutroChannel !== 'none' && outroExtraDur > 1.5) {
      // Source untrimmed video already includes outro voice at end
      const channelCfg = OUTRO_CHANNEL_CONFIGS[activeOutroChannel];
      const outroCover = resolveOutroAsset(channelCfg.coverFile);
      if (outroCover) {
        const outroCardPath = path.join(jobDir, 'outro_card.png');
        await renderOutroCardPng({
          coverPath: outroCover,
          outputPath: outroCardPath,
          width: ratioCfg.renderW,
          height: ratioCfg.renderH,
          handleText: sourceItem.watermark || channelCfg.defaultHandle,
          channel: activeOutroChannel,
        });
        stitchImages.push(outroCardPath);
        stitchDurations.push(Number(outroExtraDur.toFixed(2)));
        watermarkEndTime = mainSceneSum;
      }
    } else {
      // Align main scenes duration accurately to trimmed/extracted main audio
      if (actualAudioDur > 1.5 && mainSceneSum > 0 && Math.abs(actualAudioDur - mainSceneSum) > 0.15) {
        const scale = actualAudioDur / mainSceneSum;
        durations = durations.map((d) => Number(Math.max(0.7, d * scale).toFixed(2)));
        const scaledSum = durations.reduce((a, b) => a + b, 0);
        const diff = Number((actualAudioDur - scaledSum).toFixed(2));
        durations[durations.length - 1] = Math.max(
          0.7,
          Number((durations[durations.length - 1] + diff).toFixed(2))
        );
        convertedScenes.forEach((s, idx) => {
          s.durationSeconds = durations[idx];
          stitchDurations[idx] = durations[idx];
        });
        mainSceneSum = durations.reduce((a, b) => a + b, 0);
      }

      // Append fresh channel outro card + voiceover if selected (e.g. on trimmed Reel or newly requested)
      const shouldAppendFreshOutro =
        activeOutroChannel !== 'none' &&
        (isTrimmed || (requestedOutroOverride !== undefined && requestedOutroOverride !== 'none'));

      if (shouldAppendFreshOutro) {
        const channelCfg = OUTRO_CHANNEL_CONFIGS[activeOutroChannel];
        const outroCover = resolveOutroAsset(channelCfg.coverFile);
        let outroVoice = resolveOutroAsset(channelCfg.voiceFile);

        if (!outroVoice) {
          try {
            const generatedOutroMp3 = path.join(jobDir, `${activeOutroChannel}_outro_voice.mp3`);
            await edgeTtsProvider.generateSpeech({
              text: channelCfg.fallbackText,
              voiceStyle: 'bn-IN-TanishaaNeural',
              language: 'Bengali',
              outputPath: generatedOutroMp3,
            });
            outroVoice = generatedOutroMp3;
          } catch (ttsErr: any) {
            logger.warn(`[TranscriptStudio] Fallback outro voice failed in trim/convert: ${ttsErr.message}`);
          }
        }

        if (outroCover && outroVoice && fs.existsSync(outroVoice)) {
          const outroCardPath = path.join(jobDir, 'outro_card.png');
          await renderOutroCardPng({
            coverPath: outroCover,
            outputPath: outroCardPath,
            width: ratioCfg.renderW,
            height: ratioCfg.renderH,
            handleText: sourceItem.watermark || channelCfg.defaultHandle,
            channel: activeOutroChannel,
          });
          const outroVoiceDur = await probeMediaDuration(outroVoice);
          const outroDur = Math.max(4.5, Number(((outroVoiceDur || 6.0) + 0.5).toFixed(2)));
          if (extractedAudioPath && fs.existsSync(extractedAudioPath)) {
            extractedAudioPath = await appendOutroVoiceToWav({
              jobDir,
              mainWavPath: extractedAudioPath,
              outroVoicePath: outroVoice,
              outroDuration: outroDur,
            });
          }
          stitchImages.push(outroCardPath);
          stitchDurations.push(outroDur);
          watermarkEndTime = mainSceneSum;
        }
      }
    }

    const totalMainDuration = durations.reduce((acc, d) => acc + d, 0);
    const targetCaptionPos: 'center' | 'bottom' | 'none' =
      requestedCaptionOverride !== undefined
        ? requestedCaptionOverride
        : sourceItem.captionPosition === 'none'
          ? 'none'
          : fitMode === 'blur_fit' || fitMode === 'blur_landscape'
            ? 'bottom'
            : sourceItem.captionPosition || 'center';
    const showSubtitles = targetCaptionPos !== 'none';
    const maxChars = targetAspectRatio === '16:9' ? 42 : 24;

    const timedOverlaySpecs: CaptionOverlaySpec[] = [];
    let cursor = 0;
    for (let i = 0; i < convertedScenes.length; i++) {
      const sceneStart = cursor + 0.1;
      const sceneEnd = cursor + durations[i] - (i === convertedScenes.length - 1 ? 0.25 : 0.1);
      const subSegments = splitLongCaptionSegments(
        convertedScenes[i].captionText,
        sceneStart,
        Math.max(sceneStart + 0.5, sceneEnd),
        maxChars
      );
      subSegments.forEach((seg, subIdx) => {
        timedOverlaySpecs.push({
          id: `s${i + 1}_${subIdx + 1}`,
          text: seg.captionText,
          startTime: seg.startTime,
          endTime: seg.endTime,
        });
      });
      cursor += durations[i];
    }

    let captionOverlays: CaptionOverlaySpec[] = [];
    let watermarkPngPath: string | undefined;
    let assPath: string | undefined;

    if (process.platform === 'win32') {
      if (showSubtitles || Boolean(sourceItem.watermark?.trim())) {
        const renderedOverlays = await renderCaptionPngOverlays({
          captions: showSubtitles ? timedOverlaySpecs : [],
          watermark: sourceItem.watermark || '',
          width: ratioCfg.renderW,
          height: ratioCfg.renderH,
          captionPosition: targetCaptionPos,
          outputDir: path.join(jobDir, 'overlays'),
        });
        captionOverlays = renderedOverlays.captions;
        watermarkPngPath = renderedOverlays.watermarkPngPath;
      }
    } else if (showSubtitles || Boolean(sourceItem.watermark?.trim())) {
      const assContent = buildAssSubtitles({
        scenes: showSubtitles
          ? convertedScenes.map((s, idx) => ({
              captionText: s.captionText,
              startTime: timedOverlaySpecs.find((t) => t.id.startsWith(`s${idx + 1}_`))?.startTime || 0,
              endTime:
                [...timedOverlaySpecs].reverse().find((t) => t.id.startsWith(`s${idx + 1}_`))?.endTime ||
                totalMainDuration,
            }))
          : [],
        totalDuration: totalMainDuration,
        width: ratioCfg.renderW,
        height: ratioCfg.renderH,
        aspectRatio: targetAspectRatio,
        captionPosition: targetCaptionPos,
        watermark: sourceItem.watermark || '',
      });
      assPath = path.join(jobDir, 'captions.ass');
      fs.writeFileSync(assPath, `\uFEFF${assContent}`, 'utf-8');
    }

    job.progress = 65;
    job.message = `Stitching ${targetAspectRatio} MP4 (no AI regeneration needed)...`;

    const outputFilename = `${jobId}.mp4`;
    const outputPath = path.join(jobDir, outputFilename);

    const isDocumentary = Boolean(options.documentaryMode ?? sourceItem.style === 'documentary');
    let docCalloutOverlays: DocumentaryCalloutSpec[] = [];
    if (isDocumentary && process.platform === 'win32') {
      const docSceneInputs = convertedScenes.map((s, idx) => {
        const firstCap = timedOverlaySpecs.find((t) => t.id.startsWith(`s${idx + 1}_`));
        const lastCap = [...timedOverlaySpecs].reverse().find((t) => t.id.startsWith(`s${idx + 1}_`));
        return {
          captionText: s.captionText,
          startTime: firstCap?.startTime ?? 0,
          endTime: lastCap?.endTime ?? totalMainDuration,
        };
      });
      try {
        docCalloutOverlays = await renderDocumentaryCalloutOverlays({
          scenes: docSceneInputs,
          width: ratioCfg.renderW,
          height: ratioCfg.renderH,
          outputDir: path.join(jobDir, 'doc_overlays'),
        });
      } catch (docErr: any) {
        logger.warn('[TranscriptStudio] Documentary callout render skipped in remix:', docErr?.message || docErr);
      }
    }

    const renderedDuration = await stitchTranscriptVideo({
      imagePaths: stitchImages,
      durations: stitchDurations,
      sceneTexts: convertedScenes.map((s) => s.captionText),
      documentaryMode: isDocumentary,
      docCalloutOverlays,
      assPath,
      captionOverlays,
      watermarkPngPath,
      watermarkEndTime,
      outputPath,
      width: ratioCfg.renderW,
      height: ratioCfg.renderH,
      transition: sourceItem.transition || 'fade',
      prebuiltAudioPath: extractedAudioPath,
      bgmVolume: sourceItem.bgmVolume ?? 0.25,
      onProgress: (pct) => {
        job.progress = Math.min(99, 65 + Math.round((pct / 100) * 34));
      },
    });

    const baseTitle = sourceItem.title
      .replace(/\s*\((9:16|16:9)\)\s*$/i, '')
      .replace(/\s*\(Short [^)]+\)\s*$/i, '')
      .trim();
    const newTitle = isTrimmed
      ? `${baseTitle} (Short ${formatShortMmSs(trimStart)}–${formatShortMmSs(trimEnd)})`
      : targetAspectRatio === '9:16' && sourceItem.aspectRatio !== '9:16'
        ? `${baseTitle} (9:16)`
        : targetAspectRatio === '16:9' && sourceItem.aspectRatio !== '16:9'
          ? `${baseTitle} (16:9)`
          : `${baseTitle} (Copy)`;

    let thumbnailUrl = convertedScenes[0]?.imageUrl;
    if (stitchImages[0] && fs.existsSync(stitchImages[0])) {
      try {
        const autoThumbPath = path.join(jobDir, 'thumbnail.png');
        await renderAutoThumbnailPng({
          imagePath: stitchImages[0],
          title: newTitle,
          outputPath: autoThumbPath,
          width: ratioCfg.renderW,
          height: ratioCfg.renderH,
        });
        thumbnailUrl = `/uploads/transcript-studio/${jobId}/thumbnail.png`;
      } catch (thumbErr: any) {
        logger.warn('[TranscriptStudio] Auto thumbnail skipped in remix:', thumbErr?.message || thumbErr);
      }
    }

    const newItem: TranscriptVideoItem = {
      ...sourceItem,
      id: jobId,
      title: newTitle,
      aspectRatio: targetAspectRatio,
      width: ratioCfg.renderW,
      height: ratioCfg.renderH,
      captionPosition: targetCaptionPos,
      includeOutro: activeOutroChannel !== 'none',
      outroChannel: activeOutroChannel,
      totalDuration: renderedDuration,
      videoUrl: `/uploads/transcript-studio/${jobId}/${outputFilename}`,
      thumbnailUrl,
      scenes: convertedScenes,
      hasOriginalAudioBackup: false,
      hasPreWatermarkBackup: false,
      createdAt: new Date().toISOString(),
    };

    const history = readHistory();
    history.unshift(newItem);
    writeHistory(history.slice(0, 50));

    job.status = 'completed';
    job.progress = 100;
    job.message = isTrimmed
      ? `Trimmed ${targetAspectRatio} Reels video ready!`
      : `${targetAspectRatio} Reel version ready!`;
    job.result = newItem;
  } catch (err: any) {
    logger.error(`[TranscriptStudio] Convert/Trim job ${jobId} failed:`, err);
    job.status = 'failed';
    job.error = err.message || 'Failed to trim/convert video';
    job.message = job.error || 'Failed';
  }
}

router.get('/history', (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ success: true, data: readHistory() });
  } catch (err) {
    next(err);
  }
});

router.get('/jobs/:jobId', (req: Request, res: Response) => {
  const job = jobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ success: false, error: 'Job not found' });
  }
  res.json({ success: true, data: job });
});

router.post('/bgm', upload.single('audio'), async (req: Request, res: Response) => {
  if (!req.file) {
    return res.status(400).json({ success: false, error: 'Audio file is required' });
  }
  const relPath = path.relative(config.storage.uploadDir, req.file.path).replace(/\\/g, '/');
  const durationSeconds = await probeMediaDuration(req.file.path);
  res.status(201).json({
    success: true,
    data: {
      url: `/uploads/${relPath}`,
      filename: req.file.filename,
      originalName: req.file.originalname,
      durationSeconds: Number(durationSeconds.toFixed(2)),
    },
  });
});

router.post(
  '/import-video',
  videoUpload.single('video'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, error: 'Video file (MP4/MOV/WEBM) is required' });
      }

      const uploadedPath = req.file.path;
      const { duration, width, height } = await probeMediaInfo(uploadedPath);
      if (!duration || duration <= 0.1) {
        try {
          fs.unlinkSync(uploadedPath);
        } catch {
          // ignore cleanup failure
        }
        return res.status(400).json({ success: false, error: 'Could not read video file metadata' });
      }

      const jobId = `tv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const { dir } = getStoragePaths();
      const jobDir = path.join(dir, jobId);
      fs.mkdirSync(jobDir, { recursive: true });

      const outputFilename = `${jobId}.mp4`;
      const outputPath = path.join(jobDir, outputFilename);
      const isAlreadyMp4 = path.extname(req.file.originalname || '').toLowerCase() === '.mp4';

      await new Promise<void>((resolve, reject) => {
        const cmd = ffmpeg(uploadedPath);
        if (isAlreadyMp4) {
          cmd.outputOptions(['-c', 'copy', '-map_metadata', '-1', '-movflags', '+faststart']);
        } else {
          cmd.outputOptions([
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-map_metadata',
            '-1',
            '-movflags',
            '+faststart',
          ]);
        }
        cmd
          .output(outputPath)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run();
      });

      try {
        fs.unlinkSync(uploadedPath);
      } catch {
        // ignore temp upload cleanup
      }

      const detectedRatio: '16:9' | '9:16' | '1:1' =
        width > height ? '16:9' : height > width ? '9:16' : '1:1';
      const fallbackCfg = ASPECT_CONFIGS[detectedRatio];
      const finalW = width || fallbackCfg.renderW;
      const finalH = height || fallbackCfg.renderH;

      const thumbPath = path.join(jobDir, 'scene_1.png');
      const seekSec = Math.min(1.0, Math.max(0.1, duration / 2));
      await new Promise<void>((resolve) => {
        ffmpeg(outputPath)
          .screenshots({
            timestamps: [seekSec],
            filename: 'scene_1.png',
            folder: jobDir,
            size: `${finalW}x${finalH}`,
          })
          .on('end', () => resolve())
          .on('error', () => resolve());
      });

      const rawBaseName = path.basename(
        req.file.originalname || 'Custom Video',
        path.extname(req.file.originalname || '')
      );
      const customTitle =
        typeof req.body?.title === 'string' && req.body.title.trim()
          ? req.body.title.trim()
          : rawBaseName.replace(/[_-]+/g, ' ').trim() || 'Custom Uploaded Video';
      const cleanWatermark =
        typeof req.body?.watermark === 'string' ? req.body.watermark.trim() : '';

      const thumbUrl = fs.existsSync(thumbPath)
        ? `/uploads/transcript-studio/${jobId}/scene_1.png`
        : undefined;
      const durRounded = Number(duration.toFixed(2));

      const item: TranscriptVideoItem = {
        id: jobId,
        title: customTitle,
        transcript: '',
        aspectRatio: detectedRatio,
        width: finalW,
        height: finalH,
        style: 'custom_upload',
        watermark: cleanWatermark,
        captionPosition: 'none',
        transition: 'cut',
        includeOutro: false,
        outroChannel: 'none',
        bgmUrl: null,
        bgmVolume: 0.25,
        isCustomVideo: true,
        totalDuration: durRounded,
        videoUrl: `/uploads/transcript-studio/${jobId}/${outputFilename}`,
        thumbnailUrl: thumbUrl,
        scenes: [
          {
            sceneNumber: 1,
            durationSeconds: durRounded,
            visualPrompt: 'Custom uploaded video',
            captionText: '',
            imageUrl: thumbUrl,
          },
        ],
        createdAt: new Date().toISOString(),
      };

      const history = readHistory();
      history.unshift(item);
      writeHistory(history.slice(0, 50));

      res.status(201).json({ success: true, data: item });
    } catch (err) {
      next(err);
    }
  }
);

router.post('/generate', (req: Request, res: Response) => {
  const {
    transcript,
    aspectRatio = '9:16',
    style = 'lofi_anime',
    secondsPerScene,
    respectTimestamps = true,
    stripRomanized = true,
    watermark = '',
    captionPosition = 'center',
    transition = 'fade',
    audioMode = 'bgm',
    voiceStyle,
    fitToAudio = true,
    includeOutro,
    outroChannel,
    bgmUrl = null,
    bgmVolume = 0.25,
    documentaryMode = false,
  } = req.body || {};

  if (!transcript || typeof transcript !== 'string' || !transcript.trim()) {
    return res.status(400).json({ success: false, error: 'Transcript text is required' });
  }

  const safeRatio: '9:16' | '16:9' | '1:1' =
    aspectRatio === '16:9' || aspectRatio === '1:1' ? aspectRatio : '9:16';
  const safeStyle = STYLE_PROMPTS[style] ? style : 'lofi_anime';
  const safePos: 'center' | 'bottom' | 'none' =
    captionPosition === 'bottom' ? 'bottom' : captionPosition === 'none' ? 'none' : 'center';
  const safeTransition: 'fade' | 'cut' = transition === 'cut' ? 'cut' : 'fade';
  const safeAudioMode: 'bgm' | 'tts' = audioMode === 'tts' ? 'tts' : 'bgm';
  const parsedSec =
    secondsPerScene !== undefined && secondsPerScene !== null && secondsPerScene !== ''
      ? Math.min(12, Math.max(2.5, Number(secondsPerScene)))
      : undefined;
  const safeOutroChannel: OutroChannel =
    outroChannel === 'fisfisbangla' || outroChannel === 'rongintoon' || outroChannel === 'none'
      ? outroChannel
      : includeOutro === true
        ? 'fisfisbangla'
        : 'none';
  const safeIncludeOutro = safeOutroChannel !== 'none';
  const safeBgmVol = Math.min(1, Math.max(0, Number(bgmVolume ?? 0.25)));

  const jobId = `tv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const initialJob: TranscriptJobState = {
    id: jobId,
    status: 'queued',
    progress: 2,
    message: 'Starting transcript video job...',
    totalScenes: 0,
    completedScenes: 0,
    scenes: [],
  };
  jobs.set(jobId, initialJob);

  void processTranscriptJob(jobId, {
    transcript: transcript.trim(),
    aspectRatio: safeRatio,
    style: safeStyle,
    secondsPerScene: parsedSec,
    respectTimestamps: Boolean(respectTimestamps),
    stripRomanized: Boolean(stripRomanized),
    watermark: String(watermark || '').trim(),
    captionPosition: safePos,
    transition: safeTransition,
    audioMode: safeAudioMode,
    voiceStyle: typeof voiceStyle === 'string' && voiceStyle.trim() ? voiceStyle.trim() : undefined,
    fitToAudio: Boolean(fitToAudio),
    includeOutro: safeIncludeOutro,
    outroChannel: safeOutroChannel,
    bgmUrl: typeof bgmUrl === 'string' && bgmUrl.trim() ? bgmUrl.trim() : null,
    bgmVolume: safeBgmVol,
    documentaryMode: Boolean(documentaryMode || safeStyle === 'documentary'),
  });

  res.status(202).json({ success: true, data: initialJob });
});

router.post('/:id/remix-audio', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const {
      mode = 'mix',
      musicUrl = null,
      musicVolume = 0.2,
    } = (req.body || {}) as {
      mode?: 'mix' | 'replace' | 'restore';
      musicUrl?: string | null;
      musicVolume?: number;
    };

    const history = readHistory();
    const targetIdx = history.findIndex((h) => h.id === id);
    if (targetIdx === -1) {
      return res.status(404).json({ success: false, error: 'Video not found' });
    }

    const target = history[targetIdx];
    const safeId = path.basename(id);
    const { dir } = getStoragePaths();
    const jobDir = path.join(dir, safeId);
    const videoPath = resolveCurrentVideoPath(target, jobDir, safeId);

    if (!fs.existsSync(videoPath)) {
      return res.status(404).json({ success: false, error: 'Rendered MP4 file not found on disk' });
    }

    const { duration: videoDur, hasAudio } = await probeMediaInfo(videoPath);
    if (!videoDur || videoDur <= 0.1) {
      return res.status(400).json({ success: false, error: 'Could not read video duration' });
    }

    const backupAudioPath = path.join(jobDir, 'original_audio_backup.wav');

    // Preserve the pristine pre-remix audio once so users can re-adjust BGM level cleanly or restore.
    if (hasAudio && !fs.existsSync(backupAudioPath)) {
      await new Promise<void>((resolve, reject) => {
        ffmpeg(videoPath)
          .noVideo()
          .outputOptions(['-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2'])
          .output(backupAudioPath)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run();
      });
    }

    const safeMode: 'mix' | 'replace' | 'restore' =
      mode === 'restore' ? 'restore' : mode === 'replace' || !fs.existsSync(backupAudioPath) ? 'replace' : 'mix';

    if (safeMode === 'restore' && !fs.existsSync(backupAudioPath)) {
      return res.status(400).json({ success: false, error: 'No original audio backup found to restore' });
    }

    const cleanMusicUrl = typeof musicUrl === 'string' && musicUrl.trim() ? musicUrl.split('?')[0].trim() : null;
    const resolvedMusicPath = cleanMusicUrl ? resolveAssetLocalPath(cleanMusicUrl) : null;
    if (cleanMusicUrl && (!resolvedMusicPath || !fs.existsSync(resolvedMusicPath))) {
      return res.status(400).json({ success: false, error: 'Uploaded music file not found on disk' });
    }

    const safeVol = Math.min(1, Math.max(0, Number(musicVolume ?? 0.2)));
    const tempOutPath = path.join(jobDir, `remixed_${Date.now()}.mp4`);
    const fadeOutStart = Math.max(0, videoDur - 1.2).toFixed(3);

    await new Promise<void>((resolve, reject) => {
      let cmd = ffmpeg().input(videoPath);

      if (safeMode === 'restore') {
        cmd = cmd
          .input(backupAudioPath)
          .outputOptions([
            '-map',
            '0:v:0',
            '-map',
            '1:a:0',
            '-c:v',
            'copy',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-t',
            `${videoDur.toFixed(3)}`,
            '-map_metadata',
            '-1',
            '-movflags',
            '+faststart',
          ]);
      } else {
        const hasCustomMusic = Boolean(resolvedMusicPath && fs.existsSync(resolvedMusicPath));
        const lowpass = hasCustomMusic ? '' : ',lowpass=f=480';

        if (safeMode === 'mix') {
          cmd = cmd.input(backupAudioPath);
          if (hasCustomMusic) {
            cmd = cmd.input(resolvedMusicPath!).inputOptions(['-stream_loop', '-1']);
          } else {
            cmd = cmd
              .input(
                `aevalsrc=0.04*sin(2*PI*174.61*t)+0.03*sin(2*PI*220*t)+0.025*sin(2*PI*261.63*t)+0.02*sin(2*PI*329.63*t):d=${videoDur}`
              )
              .inputFormat('lavfi');
          }
          cmd = cmd
            .complexFilter([
              '[1:a]volume=1.0,apad[orig]',
              `[2:a]volume=${safeVol}${lowpass},afade=t=in:st=0:d=0.6,afade=t=out:st=${fadeOutStart}:d=1.2[bgm]`,
              '[orig][bgm]amix=inputs=2:duration=first:dropout_transition=2,volume=1.8[aout]',
            ])
            .outputOptions([
              '-map',
              '0:v:0',
              '-map',
              '[aout]',
              '-c:v',
              'copy',
              '-c:a',
              'aac',
              '-b:a',
              '192k',
              '-t',
              `${videoDur.toFixed(3)}`,
              '-map_metadata',
              '-1',
              '-movflags',
              '+faststart',
            ]);
        } else {
          // replace mode
          if (hasCustomMusic) {
            cmd = cmd.input(resolvedMusicPath!).inputOptions(['-stream_loop', '-1']);
          } else {
            cmd = cmd
              .input(
                `aevalsrc=0.04*sin(2*PI*174.61*t)+0.03*sin(2*PI*220*t)+0.025*sin(2*PI*261.63*t)+0.02*sin(2*PI*329.63*t):d=${videoDur}`
              )
              .inputFormat('lavfi');
          }
          cmd = cmd
            .complexFilter([
              `[1:a]volume=${safeVol}${lowpass},afade=t=in:st=0:d=0.5,afade=t=out:st=${fadeOutStart}:d=1.0[aout]`,
            ])
            .outputOptions([
              '-map',
              '0:v:0',
              '-map',
              '[aout]',
              '-c:v',
              'copy',
              '-c:a',
              'aac',
              '-b:a',
              '192k',
              '-t',
              `${videoDur.toFixed(3)}`,
              '-map_metadata',
              '-1',
              '-movflags',
              '+faststart',
            ]);
        }
      }

      cmd
        .output(tempOutPath)
        .on('end', () => resolve())
        .on('error', (err, _stdout, stderr) => {
          logger.error('[TranscriptStudio] Audio remix FFmpeg error:', stderr || err.message);
          reject(new Error(`Audio remix failed: ${err.message}`));
        })
        .run();
    });

    // Atomically replace main MP4 or serve a versioned file if Windows <video> preview holds a read lock
    const updatedVideoUrl = await commitUpdatedVideoFile(tempOutPath, videoPath, jobDir, safeId);

    const updatedItem: TranscriptVideoItem = {
      ...target,
      bgmUrl: safeMode === 'restore' ? target.bgmUrl : cleanMusicUrl,
      bgmVolume: safeMode === 'restore' ? target.bgmVolume : safeVol,
      hasOriginalAudioBackup: fs.existsSync(backupAudioPath),
      videoUrl: updatedVideoUrl,
    };
    history[targetIdx] = updatedItem;
    writeHistory(history);

    res.json({ success: true, data: updatedItem });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/remix-watermark', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const rawWm = (req.body?.watermark ?? '') as string;
    const cleanWm = String(rawWm).trim().replace(/[{}]/g, '').replace(/\r?\n/g, ' ');

    const history = readHistory();
    const targetIdx = history.findIndex((h) => h.id === id);
    if (targetIdx === -1) {
      return res.status(404).json({ success: false, error: 'Video not found' });
    }

    const target = history[targetIdx];
    const safeId = path.basename(id);
    const { dir } = getStoragePaths();
    const jobDir = path.join(dir, safeId);
    const videoPath = resolveCurrentVideoPath(target, jobDir, safeId);
    const wmBackupPath = path.join(jobDir, 'pre_watermark_backup.mp4');

    if (!fs.existsSync(videoPath)) {
      return res.status(404).json({ success: false, error: 'Rendered MP4 file not found on disk' });
    }

    // Save clean pre-watermark video once when original render had no watermark
    if (!target.watermark?.trim() && !fs.existsSync(wmBackupPath)) {
      fs.copyFileSync(videoPath, wmBackupPath);
    }

    // Empty watermark restores pre-watermark backup visuals while keeping current audio
    if (!cleanWm) {
      if (fs.existsSync(wmBackupPath)) {
        const tempRestore = path.join(jobDir, `wm_restore_${Date.now()}.mp4`);
        await new Promise<void>((resolve, reject) => {
          ffmpeg()
            .input(wmBackupPath)
            .input(videoPath)
            .outputOptions([
              '-map',
              '0:v:0',
              '-map',
              '1:a?',
              '-c:v',
              'copy',
              '-c:a',
              'copy',
              '-movflags',
              '+faststart',
            ])
            .output(tempRestore)
            .on('end', () => resolve())
            .on('error', (err) => reject(err))
            .run();
        });
        const restoredVideoUrl = await commitUpdatedVideoFile(tempRestore, videoPath, jobDir, safeId);
        const restoredItem: TranscriptVideoItem = {
          ...target,
          watermark: '',
          hasPreWatermarkBackup: true,
          videoUrl: restoredVideoUrl,
        };
        history[targetIdx] = restoredItem;
        writeHistory(history);
        return res.json({ success: true, data: restoredItem });
      }
      return res.status(400).json({ success: false, error: 'Please enter a watermark handle (e.g. @fisfisbangla)' });
    }

    const sourceVideoPath = fs.existsSync(wmBackupPath) ? wmBackupPath : videoPath;
    const { duration: videoDur } = await probeMediaInfo(sourceVideoPath);
    if (!videoDur || videoDur <= 0.1) {
      return res.status(400).json({ success: false, error: 'Could not read video duration' });
    }

    const mainSceneSum = Array.isArray(target.scenes)
      ? target.scenes.reduce((acc, s) => acc + Math.max(0, Number(s.durationSeconds) || 0), 0)
      : 0;
    const hasOutro = Boolean(
      (target.includeOutro || (target.outroChannel && target.outroChannel !== 'none')) &&
        mainSceneSum > 1 &&
        videoDur - mainSceneSum > 1.5
    );
    const watermarkEndTime = hasOutro ? mainSceneSum : undefined;

    const tempOutPath = path.join(jobDir, `wm_remixed_${Date.now()}.mp4`);

    if (process.platform === 'win32') {
      const rendered = await renderCaptionPngOverlays({
        captions: [],
        watermark: cleanWm,
        width: target.width,
        height: target.height,
        captionPosition: target.captionPosition || 'center',
        outputDir: path.join(jobDir, 'watermark_remix'),
      });
      if (!rendered.watermarkPngPath || !fs.existsSync(rendered.watermarkPngPath)) {
        return res.status(500).json({ success: false, error: 'Failed to render watermark overlay PNG' });
      }

      const wmEnable =
        typeof watermarkEndTime === 'number' && watermarkEndTime > 0
          ? `:enable='between(t,0,${watermarkEndTime.toFixed(3)})'`
          : '';

      await new Promise<void>((resolve, reject) => {
        ffmpeg()
          .input(sourceVideoPath)
          .input(videoPath)
          .input(rendered.watermarkPngPath!)
          .complexFilter([`[0:v][2:v]overlay=0:0:eof_action=repeat${wmEnable}[vout]`])
          .outputOptions([
            '-map',
            '[vout]',
            '-map',
            '1:a?',
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'copy',
            '-map_metadata',
            '-1',
            '-movflags',
            '+faststart',
          ])
          .output(tempOutPath)
          .on('end', () => resolve())
          .on('error', (err, _stdout, stderr) => {
            logger.error('[TranscriptStudio] Watermark remix FFmpeg error:', stderr || err.message);
            reject(new Error(`Watermark remix failed: ${err.message}`));
          })
          .run();
      });
    } else {
      const assContent = buildAssSubtitles({
        scenes: [],
        totalDuration: watermarkEndTime || videoDur,
        width: target.width,
        height: target.height,
        aspectRatio: target.aspectRatio || '9:16',
        captionPosition: target.captionPosition || 'center',
        watermark: cleanWm,
      });
      const wmAssPath = path.join(jobDir, 'watermark_remix.ass');
      fs.writeFileSync(wmAssPath, `\uFEFF${assContent}`, 'utf-8');
      const escapedAss = escapeFfmpegPath(wmAssPath);

      await new Promise<void>((resolve, reject) => {
        ffmpeg()
          .input(sourceVideoPath)
          .videoFilters([`ass='${escapedAss}'`])
          .outputOptions([
            '-map',
            '0:v:0',
            '-map',
            '0:a?',
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'copy',
            '-map_metadata',
            '-1',
            '-movflags',
            '+faststart',
          ])
          .output(tempOutPath)
          .on('end', () => resolve())
          .on('error', (err, _stdout, stderr) => {
            logger.error('[TranscriptStudio] Watermark ASS remix FFmpeg error:', stderr || err.message);
            reject(new Error(`Watermark remix failed: ${err.message}`));
          })
          .run();
      });
    }

    const updatedVideoUrl = await commitUpdatedVideoFile(tempOutPath, videoPath, jobDir, safeId);

    const updatedItem: TranscriptVideoItem = {
      ...target,
      watermark: cleanWm,
      hasPreWatermarkBackup: fs.existsSync(wmBackupPath),
      videoUrl: updatedVideoUrl,
    };
    history[targetIdx] = updatedItem;
    writeHistory(history);

    res.json({ success: true, data: updatedItem });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/convert-vertical', (req: Request, res: Response) => {
  const { id } = req.params;
  const rawMode = req.body?.fitMode;
  const fitMode: 'blur_fit' | 'crop_fill' | 'blur_landscape' | 'keep' =
    rawMode === 'crop_fill'
      ? 'crop_fill'
      : rawMode === 'blur_landscape'
        ? 'blur_landscape'
        : rawMode === 'keep'
          ? 'keep'
          : 'blur_fit';

  const parsedStart =
    req.body?.startTime !== undefined && req.body?.startTime !== null && req.body?.startTime !== ''
      ? Number(req.body.startTime)
      : undefined;
  const parsedEnd =
    req.body?.endTime !== undefined && req.body?.endTime !== null && req.body?.endTime !== ''
      ? Number(req.body.endTime)
      : undefined;

  const rawOutro = req.body?.outroChannel;
  const outroChannel: OutroChannel | undefined =
    rawOutro === 'fisfisbangla' || rawOutro === 'rongintoon' || rawOutro === 'none'
      ? rawOutro
      : undefined;

  const rawCapPos = req.body?.captionPosition;
  const captionPosition: 'center' | 'bottom' | 'none' | undefined =
    rawCapPos === 'center' || rawCapPos === 'bottom' || rawCapPos === 'none'
      ? rawCapPos
      : undefined;

  const history = readHistory();
  const sourceItem = history.find((h) => h.id === id);
  if (!sourceItem) {
    return res.status(404).json({ success: false, error: 'Source video not found' });
  }

  const jobId = `tv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const initialJob: TranscriptJobState = {
    id: jobId,
    status: 'queued',
    progress: 5,
    message:
      parsedStart !== undefined || parsedEnd !== undefined
        ? 'Starting trimmed Reels / Shorts video creation...'
        : 'Starting video conversion...',
    totalScenes: sourceItem.scenes.length,
    completedScenes: 0,
    scenes: [],
  };
  jobs.set(jobId, initialJob);

  void processConvertVerticalJob(jobId, sourceItem, {
    fitMode,
    startTime: Number.isFinite(parsedStart) ? parsedStart : undefined,
    endTime: Number.isFinite(parsedEnd) ? parsedEnd : undefined,
    outroChannel,
    captionPosition,
    documentaryMode: typeof req.body?.documentaryMode === 'boolean' ? req.body.documentaryMode : undefined,
  });

  res.status(202).json({ success: true, data: initialJob });
});

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function enforceDescriptionWordLimit(rawText: string, maxWords = 200): string {
  // Remove trailing hashtag lines if the LLM placed hashtags inside description
  const withoutHashtags = rawText
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const words = withoutHashtags.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return withoutHashtags;

  const sliced = words.slice(0, maxWords).join(' ');
  const lastSentenceEnd = Math.max(
    sliced.lastIndexOf('।'),
    sliced.lastIndexOf('.'),
    sliced.lastIndexOf('!'),
    sliced.lastIndexOf('?')
  );
  if (lastSentenceEnd > Math.floor(sliced.length * 0.65)) {
    return sliced.slice(0, lastSentenceEnd + 1).trim();
  }
  return sliced.trim();
}

export function sanitizeSocialHashtags(
  rawTags: unknown,
  outroChannel?: OutroChannel,
  maxTags = 8
): string[] {
  const rawList: string[] = Array.isArray(rawTags)
    ? rawTags.map((t) => String(t || ''))
    : typeof rawTags === 'string'
      ? rawTags.split(/[\s,]+/)
      : [];

  const seen = new Set<string>();
  const cleaned: string[] = [];

  const pushTag = (raw: string) => {
    const bare = raw.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '').trim();
    if (!bare || bare.length < 2) return;
    const key = bare.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    cleaned.push(`#${bare}`);
  };

  for (const item of rawList) {
    pushTag(item);
    if (cleaned.length >= maxTags) break;
  }

  // Fill remaining slots with clean channel/genre defaults if too few returned
  const defaults =
    outroChannel === 'rongintoon'
      ? ['#rongintoon', '#banglacartoon', '#bengalicomedy', '#funnyreels', '#banglagolpo', '#storytelling', '#cartoonstory', '#reelsbangla']
      : outroChannel === 'fisfisbangla'
        ? ['#fisfisbangla', '#bengaliaudiostory', '#banglagolpo', '#banglastory', '#nightstory', '#audiostory', '#banglareels', '#emotionalstory']
        : ['#banglastory', '#banglagolpo', '#audiostory', '#bengalireels', '#storytelling', '#bengalicontent', '#reels', '#viralbangla'];

  for (const d of defaults) {
    if (cleaned.length >= Math.min(maxTags, 6)) break;
    pushTag(d);
  }

  return cleaned.slice(0, maxTags);
}

async function generateSocialMetadataFromTranscript(params: {
  transcript: string;
  currentTitle?: string;
  outroChannel?: OutroChannel;
}): Promise<TranscriptSocialMetadata> {
  const parsed = parseTimestampedTranscript(params.transcript, {
    respectTimestamps: true,
    stripRomanized: true,
  });
  const storyText = (parsed.cleanedTranscript || params.transcript).trim();
  const channelLabel =
    params.outroChannel === 'rongintoon'
      ? 'রঙিনটুন (RonginToon - Bangla Cartoon & Comedy Stories)'
      : params.outroChannel === 'fisfisbangla'
        ? 'ফিসফিস (@fisfisbangla - Bengali Confession, Mystery & Emotional Audio Stories)'
        : 'Bengali / Multilingual Storytelling Video';

  let rawTitle = '';
  let rawDescription = '';
  let rawHashtags: unknown = [];

  try {
    const llm = await getLLMProvider('SCRIPT');
    if (llm.generateText) {
      const prompt = `You are a social media growth copywriter for Facebook Reels & YouTube.
Create a catchy Title, an engaging Description (~190-200 words, MUST NOT exceed 200 words), and up to 8 Hashtags for this video transcript.

CHANNEL / STYLE CONTEXT:
${channelLabel}

STORY TRANSCRIPT:
"""
${storyText.slice(0, 4000)}
"""

STRICT OUTPUT RULES:
1. "title": Catchy, high-CTR title matching the transcript's language (Bengali if transcript is Bengali, etc.), under 90 characters.
2. "description": Engaging, natural post caption/description in the transcript's primary language summarizing the hook without spoiling the ending, asking viewers to comment/like/share/follow. Write close to 190-200 words and STRICTLY <= 200 words. Do NOT put any #hashtags inside "description".
3. "hashtags": Array of 6 to 8 relevant hashtags ONLY (STRICTLY <= 8 items, no spaces inside tags, each starting with #).

Return ONLY valid JSON:
{
  "title": string,
  "description": string,
  "hashtags": string[]
}`;
      const raw = await llm.generateText(prompt);
      const parsedJson = safeParseJson<any>(raw);
      if (parsedJson && typeof parsedJson === 'object') {
        rawTitle = String(parsedJson.title || '').trim();
        rawDescription = String(parsedJson.description || '').trim();
        rawHashtags = parsedJson.hashtags;
      }
    }
  } catch (err: any) {
    logger.warn(`[TranscriptStudio] Social metadata LLM failed, using fallback: ${err.message}`);
  }

  // Clean fallback if LLM failed or returned too short/empty text
  if (!rawTitle) {
    const firstLine = storyText.split(/\n+/).find((l) => l.trim().length > 3) || params.currentTitle || 'নতুন গল্প';
    rawTitle = firstLine.trim().slice(0, 80);
  }

  if (countWords(rawDescription) < 20) {
    const snippet = storyText.replace(/\s+/g, ' ').trim().split(/\s+/).slice(0, 145).join(' ');
    const isBn = /[\u0980-\u09FF]/.test(storyText);
    const cta = isBn
      ? '\n\nপুরো গল্পটি কেমন লাগল কমেন্টে জানাতে ভুলবেন না! এমন আরও গল্প প্রতিদিন পেতে পেজটি ফলো, লাইক এবং বন্ধুদের সাথে শেয়ার করে পাশে থাকুন।'
      : '\n\nLet us know your thoughts in the comments! Follow, like, and share for more daily stories.';
    rawDescription = `${snippet}...${cta}`;
  }

  const finalDescription = enforceDescriptionWordLimit(rawDescription, 200);
  const finalHashtags = sanitizeSocialHashtags(rawHashtags, params.outroChannel, 8);

  return {
    title: rawTitle,
    description: finalDescription,
    hashtags: finalHashtags,
    wordCount: countWords(finalDescription),
    generatedAt: new Date().toISOString(),
  };
}

router.post('/social-metadata', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { transcript, outroChannel, title } = (req.body || {}) as {
      transcript?: string;
      outroChannel?: OutroChannel;
      title?: string;
    };
    if (!transcript || !transcript.trim()) {
      return res.status(400).json({ success: false, error: 'Transcript is required' });
    }
    const socialMetadata = await generateSocialMetadataFromTranscript({
      transcript: transcript.trim(),
      currentTitle: title,
      outroChannel,
    });
    res.json({ success: true, data: socialMetadata });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/social-metadata', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const { transcript: bodyTranscript, outroChannel: bodyOutro } = (req.body || {}) as {
      transcript?: string;
      outroChannel?: OutroChannel;
    };

    const history = readHistory();
    const targetIdx = history.findIndex((h) => h.id === id);
    if (targetIdx === -1) {
      return res.status(404).json({ success: false, error: 'Video not found' });
    }

    const target = history[targetIdx];
    const sourceTranscript = (bodyTranscript && bodyTranscript.trim()) || target.transcript;
    if (!sourceTranscript) {
      return res.status(400).json({ success: false, error: 'Transcript not available for this video' });
    }

    const socialMetadata = await generateSocialMetadataFromTranscript({
      transcript: sourceTranscript,
      currentTitle: target.title,
      outroChannel: bodyOutro || target.outroChannel,
    });

    const updatedItem: TranscriptVideoItem = {
      ...target,
      socialMetadata,
    };
    history[targetIdx] = updatedItem;
    writeHistory(history);

    res.json({ success: true, data: updatedItem });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:id/replace-scene-image',
  upload.single('image'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      const sceneNumber = Number(req.body?.sceneNumber);
      const file = req.file;

      if (!file) {
        return res.status(400).json({ success: false, error: 'Image file is required' });
      }
      if (!Number.isFinite(sceneNumber) || sceneNumber < 1) {
        return res.status(400).json({ success: false, error: 'Valid sceneNumber is required' });
      }

      const history = readHistory();
      const targetIdx = history.findIndex((h) => h.id === id);
      if (targetIdx === -1) {
        return res.status(404).json({ success: false, error: 'Video not found' });
      }

      const target = history[targetIdx];
      const sceneIdx = target.scenes.findIndex((s) => s.sceneNumber === sceneNumber);
      if (sceneIdx === -1) {
        return res.status(404).json({ success: false, error: `Scene ${sceneNumber} not found` });
      }

      const safeId = path.basename(id);
      const { dir } = getStoragePaths();
      const jobDir = path.join(dir, safeId);
      const videoPath = resolveCurrentVideoPath(target, jobDir, safeId);

      if (!fs.existsSync(videoPath)) {
        return res.status(404).json({ success: false, error: 'Rendered MP4 file not found on disk' });
      }

      const ext = path.extname(file.originalname) || '.png';
      const imgFilename = `scene_${sceneNumber}_custom_${Date.now()}${ext}`;
      const imgDest = path.join(jobDir, imgFilename);
      fs.renameSync(file.path, imgDest);
      const newImageUrl = `/uploads/transcript-studio/${safeId}/${imgFilename}`;

      // Calculate exact [startTime, endTime] for this scene
      let startTime = 0;
      for (let i = 0; i < sceneIdx; i++) {
        startTime += Math.max(0.5, Number(target.scenes[i].durationSeconds) || 0);
      }
      const dur = Math.max(0.5, Number(target.scenes[sceneIdx].durationSeconds) || 3);
      const endTime = startTime + dur;

      // Render a Ken-Burns clip of the replacement image and overlay it during [startTime, endTime]
      const tempOutPath = path.join(jobDir, `scene_rep_${Date.now()}.mp4`);
      const w = target.width || 1280;
      const h = target.height || 720;

      await new Promise<void>((resolve, reject) => {
        ffmpeg()
          .input(videoPath)
          .input(imgDest)
          .inputOptions(['-loop 1'])
          .complexFilter([
            `[1:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1[bg]`,
            `[0:v][bg]overlay=0:0:enable='between(t,${startTime.toFixed(2)},${endTime.toFixed(2)})'[outv]`,
          ])
          .outputOptions([
            '-map',
            '[outv]',
            '-map',
            '0:a?',
            '-c:v',
            'libx264',
            '-preset',
            'fast',
            '-crf',
            '20',
            '-c:a',
            'copy',
            '-shortest',
            '-movflags',
            '+faststart',
          ])
          .output(tempOutPath)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run();
      });

      const updatedVideoUrl = await commitUpdatedVideoFile(tempOutPath, videoPath, jobDir, safeId);
      const updatedScenes = target.scenes.map((s, i) =>
        i === sceneIdx ? { ...s, imageUrl: newImageUrl } : s
      );
      const updatedItem: TranscriptVideoItem = {
        ...target,
        scenes: updatedScenes,
        videoUrl: updatedVideoUrl,
      };
      history[targetIdx] = updatedItem;
      writeHistory(history);

      res.json({ success: true, data: updatedItem });
    } catch (err) {
      next(err);
    }
  }
);

router.delete('/:id', (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const history = readHistory();
    const target = history.find((h) => h.id === id);
    if (!target) {
      return res.status(404).json({ success: false, error: 'Video not found' });
    }

    const { dir } = getStoragePaths();
    const jobDir = path.join(dir, path.basename(id));
    if (fs.existsSync(jobDir)) {
      fs.rmSync(jobDir, { recursive: true, force: true });
    }

    writeHistory(history.filter((h) => h.id !== id));
    res.json({ success: true, message: 'Transcript video deleted' });
  } catch (err) {
    next(err);
  }
});

export default router;
