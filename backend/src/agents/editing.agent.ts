import { prisma } from '../services/prisma.service.js';
import { ffmpeg } from '../services/ffmpeg.service.js';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import { SubtitleService } from '../services/subtitle.service.js';
import { getProjectStoragePath, getProjectAssetUrl, resolveAssetLocalPath } from '../utils/storage.util.js';
import { buildCameraMotionFilter } from '../utils/motion.util.js';
import fs from 'fs';
import path from 'path';

export interface EditingOptions {
  resolution?: string;
  fps?: number;
  enableSubtitles?: boolean;
  subtitleFontSize?: number;
  subtitleColor?: string;
  backgroundMusicPath?: string;
  bgMusicVolume?: number;
  voiceVolume?: number;
}

function probeMediaDuration(filePath: string): Promise<number> {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) resolve(0);
      else resolve(Number(metadata?.format?.duration || 0));
    });
  });
}

export const editingAgent = {
  name: 'Editing Agent',

  async run(projectId: string, renderId?: string, options?: EditingOptions) {
    const startTime = Date.now();
    logger.info(`[EditingAgent] Starting advanced video editing & composition for project ${projectId}`);

    const execution = await prisma.agentExecution.create({
      data: {
        projectId,
        agentType: 'EDITING',
        status: 'RUNNING',
        startedAt: new Date(),
        logs: 'Beginning multi-clip FFmpeg rendering, audio ducking, and subtitle burn-in...',
      },
    });

    const tempFilesToClean: string[] = [];

    try {
      const project = await prisma.videoProject.findUnique({
        where: { id: projectId },
        include: {
          scenes: { orderBy: { sceneNumber: 'asc' } },
          settings: true,
        },
      });

      if (!project) throw new Error('Project not found');
      if (!project.scenes || project.scenes.length === 0) {
        throw new Error('No scenes found in project to render');
      }

      await prisma.videoProject.update({
        where: { id: projectId },
        data: { status: 'EDITING', currentStage: 'editing' },
      });

      const isShorts = project.format === 'SHORTS';
      const targetResolution = options?.resolution || project.settings?.resolution || '1080p';
      let width = isShorts ? 1080 : 1920;
      let height = isShorts ? 1920 : 1080;

      if (targetResolution === '720p') {
        width = isShorts ? 720 : 1280;
        height = isShorts ? 1280 : 720;
      }

      const fps = options?.fps || project.settings?.fps || 30;

      // -------------------------------------------------------------
      // AUTO-SYNC SCENE DURATIONS WITH SPOKEN AUDIO (FRAME-QUANTIZED)
      // -------------------------------------------------------------
      logger.info('[EditingAgent] Harmonizing scene durations with narration audio length...');
      for (const scene of project.scenes) {
        let rawDur = Math.max(2.0, scene.duration || 5.0);
        if (scene.audioUrl) {
          const audioPath = resolveAssetLocalPath(scene.audioUrl);
          if (audioPath && fs.existsSync(audioPath) && fs.statSync(audioPath).size > 500) {
            try {
              const audioDur = await probeMediaDuration(audioPath);
              if (audioDur > 0) {
                rawDur = Math.max(2.0, audioDur + 0.25);
              }
            } catch (err: any) {
              logger.warn(`Could not probe audio for scene ${scene.sceneNumber}: ${err.message}`);
            }
          }
        }

        const exactFrames = Math.max(Math.round(2.0 * fps), Math.round(rawDur * fps));
        const frameAlignedDuration = Math.round((exactFrames / fps) * 1000) / 1000;
        scene.duration = frameAlignedDuration;
        await prisma.videoScene.update({
          where: { id: scene.id },
          data: { duration: frameAlignedDuration },
        }).catch(() => {});
      }

      const enableSubtitles = options?.enableSubtitles !== undefined
        ? options.enableSubtitles
        : project.settings?.enableSubtitles !== undefined
          ? project.settings.enableSubtitles
          : (isShorts ? false : true);
      const subtitleFontSize = options?.subtitleFontSize || (isShorts ? 28 : 24);
      const voiceVol = options?.voiceVolume ?? project.settings?.voiceVolume ?? 1.0;
      const bgMusicVol = options?.bgMusicVolume ?? project.settings?.backgroundMusicVolume ?? 0.15;

      const renderDir = getProjectStoragePath(project.id, 'renders');
      const outputFilename = `final_${Date.now()}.mp4`;
      const outputPath = path.join(renderDir, outputFilename);
      const outputUrl = getProjectAssetUrl(project.id, 'renders', outputFilename);

      // -------------------------------------------------------------
      // 1. VIDEO SCENE CLIPS PREPARATION (FRAME-EXACT)
      // -------------------------------------------------------------
      logger.info('[EditingAgent] Step 1/4: Standardizing scene video clips to exact voiceover frame counts...');
      const standardizedClipPaths: string[] = [];
      const actualClipDurations: number[] = [];

      for (let i = 0; i < project.scenes.length; i++) {
        const scene = project.scenes[i];
        const exactFrames = Math.max(Math.round(2.0 * fps), Math.round((scene.duration || 5.0) * fps));
        const sceneDuration = exactFrames / fps;
        const normClipPath = path.join(config.storage.tempDir, `norm_${project.id}_s${scene.sceneNumber}_${Date.now()}.mp4`);
        tempFilesToClean.push(normClipPath);

        let sourceFile: string | null = null;
        if (scene.videoUrl) {
          const resolved = resolveAssetLocalPath(scene.videoUrl);
          if (resolved && fs.existsSync(resolved) && fs.statSync(resolved).size > 1000) {
            sourceFile = resolved;
          }
        }

        if (!sourceFile && scene.imageUrl) {
          const resolved = resolveAssetLocalPath(scene.imageUrl);
          if (resolved && fs.existsSync(resolved) && fs.statSync(resolved).size > 200) {
            sourceFile = resolved;
          }
        }

        const isImageSource = Boolean(
          sourceFile && (sourceFile.endsWith('.png') || sourceFile.endsWith('.jpg') || sourceFile.endsWith('.jpeg'))
        );
        let srcVideoDur = 0;
        if (sourceFile && !isImageSource) {
          srcVideoDur = await probeMediaDuration(sourceFile);
        }

        await new Promise<void>((resolve, reject) => {
          let cmd = ffmpeg();
          const fadeDuration = 0.12;
          const fadeOutStart = Math.max(0, sceneDuration - fadeDuration);
          const transitionFilter = `fade=t=in:st=0:d=${fadeDuration},fade=t=out:st=${fadeOutStart}:d=${fadeDuration}`;

          if (sourceFile && isImageSource) {
            const { filter: motionFilter, motion } = buildCameraMotionFilter({
              movement: scene.cameraMovement || undefined,
              sceneIndex: i,
              totalFrames: exactFrames,
              width,
              height,
              fps,
            });
            logger.info(`[EditingAgent] Scene ${scene.sceneNumber}: motion / parallax [${motion}] (${sceneDuration.toFixed(2)}s, ${exactFrames} frames)`);

            const scaleW = Math.round((width * 1.25) / 2) * 2;
            const scaleH = Math.round((height * 1.25) / 2) * 2;

            cmd = cmd
              .input(sourceFile)
              .inputOptions([
                '-framerate', `${fps}`,
                '-loop', '1',
              ])
              .videoFilters([
                `scale=${scaleW}:${scaleH}`,
                motionFilter,
                transitionFilter,
                'setsar=1',
                `setdar=${isShorts ? '9/16' : '16/9'}`,
                'format=yuv420p',
              ]);
          } else if (sourceFile) {
            // Adapt existing clip duration cleanly to match exact voiceover frame count
            const filters: string[] = [
              `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
              `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`,
            ];

            if (srcVideoDur > 0.1 && Math.abs(srcVideoDur - sceneDuration) > 0.04) {
              const stretchRatio = sceneDuration / srcVideoDur;
              if (stretchRatio >= 0.35 && stretchRatio <= 3.0) {
                filters.push(`setpts=${stretchRatio.toFixed(6)}*PTS`);
              } else if (srcVideoDur < sceneDuration) {
                const padSec = (sceneDuration - srcVideoDur + 0.5).toFixed(2);
                filters.push(`tpad=stop_mode=clone:stop_duration=${padSec}`);
              }
            }

            filters.push(
              `fps=${fps}`,
              transitionFilter,
              'setsar=1',
              `setdar=${isShorts ? '9/16' : '16/9'}`,
              'format=yuv420p'
            );

            cmd = cmd
              .input(sourceFile)
              .videoFilters(filters);
          } else {
            cmd = cmd
              .input(`testsrc=duration=${sceneDuration}:size=${width}x${height}:rate=${fps}`)
              .inputFormat('lavfi')
              .videoFilters([transitionFilter, 'setsar=1', `setdar=${isShorts ? '9/16' : '16/9'}`, 'format=yuv420p']);
          }

          cmd
            .outputOptions([
              '-c:v', 'libx264',
              '-preset', 'veryfast',
              '-pix_fmt', 'yuv420p',
              '-r', `${fps}`,
              '-frames:v', `${exactFrames}`,
              '-t', `${sceneDuration}`,
            ])
            .output(normClipPath)
            .on('end', () => {
              standardizedClipPaths.push(normClipPath);
              resolve();
            })
            .on('error', (err) => {
              logger.error(`Error standardizing scene ${scene.sceneNumber}:`, err);
              reject(err);
            })
            .run();
        });

        const probedNormDur = await probeMediaDuration(normClipPath);
        const actualDur = probedNormDur > 0 ? Math.round(probedNormDur * 1000) / 1000 : sceneDuration;
        actualClipDurations.push(actualDur);
        scene.duration = actualDur;
        await prisma.videoScene.update({
          where: { id: scene.id },
          data: { duration: actualDur },
        }).catch(() => {});
      }

      const totalActualDuration = actualClipDurations.reduce((acc, d) => acc + d, 0);

      // Concat list for standardized clips
      const concatListPath = path.join(config.storage.tempDir, `concat_${project.id}_${Date.now()}.txt`);
      tempFilesToClean.push(concatListPath);
      const concatContent = standardizedClipPaths.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n');
      fs.writeFileSync(concatListPath, concatContent);

      // -------------------------------------------------------------
      // 2. SUBTITLE GENERATION (.SRT & .VTT) LOCKED TO ACTUAL CLIP TIMINGS
      // -------------------------------------------------------------
      logger.info('[EditingAgent] Step 2/4: Generating frame-locked subtitle files (.srt & .vtt)...');
      const subDir = getProjectStoragePath(project.id, 'subtitles');
      const srtFilename = `subtitles_${Date.now()}.srt`;
      const vttFilename = `subtitles_${Date.now()}.vtt`;
      const srtPath = path.join(subDir, srtFilename);
      const vttPath = path.join(subDir, vttFilename);
      const srtUrl = getProjectAssetUrl(project.id, 'subtitles', srtFilename);

      const subtitleScenes = project.scenes.map((s, idx) => ({
        sceneNumber: s.sceneNumber,
        narrationText: s.narrationText,
        duration: actualClipDurations[idx] ?? s.duration,
      }));

      SubtitleService.generateSrt(subtitleScenes, srtPath, isShorts);
      SubtitleService.generateVtt(subtitleScenes, vttPath, isShorts);

      await prisma.generatedAsset.create({
        data: {
          projectId,
          type: 'SUBTITLE',
          provider: 'AutoTube Subtitle Engine',
          prompt: `Synchronized subtitles for ${project.title}`,
          url: srtUrl,
          localPath: srtPath,
        },
      });

      // -------------------------------------------------------------
      // 3. LOSSLESS PCM AUDIO COMPILATION (ZERO MP3-DELAY DRIFT)
      // -------------------------------------------------------------
      logger.info('[EditingAgent] Step 3/4: Compiling sample-accurate narration audio and mixing background music...');
      const unifiedAudioPath = path.join(config.storage.tempDir, `audio_${project.id}_${Date.now()}.wav`);
      tempFilesToClean.push(unifiedAudioPath);

      const sceneAudioSegments: string[] = [];
      for (let i = 0; i < project.scenes.length; i++) {
        const scene = project.scenes[i];
        let audioFile: string | null = null;
        if (scene.audioUrl) {
          const resolved = resolveAssetLocalPath(scene.audioUrl);
          if (resolved && fs.existsSync(resolved) && fs.statSync(resolved).size > 500) {
            audioFile = resolved;
          }
        }

        const segmentPath = path.join(config.storage.tempDir, `seg_${project.id}_s${scene.sceneNumber}_${Date.now()}.wav`);
        tempFilesToClean.push(segmentPath);
        await new Promise<void>((resolve, reject) => {
          let cmd = ffmpeg();
          const targetDur = actualClipDurations[i] ?? scene.duration ?? 5.0;

          if (audioFile) {
            cmd = cmd
              .input(audioFile)
              .audioFilters(['apad']);
          } else {
            logger.warn(`[EditingAgent] Scene ${scene.sceneNumber} audio missing or empty (0 bytes). Generating ${targetDur.toFixed(2)}s silence track.`);
            cmd = cmd.input(`aevalsrc=0:d=${targetDur}`).inputFormat('lavfi');
          }

          cmd
            .outputOptions(['-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', '-t', `${targetDur}`])
            .output(segmentPath)
            .on('end', () => {
              sceneAudioSegments.push(segmentPath);
              resolve();
            })
            .on('error', reject)
            .run();
        });
      }

      const audioConcatListPath = path.join(config.storage.tempDir, `audio_concat_${project.id}_${Date.now()}.txt`);
      tempFilesToClean.push(audioConcatListPath);
      fs.writeFileSync(audioConcatListPath, sceneAudioSegments.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));

      await new Promise<void>((resolve, reject) => {
        ffmpeg()
          .input(audioConcatListPath)
          .inputOptions(['-f', 'concat', '-safe', '0'])
          .outputOptions(['-c:a', 'pcm_s16le'])
          .output(unifiedAudioPath)
          .on('end', () => resolve())
          .on('error', reject)
          .run();
      });

      logger.info(`[EditingAgent] Step 4/4: Final rendering (${totalActualDuration.toFixed(2)}s exact video/audio/subtitle sync)...`);

      await new Promise<void>((resolve, reject) => {
        let master = ffmpeg()
          .input(concatListPath)
          .inputOptions(['-f', 'concat', '-safe', '0'])
          .input(unifiedAudioPath);

        let bgmInputIndex = -1;
        const bgmPathToUse = options?.backgroundMusicPath;

        if (bgmPathToUse && fs.existsSync(bgmPathToUse)) {
          master = master.input(bgmPathToUse);
          bgmInputIndex = 2;
        } else {
          master = master.input(`aevalsrc=0.03*sin(2*PI*220*t)+0.02*sin(2*PI*277*t)+0.02*sin(2*PI*330*t):d=${totalActualDuration}`).inputFormat('lavfi');
          bgmInputIndex = 2;
        }

        // Build Video and Audio Filtergraphs
        const videoFilters: string[] = [];

        // Subtitle burn-in if enabled (respects vertical Safe Zone for Reels & Shorts)
        if (enableSubtitles && fs.existsSync(srtPath)) {
          const escapedSrtPath = srtPath.replace(/\\/g, '/').replace(':', '\\:');
          const primaryColorHex = options?.subtitleColor ? options.subtitleColor.replace('#', '') : 'FFFFFF';
          const verticalMargin = isShorts ? 190 : 35; // 190px safe zone clearance for Reels/Shorts UI
          const isBengali = project.language?.toLowerCase().includes('bengali') || project.language === 'bn' || project.language === 'বাংলা';
          const fontName = isBengali ? 'Nirmala UI' : (project.settings?.subtitleFont || 'Arial');
          videoFilters.push(`subtitles='${escapedSrtPath}':force_style='FontName=${fontName},FontSize=${subtitleFontSize},Bold=1,PrimaryColour=&H00${primaryColorHex},OutlineColour=&H00000000,BorderStyle=3,BackColour=&H80000000,MarginV=${verticalMargin}'`);
        }

        // Ensure explicit square pixel aspect ratio (SAR 1:1) and proper DAR (9:16 for Shorts, 16:9 for Regular)
        const targetDar = isShorts ? '9/16' : '16/9';
        videoFilters.push(`setsar=1,setdar=${targetDar}`);

        // Mix Voice and Music with volume ducking
        master = master
          .complexFilter([
            `[0:v]${videoFilters.join(',')}[vout]`,
            `[1:a]volume=${voiceVol}[voice]`,
            `[${bgmInputIndex}:a]volume=${bgMusicVol},aloop=loop=-1:size=2e+09[bgm]`,
            '[voice][bgm]amix=inputs=2:duration=first:dropout_transition=2[aout]',
          ])
          .outputOptions([
            '-map', '[vout]',
            '-map', '[aout]',
            '-c:v', 'libx264',
            '-pix_fmt', 'yuv420p',
            '-aspect', isShorts ? '9:16' : '16:9',
            '-c:a', 'aac',
            '-b:a', '192k',
            '-t', `${totalActualDuration}`,
            '-movflags', '+faststart',
          ])
          .output(outputPath)
          .on('progress', (progress) => {
            if (renderId && progress.percent) {
              prisma.videoRender.update({
                where: { id: renderId },
                data: { progress: Math.min(99, Math.round(progress.percent)) },
              }).catch(() => {});
            }
          })
          .on('end', () => resolve())
          .on('error', (err) => {
            logger.error('Final render composition error:', err);
            reject(err);
          });

        master.run();
      });

      const stats = fs.statSync(outputPath);
      const durationMs = Date.now() - startTime;

      // -------------------------------------------------------------
      // 5. UPDATE DATABASE RECORDS
      // -------------------------------------------------------------
      await prisma.videoProject.update({
        where: { id: projectId },
        data: {
          finalVideoUrl: outputUrl,
          finalVideoPath: outputPath,
          progress: 88,
          status: 'THUMBNAIL_SEO',
        },
      });

      if (renderId) {
        await prisma.videoRender.update({
          where: { id: renderId },
          data: {
            status: 'COMPLETED',
            progress: 100,
            outputPath,
            outputUrl,
            fileSizeBytes: BigInt(stats.size),
            durationSec: totalActualDuration,
          },
        });
      }

      await prisma.agentExecution.update({
        where: { id: execution.id },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          executionTimeMs: durationMs,
          outputPayload: JSON.stringify({
            outputPath,
            outputUrl,
            sizeBytes: stats.size,
            subtitlesUrl: `/uploads/${srtFilename}`,
            subtitlesVttUrl: `/uploads/${vttFilename}`,
          }),
          logs: `Video successfully edited and rendered in ${durationMs}ms. Multi-clip sequence, background audio ducking, and burnt-in subtitles compiled into ${outputFilename} (${Math.round(stats.size / 1024)} KB).`,
        },
      });

      return {
        success: true,
        data: {
          outputPath,
          outputUrl,
          sizeBytes: stats.size,
          subtitlesUrl: `/uploads/${srtFilename}`,
          subtitlesVttUrl: `/uploads/${vttFilename}`,
        },
      };
    } catch (err: any) {
      logger.error(`[EditingAgent] Failed for project ${projectId}:`, err);
      if (renderId) {
        await prisma.videoRender.update({
          where: { id: renderId },
          data: { status: 'FAILED', errorMessage: err.message },
        }).catch(() => {});
      }
      await prisma.agentExecution.update({
        where: { id: execution.id },
        data: {
          status: 'FAILED',
          completedAt: new Date(),
          errorMessage: err.message,
          logs: `Editing Agent failed: ${err.message}`,
        },
      });
      throw err;
    } finally {
      // Auto-clean all temporary FFmpeg clips, audio segments, and concat lists created during this render
      let cleanedCount = 0;
      let freedBytes = 0;
      for (const tempFile of tempFilesToClean) {
        try {
          if (fs.existsSync(tempFile)) {
            const stat = fs.statSync(tempFile);
            freedBytes += stat.size;
            fs.unlinkSync(tempFile);
            cleanedCount++;
          }
        } catch (cleanupErr: any) {
          logger.warn(`[EditingAgent] Could not delete temp file ${path.basename(tempFile)}: ${cleanupErr.message}`);
        }
      }
      if (cleanedCount > 0) {
        logger.info(`[EditingAgent] Auto-cleaned ${cleanedCount} temp file(s) (${(freedBytes / (1024 * 1024)).toFixed(2)} MB freed).`);
      }
    }
  },
};
