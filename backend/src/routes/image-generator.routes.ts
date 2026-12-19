import { Router, Request, Response, NextFunction } from 'express';
import { CloudflareImageProvider } from '../providers/image/cloudflare.image.provider.js';
import { ffmpeg } from '../services/ffmpeg.service.js';
import { upload } from '../middlewares/upload.middleware.js';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import path from 'path';
import fs from 'fs';

const router = Router();
const cloudflareProvider = new CloudflareImageProvider();
const SCHNELL_MODEL = '@cf/black-forest-labs/flux-1-schnell';

const LOGO_PRESETS: Record<string, { id: string; label: string; filename: string }> = {
  fisfisbangla: {
    id: 'fisfisbangla',
    label: '@fisfisbangla',
    filename: 'fisfis_cover.jpg',
  },
  rongintoon: {
    id: 'rongintoon',
    label: 'রঙিনটুন (@rongintoon)',
    filename: 'rongintoon_cover.jpg',
  },
};

function resolveOutroLogoPath(filename: string): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'assets/outro', filename),
    path.resolve(process.cwd(), 'backend/assets/outro', filename),
    path.resolve(config.storage.uploadDir, '../assets/outro', filename),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function safeUnlink(filePath?: string | null) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

function renderCleanBrandedImage(params: {
  basePath: string;
  logoPath: string | null;
  outputPath: string;
  baseWidth: number;
  logoXPercent: number;
  logoYPercent: number;
  logoSizePercent: number;
  logoShape: 'original' | 'rounded' | 'circle';
  logoOpacity: number;
  stripMetadata: boolean;
  outputFormat: 'png' | 'jpg';
}): Promise<void> {
  const {
    basePath,
    logoPath,
    outputPath,
    baseWidth,
    logoXPercent,
    logoYPercent,
    logoSizePercent,
    logoShape,
    logoOpacity,
    stripMetadata,
    outputFormat,
  } = params;

  return new Promise((resolve, reject) => {
    const cmd = ffmpeg(basePath);
    const outputOpts: string[] = ['-frames:v', '1'];

    if (stripMetadata) {
      outputOpts.push('-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact');
    }
    if (outputFormat === 'jpg') {
      outputOpts.push('-q:v', '2');
    }

    if (logoPath) {
      cmd.input(logoPath);
      const targetLogoW = Math.max(24, Math.min(baseWidth, Math.round((baseWidth * logoSizePercent) / 100)));
      const clampedW = targetLogoW % 2 === 0 ? targetLogoW : targetLogoW - 1;
      const xFrac = (Math.max(0, Math.min(100, logoXPercent)) / 100).toFixed(4);
      const yFrac = (Math.max(0, Math.min(100, logoYPercent)) / 100).toFixed(4);
      const alpha = Math.max(0.15, Math.min(1, logoOpacity)).toFixed(2);

      let logoChain = '';
      if (logoShape === 'circle') {
        logoChain =
          `[1:v]crop=min(iw\\,ih):min(iw\\,ih),scale=${clampedW}:${clampedW},format=rgba,` +
          `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':` +
          `a='if(lte((X-W/2)*(X-W/2)+(Y-H/2)*(Y-H/2),(W/2-1)*(W/2-1)),alpha(X,Y)*${alpha},0)'[lg]`;
      } else if (logoShape === 'rounded') {
        logoChain =
          `[1:v]scale=${clampedW}:-2,format=rgba,` +
          `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':` +
          `a='if(lte(pow(max(0,abs(X-W/2)-(W/2-min(W,H)*0.18)),2)+pow(max(0,abs(Y-H/2)-(H/2-min(W,H)*0.18)),2),pow(min(W,H)*0.18,2)),alpha(X,Y)*${alpha},0)'[lg]`;
      } else {
        logoChain = `[1:v]scale=${clampedW}:-2,format=rgba,colorchannelmixer=aa=${alpha}[lg]`;
      }

      cmd.complexFilter([
        `[0:v]scale=iw:ih[base]`,
        logoChain,
        `[base][lg]overlay=x=W*${xFrac}-w/2:y=H*${yFrac}-h/2:format=auto`,
      ]);
    } else {
      cmd.videoFilters(['scale=iw:ih']);
    }

    cmd
      .outputOptions(outputOpts)
      .output(outputPath)
      .on('end', () => resolve())
      .on('error', (err, _stdout, stderr) => {
        logger.error('[ImageGenerator] Clean/brand thumbnail FFmpeg failed:', stderr || err.message);
        reject(err);
      })
      .run();
  });
}

export interface StandaloneImageItem {
  id: string;
  filename: string;
  url: string;
  prompt: string;
  rawPrompt: string;
  style: string;
  aspectRatio: string;
  width: number;
  height: number;
  steps: number;
  model: string;
  fileSizeBytes: number;
  createdAt: string;
}

const PRESET_RATIOS: Record<string, { width: number; height: number }> = {
  '1:1': { width: 1024, height: 1024 },
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 720, height: 1280 },
  '4:5': { width: 896, height: 1120 },
  '4:3': { width: 1152, height: 864 },
  '3:4': { width: 864, height: 1152 },
  '3:2': { width: 1200, height: 800 },
  '2:3': { width: 800, height: 1200 },
  '21:9': { width: 1512, height: 648 },
};

function makeEven(n: number): number {
  const clamped = Math.max(256, Math.min(2048, Math.round(n)));
  return clamped % 2 === 0 ? clamped : clamped - 1;
}

/**
 * Resolves any preset ratio ("16:9", "9:16", "4:5", ...), dynamic ratio string ("16:10", "5:4"),
 * or custom pixel width/height into clean even pixel dimensions.
 */
export function resolveDynamicDimensions(
  aspectRatio = '1:1',
  customWidth?: number,
  customHeight?: number
): { width: number; height: number; normalizedRatio: string } {
  const trimmed = (aspectRatio || '1:1').trim();

  if (trimmed.toLowerCase() === 'custom' && customWidth && customHeight && customWidth > 0 && customHeight > 0) {
    const w = makeEven(customWidth);
    const h = makeEven(customHeight);
    return { width: w, height: h, normalizedRatio: `${w}x${h}` };
  }

  if (PRESET_RATIOS[trimmed]) {
    return { ...PRESET_RATIOS[trimmed], normalizedRatio: trimmed };
  }

  // Parse arbitrary "W:H" ratio dynamically (e.g., "16:10", "5:4", "7:3")
  const match = trimmed.match(/^(\d+(?:\.\d+)?)\s*[:/xX]\s*(\d+(?:\.\d+)?)$/);
  if (match) {
    const rw = parseFloat(match[1]);
    const rh = parseFloat(match[2]);
    if (rw > 0 && rh > 0) {
      const targetPixels = 1024 * 1024;
      const scale = Math.sqrt(targetPixels / (rw * rh));
      let w = makeEven(rw * scale);
      let h = makeEven(rh * scale);
      // Cap long edge to 1536 while preserving ratio cleanly
      const maxEdge = Math.max(w, h);
      if (maxEdge > 1536) {
        const shrink = 1536 / maxEdge;
        w = makeEven(w * shrink);
        h = makeEven(h * shrink);
      }
      return { width: w, height: h, normalizedRatio: `${rw}:${rh}` };
    }
  }

  return { width: 1024, height: 1024, normalizedRatio: '1:1' };
}

function getStoragePaths() {
  const dir = path.join(config.storage.uploadDir, 'image-generator');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const historyFile = path.join(dir, 'history.json');
  return { dir, historyFile };
}

function readHistory(): StandaloneImageItem[] {
  const { dir, historyFile } = getStoragePaths();
  if (!fs.existsSync(historyFile)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(historyFile, 'utf-8'));
    if (!Array.isArray(raw)) return [];
    // Filter to items whose files still exist
    return raw.filter((item: StandaloneImageItem) => item?.filename && fs.existsSync(path.join(dir, item.filename)));
  } catch {
    return [];
  }
}

function writeHistory(items: StandaloneImageItem[]) {
  const { historyFile } = getStoragePaths();
  fs.writeFileSync(historyFile, JSON.stringify(items, null, 2), 'utf-8');
}

function probeImageSize(filePath: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, meta) => {
      const stream = meta?.streams?.find((s) => s.width && s.height);
      if (!err && stream?.width && stream?.height) {
        resolve({ width: stream.width, height: stream.height });
      } else {
        resolve({ width: 1024, height: 1024 });
      }
    });
  });
}

function cropAndScaleImage(inputPath: string, outputPath: string, targetWidth: number, targetHeight: number): Promise<void> {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .videoFilters([
        `scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=increase`,
        `crop=${targetWidth}:${targetHeight}`,
        'setsar=1',
      ])
      .outputOptions(['-frames:v', '1'])
      .output(outputPath)
      .on('end', () => resolve())
      .on('error', (err) => reject(err))
      .run();
  });
}

// Check FLUX.1 Schnell readiness
router.get('/status', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const pool = await cloudflareProvider.getCredentialPool();
    res.json({
      success: true,
      data: {
        isConfigured: pool.length > 0,
        keyCount: pool.length,
        provider: 'Cloudflare Workers AI',
        model: SCHNELL_MODEL,
        presets: Object.entries(PRESET_RATIOS).map(([ratio, dims]) => ({
          ratio,
          width: dims.width,
          height: dims.height,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

// List standalone generated images
router.get('/history', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const items = readHistory();
    res.json({ success: true, data: items });
  } catch (error) {
    next(error);
  }
});

// Generate a standalone image with FLUX.1 Schnell + dynamic aspect ratio
router.post('/generate', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const {
      prompt,
      aspectRatio = '1:1',
      customWidth,
      customHeight,
      style = 'None',
      steps = 4,
    } = req.body || {};

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ success: false, error: 'Prompt is required' });
    }

    const rawPrompt = prompt.trim();
    const { width, height, normalizedRatio } = resolveDynamicDimensions(
      aspectRatio,
      customWidth ? Number(customWidth) : undefined,
      customHeight ? Number(customHeight) : undefined
    );

    const styleSuffix = style && style !== 'None' ? `, ${style}` : '';
    const finalPrompt = `${rawPrompt}${styleSuffix}`.substring(0, 2048);
    const safeSteps = Math.min(8, Math.max(1, Math.round(Number(steps) || 4)));

    const { dir } = getStoragePaths();
    const id = `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const rawTempPath = path.join(dir, `${id}_raw.png`);
    const finalFilename = `${id}.png`;
    const finalPath = path.join(dir, finalFilename);

    logger.info(`[ImageGenerator] Generating ${normalizedRatio} (${width}x${height}) with ${SCHNELL_MODEL}, steps=${safeSteps}`);

    await cloudflareProvider.generateImage({
      prompt: finalPrompt,
      aspectRatio: normalizedRatio,
      model: SCHNELL_MODEL,
      steps: safeSteps,
      outputPath: rawTempPath,
    });

    const probed = await probeImageSize(rawTempPath);
    if (probed.width !== width || probed.height !== height) {
      await cropAndScaleImage(rawTempPath, finalPath, width, height);
      try {
        fs.unlinkSync(rawTempPath);
      } catch {}
    } else {
      fs.renameSync(rawTempPath, finalPath);
    }

    const stats = fs.statSync(finalPath);
    const entry: StandaloneImageItem = {
      id,
      filename: finalFilename,
      url: `/uploads/image-generator/${finalFilename}`,
      prompt: finalPrompt,
      rawPrompt,
      style: style || 'None',
      aspectRatio: normalizedRatio,
      width,
      height,
      steps: safeSteps,
      model: SCHNELL_MODEL,
      fileSizeBytes: stats.size,
      createdAt: new Date().toISOString(),
    };

    const history = readHistory();
    history.unshift(entry);
    writeHistory(history.slice(0, 100));

    res.status(201).json({ success: true, data: entry });
  } catch (error) {
    next(error);
  }
});

// List available channel logo presets
router.get('/logo-presets', (_req: Request, res: Response) => {
  const presets = Object.values(LOGO_PRESETS)
    .filter((p) => Boolean(resolveOutroLogoPath(p.filename)))
    .map((p) => ({
      id: p.id,
      label: p.label,
      url: `/api/image-generator/logo-presets/${p.id}/file`,
    }));
  res.json({ success: true, data: presets });
});

// Serve a preset logo asset file for live canvas preview
router.get('/logo-presets/:id/file', (req: Request, res: Response) => {
  const preset = LOGO_PRESETS[req.params.id];
  if (!preset) {
    return res.status(404).json({ success: false, error: 'Logo preset not found' });
  }
  const filePath = resolveOutroLogoPath(preset.filename);
  if (!filePath) {
    return res.status(404).json({ success: false, error: 'Logo preset file missing on disk' });
  }
  res.sendFile(filePath);
});

// Strip EXIF/AI metadata and optionally composite a channel logo at custom manual X/Y coordinates
router.post(
  '/brand-thumbnail',
  upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'logo', maxCount: 1 },
  ]),
  async (req: Request, res: Response, next: NextFunction) => {
    const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const uploadedImage = files.image?.[0];
    const uploadedLogo = files.logo?.[0];

    try {
      const {
        sourceImageId,
        logoPreset = 'none',
        logoXPercent = '85',
        logoYPercent = '86',
        logoSizePercent = '18',
        logoShape = 'rounded',
        logoOpacity = '1',
        stripMetadata = 'true',
        outputFormat = 'png',
      } = req.body || {};

      let basePath: string | null = uploadedImage?.path || null;
      let basePromptLabel = uploadedImage ? `Branded Thumbnail (${uploadedImage.originalname})` : 'Branded Thumbnail';

      if (!basePath && sourceImageId) {
        const history = readHistory();
        const found = history.find((it) => it.id === String(sourceImageId));
        if (found) {
          const { dir } = getStoragePaths();
          const candidate = path.join(dir, path.basename(found.filename));
          if (fs.existsSync(candidate)) {
            basePath = candidate;
            basePromptLabel = `Branded: ${found.rawPrompt || found.prompt}`;
          }
        }
      }

      if (!basePath || !fs.existsSync(basePath)) {
        return res.status(400).json({
          success: false,
          error: 'Please upload a thumbnail image or select one from the gallery.',
        });
      }

      let logoPath: string | null = null;
      let logoLabel = 'None';
      const presetKey = String(logoPreset || 'none').trim();
      if (presetKey === 'custom') {
        if (!uploadedLogo?.path || !fs.existsSync(uploadedLogo.path)) {
          return res.status(400).json({
            success: false,
            error: 'Custom logo selected, please upload a logo file.',
          });
        }
        logoPath = uploadedLogo.path;
        logoLabel = 'Custom Logo';
      } else if (presetKey !== 'none' && LOGO_PRESETS[presetKey]) {
        logoPath = resolveOutroLogoPath(LOGO_PRESETS[presetKey].filename);
        if (!logoPath) {
          return res.status(404).json({
            success: false,
            error: `Preset logo asset for ${presetKey} not found on disk.`,
          });
        }
        logoLabel = LOGO_PRESETS[presetKey].label;
      }

      const shouldStrip = String(stripMetadata).toLowerCase() !== 'false';
      const fmt: 'png' | 'jpg' = String(outputFormat).toLowerCase() === 'jpg' ? 'jpg' : 'png';
      const safeShape: 'original' | 'rounded' | 'circle' =
        logoShape === 'circle' || logoShape === 'original' ? logoShape : 'rounded';
      const xPct = Number.isFinite(Number(logoXPercent)) ? Number(logoXPercent) : 85;
      const yPct = Number.isFinite(Number(logoYPercent)) ? Number(logoYPercent) : 86;
      const sizePct = Number.isFinite(Number(logoSizePercent))
        ? Math.max(5, Math.min(60, Number(logoSizePercent)))
        : 18;
      const opacity = Number.isFinite(Number(logoOpacity))
        ? Math.max(0.15, Math.min(1, Number(logoOpacity)))
        : 1;

      const baseSize = await probeImageSize(basePath);
      const { dir } = getStoragePaths();
      const id = `thumb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const finalFilename = `${id}.${fmt}`;
      const finalPath = path.join(dir, finalFilename);

      await renderCleanBrandedImage({
        basePath,
        logoPath,
        outputPath: finalPath,
        baseWidth: baseSize.width,
        logoXPercent: xPct,
        logoYPercent: yPct,
        logoSizePercent: sizePct,
        logoShape: safeShape,
        logoOpacity: opacity,
        stripMetadata: shouldStrip,
        outputFormat: fmt,
      });

      const outSize = await probeImageSize(finalPath);
      const stats = fs.statSync(finalPath);
      const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
      const g = gcd(outSize.width, outSize.height) || 1;
      const ratioStr = `${Math.round(outSize.width / g)}:${Math.round(outSize.height / g)}`;

      const entry: StandaloneImageItem = {
        id,
        filename: finalFilename,
        url: `/uploads/image-generator/${finalFilename}`,
        prompt: `${basePromptLabel}${shouldStrip ? ' • Metadata Stripped' : ''}${logoPath ? ` • Logo: ${logoLabel}` : ''}`,
        rawPrompt: basePromptLabel,
        style: logoPath ? `Branded (${logoLabel})` : 'Metadata Cleaned',
        aspectRatio: ratioStr.length <= 7 ? ratioStr : `${outSize.width}x${outSize.height}`,
        width: outSize.width,
        height: outSize.height,
        steps: 1,
        model: 'ffmpeg-clean-brand',
        fileSizeBytes: stats.size,
        createdAt: new Date().toISOString(),
      };

      const history = readHistory();
      history.unshift(entry);
      writeHistory(history.slice(0, 100));

      res.status(201).json({ success: true, data: entry });
    } catch (error) {
      next(error);
    } finally {
      safeUnlink(uploadedImage?.path);
      safeUnlink(uploadedLogo?.path);
    }
  }
);

// Delete a standalone generated image
router.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const history = readHistory();
    const target = history.find((item) => item.id === id);

    if (!target) {
      return res.status(404).json({ success: false, error: 'Image not found' });
    }

    const { dir } = getStoragePaths();
    const filePath = path.join(dir, path.basename(target.filename));
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    writeHistory(history.filter((item) => item.id !== id));
    res.json({ success: true, message: 'Image deleted' });
  } catch (error) {
    next(error);
  }
});

export default router;
