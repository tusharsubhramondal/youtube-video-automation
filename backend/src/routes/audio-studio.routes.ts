import { Router, Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { execFile, spawn } from 'child_process';
import axios from 'axios';
import { ffmpeg, ffmpegPath } from '../services/ffmpeg.service.js';
import { upload } from '../middlewares/upload.middleware.js';
import { config } from '../config/index.js';
import { prisma } from '../services/prisma.service.js';
import { logger } from '../utils/logger.js';
import { resolveAssetLocalPath } from '../utils/storage.util.js';

const router = Router();

export interface SilencePausePoint {
  startSec: number;
  endSec: number;
  midSec: number;
  durationSec: number;
  label: string;
}

export interface AudioSegmentSpec {
  startSec: number;
  endSec: number;
}

export interface AudioStudioItem {
  id: string;
  title: string;
  kind: 'source' | 'cut' | 'merged';
  sourceId?: string;
  format: string;
  filename: string;
  url: string;
  durationSeconds: number;
  fileSizeBytes: number;
  segments?: AudioSegmentSpec[];
  detectedPauses?: SilencePausePoint[];
  transcript?: string;
  createdAt: string;
}

function getAudioStudioStorage() {
  const dir = path.join(config.storage.uploadDir, 'audio-studio');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const historyFile = path.join(dir, 'history.json');
  return { dir, historyFile };
}

function readAudioHistory(): AudioStudioItem[] {
  const { historyFile } = getAudioStudioStorage();
  if (!fs.existsSync(historyFile)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(historyFile, 'utf-8'));
    if (!Array.isArray(raw)) return [];
    return raw.filter((item: AudioStudioItem) => {
      const local = item?.url ? resolveAssetLocalPath(item.url) : null;
      return Boolean(local && fs.existsSync(local));
    });
  } catch {
    return [];
  }
}

function writeAudioHistory(items: AudioStudioItem[]) {
  const { historyFile } = getAudioStudioStorage();
  fs.writeFileSync(historyFile, JSON.stringify(items.slice(0, 80), null, 2), 'utf-8');
}

export function formatMmSs(seconds: number): string {
  const n = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}

function probeAudioDuration(filePath: string): Promise<number> {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, meta) => {
      if (err) {
        resolve(0);
      } else {
        resolve(Number(Number(meta?.format?.duration || 0).toFixed(2)));
      }
    });
  });
}

async function detectAudioPauses(filePath: string, minSilenceSec = 0.45): Promise<{
  durationSeconds: number;
  pauses: SilencePausePoint[];
}> {
  const durationSeconds = await probeAudioDuration(filePath);
  const bin = ffmpegPath || 'ffmpeg';

  const stderrText = await new Promise<string>((resolve, reject) => {
    const child = spawn(bin, [
      '-i',
      filePath,
      '-af',
      `silencedetect=noise=-32dB:d=${minSilenceSec}`,
      '-f',
      'null',
      '-',
    ]);
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => reject(err));
    child.on('close', () => resolve(stderr));
  });

  const pauses: SilencePausePoint[] = [];
  for (const line of stderrText.split(/\r?\n/)) {
    if (!line.includes('silence_end')) continue;
    const match = line.match(/silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/);
    if (!match) continue;
    const endSec = parseFloat(match[1]);
    const durSec = parseFloat(match[2]);
    const startSec = Math.max(0, endSec - durSec);
    const midSec = Number(((startSec + endSec) / 2).toFixed(2));
    pauses.push({
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      midSec,
      durationSec: Number(durSec.toFixed(2)),
      label: formatMmSs(midSec),
    });
  }

  return { durationSeconds, pauses };
}

async function getFreeGeminiApiKey(): Promise<{ apiKey: string; modelName: string } | null> {
  try {
    const row = await prisma.aIProvider.findUnique({
      where: { providerKey: 'gemini' },
    });
    if (row?.isEnabled && row.apiKey) {
      return {
        apiKey: row.apiKey.trim(),
        modelName: row.modelName || 'gemini-3.5-flash-lite',
      };
    }
  } catch {}

  if (config.ai.geminiApiKey) {
    return {
      apiKey: config.ai.geminiApiKey.trim(),
      modelName: 'gemini-3.5-flash-lite',
    };
  }
  return null;
}

function encodeCompactMp3(inputPath: string, outputPath: string): Promise<void> {
  const bin = ffmpegPath || 'ffmpeg';
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      ['-y', '-i', inputPath, '-ac', '1', '-ar', '24000', '-b:a', '48k', outputPath],
      { timeout: 60000 },
      (err, _stdout, stderr) => {
        if (err) {
          reject(new Error(`Audio compression failed: ${stderr || err.message}`));
        } else {
          resolve();
        }
      }
    );
  });
}

router.get('/history', (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ success: true, data: readAudioHistory() });
  } catch (err) {
    next(err);
  }
});

router.post('/upload', upload.single('audio'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'Audio file is required' });
    }

    const { dir } = getAudioStudioStorage();
    const ext = (path.extname(req.file.originalname) || path.extname(req.file.filename) || '.wav').toLowerCase();
    const id = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const destFilename = `${id}${ext}`;
    const destPath = path.join(dir, destFilename);

    fs.renameSync(req.file.path, destPath);
    const stat = fs.statSync(destPath);
    const durationSeconds = await probeAudioDuration(destPath);
    const cleanTitle = path.basename(req.file.originalname, ext).trim() || id;

    const item: AudioStudioItem = {
      id,
      title: cleanTitle,
      kind: 'source',
      format: ext.replace('.', ''),
      filename: destFilename,
      url: `/uploads/audio-studio/${destFilename}`,
      durationSeconds,
      fileSizeBytes: stat.size,
      createdAt: new Date().toISOString(),
    };

    const history = readAudioHistory();
    history.unshift(item);
    writeAudioHistory(history);

    res.json({ success: true, data: item });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/merge',
  upload.array('audios', 50),
  async (req: Request, res: Response, next: NextFunction) => {
    const uploadedFiles = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];
    const safeRemove = (p?: string) => {
      if (!p) return;
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {}
    };

    try {
      const {
        orderJson,
        sourceIdsJson,
        title,
        gapSeconds = '0.5',
        normalizeVolume = 'true',
        outputFormat = 'wav',
      } = req.body || {};

      const history = readAudioHistory();
      const inputPaths: string[] = [];

      if (orderJson) {
        let parsedOrder: Array<{ type: 'upload' | 'history'; fileIndex?: number; id?: string }> = [];
        try {
          parsedOrder = JSON.parse(String(orderJson));
        } catch {
          return res.status(400).json({ success: false, error: 'Invalid audio order payload.' });
        }

        for (const entry of parsedOrder) {
          if (entry?.type === 'upload' && typeof entry.fileIndex === 'number') {
            const f = uploadedFiles[entry.fileIndex];
            if (f && fs.existsSync(f.path)) {
              inputPaths.push(f.path);
            }
          } else if (entry?.type === 'history' && entry.id) {
            const found = history.find((h) => h.id === String(entry.id));
            const local = found?.url ? resolveAssetLocalPath(found.url) : null;
            if (local && fs.existsSync(local)) {
              inputPaths.push(local);
            }
          }
        }
      } else if (sourceIdsJson) {
        let ids: string[] = [];
        try {
          ids = JSON.parse(String(sourceIdsJson));
        } catch {
          ids = [];
        }
        for (const sid of ids) {
          const found = history.find((h) => h.id === String(sid));
          const local = found?.url ? resolveAssetLocalPath(found.url) : null;
          if (local && fs.existsSync(local)) {
            inputPaths.push(local);
          }
        }
      } else {
        for (const f of uploadedFiles) {
          if (fs.existsSync(f.path)) inputPaths.push(f.path);
        }
      }

      if (inputPaths.length < 2) {
        return res.status(400).json({
          success: false,
          error: 'Please select at least 2 audio clips to merge together.',
        });
      }

      const gap = Math.max(0, Math.min(3, Number(gapSeconds) || 0));
      const shouldNormalize = String(normalizeVolume).toLowerCase() !== 'false';
      const safeExt = String(outputFormat).toLowerCase() === 'mp3' ? 'mp3' : 'wav';

      const mergeId = `merge_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const { dir } = getAudioStudioStorage();
      const outFilename = `${mergeId}.${safeExt}`;
      const outPath = path.join(dir, outFilename);
      const bin = ffmpegPath || 'ffmpeg';

      const args: string[] = ['-y'];
      inputPaths.forEach((p) => {
        args.push('-i', p);
      });

      const filterParts: string[] = [];
      const concatInputs: string[] = [];

      inputPaths.forEach((_p, idx) => {
        const label = `c${idx}`;
        const normFilter = shouldNormalize ? ',loudnorm=I=-16:TP=-1.5:LRA=11' : '';
        filterParts.push(
          `[${idx}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=mono${normFilter},asetpts=PTS-STARTPTS[${label}]`
        );
        concatInputs.push(`[${label}]`);

        if (gap > 0 && idx < inputPaths.length - 1) {
          const gapLabel = `g${idx}`;
          filterParts.push(
            `anullsrc=channel_layout=mono:sample_rate=44100,atrim=duration=${gap.toFixed(3)},asetpts=PTS-STARTPTS[${gapLabel}]`
          );
          concatInputs.push(`[${gapLabel}]`);
        }
      });

      filterParts.push(`${concatInputs.join('')}concat=n=${concatInputs.length}:v=0:a=1[out]`);

      const encodeArgs =
        safeExt === 'mp3' ? ['-c:a', 'libmp3lame', '-b:a', '128k'] : ['-c:a', 'pcm_s16le'];

      args.push('-filter_complex', filterParts.join(';'), '-map', '[out]', ...encodeArgs, outPath);

      await new Promise<void>((resolve, reject) => {
        execFile(bin, args, { timeout: 300000 }, (err, _stdout, stderr) => {
          if (err) {
            logger.error('[AudioStudio] FFmpeg merge failed:', stderr || err.message);
            reject(new Error(`Audio merge failed: ${err.message}`));
          } else {
            resolve();
          }
        });
      });

      const stat = fs.statSync(outPath);
      const durationSeconds = await probeAudioDuration(outPath);
      const mergeTitle =
        String(title || '').trim() || `Merged Audio (${inputPaths.length} Clips • ${formatMmSs(durationSeconds)})`;

      const newItem: AudioStudioItem = {
        id: mergeId,
        title: mergeTitle,
        kind: 'merged',
        format: safeExt,
        filename: outFilename,
        url: `/uploads/audio-studio/${outFilename}`,
        durationSeconds,
        fileSizeBytes: stat.size,
        createdAt: new Date().toISOString(),
      };

      const nextHistory = readAudioHistory();
      nextHistory.unshift(newItem);
      writeAudioHistory(nextHistory);

      res.status(201).json({ success: true, data: newItem });
    } catch (err) {
      next(err);
    } finally {
      uploadedFiles.forEach((f) => safeRemove(f.path));
    }
  }
);

router.post('/cut', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const {
      sourceId,
      segments,
      outputFormat = 'wav',
      title,
      fadeOut = true,
    } = (req.body || {}) as {
      sourceId?: string;
      segments?: AudioSegmentSpec[];
      outputFormat?: 'wav' | 'mp3';
      title?: string;
      fadeOut?: boolean;
    };

    if (!sourceId) {
      return res.status(400).json({ success: false, error: 'sourceId is required' });
    }

    const history = readAudioHistory();
    const sourceItem = history.find((h) => h.id === sourceId);
    if (!sourceItem) {
      return res.status(404).json({ success: false, error: 'Source audio not found' });
    }

    const sourcePath = resolveAssetLocalPath(sourceItem.url);
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      return res.status(404).json({ success: false, error: 'Source audio file missing from disk' });
    }

    const totalDur = sourceItem.durationSeconds || (await probeAudioDuration(sourcePath));
    const rawSegs = Array.isArray(segments) ? segments : [];
    const cleanSegs: AudioSegmentSpec[] = rawSegs
      .map((s) => ({
        startSec: Math.max(0, Number(s.startSec) || 0),
        endSec: Math.min(totalDur > 0 ? totalDur : 99999, Number(s.endSec) || 0),
      }))
      .filter((s) => s.endSec - s.startSec >= 0.4);

    if (cleanSegs.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Please provide at least one valid segment (end time must be greater than start time).',
      });
    }

    const safeExt = outputFormat === 'mp3' ? 'mp3' : 'wav';
    const cutId = `cut_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const { dir } = getAudioStudioStorage();
    const outFilename = `${cutId}.${safeExt}`;
    const outPath = path.join(dir, outFilename);
    const bin = ffmpegPath || 'ffmpeg';

    const sumDur = cleanSegs.reduce((acc, s) => acc + (s.endSec - s.startSec), 0);
    const filterParts: string[] = [];
    const labels: string[] = [];

    cleanSegs.forEach((seg, idx) => {
      const label = `a${idx}`;
      filterParts.push(
        `[0:a]atrim=start=${seg.startSec.toFixed(3)}:end=${seg.endSec.toFixed(3)},asetpts=PTS-STARTPTS[${label}]`
      );
      labels.push(`[${label}]`);
    });

    const concatLabel = cleanSegs.length > 1 ? 'joined' : 'a0';
    if (cleanSegs.length > 1) {
      filterParts.push(`${labels.join('')}concat=n=${cleanSegs.length}:v=0:a=1[${concatLabel}]`);
    }

    if (fadeOut && sumDur > 1.2) {
      const fadeStart = Math.max(0, sumDur - 0.45).toFixed(3);
      filterParts.push(`[${concatLabel}]afade=t=out:st=${fadeStart}:d=0.45[out]`);
    } else {
      filterParts.push(`[${concatLabel}]anull[out]`);
    }

    const encodeArgs =
      safeExt === 'mp3' ? ['-c:a', 'libmp3lame', '-b:a', '128k'] : ['-c:a', 'pcm_s16le'];

    await new Promise<void>((resolve, reject) => {
      execFile(
        bin,
        [
          '-y',
          '-i',
          sourcePath,
          '-filter_complex',
          filterParts.join(';'),
          '-map',
          '[out]',
          ...encodeArgs,
          outPath,
        ],
        { timeout: 120000 },
        (err, _stdout, stderr) => {
          if (err) {
            logger.error('[AudioStudio] FFmpeg cut failed:', stderr || err.message);
            reject(new Error(`Audio cut failed: ${err.message}`));
          } else {
            resolve();
          }
        }
      );
    });

    const stat = fs.statSync(outPath);
    const cutDuration = await probeAudioDuration(outPath);
    const cutTitle =
      (title || '').trim() ||
      `${sourceItem.title} (${formatMmSs(cutDuration)} Cut)`;

    const newItem: AudioStudioItem = {
      id: cutId,
      title: cutTitle,
      kind: 'cut',
      sourceId: sourceItem.id,
      format: safeExt,
      filename: outFilename,
      url: `/uploads/audio-studio/${outFilename}`,
      durationSeconds: cutDuration,
      fileSizeBytes: stat.size,
      segments: cleanSegs,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = readAudioHistory();
    nextHistory.unshift(newItem);
    writeAudioHistory(nextHistory);

    res.json({ success: true, data: newItem });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/detect-pauses', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const history = readAudioHistory();
    const idx = history.findIndex((h) => h.id === id);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Audio item not found' });
    }

    const item = history[idx];
    const localPath = resolveAssetLocalPath(item.url);
    if (!localPath || !fs.existsSync(localPath)) {
      return res.status(404).json({ success: false, error: 'Audio file missing from disk' });
    }

    const { durationSeconds, pauses } = await detectAudioPauses(localPath);
    const updated: AudioStudioItem = {
      ...item,
      durationSeconds: durationSeconds || item.durationSeconds,
      detectedPauses: pauses,
    };
    history[idx] = updated;
    writeAudioHistory(history);

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/transcribe', async (req: Request, res: Response, next: NextFunction) => {
  const tempMp3Path = path.join(
    config.storage.tempDir,
    `aud_stt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp3`
  );

  try {
    const { id } = req.params;
    const {
      maxScenes = 20,
      referenceScript = '',
    } = (req.body || {}) as {
      maxScenes?: number;
      referenceScript?: string;
    };

    const history = readAudioHistory();
    const idx = history.findIndex((h) => h.id === id);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Audio item not found' });
    }

    const item = history[idx];
    const localPath = resolveAssetLocalPath(item.url);
    if (!localPath || !fs.existsSync(localPath)) {
      return res.status(404).json({ success: false, error: 'Audio file missing from disk' });
    }

    // 1. Offline & free FFmpeg pause detection
    const { durationSeconds, pauses } = await detectAudioPauses(localPath);
    const safeTotalDur = durationSeconds || item.durationSeconds || 0;
    const endLabel = formatMmSs(safeTotalDur);

    const geminiCred = await getFreeGeminiApiKey();
    if (!geminiCred) {
      return res.status(400).json({
        success: false,
        error: 'No Gemini API key configured in AI Provider Matrix. Add your free Google AI Studio key first.',
        data: { detectedPauses: pauses, durationSeconds: safeTotalDur },
      });
    }

    // 2. Shrink audio locally to compact 48kbps MP3 so even 10-min WAV stays well under Gemini inline limits
    if (!fs.existsSync(config.storage.tempDir)) {
      fs.mkdirSync(config.storage.tempDir, { recursive: true });
    }
    await encodeCompactMp3(localPath, tempMp3Path);
    const b64Audio = fs.readFileSync(tempMp3Path).toString('base64');

    const safeMaxScenes = Math.min(45, Math.max(4, Number(maxScenes) || 20));
    const majorPauses = pauses
      .filter((p) => p.durationSec >= 0.55)
      .slice(0, 60)
      .map((p) => `${p.label} (pause ${p.durationSec}s)`)
      .join(', ');

    const refBlock = referenceScript.trim()
      ? `\nREFERENCE SCRIPT (use exact Bengali/original spelling from here if it matches what is spoken):\n"""\n${referenceScript.trim().slice(0, 8000)}\n"""\n`
      : '';

    const prompt = `You are a precise audio transcription & timing assistant for short/long story videos.

AUDIO TOTAL DURATION: ${endLabel} (${safeTotalDur.toFixed(2)}s)
DETECTED REAL SILENCE/PAUSE TIMESTAMPS IN THIS AUDIO:
${majorPauses || '(Use natural sentence breaks)'}
${refBlock}
TASK:
Listen carefully to the ENTIRE audio from 00:00 to ${endLabel} and output a timestamped transcript divided into natural scene blocks (target around ${safeMaxScenes} blocks, MUST NOT exceed ${safeMaxScenes} blocks).

STRICT FORMAT RULES:
1. Every block MUST start with an exact range line formatted like:
MM:SS – MM:SS
followed on the next line by the exact spoken text in the original language (if Bengali is spoken, write clean Bengali Unicode script — NEVER Romanized Banglish).
2. Leave one blank line between blocks.
3. Snap EVERY boundary timestamp to the detected real silence/pause timestamps above when possible, starting at 00:00 and ending at ${endLabel} with ZERO gaps or overlaps.
4. Keep every spoken word accurately without skipping or inventing anything.
5. Output ONLY the timestamped transcript blocks — no intro text, no markdown fences, no commentary.`;

    const sanitizedPrimary =
      !geminiCred.modelName ||
      geminiCred.modelName.includes('1.5') ||
      geminiCred.modelName.includes('2.0') ||
      geminiCred.modelName.includes('2.5')
        ? 'gemini-3.5-flash-lite'
        : geminiCred.modelName;

    const candidateModels = Array.from(
      new Set([sanitizedPrimary, 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-flash-lite-latest'])
    );

    let transcriptText = '';
    let lastErr: any = null;

    for (const model of candidateModels) {
      try {
        const resApi = await axios.post(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiCred.apiKey}`,
          {
            contents: [
              {
                parts: [
                  { inlineData: { mimeType: 'audio/mp3', data: b64Audio } },
                  { text: prompt },
                ],
              },
            ],
            generationConfig: {
              maxOutputTokens: 8192,
              temperature: 0.2,
            },
          },
          { timeout: 120000 }
        );
        const text = resApi.data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text && String(text).trim()) {
          transcriptText = String(text)
            .replace(/^```(?:text|markdown)?\s*/i, '')
            .replace(/```$/i, '')
            .trim();
          break;
        }
      } catch (err: any) {
        lastErr = err;
        logger.warn(
          `[AudioStudio] Gemini transcribe failed on ${model}: ${err.response?.data?.error?.message || err.message}`
        );
      }
    }

    if (!transcriptText) {
      const msg =
        lastErr?.response?.data?.error?.message ||
        lastErr?.message ||
        'Gemini could not transcribe this audio';
      return res.status(502).json({
        success: false,
        error: msg,
        data: { detectedPauses: pauses, durationSeconds: safeTotalDur },
      });
    }

    const updated: AudioStudioItem = {
      ...item,
      durationSeconds: safeTotalDur,
      detectedPauses: pauses,
      transcript: transcriptText,
    };
    history[idx] = updated;
    writeAudioHistory(history);

    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  } finally {
    try {
      if (fs.existsSync(tempMp3Path)) fs.unlinkSync(tempMp3Path);
    } catch {}
  }
});

router.delete('/:id', (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const history = readAudioHistory();
    const target = history.find((h) => h.id === id);
    if (!target) {
      return res.status(404).json({ success: false, error: 'Audio item not found' });
    }

    const localPath = resolveAssetLocalPath(target.url);
    if (localPath && fs.existsSync(localPath)) {
      try {
        fs.unlinkSync(localPath);
      } catch {}
    }

    writeAudioHistory(history.filter((h) => h.id !== id));
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
