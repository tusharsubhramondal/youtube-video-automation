import { Router, Request, Response, NextFunction } from 'express';
import { CloudflareImageProvider } from '../providers/image/cloudflare.image.provider.js';
import { ffmpeg } from '../services/ffmpeg.service.js';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import path from 'path';
import fs from 'fs';

const router = Router();
const cloudflareProvider = new CloudflareImageProvider();
const SCHNELL_MODEL = '@cf/black-forest-labs/flux-1-schnell';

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
