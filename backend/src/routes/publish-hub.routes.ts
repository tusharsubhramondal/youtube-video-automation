import { Router, Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { prisma } from '../services/prisma.service.js';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import { resolveAssetLocalPath, getProjectStoragePath } from '../utils/storage.util.js';
import { upload } from '../middlewares/upload.middleware.js';
import { getLLMProvider } from '../providers/llm/index.js';
import { safeParseJson } from '../utils/json.util.js';
import { metaGraphProvider } from '../providers/meta/meta.provider.js';
import { getYouTubeProvider } from '../providers/youtube/index.js';
import { publishingAgent } from '../agents/publishing.agent.js';
import { SubtitleService } from '../services/subtitle.service.js';

const router = Router();

interface TranscriptHistoryEntry {
  id: string;
  title: string;
  transcript?: string;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  width?: number;
  height?: number;
  totalDuration?: number;
  outroChannel?: string;
  videoUrl: string;
  thumbnailUrl?: string;
  socialMetadata?: {
    title?: string;
    description?: string;
    hashtags?: string[];
  };
  scenes?: Array<{
    sceneNumber: number;
    captionText: string;
    durationSeconds: number;
  }>;
  createdAt: string;
}

interface PublishLogEntry {
  platform: 'FACEBOOK' | 'INSTAGRAM' | 'YOUTUBE';
  mode?: string;
  accountLabel: string;
  mediaId?: string;
  url?: string;
  publishedAt: string;
}

function getPublishLogsFile(): string {
  const dir = config.storage.uploadDir;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'publish-hub-logs.json');
}

function readPublishLogs(): Record<string, PublishLogEntry[]> {
  const file = getPublishLogsFile();
  if (!fs.existsSync(file)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function appendPublishLog(uid: string, entry: PublishLogEntry) {
  const logs = readPublishLogs();
  const list = Array.isArray(logs[uid]) ? logs[uid] : [];
  list.unshift(entry);
  logs[uid] = list.slice(0, 20);
  fs.writeFileSync(getPublishLogsFile(), JSON.stringify(logs, null, 2), 'utf-8');
}

function readTranscriptHistory(): TranscriptHistoryEntry[] {
  const historyFile = path.join(config.storage.uploadDir, 'transcript-studio', 'history.json');
  if (!fs.existsSync(historyFile)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(historyFile, 'utf-8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function normalizeHashtagsInput(raw?: string | string[], maxCount = 5): string[] {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : raw.split(/[\s,]+/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '').trim();
    if (!clean) continue;
    const tag = `#${clean}`;
    if (!seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
      if (out.length >= maxCount) break;
    }
  }
  return out;
}

function trimShortDescription(text: string, maxChars = 140): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > 40 ? sliced.slice(0, lastSpace) : sliced).trim()}...`;
}

function mapCategoryGuess(text?: string): string {
  const c = (text || '').toLowerCase();
  if (c.includes('comedy') || c.includes('funny') || c.includes('kakima') || c.includes('rongintoon')) return '23';
  if (c.includes('history') || c.includes('docu') || c.includes('educat')) return '27';
  if (c.includes('science') || c.includes('tech') || c.includes('ai')) return '28';
  if (c.includes('film') || c.includes('cinema')) return '1';
  return '24'; // Entertainment / Stories
}

function resolveFileOnDisk(assetUrlOrPath?: string | null): string | undefined {
  if (!assetUrlOrPath) return undefined;
  if (fs.existsSync(assetUrlOrPath)) return assetUrlOrPath;
  const resolved = resolveAssetLocalPath(assetUrlOrPath);
  if (resolved && fs.existsSync(resolved)) return resolved;
  const base = path.basename(assetUrlOrPath);
  const candidate = path.join(config.storage.uploadDir, base);
  if (fs.existsSync(candidate)) return candidate;
  return undefined;
}

function buildCombinedDescription(baseDesc: string, hashtags: string[]): string {
  const cleanDesc = (baseDesc || '').trim();
  if (hashtags.length === 0) return cleanDesc;
  const tagLine = hashtags.join(' ');
  const alreadyHasAll = hashtags.every((h) => cleanDesc.toLowerCase().includes(h.toLowerCase()));
  if (alreadyHasAll) return cleanDesc;
  return cleanDesc ? `${cleanDesc}\n\n${tagLine}` : tagLine;
}

async function loadUnifiedVideos() {
  const logs = readPublishLogs();
  const items: any[] = [];

  // 1. Transcript Video Studio rendered videos
  const transcriptItems = readTranscriptHistory();
  for (const t of transcriptItems) {
    const videoFile = resolveFileOnDisk(t.videoUrl);
    if (!videoFile) continue;

    const uid = `transcript:${t.id}`;
    const baseTitle = t.socialMetadata?.title || t.title || 'Transcript Story';
    const isShortOrReel =
      (t.aspectRatio || '9:16') === '9:16' ||
      ((t.totalDuration || 0) > 0 && (t.totalDuration || 0) <= 180);
    const rawDesc =
      t.socialMetadata?.description ||
      (t.transcript ? trimShortDescription(t.transcript, isShortOrReel ? 130 : 240) : baseTitle);
    const baseDesc = isShortOrReel ? trimShortDescription(rawDesc, 160) : rawDesc;
    const channelHashtag =
      t.outroChannel === 'rongintoon'
        ? ['#rongintoon', '#banglacartoon', '#banglastory']
        : t.outroChannel === 'fisfisbangla'
          ? ['#fisfisbangla', '#banglaaudiostory', '#banglastory']
          : ['#banglastory', '#bengalireels'];
    const baseTags =
      t.socialMetadata?.hashtags && t.socialMetadata.hashtags.length > 0
        ? t.socialMetadata.hashtags.slice(0, 5)
        : channelHashtag.slice(0, 5);

    items.push({
      uid,
      source: 'transcript' as const,
      id: t.id,
      title: t.title,
      aspectRatio: t.aspectRatio || '9:16',
      durationSeconds: Math.round(t.totalDuration || 0),
      videoUrl: t.videoUrl,
      videoLocalPath: videoFile,
      thumbnailUrl: t.thumbnailUrl || null,
      channelHint: t.outroChannel && t.outroChannel !== 'none' ? t.outroChannel : 'Transcript Studio',
      language: /[\u0980-\u09FF]/.test(t.transcript || t.title || '')
        ? 'Bengali'
        : /[\u0900-\u097F]/.test(t.transcript || t.title || '')
          ? 'Hindi'
          : 'English',
      transcriptOrTopic: t.transcript || t.title,
      scenes: Array.isArray(t.scenes) ? t.scenes : [],
      defaults: {
        facebook: {
          title: baseTitle,
          description: baseDesc,
          hashtags: baseTags,
        },
        instagram: {
          caption: baseDesc,
          hashtags: baseTags,
        },
        youtube: {
          title: baseTitle.slice(0, 95),
          description: baseDesc,
          hashtags: baseTags,
          tags: baseTags.map((h) => h.replace(/^#/, '')).join(', '),
          categoryId: mapCategoryGuess(`${t.outroChannel || ''} ${t.title}`),
        },
      },
      publications: logs[uid] || [],
      createdAt: t.createdAt,
    });
  }

  // 2. Studio Suite / Daily Reels rendered VideoProjects
  const projects = await prisma.videoProject.findMany({
    where: { finalVideoUrl: { not: null } },
    orderBy: { createdAt: 'desc' },
    include: {
      publishedVideos: {
        orderBy: { publishedAt: 'desc' },
        include: { youtubeAccount: { select: { channelTitle: true } } },
      },
      publishedReels: {
        orderBy: { publishedAt: 'desc' },
        include: { metaAccount: { select: { pageName: true, instagramUsername: true } } },
      },
    },
  });

  for (const p of projects) {
    const videoFile = resolveFileOnDisk(p.finalVideoPath || p.finalVideoUrl);
    if (!videoFile || !p.finalVideoUrl) continue;

    const uid = `project:${p.id}`;
    const baseTitle = p.seoTitle || p.title;
    const baseDesc = p.seoDescription || p.topic || p.title;
    let parsedTags: string[] = [];
    if (p.seoTags) {
      try {
        const arr = JSON.parse(p.seoTags);
        if (Array.isArray(arr)) parsedTags = arr.map((x) => String(x));
      } catch {
        parsedTags = p.seoTags.split(',').map((s) => s.trim()).filter(Boolean);
      }
    }
    const baseHashtags = parsedTags
      .slice(0, 8)
      .map((t) => `#${t.replace(/^#+/, '').replace(/\s+/g, '')}`)
      .filter((h) => h.length > 1);

    const dbPubs: PublishLogEntry[] = [
      ...p.publishedVideos.map((v) => ({
        platform: 'YOUTUBE' as const,
        mode: p.format === 'SHORTS' ? 'shorts' : 'video',
        accountLabel: v.youtubeAccount?.channelTitle || 'YouTube Channel',
        mediaId: v.youtubeVideoId,
        url: v.youtubeUrl,
        publishedAt: (v.publishedAt || v.createdAt).toISOString(),
      })),
      ...p.publishedReels.map((r) => ({
        platform: (r.platform === 'INSTAGRAM_REELS' ? 'INSTAGRAM' : 'FACEBOOK') as 'FACEBOOK' | 'INSTAGRAM',
        mode: r.platform,
        accountLabel:
          r.platform === 'INSTAGRAM_REELS'
            ? r.metaAccount?.instagramUsername
              ? `@${r.metaAccount.instagramUsername}`
              : r.metaAccount?.pageName || 'Instagram'
            : r.metaAccount?.pageName || 'Facebook Page',
        mediaId: r.mediaId,
        url: r.permalink || undefined,
        publishedAt: (r.publishedAt || r.createdAt).toISOString(),
      })),
      ...(logs[uid] || []),
    ];

    items.push({
      uid,
      source: 'project' as const,
      id: p.id,
      title: p.title,
      aspectRatio: p.format === 'SHORTS' ? '9:16' : '16:9',
      durationSeconds: p.targetDuration || 60,
      videoUrl: p.finalVideoUrl,
      videoLocalPath: videoFile,
      thumbnailUrl: p.thumbnailUrl || null,
      channelHint: p.category || 'Video Project',
      language: p.language,
      transcriptOrTopic: p.topic || p.title,
      defaults: {
        facebook: {
          title: baseTitle,
          description: baseDesc,
          hashtags: baseHashtags,
        },
        instagram: {
          caption: baseDesc,
          hashtags: baseHashtags,
        },
        youtube: {
          title: baseTitle.slice(0, 95),
          description: baseDesc,
          hashtags: baseHashtags,
          tags: parsedTags.join(', '),
          categoryId: mapCategoryGuess(p.category),
        },
      },
      publications: dbPubs,
      createdAt: p.createdAt.toISOString(),
    });
  }

  items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return items;
}

// Detect YouTube caption BCP-47 language from content
function detectSrtLanguage(text: string, hintLang?: string): { code: string; trackName: string } {
  if (/[\u0980-\u09FF]/.test(text)) return { code: 'bn', trackName: 'Bengali (Official)' };
  if (/[\u0900-\u097F]/.test(text)) return { code: 'hi', trackName: 'Hindi (Official)' };
  const l = (hintLang || '').toLowerCase();
  if (l.includes('bengali') || l === 'bn') return { code: 'bn', trackName: 'Bengali (Official)' };
  if (l.includes('hindi') || l === 'hi') return { code: 'hi', trackName: 'Hindi (Official)' };
  return { code: 'en', trackName: 'English (Official)' };
}

// Generate or locate an .srt file on disk for any Publish Hub video item
async function ensureSrtForHubVideo(target: any): Promise<{
  srtPath: string;
  language: string;
  trackName: string;
} | null> {
  if (target.source === 'transcript') {
    const scenes = Array.isArray(target.scenes) ? target.scenes : [];
    const usable = scenes
      .filter((s: any) => s?.captionText && String(s.captionText).trim())
      .map((s: any, idx: number) => ({
        sceneNumber: typeof s.sceneNumber === 'number' ? s.sceneNumber : idx + 1,
        narrationText: String(s.captionText).trim(),
        duration: Math.max(1, Number(s.durationSeconds || 4)),
      }));

    if (usable.length === 0) return null;

    const jobDir = path.join(config.storage.uploadDir, 'transcript-studio', target.id);
    if (!fs.existsSync(jobDir)) fs.mkdirSync(jobDir, { recursive: true });
    const srtPath = path.join(jobDir, 'subtitles.srt');
    SubtitleService.generateSrt(usable, srtPath, target.aspectRatio === '9:16');

    const fullText = usable.map((u: any) => u.narrationText).join(' ');
    const lang = detectSrtLanguage(fullText, target.language);
    return { srtPath, language: lang.code, trackName: lang.trackName };
  }

  // VideoProject source
  const subDir = getProjectStoragePath(target.id, 'subtitles');
  if (fs.existsSync(subDir)) {
    const files = fs.readdirSync(subDir).filter((f) => f.endsWith('.srt'));
    if (files.length > 0) {
      const existingPath = path.join(subDir, files[files.length - 1]);
      const lang = detectSrtLanguage(target.transcriptOrTopic || '', target.language);
      return { srtPath: existingPath, language: lang.code, trackName: lang.trackName };
    }
  }

  const dbScenes = await prisma.videoScene.findMany({
    where: { projectId: target.id },
    orderBy: { sceneNumber: 'asc' },
  });
  if (dbScenes.length === 0) return null;

  const srtPath = path.join(subDir, `subtitles_${target.id}.srt`);
  SubtitleService.generateSrt(
    dbScenes.map((s) => ({
      sceneNumber: s.sceneNumber,
      narrationText: s.narrationText,
      duration: s.duration,
    })),
    srtPath,
    target.aspectRatio === '9:16'
  );
  const lang = detectSrtLanguage(dbScenes.map((s) => s.narrationText).join(' '), target.language);
  return { srtPath, language: lang.code, trackName: lang.trackName };
}

// GET /api/publish-hub/videos - All rendered videos across Transcript Studio & Video Projects
router.get('/videos', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const videos = await loadUnifiedVideos();
    res.json({
      success: true,
      data: videos.map(({ videoLocalPath: _omit, scenes: _omitScenes, ...publicItem }) => publicItem),
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/publish-hub/srt/:source/:id - Generate & download .srt subtitle file for a video
router.get('/srt/:source/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { source, id } = req.params;
    const videos = await loadUnifiedVideos();
    const target = videos.find((v) => v.source === source && v.id === id);
    if (!target) {
      return res.status(404).json({ success: false, error: 'Video not found.' });
    }

    const srt = await ensureSrtForHubVideo(target);
    if (!srt || !fs.existsSync(srt.srtPath)) {
      return res.status(404).json({ success: false, error: 'No caption scenes available to build SRT.' });
    }

    const safeName = (target.title || id).replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || id;
    return res.download(srt.srtPath, `${safeName}.srt`);
  } catch (error) {
    next(error);
  }
});

// POST /api/publish-hub/upload-thumbnail - Upload a custom thumbnail image
router.post('/upload-thumbnail', upload.single('thumbnail'), (req: Request, res: Response) => {
  if (!req.file) {
    return res.status(400).json({ success: false, error: 'Thumbnail image file is required.' });
  }
  return res.json({
    success: true,
    data: {
      url: `/uploads/${req.file.filename}`,
      filename: req.file.originalname,
    },
  });
});

// POST /api/publish-hub/generate-meta - Auto-generate platform-specific Title, Description & Hashtags
router.post('/generate-meta', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { source, id } = req.body || {};
    const videos = await loadUnifiedVideos();
    const target = videos.find((v) => v.source === source && v.id === id);

    if (!target) {
      return res.status(404).json({ success: false, error: 'Selected video not found.' });
    }

    const fallback = target.defaults;
    const isShortOrReel =
      target.aspectRatio === '9:16' || (target.durationSeconds > 0 && target.durationSeconds <= 180);
    try {
      const llm = await getLLMProvider('SEO');
      if (llm.generateText) {
        const fbDescGuide = isShortOrReel
          ? 'Very short, punchy 1-2 line caption (15-35 words max, under 180 chars) with a quick hook or question CTA'
          : 'Engaging story/video caption (80-130 words) with an interactive question CTA for comments/shares';
        const igDescGuide = isShortOrReel
          ? 'Very short, scroll-stopping 1-2 line Reel caption (12-30 words max, under 160 chars) with a quick CTA'
          : 'Punchy, scroll-stopping caption (50-90 words) with an engaging comment hook';
        const ytDescGuide = isShortOrReel
          ? 'Very short, crisp Shorts description (15-35 words max, 1-2 short lines)'
          : 'Clear YouTube description (90-140 words)';

        const prompt = `You are a bilingual (Bengali + English) social media growth strategist for Facebook Pages, Instagram Reels, and YouTube Channels.

VIDEO TITLE: ${target.title}
CHANNEL / CATEGORY: ${target.channelHint || 'Storytelling'}
ASPECT RATIO: ${target.aspectRatio}
DURATION: ${target.durationSeconds}s
FORMAT: ${isShortOrReel ? 'SHORT REEL / YOUTUBE SHORTS (keep descriptions super short & crisp)' : 'LONG-FORM VIDEO'}
CONTENT / TRANSCRIPT:
"""
${String(target.transcriptOrTopic || target.title).slice(0, 2500)}
"""

Generate tailored metadata for ALL THREE platforms in the video's primary language (Bengali if Bengali content, otherwise English):
1. "facebook":
   - "title": Short catchy hook title (max 70 chars)
   - "description": ${fbDescGuide}
   - "hashtags": Array of 3 to 5 clean hashtags ONLY (MAXIMUM 5 hashtags, with #)
2. "instagram":
   - "caption": ${igDescGuide}
   - "hashtags": Array of 3 to 5 clean Instagram Reels hashtags ONLY (MAXIMUM 5 hashtags, with #)
3. "youtube":
   - "title": High-CTR YouTube SEO title (max 85 chars)
   - "description": ${ytDescGuide}
   - "hashtags": Array of 3 to 5 clean hashtags ONLY (MAXIMUM 5 hashtags, with #${isShortOrReel ? '; include #Shorts as one of them' : ''})
   - "tags": Comma-separated YouTube keyword tags string (no # symbols, 8-12 tags)

Return ONLY valid JSON:
{
  "facebook": { "title": string, "description": string, "hashtags": string[] },
  "instagram": { "caption": string, "hashtags": string[] },
  "youtube": { "title": string, "description": string, "hashtags": string[], "tags": string }
}`;

        const raw = await llm.generateText(prompt);
        const parsed = safeParseJson<any>(raw);
        if (parsed?.facebook && parsed?.youtube) {
          const fbTags = normalizeHashtagsInput(parsed.facebook.hashtags, 5);
          const igTags = normalizeHashtagsInput(parsed.instagram?.hashtags, 5);
          const ytTags = normalizeHashtagsInput(parsed.youtube.hashtags, 5);
          const clampDesc = (val: any, fb: string) => {
            const s = String(val || fb).trim();
            return isShortOrReel ? trimShortDescription(s, 200) : s;
          };
          return res.json({
            success: true,
            data: {
              facebook: {
                title: String(parsed.facebook.title || fallback.facebook.title).trim(),
                description: clampDesc(parsed.facebook.description, fallback.facebook.description),
                hashtags: fbTags.length > 0 ? fbTags : fallback.facebook.hashtags.slice(0, 5),
              },
              instagram: {
                caption: clampDesc(
                  parsed.instagram?.caption || parsed.facebook.description,
                  fallback.instagram.caption
                ),
                hashtags: igTags.length > 0 ? igTags : fallback.instagram.hashtags.slice(0, 5),
              },
              youtube: {
                title: String(parsed.youtube.title || fallback.youtube.title).trim().slice(0, 98),
                description: clampDesc(parsed.youtube.description, fallback.youtube.description),
                hashtags: ytTags.length > 0 ? ytTags : fallback.youtube.hashtags.slice(0, 5),
                tags: String(parsed.youtube.tags || fallback.youtube.tags).trim(),
              },
            },
          });
        }
      }
    } catch (err: any) {
      logger.warn(`[PublishHub] LLM metadata generation fallback: ${err.message}`);
    }

    return res.json({ success: true, data: fallback });
  } catch (error) {
    next(error);
  }
});

// POST /api/publish-hub/publish - Simultaneously publish selected video(s) to Facebook, Instagram, and/or YouTube
router.post('/publish', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { videos: requestedVideos, userApproved, facebook, instagram, youtube } = req.body || {};

    if (userApproved !== true) {
      return res.status(400).json({
        success: false,
        error: 'Explicit user confirmation is required before publishing.',
      });
    }

    const fbEnabled = Boolean(facebook?.enabled);
    const igEnabled = Boolean(instagram?.enabled);
    const ytEnabled = Boolean(youtube?.enabled);
    if (!fbEnabled && !igEnabled && !ytEnabled) {
      return res.status(400).json({
        success: false,
        error: 'Please enable at least one destination platform (Facebook, Instagram, or YouTube).',
      });
    }

    if (!Array.isArray(requestedVideos) || requestedVideos.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Please select at least one video thumbnail to publish.',
      });
    }

    // Resolve target accounts upfront
    let metaAccount = null;
    if (fbEnabled) {
      metaAccount = facebook.metaAccountId
        ? await prisma.metaAccount.findUnique({ where: { id: facebook.metaAccountId } })
        : await prisma.metaAccount.findFirst({ where: { isConnected: true } });
      if (!metaAccount) {
        return res.status(400).json({
          success: false,
          error: 'No connected Facebook Page found. Connect one in Social Accounts first.',
        });
      }
    }

    let igMetaAccount = null;
    if (igEnabled) {
      if (instagram.metaAccountId) {
        igMetaAccount = await prisma.metaAccount.findUnique({ where: { id: instagram.metaAccountId } });
      } else if (metaAccount?.instagramAccountId) {
        igMetaAccount = metaAccount;
      } else {
        igMetaAccount = await prisma.metaAccount.findFirst({
          where: { isConnected: true, instagramAccountId: { not: null } },
        });
      }
      if (!igMetaAccount || !igMetaAccount.instagramAccountId) {
        return res.status(400).json({
          success: false,
          error: 'No linked Instagram Professional account found. Link an Instagram Business/Creator account to your Facebook Page in Social Accounts.',
        });
      }
    }

    let ytAccount = null;
    if (ytEnabled) {
      ytAccount = youtube.youtubeAccountId
        ? await prisma.youTubeAccount.findUnique({ where: { id: youtube.youtubeAccountId } })
        : await prisma.youTubeAccount.findFirst({ where: { isConnected: true } });
      if (!ytAccount) {
        return res.status(400).json({
          success: false,
          error: 'No connected YouTube channel found. Connect one in YouTube Publishing first.',
        });
      }
    }

    const allVideos = await loadUnifiedVideos();
    const isBatch = requestedVideos.length > 1;
    const reportItems: any[] = [];

    for (const ref of requestedVideos) {
      const target = allVideos.find((v) => v.source === ref.source && v.id === ref.id);
      if (!target) {
        reportItems.push({
          uid: `${ref.source}:${ref.id}`,
          title: ref.id,
          facebook: fbEnabled ? { ok: false, error: 'Video file not found on disk' } : undefined,
          instagram: igEnabled ? { ok: false, error: 'Video file not found on disk' } : undefined,
          youtube: ytEnabled ? { ok: false, error: 'Video file not found on disk' } : undefined,
        });
        continue;
      }

      const fbTask = async () => {
        if (!fbEnabled || !metaAccount) return undefined;
        try {
          const fbHashtags = normalizeHashtagsInput(
            facebook.customHashtags !== undefined && facebook.customHashtags.trim()
              ? facebook.customHashtags
              : target.defaults.facebook.hashtags
          );
          const fbTitle =
            !isBatch && facebook.customTitle?.trim()
              ? facebook.customTitle.trim()
              : target.defaults.facebook.title;
          const fbDescBase =
            !isBatch && facebook.customDescription?.trim()
              ? facebook.customDescription.trim()
              : target.defaults.facebook.description;
          const fbFinalCaption = buildCombinedDescription(fbDescBase, fbHashtags);

          const customThumbDisk = resolveFileOnDisk(facebook.customThumbnailUrl || target.thumbnailUrl);
          const publicBase = config.meta.publicBaseUrl || config.frontendUrl || `http://localhost:${config.port}`;
          const publicVideoUrl = `${publicBase.replace(/\/+$/, '')}${target.videoUrl}`;

          let publishRes;
          if (facebook.postMode === 'video') {
            publishRes = await metaGraphProvider.publishFacebookVideo({
              pageId: metaAccount.pageId,
              pageAccessToken: metaAccount.pageAccessToken,
              localFilePath: target.videoLocalPath,
              title: fbTitle,
              description: fbFinalCaption,
              thumbnailLocalPath: customThumbDisk,
            });
          } else {
            publishRes = await metaGraphProvider.publishFacebookReel({
              pageId: metaAccount.pageId,
              pageAccessToken: metaAccount.pageAccessToken,
              videoUrl: publicVideoUrl,
              localFilePath: target.videoLocalPath,
              description: fbFinalCaption,
              title: fbTitle,
            });
          }

          if (target.source === 'project') {
            await prisma.publishedReel.create({
              data: {
                projectId: target.id,
                metaAccountId: metaAccount.id,
                platform: publishRes.platform,
                mediaId: publishRes.mediaId,
                title: fbTitle,
                description: fbFinalCaption,
                permalink: publishRes.permalink,
                userApproved: true,
                status: 'PUBLISHED',
                publishedAt: new Date(),
              },
            });
          }

          appendPublishLog(target.uid, {
            platform: 'FACEBOOK',
            mode: publishRes.platform,
            accountLabel: metaAccount.pageName,
            mediaId: publishRes.mediaId,
            url: publishRes.permalink,
            publishedAt: new Date().toISOString(),
          });

          return {
            ok: true,
            pageName: metaAccount.pageName,
            mediaId: publishRes.mediaId,
            url: publishRes.permalink,
          };
        } catch (err: any) {
          logger.error(`[PublishHub] Facebook publish failed for ${target.uid}: ${err.message}`);
          return { ok: false, error: err.message };
        }
      };

      const ytTask = async () => {
        if (!ytEnabled || !ytAccount) return undefined;
        try {
          const isShortEligible = target.aspectRatio === '9:16' && target.durationSeconds > 0 && target.durationSeconds <= 180;
          const rawYtHashtags = normalizeHashtagsInput(
            youtube.customHashtags !== undefined && youtube.customHashtags.trim()
              ? youtube.customHashtags
              : target.defaults.youtube.hashtags,
            5
          );
          const ytHashtags =
            youtube.autoTagShorts !== false &&
            isShortEligible &&
            !rawYtHashtags.some((h) => h.toLowerCase() === '#shorts')
              ? [...rawYtHashtags.slice(0, 4), '#Shorts']
              : rawYtHashtags;
          let ytTitle =
            !isBatch && youtube.customTitle?.trim()
              ? youtube.customTitle.trim()
              : target.defaults.youtube.title;
          const ytDescBase =
            !isBatch && youtube.customDescription?.trim()
              ? youtube.customDescription.trim()
              : target.defaults.youtube.description;
          let ytDesc = buildCombinedDescription(ytDescBase, ytHashtags);

          if (youtube.autoTagShorts !== false && isShortEligible) {
            if (!ytTitle.toLowerCase().includes('#shorts')) {
              ytTitle = `${ytTitle.slice(0, 90)} #Shorts`.trim();
            }
          }

          const rawTagStr = youtube.customTags?.trim() || target.defaults.youtube.tags || '';
          const tagList = Array.from(
            new Set([
              ...rawTagStr.split(',').map((s: string) => s.trim()).filter(Boolean),
              ...ytHashtags.map((h) => h.replace(/^#/, '')),
            ])
          ).slice(0, 20);

          const privacy = String(youtube.privacyStatus || 'PRIVATE').toLowerCase() as 'private' | 'unlisted' | 'public';
          const categoryId = youtube.categoryId || target.defaults.youtube.categoryId || '24';
          const thumbDisk = resolveFileOnDisk(youtube.customThumbnailUrl || target.thumbnailUrl);

          const uploadSubs = youtube.uploadSubtitles !== false;
          const madeForKids = Boolean(youtube.madeForKids);
          const containsSyntheticMedia = Boolean(youtube.containsSyntheticMedia);
          const hasPaidProductPlacement = Boolean(youtube.hasPaidProductPlacement);

          if (target.source === 'project') {
            const pub = await publishingAgent.publishVideo({
              projectId: target.id,
              youtubeAccountId: ytAccount.id,
              title: ytTitle,
              description: ytDesc,
              tags: tagList.join(', '),
              categoryId,
              privacyStatus: (youtube.privacyStatus || 'PRIVATE') as 'PRIVATE' | 'UNLISTED' | 'PUBLIC',
              madeForKids,
              containsSyntheticMedia,
              hasPaidProductPlacement,
              uploadSubtitles: uploadSubs,
              userApproved: true,
            });
            return {
              ok: true,
              channelTitle: ytAccount.channelTitle,
              videoId: pub.youtubeVideoId,
              url: pub.youtubeUrl,
              subtitlesUploaded: Boolean(pub.captionTrack),
            };
          }

          let srtInfo: { srtPath: string; language: string; trackName: string } | null = null;
          if (uploadSubs) {
            try {
              srtInfo = await ensureSrtForHubVideo(target);
            } catch (srtErr: any) {
              logger.warn(`[PublishHub] SRT generation warning for ${target.uid}: ${srtErr.message}`);
            }
          }

          const provider = getYouTubeProvider({
            access_token: ytAccount.accessToken,
            refresh_token: ytAccount.refreshToken,
            accountId: ytAccount.id,
          });

          const uploadRes = await provider.uploadVideo({
            videoFilePath: target.videoLocalPath,
            title: ytTitle.slice(0, 100),
            description: ytDesc.slice(0, 5000),
            tags: tagList,
            categoryId,
            privacyStatus: privacy,
            madeForKids,
            containsSyntheticMedia,
            hasPaidProductPlacement,
            thumbnailPath: thumbDisk,
            ...(srtInfo
              ? {
                  subtitlePath: srtInfo.srtPath,
                  subtitleLanguage: srtInfo.language,
                  subtitleTrackName: srtInfo.trackName,
                }
              : {}),
            tokens: {
              access_token: ytAccount.accessToken,
              refresh_token: ytAccount.refreshToken,
            },
          });

          appendPublishLog(target.uid, {
            platform: 'YOUTUBE',
            mode: isShortEligible ? 'shorts' : 'video',
            accountLabel: ytAccount.channelTitle,
            mediaId: uploadRes.videoId,
            url: uploadRes.url,
            publishedAt: new Date().toISOString(),
          });

          return {
            ok: true,
            channelTitle: ytAccount.channelTitle,
            videoId: uploadRes.videoId,
            url: uploadRes.url,
            subtitlesUploaded: Boolean(uploadRes.captionTrack),
          };
        } catch (err: any) {
          logger.error(`[PublishHub] YouTube publish failed for ${target.uid}: ${err.message}`);
          return { ok: false, error: err.message };
        }
      };

      const igTask = async () => {
        if (!igEnabled || !igMetaAccount || !igMetaAccount.instagramAccountId) return undefined;
        try {
          const igHashtags = normalizeHashtagsInput(
            instagram.customHashtags !== undefined && instagram.customHashtags.trim()
              ? instagram.customHashtags
              : target.defaults.instagram.hashtags
          );
          const igCaptionBase =
            !isBatch && instagram.customCaption?.trim()
              ? instagram.customCaption.trim()
              : target.defaults.instagram.caption;
          const igFinalCaption = buildCombinedDescription(igCaptionBase, igHashtags);

          const publicBase = config.meta.publicBaseUrl || config.frontendUrl || `http://localhost:${config.port}`;
          const publicVideoUrl = `${publicBase.replace(/\/+$/, '')}${target.videoUrl}`;

          const publishRes = await metaGraphProvider.publishInstagramReel({
            instagramAccountId: igMetaAccount.instagramAccountId,
            pageAccessToken: igMetaAccount.pageAccessToken,
            videoUrl: publicVideoUrl,
            localFilePath: target.videoLocalPath,
            caption: igFinalCaption,
            shareToFeed: instagram.shareToFeed !== false,
          });

          if (target.source === 'project') {
            await prisma.publishedReel.create({
              data: {
                projectId: target.id,
                metaAccountId: igMetaAccount.id,
                platform: 'INSTAGRAM_REELS',
                mediaId: publishRes.mediaId,
                title: target.title,
                description: igFinalCaption,
                permalink: publishRes.permalink,
                userApproved: true,
                status: 'PUBLISHED',
                publishedAt: new Date(),
              },
            });
          }

          const igLabel = igMetaAccount.instagramUsername
            ? `@${igMetaAccount.instagramUsername}`
            : igMetaAccount.pageName;

          appendPublishLog(target.uid, {
            platform: 'INSTAGRAM',
            mode: 'INSTAGRAM_REELS',
            accountLabel: igLabel,
            mediaId: publishRes.mediaId,
            url: publishRes.permalink,
            publishedAt: new Date().toISOString(),
          });

          return {
            ok: true,
            username: igLabel,
            mediaId: publishRes.mediaId,
            url: publishRes.permalink,
          };
        } catch (err: any) {
          logger.error(`[PublishHub] Instagram publish failed for ${target.uid}: ${err.message}`);
          return { ok: false, error: err.message };
        }
      };

      // Publish to Facebook, Instagram, and YouTube simultaneously!
      const [fbResult, igResult, ytResult] = await Promise.all([fbTask(), igTask(), ytTask()]);
      reportItems.push({
        uid: target.uid,
        title: target.title,
        facebook: fbResult,
        instagram: igResult,
        youtube: ytResult,
      });
    }

    const anyError = reportItems.some(
      (r) =>
        (r.facebook && !r.facebook.ok) ||
        (r.instagram && !r.instagram.ok) ||
        (r.youtube && !r.youtube.ok)
    );
    const anySuccess = reportItems.some(
      (r) => r.facebook?.ok || r.instagram?.ok || r.youtube?.ok
    );

    res.json({
      success: anySuccess || !anyError,
      data: {
        total: reportItems.length,
        hasErrors: anyError,
        items: reportItems,
      },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
