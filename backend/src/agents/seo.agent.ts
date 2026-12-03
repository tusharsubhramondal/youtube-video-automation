import { prisma } from '../services/prisma.service.js';
import { getLLMProvider } from '../providers/llm/index.js';
import { logger } from '../utils/logger.js';
import { resolveAssetLocalPath } from '../utils/storage.util.js';
import fs from 'fs';

function parseSrtTimeToSeconds(srtTime: string): number {
  const m = srtTime.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

function getSrtSceneDurations(srtPath: string): number[] {
  try {
    if (!fs.existsSync(srtPath)) return [];
    const content = fs.readFileSync(srtPath, 'utf-8');
    const durations: number[] = [];
    const regex = /(\d{1,2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{3})/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
      const start = parseSrtTimeToSeconds(match[1]);
      const end = parseSrtTimeToSeconds(match[2]);
      durations.push(Math.max(0.5, Math.round((end - start) * 1000) / 1000));
    }
    return durations;
  } catch {
    return [];
  }
}

export const seoAgent = {
  name: 'SEO Agent',

  async run(projectId: string) {
    const startTime = Date.now();
    logger.info(`[SeoAgent] Generating SEO titles, tags, and description for project ${projectId}`);

    const execution = await prisma.agentExecution.create({
      data: {
        projectId,
        agentType: 'SEO',
        status: 'RUNNING',
        startedAt: new Date(),
        logs: 'Synthesizing viral YouTube titles, SEO metadata, timestamps, and hashtags...',
      },
    });

    try {
      const project = await prisma.videoProject.findUnique({
        where: { id: projectId },
        include: {
          scenes: { orderBy: { sceneNumber: 'asc' } },
          assets: {
            where: { type: 'SUBTITLE' },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      });

      if (!project) throw new Error('Project not found');

      await prisma.videoProject.update({
        where: { id: projectId },
        data: { currentStage: 'seo' },
      });

      // Prefer exact frame-locked .srt cue durations from the latest render if available & matching
      let srtDurations: number[] = [];
      const latestSubAsset = project.assets?.[0];
      if (latestSubAsset) {
        const subLocal = latestSubAsset.localPath && fs.existsSync(latestSubAsset.localPath)
          ? latestSubAsset.localPath
          : resolveAssetLocalPath(latestSubAsset.url);
        if (subLocal) {
          const parsed = getSrtSceneDurations(subLocal);
          if (parsed.length === project.scenes.length) {
            srtDurations = parsed;
          }
        }
      }

      const syncedScenes = project.scenes.map((s, idx) => ({
        sceneNumber: s.sceneNumber,
        narrationText: s.narrationText,
        visualPrompt: s.visualPrompt,
        cameraMovement: s.cameraMovement || '',
        transition: s.transition || '',
        durationSeconds: srtDurations[idx] ?? s.duration ?? 5,
      }));

      const totalDuration = syncedScenes.reduce((acc, s) => acc + s.durationSeconds, 0);
      const llm = await getLLMProvider('SEO');
      const seoData = await llm.generateSeoMetadata({
        topic: project.topic,
        category: project.category,
        language: project.language,
        script: {
          title: project.title,
          hook: project.researchNotes || '',
          scenes: syncedScenes,
          callToAction: 'Subscribe for more videos',
          totalEstimatedDuration: totalDuration,
        },
      });

      const selectedTitle = seoData.titles[0] || project.title;

      // Sanity Guard: Filter out any timestamps exceeding the actual video duration
      let cleanDescription = seoData.description;
      const descLines = cleanDescription.split('\n');
      const filteredLines = descLines.filter((line) => {
        const timeMatch = line.match(/\b(\d{1,2}):(\d{2})\b/);
        if (timeMatch) {
          const m = parseInt(timeMatch[1], 10);
          const s = parseInt(timeMatch[2], 10);
          const timestampSeconds = m * 60 + s;
          if (timestampSeconds > totalDuration + 5) {
            return false;
          }
        }
        return true;
      });
      cleanDescription = filteredLines.join('\n');

      await prisma.videoProject.update({
        where: { id: projectId },
        data: {
          seoTitle: selectedTitle,
          seoDescription: cleanDescription,
          seoTags: JSON.stringify(seoData.tags),
          status: 'READY_TO_PUBLISH',
          currentStage: 'ready_to_publish',
          progress: 100,
        },
      });

      const durationMs = Date.now() - startTime;
      await prisma.agentExecution.update({
        where: { id: execution.id },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          executionTimeMs: durationMs,
          outputPayload: JSON.stringify(seoData),
          logs: `Generated ${seoData.titles.length} high-CTR titles, full SEO description, and ${seoData.tags.length} search tags.`,
        },
      });

      return { success: true, data: seoData };
    } catch (err: any) {
      logger.error(`[SeoAgent] Failed for project ${projectId}:`, err);
      await prisma.agentExecution.update({
        where: { id: execution.id },
        data: {
          status: 'FAILED',
          completedAt: new Date(),
          errorMessage: err.message,
          logs: `SEO Agent failed: ${err.message}`,
        },
      });
      throw err;
    }
  },
};

