import { GoogleGenerativeAI } from '@google/generative-ai';
import { LLMProvider, ResearchResult, ScriptResult } from '../interfaces.js';
import { logger } from '../../utils/logger.js';
import { safeParseJson } from '../../utils/json.util.js';
import {
  buildChapterPlan,
  buildChapterPromptBlock,
  assembleSeoDescription,
} from '../../utils/chapter.util.js';

export class GeminiProvider implements LLMProvider {
  name = 'Google Gemini';
  private genAI: GoogleGenerativeAI;
  private modelName: string;

  constructor(apiKey: string, modelName = 'gemini-flash-latest') {
    this.genAI = new GoogleGenerativeAI(apiKey);
    this.modelName = this.sanitizeModelName(modelName);
  }

  private sanitizeModelName(name?: string): string {
    // If empty or if model is one of the deprecated 1.5 / 2.0 / 2.5 models that return 404
    if (!name || name.includes('1.5') || name.includes('2.0') || name.includes('2.5')) {
      return 'gemini-flash-latest';
    }
    return name;
  }

  private cleanJson(text: string): string {
    return text.replace(/```json/gi, '').replace(/```/g, '').trim();
  }

  private async executeWithModelFallback(prompt: string): Promise<string> {
    const candidateModels = Array.from(
      new Set([
        this.sanitizeModelName(this.modelName),
        'gemini-flash-lite-latest',
        'gemini-flash-latest',
      ])
    ).filter(Boolean);

    let lastError: any = null;

    for (const model of candidateModels) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          if (attempt > 1) {
            await new Promise((r) => setTimeout(r, 1500 * attempt));
          }

          const generativeModel = this.genAI.getGenerativeModel({
            model,
            generationConfig: {
              responseMimeType: 'application/json',
              maxOutputTokens: 8192,
              temperature: 0.7,
            },
          });

          const response = await generativeModel.generateContent(prompt);
          const rawText = response.response.text();
          this.modelName = model; // Cache working model for subsequent agent calls
          return rawText;
        } catch (err: any) {
          lastError = err;
          const isHighDemand =
            err.message?.includes('503') ||
            err.status === 503 ||
            err.message?.includes('high demand') ||
            err.message?.includes('Service Unavailable');

          if (isHighDemand && attempt < 3) {
            logger.warn(
              `Gemini model "${model}" high demand (attempt ${attempt}/3). Retrying in ${1.5 * attempt}s...`
            );
            continue;
          }

          logger.warn(
            `Gemini model "${model}" failed (${err.message?.substring(0, 80)}). Trying fallback...`
          );
          break;
        }
      }
    }

    throw lastError;
  }

  async generateResearch(topic: string, category: string, language: string): Promise<ResearchResult> {
    try {
      const isBengali = language?.toLowerCase().includes('bengali') || language === 'bn' || language === 'বাংলা';
      const prompt = `You are an expert YouTube Content Strategist and Research Agent.
Conduct comprehensive research for a high-performing YouTube video on the following topic:
Topic: "${topic}"
Category: "${category}"
Language: "${language}"

CRITICAL JSON RULES:
- Output MUST be strictly valid JSON.
- Every string value and every item inside string arrays (keywords, points, hooks) MUST be enclosed in standard double quotes ("...").
- Do NOT use unescaped double quotes inside values.
${isBengali ? '- "angle", "targetAudience", "contentOutline", and "hooks" MUST be written in natural, fluent BENGALI script (বাংলায়).' : ''}

Schema:
{
  "topic": string,
  "angle": string (the unique hook/angle for viral appeal),
  "targetAudience": string,
  "keywords": string[] (list of 8-12 high-intent search keywords),
  "contentOutline": [
    {
      "sectionTitle": string,
      "points": string[]
    }
  ],
  "hooks": string[] (3 captivating intro hook variations)
}`;

      const rawText = await this.executeWithModelFallback(prompt);
      return safeParseJson<ResearchResult>(rawText);
    } catch (err) {
      logger.error('Gemini generateResearch error:', err);
      throw err;
    }
  }

  async generateScript(params: {
    topic: string;
    research: ResearchResult;
    targetDuration: number;
    format: 'SHORTS' | 'REGULAR';
    visualStyle: string;
    voiceStyle: string;
    language: string;
  }): Promise<ScriptResult> {
    try {
      const isShorts = params.format === 'SHORTS';
      const sceneCount = isShorts
        ? Math.max(4, Math.min(45, Math.round(params.targetDuration / 4)))
        : Math.max(6, Math.min(65, Math.round(params.targetDuration / 5)));

      const isInkExplainer = params.visualStyle?.toLowerCase().includes('ink');
      const styleDirective = isInkExplainer
        ? `VISUAL STYLE DIRECTIVE (INK EXPLAINER):
- Every "visualPrompt" MUST describe a minimalist 2D hand-drawn black ink sketch / line-art illustration on a clean off-white or cream parchment background, with clean negative space, expressive simple characters or visual metaphors, and ONE bold accent marker color (like red or amber). Keep backgrounds uncluttered.`
        : `VISUAL STYLE DIRECTIVE:
- Tailor every "visualPrompt" vividly for "${params.visualStyle}" style.`;

      const isBengali = params.language?.toLowerCase().includes('bengali') || params.language === 'bn' || params.language === 'বাংলা';
      const languageInstruction = isBengali
        ? `CRITICAL LANGUAGE REQUIREMENT:
- "title", "hook", "callToAction", and ALL "narrationText" MUST be written in natural, fluent, and highly engaging BENGALI script (বাংলায়).
- Use natural conversational Bengali with rich storytelling and mystery tone.
- CRITICAL EXCEPTION: Each "visualPrompt" MUST ALWAYS BE WRITTEN IN DETAILED ENGLISH for the AI text-to-image generator (FLUX), describing lighting, subjects, atmosphere, and textures in English.`
        : `CRITICAL LANGUAGE REQUIREMENT:
- All narrationText, title, hook, and callToAction MUST be in "${params.language}".
- CRITICAL EXCEPTION: Each "visualPrompt" MUST ALWAYS BE IN ENGLISH for the AI text-to-image generator.`;

      const prompt = `You are an elite YouTube Scriptwriter and Director.
Craft a fast-paced scene-by-scene production script for a YouTube video:
Topic: "${params.topic}"
Format: "${params.format}" (${isShorts ? '9:16 vertical fast-paced hook' : '16:9 dynamic explainer storytelling'})
Target Duration: ${params.targetDuration} seconds
Visual Style: "${params.visualStyle}"
Voice Style: "${params.voiceStyle}"
Target Language: "${params.language}"
Target Scene Count: ${sceneCount} scenes (approximately 4 to 6 seconds per scene).

PACING & VISUAL RHYTHM RULES (CRITICAL):
- Break the narration into fast, punchy 4-6 second visual beats (like Ink Explainer / high-retention explainer videos), NEVER 15-20 second monologues per image.
- Each scene MUST contain ONLY 1 short, crisp spoken sentence (strictly 8 to 15 words maximum in "narrationText"). NEVER put multiple sentences or long paragraphs in a single scene.
- Every new idea, example, or beat MUST split into a separate scene with its own fresh "visualPrompt".
${styleDirective}

${languageInstruction}

Research Context:
Angle: ${params.research.angle}
Keywords: ${params.research.keywords.join(', ')}

CRITICAL JSON FORMATTING RULES:
- Output MUST be 100% strictly valid JSON matching the schema.
- NEVER use unescaped double quotes (") inside "narrationText" or "visualPrompt". If quoting speech, concepts, or titles, use single quotes (') or punctuation.
- Do NOT insert raw unescaped newlines inside string values. Keep each narrationText and visualPrompt as a single continuous line.
- Ensure all brackets and braces are completely closed.

Return a valid JSON object matching this exact schema:
{
  "title": string,
  "hook": string,
  "scenes": [
    {
      "sceneNumber": number,
      "narrationText": string (exact spoken voiceover words in the requested language),
      "visualPrompt": string (vivid text-to-image prompt in ENGLISH tailored for ${params.visualStyle} style),
      "cameraMovement": string (cinematic camera motion, choose from: "2.5D Parallax (Cinematic Depth)", "2.5D Parallax (Fire Embers)", "2.5D Parallax (Rain Atmosphere)", "2.5D Parallax (Cosmic Dust)", "Zoom in", "Zoom out", "Pan left to right", "Pan right to left", "Tilt up", "Tilt down"),
      "transition": string (e.g., "fade", "wipe", "cut"),
      "durationSeconds": number (estimated duration of this scene in seconds, e.g. 5)
    }
  ],
  "callToAction": string,
  "totalEstimatedDuration": number
}`;

      const rawText = await this.executeWithModelFallback(prompt);
      const parsed = safeParseJson<any>(rawText);

      // Handle cases where the LLM returns an array of scenes directly
      let scriptResult: ScriptResult;
      if (Array.isArray(parsed)) {
        scriptResult = {
          title: params.topic,
          hook: params.topic,
          scenes: parsed,
          callToAction: 'Subscribe for more!',
          totalEstimatedDuration: params.targetDuration,
        };
      } else {
        scriptResult = parsed as ScriptResult;
      }

      if (!Array.isArray(scriptResult.scenes)) {
        scriptResult.scenes = [];
      }

      // Sanitize scene properties
      scriptResult.scenes = scriptResult.scenes.map((s: any, idx: number) => ({
        sceneNumber: typeof s.sceneNumber === 'number' ? s.sceneNumber : idx + 1,
        narrationText: String(s.narrationText || '').trim(),
        visualPrompt: String(s.visualPrompt || '').trim() || `Cinematic visual representation of ${params.topic}`,
        cameraMovement: s.cameraMovement || (params.visualStyle?.includes('Parallax') ? 'Auto (2.5D Parallax Cycle)' : 'Auto (Cinematic Cycle)'),
        transition: s.transition || 'fade',
        durationSeconds: typeof s.durationSeconds === 'number' && s.durationSeconds > 0 ? s.durationSeconds : 5,
      }));

      return scriptResult;
    } catch (err) {
      logger.error('Gemini generateScript error:', err);
      throw err;
    }
  }

  async generateSeoMetadata(params: {
    topic: string;
    script: ScriptResult;
    category: string;
    language?: string;
  }): Promise<{
    titles: string[];
    description: string;
    tags: string[];
    hashtags: string[];
    thumbnailTextIdeas: string[];
  }> {
    try {
      const isBengali = params.language?.toLowerCase().includes('bengali') || params.language === 'bn' || params.language === 'বাংলা';
      const languageDirective = isBengali
        ? `CRITICAL LANGUAGE REQUIREMENT:
- All 5 "titles" MUST be written in BENGALI (বাংলা) with high CTR, intriguing mystery/storytelling angle.
- The "description" MUST be written in BENGALI (বাংলা) including hook, chapter summary, and call to action.
- "tags" should include both high-intent Bengali search terms (e.g. রহস্য, অজানা তথ্য, বাংলা রহস্য, সত্য ঘটনা) and broad English keywords.
- "hashtags" should include trending Bengali and global hashtags (e.g. #রহস্য #বাংলাডকুমেন্টারি #Shorts #Mystery).
- "thumbnailTextIdeas" MUST be punchy 2-4 word Bengali phrases.`
        : params.language && params.language !== 'English'
          ? `CRITICAL LANGUAGE REQUIREMENT: All titles, description, and thumbnailTextIdeas MUST be written in "${params.language}".`
          : ``;

      const plan = buildChapterPlan(
        params.script.scenes || [],
        params.script.totalEstimatedDuration
      );
      const chapterPromptBlock = buildChapterPromptBlock(plan);
      const chapterCount = plan.slots.length;

      const prompt = `You are a YouTube SEO Master.
Generate hyper-optimized YouTube metadata for this video:
Topic: "${params.topic}"
Category: "${params.category}"
Script Title: "${params.script.title}"
Script Hook: "${params.script.hook}"
${params.language ? `Language: "${params.language}"` : ''}
Exact Video Duration: ${plan.formattedTotal} (${Math.round(plan.totalDurationSec)} seconds)

FULL VIDEO CHAPTER SECTIONS (ALL SCENES & EXACT START TIMES):
${chapterPromptBlock}

${languageDirective}

CRITICAL CHAPTER / TIMESTAMP INSTRUCTIONS:
- Do NOT invent or change any timestamps. The exact chapter timestamps are already locked above.
- Return "chapterTitles" as an array of EXACTLY ${chapterCount} concise, engaging chapter titles corresponding 1-to-1 with Chapter 1 through Chapter ${chapterCount} above.
- Do NOT put numbers or timestamps inside "chapterTitles" (just the clean title text for each section).
- In "description", write an SEO-rich hook, concise summary, and call to action (do NOT manually invent timestamps; they will be inserted automatically).

Return valid JSON with:
{
  "titles": string[] (5 high-CTR title variations under 80 characters, avoiding spammy clickbait),
  "description": string (SEO-rich description with hook, summary, and call to action),
  "chapterTitles": string[] (exact ${chapterCount} engaging chapter titles matching Chapter 1..${chapterCount} above, without timestamps),
  "tags": string[] (15-20 relevant YouTube tags),
  "hashtags": string[] (5 trending hashtags starting with #),
  "thumbnailTextIdeas": string[] (4 punchy 2-4 word phrases to put on the thumbnail image)
}`;

      const rawText = await this.executeWithModelFallback(prompt);
      const parsed = safeParseJson<any>(rawText);

      return {
        titles: Array.isArray(parsed?.titles) ? parsed.titles : [params.script.title || params.topic],
        description: assembleSeoDescription(parsed?.description || '', plan, parsed?.chapterTitles),
        tags: Array.isArray(parsed?.tags) ? parsed.tags : [],
        hashtags: Array.isArray(parsed?.hashtags) ? parsed.hashtags : [],
        thumbnailTextIdeas: Array.isArray(parsed?.thumbnailTextIdeas) ? parsed.thumbnailTextIdeas : [],
      };
    } catch (err) {
      logger.error('Gemini generateSeoMetadata error:', err);
      throw err;
    }
  }

  async generateThumbnailPrompt(topic: string, visualStyle: string): Promise<{
    concept: string;
    prompt: string;
    overlayText: string;
  }> {
    try {
      const prompt = `You are a viral YouTube Thumbnail Designer.
Generate a thumbnail concept for:
Topic: "${topic}"
Visual Style: "${visualStyle}"

Return valid JSON:
{
  "concept": string (description of the visual concept and psychological trigger),
  "prompt": string (highly detailed text-to-image prompt with expressive facial reaction, lighting, vivid contrast, 8k resolution, photorealistic or matching ${visualStyle}),
  "overlayText": string (2 to 4 bold words to overlay on thumbnail)
}`;

      const rawText = await this.executeWithModelFallback(prompt);
      return safeParseJson(rawText);
    } catch (err) {
      logger.error('Gemini generateThumbnailPrompt error:', err);
      throw err;
    }
  }

  async generateText(prompt: string): Promise<string> {
    try {
      return await this.executeWithModelFallback(prompt);
    } catch (err: any) {
      logger.error('Gemini generateText error:', err);
      throw err;
    }
  }
}

