import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { TTSOptions, TTSProvider } from '../interfaces.js';
import { prisma } from '../../services/prisma.service.js';
import { config } from '../../config/index.js';
import { ffmpeg } from '../../services/ffmpeg.service.js';
import { logger } from '../../utils/logger.js';

export const GEMINI_TTS_VOICES = [
  'Kira',
  'Aoede',
  'Kore',
  'Charon',
  'Orus',
  'Puck',
  'Fenrir',
  'Zephyr',
  'Leda',
] as const;

interface GeminiVoiceKeyEntry {
  label: string;
  apiKey: string;
}

const RPM_COOLDOWN_MS = 65 * 1000; // Free tier RPM resets every 60s
const AUTH_COOLDOWN_MS = 30 * 60 * 1000;

export class GeminiTTSProvider implements TTSProvider {
  name = 'Google Gemini AI Speech';
  private static exhaustedUntil = new Map<string, number>();
  private static roundRobinCursor = 0;

  static clearCooldowns() {
    GeminiTTSProvider.exhaustedUntil.clear();
  }

  private static isQuotaOrAuthError(status?: number, message?: string): boolean {
    if (status === 401 || status === 402 || status === 403 || status === 429) return true;
    const lower = (message || '').toLowerCase();
    return /(quota|rate|limit|exhausted|exceeded|unauthorized|invalid.*key|permission|billing)/.test(
      lower
    );
  }

  private async getApiKeyPool(): Promise<GeminiVoiceKeyEntry[]> {
    const pool: GeminiVoiceKeyEntry[] = [];
    const seen = new Set<string>();

    const pushKey = (label: string, key?: string | null) => {
      const clean = (key || '').trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      pool.push({ label, apiKey: clean });
    };

    try {
      // 1. Dedicated 4-key Gemini Voice Pool (providerKey: 'gemini_tts')
      const ttsRecord = await prisma.aIProvider.findUnique({
        where: { providerKey: 'gemini_tts' },
      });
      if (ttsRecord?.isEnabled !== false) {
        if (ttsRecord?.apiKey) pushKey('Voice Key #1', ttsRecord.apiKey);
        if (ttsRecord?.configJson) {
          try {
            const parsed = JSON.parse(ttsRecord.configJson);
            if (Array.isArray(parsed.backupKeys)) {
              parsed.backupKeys.forEach((k: string, idx: number) =>
                pushKey(`Voice Key #${idx + 2}`, k)
              );
            }
          } catch {
            // ignore malformed configJson
          }
        }
      }

      // 2. Fallback to main 'gemini' provider key in DB
      const mainRecord = await prisma.aIProvider.findUnique({
        where: { providerKey: 'gemini' },
      });
      if (mainRecord?.apiKey) {
        pushKey('Main Gemini Key', mainRecord.apiKey);
      }
    } catch {
      // ignore DB lookup error
    }

    // 3. Fallback to .env GEMINI_API_KEY
    pushKey('Env GEMINI_API_KEY', process.env.GEMINI_API_KEY);
    return pool;
  }

  private createWavBuffer(pcmData: Buffer, sampleRate = 24000): Buffer {
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + pcmData.length, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20); // PCM
    header.writeUInt16LE(1, 22); // Mono
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(sampleRate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcmData.length, 40);
    return Buffer.concat([header, pcmData]);
  }

  async generateSpeech(options: TTSOptions): Promise<{
    url: string;
    localPath: string;
    durationSeconds: number;
  }> {
    const pool = await this.getApiKeyPool();
    if (pool.length === 0) {
      throw new Error('No Gemini API keys configured for Gemini AI Speech.');
    }

    const rawVoice = (options.voiceStyle || 'Aoede').replace(/^gemini:/i, '').trim();
    const voiceName = GEMINI_TTS_VOICES.includes(rawVoice as any) ? rawVoice : 'Aoede';

    const now = Date.now();
    const activeKeys = pool.filter((entry) => {
      const until = GeminiTTSProvider.exhaustedUntil.get(entry.apiKey);
      return !until || until <= now;
    });
    const baseCandidates = activeKeys.length > 0 ? activeKeys : pool;
    // Rotate starting key on every call (round-robin) so 3 RPM per-key limit is spread evenly
    const offset = GeminiTTSProvider.roundRobinCursor % baseCandidates.length;
    GeminiTTSProvider.roundRobinCursor = (GeminiTTSProvider.roundRobinCursor + 1) % 100000;
    const candidates = [
      ...baseCandidates.slice(offset),
      ...baseCandidates.slice(0, offset),
    ];

    let b64: string | undefined;
    let lastError: any = null;

    for (const entry of candidates) {
      try {
        logger.info(
          `[GeminiTTS] Trying ${entry.label} (${voiceName}) for: "${options.text.substring(0, 35)}..."`
        );
        const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${encodeURIComponent(
          entry.apiKey
        )}`;

        const resp = await axios.post(
          url,
          {
            contents: [{ parts: [{ text: options.text }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
            },
          },
          { timeout: 30000 }
        );

        const data = resp.data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (data) {
          b64 = data;
          break;
        }
        throw new Error('Gemini TTS returned no audio data.');
      } catch (err: any) {
        lastError = err;
        const status = err?.response?.status;
        const msg = err?.response?.data?.error?.message || err?.message || '';
        logger.warn(`[GeminiTTS] ${entry.label} failed (${status || 'err'}): ${msg}`);
        if (GeminiTTSProvider.isQuotaOrAuthError(status, msg)) {
          const cooldown = status === 429 ? RPM_COOLDOWN_MS : AUTH_COOLDOWN_MS;
          GeminiTTSProvider.exhaustedUntil.set(entry.apiKey, Date.now() + cooldown);
        }
      }
    }

    if (!b64) {
      throw lastError || new Error('All Gemini TTS keys failed.');
    }

    const pcmBuf = Buffer.from(b64, 'base64');
    const wavBuf = this.createWavBuffer(pcmBuf, 24000);

    const targetDir = path.dirname(options.outputPath);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const isMp3 = options.outputPath.toLowerCase().endsWith('.mp3');
    if (isMp3) {
      const tmpWav = options.outputPath.replace(/\.mp3$/i, '.tmp.wav');
      fs.writeFileSync(tmpWav, wavBuf);
      await new Promise<void>((resolve, reject) => {
        ffmpeg(tmpWav)
          .audioCodec('libmp3lame')
          .audioBitrate('128k')
          .output(options.outputPath)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run();
      });
      if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
    } else {
      fs.writeFileSync(options.outputPath, wavBuf);
    }

    const durationSeconds = await new Promise<number>((resolve) => {
      ffmpeg.ffprobe(options.outputPath, (err, meta) => {
        if (err || !meta?.format?.duration) {
          resolve(Number((pcmBuf.length / (24000 * 2)).toFixed(2)));
          return;
        }
        resolve(Number(Number(meta.format.duration).toFixed(2)));
      });
    });

    const relPath = path.relative(config.storage.uploadDir, options.outputPath).replace(/\\/g, '/');
    return {
      url: `/uploads/${relPath}`,
      localPath: options.outputPath,
      durationSeconds,
    };
  }
}
