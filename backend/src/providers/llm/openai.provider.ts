import axios from 'axios';
import { LLMProvider, ResearchResult, ScriptResult } from '../interfaces.js';
import { logger } from '../../utils/logger.js';
import { safeParseJson } from '../../utils/json.util.js';
import {
  buildChapterPlan,
  buildChapterPromptBlock,
  assembleSeoDescription,
} from '../../utils/chapter.util.js';

export class OpenAIProvider implements LLMProvider {
  name = 'OpenAI';
  private apiKey: string;
  private modelName: string;

  constructor(apiKey: string, modelName = 'gpt-4o') {
    this.apiKey = apiKey;
    this.modelName = modelName;
  }

  private cleanJson(text: string): string {
    return text.replace(/```json/gi, '').replace(/```/g, '').trim();
  }

  private async executeChatCompletion(systemPrompt: string, userPrompt: string): Promise<string> {
    try {
      const response = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        {
          model: this.modelName,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          response_format: { type: 'json_object' },
          temperature: 0.7,
        },
        {
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          timeout: 60000,
        }
      );

      const content = response.data?.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error('No content returned from OpenAI Chat Completion');
      }
      return content;
    } catch (err: any) {
      const msg = err.response?.data?.error?.message || err.message;
      logger.error(`[OpenAIProvider] Model ${this.modelName} error: ${msg}`);
      throw new Error(`OpenAI API error: ${msg}`);
    }
  }

  async generateResearch(topic: string, category: string, language: string): Promise<ResearchResult> {
    const systemPrompt = `You are an expert YouTube Content Strategist and Research Agent. Always respond with a valid JSON object matching the requested schema.`;
    const userPrompt = `Conduct comprehensive research for a high-performing YouTube video on the following topic:
Topic: "${topic}"
Category: "${category}"
Language: "${language}"

Return a valid JSON object matching this schema:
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

    const rawText = await this.executeChatCompletion(systemPrompt, userPrompt);
    return safeParseJson<ResearchResult>(rawText);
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
    const isShorts = params.format === 'SHORTS';
    const sceneCount = isShorts
      ? Math.max(4, Math.min(45, Math.round(params.targetDuration / 4)))
      : Math.max(6, Math.min(65, Math.round(params.targetDuration / 5)));

    const isInkExplainer = params.visualStyle?.toLowerCase().includes('ink');
    const styleDirective = isInkExplainer
      ? `- VISUAL STYLE (INK EXPLAINER): Every "visualPrompt" MUST describe a minimalist 2D hand-drawn black ink sketch / line-art illustration on a clean off-white/parchment background, clean negative space, expressive simple characters or visual metaphors, and one accent color (red or amber).`
      : `- Tailor every "visualPrompt" vividly for "${params.visualStyle}" style.`;

    const systemPrompt = `You are an elite YouTube Scriptwriter and Director. Return ONLY valid JSON matching the exact schema requested.`;
    const userPrompt = `Craft a fast-paced scene-by-scene production script for a YouTube video:
Topic: "${params.topic}"
Format: "${params.format}" (${isShorts ? '9:16 vertical fast-paced hook' : '16:9 dynamic explainer storytelling'})
Target Duration: ${params.targetDuration} seconds
Visual Style: "${params.visualStyle}"
Voice Style: "${params.voiceStyle}"
Language: "${params.language}"
Target Scene Count: ${sceneCount} scenes (approximately 4 to 6 seconds per scene).

PACING & VISUAL RHYTHM RULES (CRITICAL):
- Break the narration into fast, punchy 4-6 second visual beats (just like top explainer channels).
- Each scene MUST contain ONLY 1 short, crisp spoken sentence (strictly 8 to 15 words maximum in "narrationText"). NEVER write multi-sentence paragraphs inside a single scene.
- Every new idea, contrast, or action MUST be a separate scene with its own fresh "visualPrompt".
${styleDirective}

Research Context:
Angle: ${params.research.angle}
Keywords: ${params.research.keywords.join(', ')}

Return a valid JSON object matching this exact schema:
{
  "title": string,
  "hook": string,
  "scenes": [
    {
      "sceneNumber": number,
      "narrationText": string (exact spoken voiceover words),
      "visualPrompt": string (vivid text-to-image prompt tailored for ${params.visualStyle} style),
      "cameraMovement": string (cinematic camera motion, choose from: "2.5D Parallax (Cinematic Depth)", "2.5D Parallax (Fire Embers)", "2.5D Parallax (Rain Atmosphere)", "2.5D Parallax (Cosmic Dust)", "Zoom in", "Zoom out", "Pan left to right", "Pan right to left", "Tilt up", "Tilt down"),
      "transition": string (e.g., "fade", "wipe", "cut"),
      "durationSeconds": number (estimated duration of this scene in seconds, e.g. 5)
    }
  ],
  "callToAction": string,
  "totalEstimatedDuration": number
}`;

    const rawText = await this.executeChatCompletion(systemPrompt, userPrompt);
    return safeParseJson<ScriptResult>(rawText);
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
    const plan = buildChapterPlan(
      params.script.scenes || [],
      params.script.totalEstimatedDuration
    );
    const chapterPromptBlock = buildChapterPromptBlock(plan);
    const chapterCount = plan.slots.length;
    const languageDirective =
      params.language && params.language !== 'English'
        ? `All titles, description, chapterTitles, and thumbnailTextIdeas MUST be written in "${params.language}".`
        : '';

    const systemPrompt = `You are a YouTube SEO Master. Return ONLY valid JSON matching the requested schema.`;
    const userPrompt = `Generate hyper-optimized YouTube metadata for this video:
Topic: "${params.topic}"
Category: "${params.category}"
Script Title: "${params.script.title}"
Script Hook: "${params.script.hook}"
${params.language ? `Language: "${params.language}"` : ''}
Exact Video Duration: ${plan.formattedTotal} (${Math.round(plan.totalDurationSec)} seconds)

FULL VIDEO CHAPTER SECTIONS (ALL SCENES & EXACT START TIMES):
${chapterPromptBlock}

${languageDirective}

CRITICAL INSTRUCTIONS:
- Do NOT invent timestamps. Return "chapterTitles" as an array of EXACTLY ${chapterCount} concise engaging chapter titles matching Chapter 1..${chapterCount} above (without timestamps).
- In "description", write an SEO-rich hook, summary, and call to action without timestamp lines.

Return valid JSON with:
{
  "titles": string[] (5 high-CTR title variations under 80 characters, avoiding spammy clickbait),
  "description": string (SEO-rich description with hook, summary, and call to action),
  "chapterTitles": string[] (exact ${chapterCount} engaging chapter titles matching Chapter 1..${chapterCount} above),
  "tags": string[] (15-20 relevant YouTube tags),
  "hashtags": string[] (5 trending hashtags starting with #),
  "thumbnailTextIdeas": string[] (4 punchy 2-4 word phrases to put on the thumbnail image)
}`;

    const rawText = await this.executeChatCompletion(systemPrompt, userPrompt);
    const parsed = safeParseJson<any>(rawText);

    return {
      titles: Array.isArray(parsed?.titles) ? parsed.titles : [params.script.title || params.topic],
      description: assembleSeoDescription(parsed?.description || '', plan, parsed?.chapterTitles),
      tags: Array.isArray(parsed?.tags) ? parsed.tags : [],
      hashtags: Array.isArray(parsed?.hashtags) ? parsed.hashtags : [],
      thumbnailTextIdeas: Array.isArray(parsed?.thumbnailTextIdeas) ? parsed.thumbnailTextIdeas : [],
    };
  }

  async generateThumbnailPrompt(topic: string, visualStyle: string): Promise<{
    concept: string;
    prompt: string;
    overlayText: string;
  }> {
    const systemPrompt = `You are a viral YouTube Thumbnail Designer. Return ONLY valid JSON matching the requested schema.`;
    const userPrompt = `Generate a thumbnail concept for:
Topic: "${topic}"
Visual Style: "${visualStyle}"

Return valid JSON:
{
  "concept": string (description of the visual concept and psychological trigger),
  "prompt": string (highly detailed text-to-image prompt with expressive facial reaction, lighting, vivid contrast, 8k resolution, photorealistic or matching ${visualStyle}),
  "overlayText": string (2 to 4 bold words to overlay on thumbnail)
}`;

    const rawText = await this.executeChatCompletion(systemPrompt, userPrompt);
    return safeParseJson(rawText);
  }

  async generateText(prompt: string, systemPrompt = 'You are a viral content strategist. Always respond strictly in valid JSON.'): Promise<string> {
    return await this.executeChatCompletion(systemPrompt, prompt);
  }
}

