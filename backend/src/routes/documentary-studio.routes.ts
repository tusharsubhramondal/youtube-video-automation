import { Router, Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import axios from 'axios';
import { ffmpeg } from '../services/ffmpeg.service.js';
import { upload } from '../middlewares/upload.middleware.js';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import { getLLMProvider } from '../providers/llm/index.js';
import { CloudflareImageProvider } from '../providers/image/cloudflare.image.provider.js';
import { safeParseJson } from '../utils/json.util.js';
import { renderDocumentaryCalloutOverlays } from '../utils/caption-overlay.util.js';

const router = Router();
const cloudflareImageProvider = new CloudflareImageProvider();

export type DocumentaryGenre = 'historical' | 'mystery' | 'geopolitics' | 'true-crime';
export type DocumentaryAspect = '16:9' | '9:16';

export interface DocumentarySceneDto {
  id: string;
  sceneNumber: number;
  narrationText: string;
  calloutText: string;
  brollQuery: string;
  imagePrompt: string;
  durationSeconds: number;
  mediaType?: 'video' | 'image';
  mediaUrl?: string;
  sourceLabel?: string;
}

export interface DocumentaryProjectDto {
  id: string;
  title: string;
  genre: DocumentaryGenre;
  aspectRatio: DocumentaryAspect;
  channelName: string;
  scriptText: string;
  narrationAudioUrl?: string;
  narrationDurationSec?: number;
  bgmUrl?: string;
  bgmVolume: number;
  scenes: DocumentarySceneDto[];
  renderedVideoUrl?: string;
  createdAt: string;
  updatedAt: string;
}

interface DocRenderJob {
  id: string;
  status: 'preparing' | 'rendering_scenes' | 'concatenating' | 'completed' | 'failed';
  progress: number;
  message: string;
  videoUrl?: string;
  error?: string;
}

const renderJobs = new Map<string, DocRenderJob>();

function getDocStorage() {
  const uploadDir = path.join(config.storage.uploadDir, 'documentary-studio');
  const audioDir = path.join(uploadDir, 'audio');
  const mediaDir = path.join(uploadDir, 'media');
  const renderDir = path.join(config.storage.renderDir, 'documentary-studio');
  const projectsFile = path.join(uploadDir, 'projects.json');

  for (const d of [uploadDir, audioDir, mediaDir, renderDir]) {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  }
  return { uploadDir, audioDir, mediaDir, renderDir, projectsFile };
}

function readDocProjects(): DocumentaryProjectDto[] {
  const { projectsFile } = getDocStorage();
  if (!fs.existsSync(projectsFile)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(projectsFile, 'utf-8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeDocProjects(items: DocumentaryProjectDto[]) {
  const { projectsFile } = getDocStorage();
  fs.writeFileSync(projectsFile, JSON.stringify(items.slice(0, 40), null, 2), 'utf-8');
}

function probeDuration(filePath: string): Promise<number> {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, meta) => {
      if (err || !meta?.format?.duration) {
        resolve(0);
        return;
      }
      const d = Number(meta.format.duration);
      resolve(Number.isFinite(d) && d > 0 ? Number(d.toFixed(2)) : 0);
    });
  });
}

function resolveLocalUpload(urlPath: string): string | null {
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

async function downloadToFile(url: string, destPath: string): Promise<boolean> {
  try {
    const resp = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 25000,
      headers: {
        'User-Agent': 'AutoTubeDocumentaryStudio/1.0',
      },
    });
    if (resp.data && resp.data.byteLength > 2000) {
      fs.writeFileSync(destPath, Buffer.from(resp.data));
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Searches Pexels Video API (if PEXELS_API_KEY is configured).
 */
async function searchPexelsVideo(query: string): Promise<{ url: string; label: string } | null> {
  const apiKey = process.env.PEXELS_API_KEY;
  if (!apiKey) return null;
  try {
    const resp = await axios.get('https://api.pexels.com/videos/search', {
      params: { query, per_page: 4, orientation: 'landscape' },
      headers: { Authorization: apiKey },
      timeout: 10000,
    });
    const videos = resp.data?.videos || [];
    for (const v of videos) {
      const files = (v.video_files || []) as any[];
      const hd =
        files.find((f) => f.quality === 'hd' && f.width >= 1280) ||
        files.find((f) => f.file_type === 'video/mp4') ||
        files[0];
      if (hd?.link) return { url: hd.link, label: 'Pexels Video' };
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Searches Pixabay Video API (if PIXABAY_API_KEY is configured).
 */
async function searchPixabayVideo(query: string): Promise<{ url: string; label: string } | null> {
  const apiKey = process.env.PIXABAY_API_KEY;
  if (!apiKey) return null;
  try {
    const resp = await axios.get('https://pixabay.com/api/videos/', {
      params: { key: apiKey, q: query, per_page: 4 },
      timeout: 10000,
    });
    const hits = resp.data?.hits || [];
    for (const h of hits) {
      const vid = h.videos?.medium?.url || h.videos?.small?.url || h.videos?.large?.url;
      if (vid) return { url: vid, label: 'Pixabay Video' };
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Searches Internet Archive public domain movies/newsreels (no API key needed).
 */
async function searchInternetArchiveVideo(query: string): Promise<{ url: string; label: string } | null> {
  try {
    const resp = await axios.get('https://archive.org/advancedsearch.php', {
      params: {
        q: `(${query}) AND mediatype:(movies)`,
        'fl[]': ['identifier', 'title'],
        rows: 5,
        page: 1,
        output: 'json',
      },
      timeout: 10000,
    });
    const docs = resp.data?.response?.docs || [];
    for (const doc of docs) {
      if (!doc.identifier) continue;
      const metaResp = await axios.get(`https://archive.org/metadata/${doc.identifier}/files`, {
        timeout: 8000,
      });
      const files = (metaResp.data?.result || []) as any[];
      const mp4 = files.find(
        (f) =>
          typeof f.name === 'string' &&
          f.name.toLowerCase().endsWith('.mp4') &&
          Number(f.size || 0) > 50000 &&
          Number(f.size || 0) < 45000000
      );
      if (mp4) {
        return {
          url: `https://archive.org/download/${doc.identifier}/${encodeURIComponent(mp4.name)}`,
          label: 'Internet Archive (MP4)',
        };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Searches Wikimedia Commons for public domain / CC historical photos (no API key needed).
 */
async function searchWikimediaImage(query: string): Promise<{ url: string; label: string } | null> {
  try {
    const resp = await axios.get('https://commons.wikimedia.org/w/api.php', {
      params: {
        action: 'query',
        generator: 'search',
        gsrsearch: `${query} filetype:bitmap`,
        gsrnamespace: 6,
        gsrlimit: 5,
        prop: 'imageinfo',
        iiprop: 'url|size',
        iiurlwidth: 1280,
        format: 'json',
      },
      timeout: 10000,
      headers: { 'User-Agent': 'AutoTubeDocumentaryStudio/1.0' },
    });
    const pages = Object.values(resp.data?.query?.pages || {}) as any[];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      const url = info?.thumburl || info?.url;
      if (url && /\.(jpg|jpeg|png|webp)/i.test(url)) {
        return { url, label: 'Wikimedia Commons' };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

// GET /api/documentary-studio/projects
router.get('/projects', (_req: Request, res: Response) => {
  res.json({ success: true, data: readDocProjects() });
});

// POST /api/documentary-studio/projects
router.post('/projects', (req: Request, res: Response) => {
  const body = req.body as Partial<DocumentaryProjectDto>;
  const projects = readDocProjects();
  const now = new Date().toISOString();
  const id = body.id || `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const idx = projects.findIndex((p) => p.id === id);

  const project: DocumentaryProjectDto = {
    id,
    title: body.title || 'Untitled Documentary',
    genre: body.genre || 'historical',
    aspectRatio: body.aspectRatio === '9:16' ? '9:16' : '16:9',
    channelName: body.channelName || 'Antaral Files (@AntaralFiles)',
    scriptText: body.scriptText || '',
    narrationAudioUrl: body.narrationAudioUrl,
    narrationDurationSec: body.narrationDurationSec,
    bgmUrl: body.bgmUrl,
    bgmVolume: typeof body.bgmVolume === 'number' ? body.bgmVolume : 0.14,
    scenes: Array.isArray(body.scenes) ? body.scenes : [],
    renderedVideoUrl: body.renderedVideoUrl,
    createdAt: idx >= 0 ? projects[idx].createdAt : now,
    updatedAt: now,
  };

  if (idx >= 0) projects[idx] = project;
  else projects.unshift(project);
  writeDocProjects(projects);
  res.json({ success: true, data: project });
});

// DELETE /api/documentary-studio/projects/:id
router.delete('/projects/:id', (req: Request, res: Response) => {
  writeDocProjects(readDocProjects().filter((p) => p.id !== req.params.id));
  res.json({ success: true });
});

// POST /api/documentary-studio/upload-audio
router.post(
  '/upload-audio',
  upload.single('audio'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ success: false, error: 'Audio file is required' });
      }
      const { audioDir } = getDocStorage();
      const ext = path.extname(file.originalname) || '.mp3';
      const safeName = `doc_audio_${Date.now()}${ext}`;
      const destPath = path.join(audioDir, safeName);
      fs.renameSync(file.path, destPath);
      const durationSeconds = await probeDuration(destPath);
      res.json({
        success: true,
        data: {
          url: `/uploads/documentary-studio/audio/${safeName}`,
          originalName: file.originalname,
          durationSeconds,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/documentary-studio/upload-scene-media
router.post(
  '/upload-scene-media',
  upload.single('media'),
  (req: Request, res: Response, next: NextFunction) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ success: false, error: 'Media file is required' });
      }
      const { mediaDir } = getDocStorage();
      const ext = (path.extname(file.originalname) || '.png').toLowerCase();
      const safeName = `custom_${Date.now()}${ext}`;
      const destPath = path.join(mediaDir, safeName);
      fs.renameSync(file.path, destPath);
      const isVideo = ['.mp4', '.mov', '.webm', '.mkv'].includes(ext);
      res.json({
        success: true,
        data: {
          mediaType: isVideo ? 'video' : 'image',
          mediaUrl: `/uploads/documentary-studio/media/${safeName}`,
          sourceLabel: 'Custom Upload',
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/documentary-studio/plan-scenes
router.post('/plan-scenes', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const {
      scriptText,
      genre = 'historical',
      audioDurationSec,
      targetSceneCount = 35,
    } = req.body as {
      scriptText: string;
      genre?: DocumentaryGenre;
      audioDurationSec?: number;
      targetSceneCount?: number;
    };

    if (!scriptText || !scriptText.trim()) {
      return res.status(400).json({ success: false, error: 'scriptText is required' });
    }

    // Split script into sentences / clauses up to targetSceneCount (max 120)
    const maxScenes = Math.max(6, Math.min(120, Number(targetSceneCount) || 40));
    const cleanScript = scriptText
      .replace(/\[PAUSE:[^\]]*\]/gi, '')
      .replace(/\r\n/g, '\n')
      .trim();

    let rawUnits = cleanScript
      .split(/(?<=[.!?।])\s+|\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    // If user requested more scenes than sentences, split longer sentences by commas/dashes
    if (rawUnits.length < maxScenes) {
      const expanded: string[] = [];
      for (const u of rawUnits) {
        if (expanded.length + (rawUnits.length - expanded.length) < maxScenes && u.length > 55) {
          const parts = u
            .split(/(?<=[,;—–-])\s+/)
            .map((p) => p.trim())
            .filter((p) => p.length > 0);
          expanded.push(...parts);
        } else {
          expanded.push(u);
        }
      }
      rawUnits = expanded;
    }

    // Group units into <= maxScenes balanced chunks
    const chunkSize = Math.max(1, Math.ceil(rawUnits.length / maxScenes));
    const chunks: string[] = [];
    for (let i = 0; i < rawUnits.length; i += chunkSize) {
      chunks.push(rawUnits.slice(i, i + chunkSize).join(' '));
    }

    const totalChars = chunks.reduce((sum, c) => sum + Math.max(10, c.length), 0);
    const totalDur = audioDurationSec && audioDurationSec > 5 ? audioDurationSec : chunks.length * 10;

    let scenes: DocumentarySceneDto[] = chunks.map((text, idx) => {
      const weight = Math.max(10, text.length) / totalChars;
      const dur = Number(Math.max(3, totalDur * weight).toFixed(2));
      // Extract year if present for callout
      const yearMatch = text.match(/\b(19\d{2}|18\d{2}|20\d{2}|১৯০৫|১৯১১|১৯৪৭|১৯৪৮|১৯৫২|১৯৭০|১৯৭১)\b/);
      const calloutText = yearMatch ? `${yearMatch[1]} • ARCHIVE` : '';

      return {
        id: `doc_scene_${idx + 1}_${Date.now()}`,
        sceneNumber: idx + 1,
        narrationText: text,
        calloutText,
        brollQuery: 'vintage history river train archive',
        imagePrompt: `Archival documentary scene illustrating: ${text.slice(0, 120)}, muted sepia film grain, 1940s South Asia historical atmosphere, no text`,
        durationSeconds: dur,
      };
    });

    // Use LLM to enrich brollQuery (2-4 English keywords for stock/archive search) + callout + imagePrompt
    try {
      const llm = await getLLMProvider();
      if (llm?.generateText) {
        const prompt = `You are a documentary editor (${genre} style). For each scene below, return ONLY a JSON array of objects:
{ "sceneNumber": number, "brollQuery": "2-4 concise English stock-video search keywords (e.g. vintage steam train, river delta, monsoon rain, colonial map, cyclone storm)", "calloutText": "short 2-4 word date/context label or empty string", "imagePrompt": "vivid 16:9 archival photograph prompt without text" }
Scenes:\n${scenes.map((s) => `${s.sceneNumber}: ${s.narrationText}`).join('\n')}`;
        const raw = await llm.generateText(prompt, 'Return ONLY a valid JSON array.');
        const parsed = safeParseJson<any[]>(raw);
        if (Array.isArray(parsed)) {
          scenes = scenes.map((sc) => {
            const match = parsed.find((p) => Number(p.sceneNumber) === sc.sceneNumber);
            if (!match) return sc;
            return {
              ...sc,
              brollQuery: match.brollQuery || sc.brollQuery,
              calloutText: typeof match.calloutText === 'string' ? match.calloutText : sc.calloutText,
              imagePrompt: match.imagePrompt || sc.imagePrompt,
            };
          });
        }
      }
    } catch {
      // heuristic fallback already works
    }

    res.json({
      success: true,
      data: {
        scenes,
        hasPexelsKey: Boolean(process.env.PEXELS_API_KEY),
        hasPixabayKey: Boolean(process.env.PIXABAY_API_KEY),
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/documentary-studio/auto-fetch-broll
router.post('/auto-fetch-broll', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { scenes, preferVideo = true } = req.body as {
      scenes: DocumentarySceneDto[];
      preferVideo?: boolean;
    };

    if (!Array.isArray(scenes) || scenes.length === 0) {
      return res.status(400).json({ success: false, error: 'scenes array is required' });
    }

    const { mediaDir } = getDocStorage();
    const updatedScenes: DocumentarySceneDto[] = [];

    for (const sc of scenes) {
      if (sc.mediaUrl) {
        updatedScenes.push(sc);
        continue;
      }

      const query = sc.brollQuery || 'vintage history archive';
      let found: { url: string; label: string; type: 'video' | 'image' } | null = null;

      if (preferVideo) {
        const pex = await searchPexelsVideo(query);
        if (pex) found = { ...pex, type: 'video' };
        if (!found) {
          const pix = await searchPixabayVideo(query);
          if (pix) found = { ...pix, type: 'video' };
        }
        if (!found) {
          const ia = await searchInternetArchiveVideo(query);
          if (ia) found = { ...ia, type: 'video' };
        }
      }

      if (!found) {
        const wiki = await searchWikimediaImage(query);
        if (wiki) found = { ...wiki, type: 'image' };
      }

      if (found) {
        const ext = found.type === 'video' ? '.mp4' : '.jpg';
        const filename = `broll_${Date.now()}_${sc.sceneNumber}${ext}`;
        const destPath = path.join(mediaDir, filename);
        const ok = await downloadToFile(found.url, destPath);
        if (ok) {
          updatedScenes.push({
            ...sc,
            mediaType: found.type,
            mediaUrl: `/uploads/documentary-studio/media/${filename}`,
            sourceLabel: found.label,
          });
          continue;
        }
      }

      updatedScenes.push(sc);
    }

    res.json({ success: true, data: updatedScenes });
  } catch (err) {
    next(err);
  }
});

// POST /api/documentary-studio/generate-ai-images
router.post('/generate-ai-images', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { scenes, aspectRatio = '16:9' } = req.body as {
      scenes: DocumentarySceneDto[];
      aspectRatio?: DocumentaryAspect;
    };
    const { mediaDir } = getDocStorage();
    const w = aspectRatio === '9:16' ? 720 : 1280;
    const h = aspectRatio === '9:16' ? 1280 : 720;

    const updated: DocumentarySceneDto[] = [];
    for (const sc of scenes) {
      if (sc.mediaUrl) {
        updated.push(sc);
        continue;
      }
      const filename = `ai_${Date.now()}_${sc.sceneNumber}.png`;
      const outPath = path.join(mediaDir, filename);
      try {
        await cloudflareImageProvider.generateImage({
          prompt: `${sc.imagePrompt}, archival documentary style, no text, no watermarks`,
          aspectRatio,
          outputPath: outPath,
        });
        if (fs.existsSync(outPath)) {
          updated.push({
            ...sc,
            mediaType: 'image',
            mediaUrl: `/uploads/documentary-studio/media/${filename}`,
            sourceLabel: 'AI Archival Image',
          });
          continue;
        }
      } catch (e: any) {
        logger.warn(`AI image gen failed for scene ${sc.sceneNumber}: ${e?.message}`);
      }
      updated.push(sc);
    }
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

// POST /api/documentary-studio/fetch-scene-broll
router.post('/fetch-scene-broll', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const {
      sceneNumber,
      brollQuery,
      preferVideo = true,
    } = req.body as {
      sceneNumber: number;
      brollQuery: string;
      preferVideo?: boolean;
    };

    const query = (brollQuery || '').trim() || 'vintage history archive';
    const { mediaDir } = getDocStorage();
    let found: { url: string; label: string; type: 'video' | 'image' } | null = null;

    if (preferVideo) {
      const pex = await searchPexelsVideo(query);
      if (pex) found = { ...pex, type: 'video' };
      if (!found) {
        const pix = await searchPixabayVideo(query);
        if (pix) found = { ...pix, type: 'video' };
      }
      if (!found) {
        const ia = await searchInternetArchiveVideo(query);
        if (ia) found = { ...ia, type: 'video' };
      }
    }

    if (!found) {
      const wiki = await searchWikimediaImage(query);
      if (wiki) found = { ...wiki, type: 'image' };
    }

    if (!found) {
      return res.status(404).json({
        success: false,
        error: `No free clip or archive image found for "${query}". Try editing the search keywords or use AI Gen.`,
      });
    }

    const ext = found.type === 'video' ? '.mp4' : '.jpg';
    const filename = `broll_single_${Date.now()}_${sceneNumber}${ext}`;
    const destPath = path.join(mediaDir, filename);
    const ok = await downloadToFile(found.url, destPath);

    if (!ok) {
      return res.status(500).json({ success: false, error: 'Failed to download matched media.' });
    }

    res.json({
      success: true,
      data: {
        mediaType: found.type,
        mediaUrl: `/uploads/documentary-studio/media/${filename}`,
        sourceLabel: found.label,
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/documentary-studio/generate-scene-ai
router.post('/generate-scene-ai', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { sceneNumber, imagePrompt, aspectRatio = '16:9' } = req.body as {
      sceneNumber: number;
      imagePrompt: string;
      aspectRatio?: DocumentaryAspect;
    };
    if (!imagePrompt) {
      return res.status(400).json({ success: false, error: 'imagePrompt is required' });
    }
    const { mediaDir } = getDocStorage();
    const filename = `ai_single_${Date.now()}_${sceneNumber}.png`;
    const outPath = path.join(mediaDir, filename);

    await cloudflareImageProvider.generateImage({
      prompt: `${imagePrompt}, archival documentary style, muted sepia film grain, no text, no watermarks`,
      aspectRatio,
      outputPath: outPath,
    });

    if (!fs.existsSync(outPath)) {
      return res.status(500).json({ success: false, error: 'AI image generation produced no file' });
    }

    res.json({
      success: true,
      data: {
        mediaType: 'image',
        mediaUrl: `/uploads/documentary-studio/media/${filename}`,
        sourceLabel: 'AI Archival Image',
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/documentary-studio/render
router.post('/render', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const payload = req.body as DocumentaryProjectDto;
    const jobId = `doc_render_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    renderJobs.set(jobId, {
      id: jobId,
      status: 'preparing',
      progress: 5,
      message: 'Preparing documentary render...',
    });

    (async () => {
      try {
        const { renderDir, mediaDir } = getDocStorage();
        const workDir = path.join(renderDir, payload.id || jobId);
        if (!fs.existsSync(workDir)) fs.mkdirSync(workDir, { recursive: true });

        const w = payload.aspectRatio === '9:16' ? 1080 : 1280;
        const h = payload.aspectRatio === '9:16' ? 1920 : 720;
        const scenes = payload.scenes || [];
        const clipPaths: string[] = [];

        // Color grade + Dark Documentary Vignette
        const baseGrade =
          payload.genre === 'historical'
            ? 'eq=saturation=0.58:contrast=1.10'
            : payload.genre === 'true-crime' || payload.genre === 'mystery'
            ? 'eq=saturation=0.65:contrast=1.18:brightness=-0.04'
            : 'eq=saturation=0.9:contrast=1.08';
        const gradeFilter = `${baseGrade},vignette=angle=PI/4,noise=alls=4:allf=t+u`;

        // Pre-render Documentary Callout PNG badges (dates/locations)
        const calloutDir = path.join(workDir, 'callouts');
        let cursorT = 0;
        const calloutInput = scenes.map((sc) => {
          const d = Math.max(1.5, Number(sc.durationSeconds) || 5);
          const item = {
            captionText: sc.calloutText || sc.narrationText,
            startTime: cursorT,
            endTime: cursorT + d,
          };
          cursorT += d;
          return item;
        });
        const calloutSpecs = await renderDocumentaryCalloutOverlays({
          scenes: calloutInput,
          width: w,
          height: h,
          outputDir: calloutDir,
        }).catch(() => []);

        for (let i = 0; i < scenes.length; i++) {
          const sc = scenes[i];
          const dur = Math.max(1.5, Number(sc.durationSeconds) || 5);
          const fadeOutStart = Math.max(0.4, dur - 0.35).toFixed(2);
          const fadeFilter = `fade=t=in:st=0:d=0.35,fade=t=out:st=${fadeOutStart}:d=0.35`;
          const clipOut = path.join(workDir, `clip_${i + 1}.mp4`);
          const localMedia = sc.mediaUrl ? resolveLocalUpload(sc.mediaUrl) : null;
          const sceneStart = calloutInput[i].startTime;
          const matchingCallout = calloutSpecs.find(
            (c) => c.pngPath && fs.existsSync(c.pngPath) && Math.abs(c.startTime - sceneStart) < 0.2
          );

          renderJobs.set(jobId, {
            id: jobId,
            status: 'rendering_scenes',
            progress: Math.round(10 + (i / Math.max(1, scenes.length)) * 70),
            message: `Rendering scene ${i + 1} / ${scenes.length}...`,
          });

          if (localMedia && fs.existsSync(localMedia) && sc.mediaType === 'video') {
            // Trim/loop real .mp4 video clip to exact scene duration + vignette + fade + optional callout
            await new Promise<void>((resolve, reject) => {
              const cmd = ffmpeg().input(localMedia).inputOptions(['-stream_loop', '-1']);
              if (matchingCallout?.pngPath) {
                cmd.input(matchingCallout.pngPath).complexFilter([
                  `[0:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,fps=30,${gradeFilter}[base]`,
                  `[base][1:v]overlay=0:0,${fadeFilter}[outv]`,
                ]);
              } else {
                cmd.outputOptions([
                  '-vf',
                  `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,fps=30,${gradeFilter},${fadeFilter}`,
                ]);
              }
              cmd
                .outputOptions([
                  ...(matchingCallout?.pngPath ? ['-map', '[outv]'] : []),
                  '-t',
                  dur.toFixed(2),
                  '-an',
                  '-c:v',
                  'libx264',
                  '-preset',
                  'fast',
                  '-crf',
                  '21',
                  '-pix_fmt',
                  'yuv420p',
                ])
                .output(clipOut)
                .on('end', () => resolve())
                .on('error', (err) => reject(err))
                .run();
            });
          } else if (localMedia && fs.existsSync(localMedia)) {
            // Image with Ken Burns slow zoom + vignette + fade + optional callout
            const frames = Math.max(30, Math.round(dur * 30));
            await new Promise<void>((resolve, reject) => {
              const cmd = ffmpeg().input(localMedia).inputOptions(['-loop', '1']);
              if (matchingCallout?.pngPath) {
                cmd.input(matchingCallout.pngPath).complexFilter([
                  `[0:v]scale=${w * 1.15}:${h * 1.15}:force_original_aspect_ratio=increase,crop=${w * 1.15}:${h * 1.15},zoompan=z='min(zoom+0.0008,1.12)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${w}x${h}:fps=30,${gradeFilter}[base]`,
                  `[base][1:v]overlay=0:0,${fadeFilter}[outv]`,
                ]);
              } else {
                cmd.outputOptions([
                  '-vf',
                  `scale=${w * 1.15}:${h * 1.15}:force_original_aspect_ratio=increase,crop=${w * 1.15}:${h * 1.15},zoompan=z='min(zoom+0.0008,1.12)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${w}x${h}:fps=30,${gradeFilter},${fadeFilter}`,
                ]);
              }
              cmd
                .outputOptions([
                  ...(matchingCallout?.pngPath ? ['-map', '[outv]'] : []),
                  '-t',
                  dur.toFixed(2),
                  '-an',
                  '-c:v',
                  'libx264',
                  '-preset',
                  'fast',
                  '-crf',
                  '21',
                  '-pix_fmt',
                  'yuv420p',
                ])
                .output(clipOut)
                .on('end', () => resolve())
                .on('error', (err) => reject(err))
                .run();
            });
          } else {
            // Solid dark archival slate fallback if a scene has no media
            const fallbackPng = path.join(mediaDir, `slate_${w}x${h}.png`);
            await new Promise<void>((resolve, reject) => {
              ffmpeg()
                .input(`color=c=#0F172A:s=${w}x${h}:d=${dur.toFixed(2)}`)
                .inputFormat('lavfi')
                .outputOptions(['-c:v', 'libx264', '-r', '30', '-pix_fmt', 'yuv420p'])
                .output(clipOut)
                .on('end', () => resolve())
                .on('error', (err) => reject(err))
                .run();
            });
            void fallbackPng;
          }

          clipPaths.push(clipOut);
        }

        renderJobs.set(jobId, {
          id: jobId,
          status: 'concatenating',
          progress: 85,
          message: 'Stitching documentary clips & mixing audio...',
        });

        const concatListPath = path.join(workDir, 'concat.txt');
        fs.writeFileSync(
          concatListPath,
          clipPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'),
          'utf-8'
        );

        const videoOnlyPath = path.join(workDir, 'video_only.mp4');
        await new Promise<void>((resolve, reject) => {
          ffmpeg()
            .input(concatListPath)
            .inputOptions(['-f', 'concat', '-safe', '0'])
            .outputOptions(['-c', 'copy'])
            .output(videoOnlyPath)
            .on('end', () => resolve())
            .on('error', (err) => reject(err))
            .run();
        });

        // Overlay sleek bottom progress bar onto video_only
        const totalDocDur = Math.max(
          1,
          scenes.reduce((sum, s) => sum + Math.max(1.5, Number(s.durationSeconds) || 5), 0)
        );
        const videoWithBarPath = path.join(workDir, 'video_bar.mp4');
        await new Promise<void>((resolve) => {
          ffmpeg()
            .input(videoOnlyPath)
            .input(`color=c=0xF97316:s=${w}x5:r=30:d=${totalDocDur.toFixed(2)}`)
            .inputFormat('lavfi')
            .complexFilter([
              `[0:v][1:v]overlay=x='-W*(1-min(1,t/${totalDocDur.toFixed(2)}))':y=H-5:shortest=1[vbar]`,
            ])
            .outputOptions(['-map', '[vbar]', '-c:v', 'libx264', '-preset', 'fast', '-crf', '21', '-pix_fmt', 'yuv420p'])
            .output(videoWithBarPath)
            .on('end', () => resolve())
            .on('error', () => resolve())
            .run();
        });
        const finalVideoSource = fs.existsSync(videoWithBarPath) ? videoWithBarPath : videoOnlyPath;

        const finalName = `documentary_${Date.now()}.mp4`;
        const finalOut = path.join(workDir, finalName);
        const narrationLocal = payload.narrationAudioUrl
          ? resolveLocalUpload(payload.narrationAudioUrl)
          : null;
        const bgmLocal = payload.bgmUrl ? resolveLocalUpload(payload.bgmUrl) : null;

        if (narrationLocal && fs.existsSync(narrationLocal) && bgmLocal && fs.existsSync(bgmLocal)) {
          const bgmVol = typeof payload.bgmVolume === 'number' ? payload.bgmVolume : 0.14;
          await new Promise<void>((resolve, reject) => {
            ffmpeg()
              .input(finalVideoSource)
              .input(narrationLocal)
              .input(bgmLocal)
              .inputOptions([])
              .complexFilter([
                `[1:a]asplit=2[vo_main][vo_sc]`,
                `[2:a]aloop=loop=-1:size=2e+09,volume=${(bgmVol * 1.35).toFixed(3)}[bgm_raw]`,
                `[bgm_raw][vo_sc]sidechaincompress=threshold=0.03:ratio=4:attack=80:release=450[bgm_ducked]`,
                `[vo_main][bgm_ducked]amix=inputs=2:duration=first:dropout_transition=2[aout]`,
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
                '-shortest',
                '-movflags',
                '+faststart',
              ])
              .output(finalOut)
              .on('end', () => resolve())
              .on('error', (err) => reject(err))
              .run();
          });
        } else if (narrationLocal && fs.existsSync(narrationLocal)) {
          await new Promise<void>((resolve, reject) => {
            ffmpeg()
              .input(finalVideoSource)
              .input(narrationLocal)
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
                '-shortest',
                '-movflags',
                '+faststart',
              ])
              .output(finalOut)
              .on('end', () => resolve())
              .on('error', (err) => reject(err))
              .run();
          });
        } else {
          fs.copyFileSync(finalVideoSource, finalOut);
        }

        const videoUrl = `/renders/documentary-studio/${payload.id || jobId}/${finalName}`;
        renderJobs.set(jobId, {
          id: jobId,
          status: 'completed',
          progress: 100,
          message: 'Documentary rendered successfully!',
          videoUrl,
        });
      } catch (err: any) {
        logger.error('Documentary Studio render failed:', err);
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

// GET /api/documentary-studio/render-status/:jobId
router.get('/render-status/:jobId', (req: Request, res: Response) => {
  const job = renderJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ success: false, error: 'Job not found' });
  res.json({ success: true, data: job });
});

export default router;
