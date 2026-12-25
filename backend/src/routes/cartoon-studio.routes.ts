import { Router, Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { ffmpeg, ffmpegPath } from '../services/ffmpeg.service.js';
import { upload } from '../middlewares/upload.middleware.js';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import { EdgeTTSProvider } from '../providers/tts/edge.tts.provider.js';
import { GeminiTTSProvider } from '../providers/tts/gemini.tts.provider.js';
import { getLLMProvider } from '../providers/llm/index.js';
import { safeParseJson } from '../utils/json.util.js';

const router = Router();
const edgeTtsProvider = new EdgeTTSProvider();
const geminiTtsProvider = new GeminiTTSProvider();

export type CartoonFormat = 'short' | 'long';
export type CartoonExpression =
  | 'neutral'
  | 'happy'
  | 'surprised'
  | 'angry'
  | 'sad'
  | 'thinking'
  | 'laughing';
export type CartoonCamera = 'wide' | 'medium' | 'close';
export type CartoonSfxType = 'none' | 'pop' | 'whoosh' | 'boing' | 'chime' | 'sting';

export interface CartoonShotDto {
  id: string;
  index: number;
  speaker: string;
  line: string;
  expression: CartoonExpression;
  camera: CartoonCamera;
  seconds: number;
  audioUrl?: string;
  sfx?: CartoonSfxType;
  sfxUrl?: string;
  backgroundTheme?: string;
  customBackgroundUrl?: string;
  volumeEnvelope?: number[];
}

export interface CartoonProjectDto {
  id: string;
  title: string;
  format: CartoonFormat;
  channelName: string;
  hookTitle: string;
  hookSubtitle?: string;
  endCardText?: string;
  backgroundTheme: string;
  customBackgroundUrl?: string;
  effects?: { fog?: boolean; smoke?: boolean; darkNight?: boolean; fire?: boolean };
  genre?: string;
  scriptText: string;
  shotListApproved: boolean;
  characters: any[];
  shots: CartoonShotDto[];
  renderedVideoUrl?: string;
  qaFrames?: { label: string; timestampSec: number; url: string }[];
  createdAt: string;
  updatedAt: string;
}

interface RenderJobState {
  id: string;
  status: 'bundling' | 'rendering' | 'extracting_qa' | 'completed' | 'failed';
  progress: number;
  message: string;
  videoUrl?: string;
  qaFrames?: { label: string; timestampSec: number; url: string }[];
  error?: string;
}

const renderJobs = new Map<string, RenderJobState>();
let cachedServeUrl: string | null = null;

function getCartoonStorage() {
  const uploadDir = path.join(config.storage.uploadDir, 'cartoon-studio');
  const voiceDir = path.join(uploadDir, 'voices');
  const bgDir = path.join(uploadDir, 'backgrounds');
  const sfxDir = path.join(uploadDir, 'sfx');
  const renderDir = path.join(config.storage.renderDir, 'cartoon-studio');
  const projectsFile = path.join(uploadDir, 'projects.json');

  for (const d of [uploadDir, voiceDir, bgDir, sfxDir, renderDir]) {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  }
  return { uploadDir, voiceDir, bgDir, sfxDir, renderDir, projectsFile };
}

function readProjects(): CartoonProjectDto[] {
  const { projectsFile } = getCartoonStorage();
  if (!fs.existsSync(projectsFile)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(projectsFile, 'utf-8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeProjects(items: CartoonProjectDto[]) {
  const { projectsFile } = getCartoonStorage();
  fs.writeFileSync(projectsFile, JSON.stringify(items.slice(0, 50), null, 2), 'utf-8');
}

/**
 * Generates original, royalty-free procedural WAV sound effects (pop, whoosh, boing, chime, sting).
 */
function ensureSfxLibrary(): Record<Exclude<CartoonSfxType, 'none'>, string> {
  const { sfxDir } = getCartoonStorage();
  const sampleRate = 22050;

  const writeWav = (filename: string, samples: Float32Array) => {
    const outPath = path.join(sfxDir, filename);
    if (fs.existsSync(outPath)) return `/uploads/cartoon-studio/sfx/${filename}`;
    const numSamples = samples.length;
    const buffer = Buffer.alloc(44 + numSamples * 2);
    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(36 + numSamples * 2, 4);
    buffer.write('WAVE', 8);
    buffer.write('fmt ', 12);
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20); // PCM
    buffer.writeUInt16LE(1, 22); // Mono
    buffer.writeUInt32LE(sampleRate, 24);
    buffer.writeUInt32LE(sampleRate * 2, 28);
    buffer.writeUInt16LE(2, 32);
    buffer.writeUInt16LE(16, 34);
    buffer.write('data', 36);
    buffer.writeUInt32LE(numSamples * 2, 40);
    for (let i = 0; i < numSamples; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      buffer.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
    }
    fs.writeFileSync(outPath, buffer);
    return `/uploads/cartoon-studio/sfx/${filename}`;
  };

  // 1. Pop (0.14s)
  const popN = Math.floor(sampleRate * 0.14);
  const pop = new Float32Array(popN);
  for (let i = 0; i < popN; i++) {
    const t = i / sampleRate;
    const freq = 350 + 650 * (t / 0.14);
    const env = Math.exp(-t * 28);
    pop[i] = Math.sin(2 * Math.PI * freq * t) * env * 0.65;
  }

  // 2. Whoosh (0.28s)
  const whooshN = Math.floor(sampleRate * 0.28);
  const whoosh = new Float32Array(whooshN);
  let lp = 0;
  for (let i = 0; i < whooshN; i++) {
    const t = i / sampleRate;
    const env = Math.sin((Math.PI * t) / 0.28);
    const noise = Math.random() * 2 - 1;
    lp = lp * 0.82 + noise * 0.18;
    whoosh[i] = lp * env * 0.55;
  }

  // 3. Boing (0.35s)
  const boingN = Math.floor(sampleRate * 0.35);
  const boing = new Float32Array(boingN);
  for (let i = 0; i < boingN; i++) {
    const t = i / sampleRate;
    const freq = 240 + Math.sin(t * 28) * 65 + t * 180;
    const env = Math.exp(-t * 7);
    boing[i] = Math.sin(2 * Math.PI * freq * t) * env * 0.55;
  }

  // 4. Chime (0.45s)
  const chimeN = Math.floor(sampleRate * 0.45);
  const chime = new Float32Array(chimeN);
  for (let i = 0; i < chimeN; i++) {
    const t = i / sampleRate;
    const env = Math.exp(-t * 6.5);
    chime[i] =
      (Math.sin(2 * Math.PI * 880 * t) * 0.5 + Math.sin(2 * Math.PI * 1320 * t) * 0.35) *
      env *
      0.5;
  }

  // 5. Reaction Sting (0.32s)
  const stingN = Math.floor(sampleRate * 0.32);
  const sting = new Float32Array(stingN);
  for (let i = 0; i < stingN; i++) {
    const t = i / sampleRate;
    const freq = t < 0.16 ? 520 : 780;
    const env = Math.exp(-((t % 0.16) * 14));
    sting[i] = Math.sin(2 * Math.PI * freq * t) * env * 0.5;
  }

  return {
    pop: writeWav('pop.wav', pop),
    whoosh: writeWav('whoosh.wav', whoosh),
    boing: writeWav('boing.wav', boing),
    chime: writeWav('chime.wav', chime),
    sting: writeWav('sting.wav', sting),
  };
}

function probeAudioDuration(filePath: string): Promise<number> {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, meta) => {
      if (err || !meta?.format?.duration) {
        resolve(2.5);
        return;
      }
      const d = Number(meta.format.duration);
      resolve(Number.isFinite(d) && d > 0.2 ? Number(d.toFixed(2)) : 2.5);
    });
  });
}

/**
 * Extracts per-frame RMS amplitude envelope (0..1) at 30fps using ffmpeg raw PCM decode.
 */
async function extractVolumeEnvelope(filePath: string, fps = 30): Promise<number[]> {
  return new Promise((resolve) => {
    const sampleRate = 8000;
    const samplesPerFrame = Math.floor(sampleRate / fps);
    const bin = ffmpegPath && fs.existsSync(ffmpegPath) ? ffmpegPath : 'ffmpeg';
    const child = spawn(bin, [
      '-i',
      filePath,
      '-ac',
      '1',
      '-ar',
      String(sampleRate),
      '-f',
      'f32le',
      '-loglevel',
      'error',
      'pipe:1',
    ]);

    const chunks: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => chunks.push(d));
    child.on('error', () => resolve([]));
    child.on('close', () => {
      const buf = Buffer.concat(chunks);
      const totalFloats = Math.floor(buf.length / 4);
      if (totalFloats === 0) {
        resolve([]);
        return;
      }
      const rmsPerFrame: number[] = [];
      let maxRms = 0.001;
      for (let offset = 0; offset < totalFloats; offset += samplesPerFrame) {
        const end = Math.min(totalFloats, offset + samplesPerFrame);
        let sumSq = 0;
        for (let i = offset; i < end; i++) {
          const v = buf.readFloatLE(i * 4);
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, end - offset));
        if (rms > maxRms) maxRms = rms;
        rmsPerFrame.push(rms);
      }
      // Normalize to 0..1 with noise gate
      const normalized = rmsPerFrame.map((r) => {
        const n = r / Math.max(0.05, maxRms);
        return n < 0.08 ? 0 : Number(Math.min(1, n * 1.15).toFixed(3));
      });
      resolve(normalized);
    });
  });
}

function resolveLocalUploadPath(urlPath: string): string | null {
  if (!urlPath) return null;
  if (urlPath.startsWith('/uploads/')) {
    const rel = urlPath.replace(/^\/uploads\//, '');
    const p1 = path.join(config.storage.uploadDir, rel);
    if (fs.existsSync(p1)) return p1;
    const p2 = path.resolve(process.cwd(), '../uploads', rel);
    if (fs.existsSync(p2)) return p2;
  }
  return null;
}

function checkContentSafety(scriptText: string, channelName: string): string[] {
  const warnings: string[] = [];
  const combined = `${scriptText} ${channelName}`.toLowerCase();
  const blockedPatterns = [
    /\b(religion|muslim|hindu|christian|islam|allah|jesus|bhagwan)\b.*\b(mock|stupid|idiot|joke|funny)\b/i,
    /\b(gopal\s*bhar|motu\s*patlu|chhota\s*bheem|doraemon|shinchan)\b/i,
  ];
  if (blockedPatterns[0].test(combined)) {
    warnings.push('Rule check: Avoid jokes that mock any religion or community.');
  }
  if (blockedPatterns[1].test(combined)) {
    warnings.push('Rule check: Use original characters and channel names only (do not copy existing creators).');
  }
  return warnings;
}

// GET /api/cartoon-studio/projects
router.get('/projects', (_req: Request, res: Response) => {
  ensureSfxLibrary();
  const projects = readProjects();
  res.json({ success: true, data: projects });
});

// POST /api/cartoon-studio/projects
router.post('/projects', (req: Request, res: Response) => {
  const body = req.body as Partial<CartoonProjectDto>;
  const projects = readProjects();
  const now = new Date().toISOString();
  const id = body.id || `cartoon_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  const existingIdx = projects.findIndex((p) => p.id === id);
  const project: CartoonProjectDto = {
    id,
    title: body.title || 'Untitled Cartoon',
    format: body.format === 'long' ? 'long' : 'short',
    channelName: body.channelName || 'গল্পের ঝুলি',
    hookTitle: body.hookTitle || body.title || 'মজার কার্টুন গল্প!',
    hookSubtitle: body.hookSubtitle || '',
    endCardText: body.endCardText || 'ভিডিওটি ভালো লাগলে লাইক, কমেন্ট ও সাবস্ক্রাইব করুন!',
    backgroundTheme: body.backgroundTheme || 'tea-stall',
    customBackgroundUrl: body.customBackgroundUrl,
    effects: body.effects,
    genre: body.genre,
    scriptText: body.scriptText || '',
    shotListApproved: Boolean(body.shotListApproved),
    characters: Array.isArray(body.characters) ? body.characters : [],
    shots: Array.isArray(body.shots) ? body.shots : [],
    renderedVideoUrl: body.renderedVideoUrl,
    qaFrames: body.qaFrames,
    createdAt: existingIdx >= 0 ? projects[existingIdx].createdAt : now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    projects[existingIdx] = project;
  } else {
    projects.unshift(project);
  }
  writeProjects(projects);
  res.json({ success: true, data: project });
});

// DELETE /api/cartoon-studio/projects/:id
router.delete('/projects/:id', (req: Request, res: Response) => {
  const projects = readProjects().filter((p) => p.id !== req.params.id);
  writeProjects(projects);
  res.json({ success: true });
});

// POST /api/cartoon-studio/parse-script
router.post('/parse-script', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { scriptText, channelName = '' } = req.body as {
      scriptText: string;
      channelName?: string;
    };

    if (!scriptText || !scriptText.trim()) {
      return res.status(400).json({ success: false, error: 'scriptText is required' });
    }

    const sfxMap = ensureSfxLibrary();
    const warnings = checkContentSafety(scriptText, channelName);

    const rawLines = scriptText
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    const parsedLines = rawLines.map((raw, idx) => {
      const colonIdx = raw.indexOf(':');
      if (colonIdx > 0 && colonIdx < 40) {
        return {
          index: idx,
          speaker: raw.slice(0, colonIdx).trim(),
          line: raw.slice(colonIdx + 1).trim(),
        };
      }
      return {
        index: idx,
        speaker: idx % 2 === 0 ? 'রাহুল' : 'মিনা',
        line: raw,
      };
    });

    // Heuristic expression/camera/sfx assignment (optionally enhanced by LLM)
    const shots: CartoonShotDto[] = parsedLines.map((item, idx) => {
      const text = item.line;
      let expression: CartoonExpression = 'neutral';
      let camera: CartoonCamera = idx === 0 ? 'wide' : idx % 3 === 1 ? 'medium' : 'wide';
      let sfx: CartoonSfxType = idx === 0 ? 'whoosh' : 'none';

      if (/[!]|কী|সত্যি|অবাক|হায়|ওরে/i.test(text)) {
        expression = 'surprised';
        camera = 'close';
        sfx = 'sting';
      } else if (/😂|হা|হাহা|মজা|দারুণ|হাসি/i.test(text)) {
        expression = 'laughing';
        camera = 'close';
        sfx = 'chime';
      } else if (/\?|কেন|ভাবছি|বুঝলাম না/i.test(text)) {
        expression = 'thinking';
        camera = 'medium';
        sfx = 'pop';
      } else if (/রাগ|বিরক্ত|ধ্যাত|ধুর/i.test(text)) {
        expression = 'angry';
        camera = 'close';
        sfx = 'boing';
      } else if (/দুঃখ|মন খারাপ|কষ্ট/i.test(text)) {
        expression = 'sad';
        camera = 'medium';
      } else if (/ভালো|খুশি|ধন্যবাদ|চমৎকার/i.test(text)) {
        expression = 'happy';
        sfx = 'pop';
      }

      const wordCount = text.split(/\s+/).filter(Boolean).length;
      const estimatedSeconds = Number(Math.max(1.8, Math.min(8.0, wordCount * 0.42 + 0.6)).toFixed(2));

      return {
        id: `shot_${idx + 1}_${Date.now()}`,
        index: idx,
        speaker: item.speaker,
        line: item.line,
        expression,
        camera,
        seconds: estimatedSeconds,
        sfx,
        sfxUrl: sfx !== 'none' ? sfxMap[sfx] : undefined,
      };
    });

    // Optional LLM refinement if provider is available (fast best-effort)
    try {
      const llm = await getLLMProvider();
      if (llm?.generateText && shots.length <= 25) {
        const prompt = `Analyze these cartoon dialogue lines and return ONLY a JSON array of objects with { "index": number, "expression": "neutral"|"happy"|"surprised"|"angry"|"sad"|"thinking"|"laughing", "camera": "wide"|"medium"|"close", "sfx": "none"|"pop"|"whoosh"|"boing"|"chime"|"sting" }. Cut to "close" on punchlines and strong reactions. Lines:\n${shots
          .map((s) => `${s.index}: ${s.speaker}: ${s.line}`)
          .join('\n')}`;
        const rawResp = await llm.generateText(prompt, 'Return ONLY a valid JSON array.');
        const parsed = safeParseJson<any[]>(rawResp);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const target = shots.find((s) => s.index === item.index);
            if (target) {
              if (item.expression) target.expression = item.expression;
              if (item.camera) target.camera = item.camera;
              if (item.sfx && item.sfx in sfxMap) {
                target.sfx = item.sfx;
                target.sfxUrl = sfxMap[item.sfx as Exclude<CartoonSfxType, 'none'>];
              } else if (item.sfx === 'none') {
                target.sfx = 'none';
                target.sfxUrl = undefined;
              }
            }
          }
        }
      }
    } catch {
      // Heuristic fallback is already solid
    }

    const speakers = Array.from(new Set(shots.map((s) => s.speaker)));
    res.json({
      success: true,
      data: {
        shots,
        speakers,
        warnings,
        sfxLibrary: sfxMap,
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/cartoon-studio/upload-background
router.post(
  '/upload-background',
  upload.single('file'),
  (req: Request, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ success: false, error: 'Background image file is required' });
      }
      const { bgDir } = getCartoonStorage();
      const ext = path.extname(file.originalname) || '.png';
      const safeName = `bg_${Date.now()}${ext}`;
      const destPath = path.join(bgDir, safeName);
      fs.renameSync(file.path, destPath);
      res.json({
        success: true,
        data: {
          backgroundUrl: `/uploads/cartoon-studio/backgrounds/${safeName}`,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/cartoon-studio/upload-voices
router.post(
  '/upload-voices',
  upload.array('files', 60),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const files = (req.files as Express.Multer.File[]) || [];
      const { voiceDir } = getCartoonStorage();
      const shotIndexRaw = req.body.shotIndex;

      const results: {
        originalName: string;
        shotIndex: number | null;
        audioUrl: string;
        durationSeconds: number;
        volumeEnvelope: number[];
      }[] = [];

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const ext = path.extname(f.originalname) || '.mp3';
        const safeName = `voice_${Date.now()}_${i}${ext}`;
        const destPath = path.join(voiceDir, safeName);
        fs.renameSync(f.path, destPath);

        const durationSeconds = await probeAudioDuration(destPath);
        const volumeEnvelope = await extractVolumeEnvelope(destPath, 30);

        // Try to infer 0-based shotIndex from explicit param or leading number in filename (e.g. 01.mp3 -> 0)
        let inferredIndex: number | null = null;
        if (shotIndexRaw !== undefined && files.length === 1) {
          inferredIndex = Number(shotIndexRaw);
        } else {
          const match = f.originalname.match(/(\d+)/);
          if (match) {
            inferredIndex = Math.max(0, Number(match[1]) - 1);
          }
        }

        results.push({
          originalName: f.originalname,
          shotIndex: inferredIndex,
          audioUrl: `/uploads/cartoon-studio/voices/${safeName}`,
          durationSeconds,
          volumeEnvelope,
        });
      }

      res.json({ success: true, data: results });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/cartoon-studio/generate-voices
router.post('/generate-voices', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { shots, speakerVoices } = req.body as {
      shots: { id: string; index: number; speaker: string; line: string; audioUrl?: string }[];
      speakerVoices?: Record<string, string>;
    };

    if (!Array.isArray(shots) || shots.length === 0) {
      return res.status(400).json({ success: false, error: 'shots array is required' });
    }

    const { voiceDir } = getCartoonStorage();
    const updated: {
      id: string;
      audioUrl: string;
      durationSeconds: number;
      volumeEnvelope: number[];
    }[] = [];

    for (const shot of shots) {
      if (shot.audioUrl) continue;
      const voiceStyle =
        (speakerVoices && speakerVoices[shot.speaker]) || 'bn-BD-NabanitaNeural';
      const filename = `tts_${Date.now()}_${shot.index}.mp3`;
      const outPath = path.join(voiceDir, filename);

      if (voiceStyle.startsWith('gemini:')) {
        try {
          await geminiTtsProvider.generateSpeech({
            text: shot.line,
            voiceStyle,
            outputPath: outPath,
            language: 'bn',
          });
        } catch (gemErr: any) {
          logger.warn(
            `[CartoonStudio] Gemini TTS failed (${gemErr?.message}), falling back to EdgeTTS...`
          );
          const fallbackVoice =
            voiceStyle === 'gemini:Aoede' || voiceStyle === 'gemini:Kore'
              ? 'bn-BD-NabanitaNeural'
              : 'bn-BD-PradeepNeural';
          await edgeTtsProvider.generateSpeech({
            text: shot.line,
            voiceStyle: fallbackVoice,
            outputPath: outPath,
            language: 'bn',
          });
        }
      } else {
        await edgeTtsProvider.generateSpeech({
          text: shot.line,
          voiceStyle,
          outputPath: outPath,
          language: voiceStyle.startsWith('en-') ? 'en' : 'bn',
        });
      }
      await new Promise((r) => setTimeout(r, 250));

      const durationSeconds = await probeAudioDuration(outPath);
      const volumeEnvelope = await extractVolumeEnvelope(outPath, 30);

      updated.push({
        id: shot.id,
        audioUrl: `/uploads/cartoon-studio/voices/${filename}`,
        durationSeconds,
        volumeEnvelope,
      });
    }

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

// POST /api/cartoon-studio/render
router.post('/render', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const payload = req.body;
    const jobId = `render_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const sfxMap = ensureSfxLibrary();

    // Ensure sfxUrl is populated for any selected sfx
    if (Array.isArray(payload.shots)) {
      payload.shots = payload.shots.map((s: CartoonShotDto) => ({
        ...s,
        sfxUrl:
          s.sfx && s.sfx !== 'none' && s.sfx in sfxMap
            ? sfxMap[s.sfx as Exclude<CartoonSfxType, 'none'>]
            : undefined,
      }));
    }

    renderJobs.set(jobId, {
      id: jobId,
      status: 'bundling',
      progress: 5,
      message: 'Bundling Remotion cartoon composition...',
    });

    // Run Remotion bundle + render asynchronously
    (async () => {
      try {
        const { bundle } = await import('@remotion/bundler');
        const { renderMedia, selectComposition } = await import('@remotion/renderer');

        const entryPoint = path.resolve(process.cwd(), '../frontend/src/remotion/index.ts');
        if (!cachedServeUrl) {
          cachedServeUrl = await bundle({
            entryPoint,
            onProgress: (p: number) => {
              const job = renderJobs.get(jobId);
              if (job) {
                job.progress = Math.round(5 + p * 0.2);
              }
            },
          });
        }

        const assetBaseUrl = `http://localhost:${config.port}`;
        const inputProps = {
          ...payload,
          fps: 30,
          hookDurationSec: 1.5,
          endCardDurationSec: 2.5,
          assetBaseUrl,
        };

        renderJobs.set(jobId, {
          id: jobId,
          status: 'rendering',
          progress: 25,
          message: 'Selecting Remotion composition...',
        });

        const composition = await selectComposition({
          serveUrl: cachedServeUrl,
          id: 'CartoonVideo',
          inputProps,
        });

        const { renderDir } = getCartoonStorage();
        const projectFolder = path.join(renderDir, payload.projectId || jobId);
        if (!fs.existsSync(projectFolder)) fs.mkdirSync(projectFolder, { recursive: true });

        const outFilename = payload.format === 'long' ? 'long.mp4' : 'short.mp4';
        const outputLocation = path.join(projectFolder, outFilename);

        await renderMedia({
          composition,
          serveUrl: cachedServeUrl,
          codec: 'h264',
          outputLocation,
          inputProps,
          onProgress: ({ progress }: { progress: number }) => {
            const job = renderJobs.get(jobId);
            if (job) {
              job.status = 'rendering';
              job.progress = Math.round(25 + progress * 65);
              job.message = `Rendering ${outFilename} (${Math.round(progress * 100)}%)...`;
            }
          },
        });

        // Step: Extract QA frames with FFmpeg to verify Bangla letters, cropping & lip timing
        renderJobs.set(jobId, {
          id: jobId,
          status: 'extracting_qa',
          progress: 92,
          message: 'Extracting QA frames for Bangla text, cropping & lip-sync check...',
        });

        const qaDir = path.join(projectFolder, 'qa_frames');
        if (!fs.existsSync(qaDir)) fs.mkdirSync(qaDir, { recursive: true });

        const totalDur = await probeAudioDuration(outputLocation);
        const samplePoints = [
          { label: 'Hook Card (0.8s)', timestampSec: Math.min(0.8, totalDur * 0.1) },
          { label: 'Shot 1 Dialogue', timestampSec: Math.min(2.4, totalDur * 0.3) },
          { label: 'Mid Reaction / Lip-Sync', timestampSec: Number((totalDur * 0.55).toFixed(2)) },
          { label: 'Late Shot', timestampSec: Number((totalDur * 0.78).toFixed(2)) },
          { label: 'End Card', timestampSec: Math.max(0.5, Number((totalDur - 0.8).toFixed(2))) },
        ];

        const qaFrames: { label: string; timestampSec: number; url: string }[] = [];
        for (let i = 0; i < samplePoints.length; i++) {
          const sp = samplePoints[i];
          const frameName = `qa_${i + 1}.png`;
          const framePath = path.join(qaDir, frameName);
          await new Promise<void>((resolve) => {
            ffmpeg(outputLocation)
              .seekInput(sp.timestampSec)
              .frames(1)
              .output(framePath)
              .on('end', () => resolve())
              .on('error', () => resolve())
              .run();
          });
          if (fs.existsSync(framePath)) {
            qaFrames.push({
              label: sp.label,
              timestampSec: sp.timestampSec,
              url: `/renders/cartoon-studio/${payload.projectId || jobId}/qa_frames/${frameName}`,
            });
          }
        }

        const videoUrl = `/renders/cartoon-studio/${payload.projectId || jobId}/${outFilename}`;
        renderJobs.set(jobId, {
          id: jobId,
          status: 'completed',
          progress: 100,
          message: `Rendered ${outFilename} successfully!`,
          videoUrl,
          qaFrames,
        });
      } catch (err: any) {
        logger.error('Cartoon Studio render failed:', err);
        renderJobs.set(jobId, {
          id: jobId,
          status: 'failed',
          progress: 0,
          message: 'Render failed',
          error: err?.message || String(err),
        });
      }
    })();

    res.json({ success: true, data: { jobId } });
  } catch (err) {
    next(err);
  }
});

// GET /api/cartoon-studio/render-status/:jobId
router.get('/render-status/:jobId', (req: Request, res: Response) => {
  const job = renderJobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ success: false, error: 'Render job not found' });
  }
  res.json({ success: true, data: job });
});

export default router;
