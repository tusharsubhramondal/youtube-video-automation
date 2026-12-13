import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { ImageProvider, ImageGenerationOptions } from '../interfaces.js';
import { prisma } from '../../services/prisma.service.js';
import { config } from '../../config/index.js';
import { logger } from '../../utils/logger.js';

export interface CloudflareCredentialEntry {
  label: string;
  accountId: string;
  apiToken: string;
  modelName: string;
}

const QUOTA_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes cooldown after quota/limit/auth failure

export class CloudflareImageProvider implements ImageProvider {
  name = 'Cloudflare Workers AI';
  private static exhaustedUntil = new Map<string, number>();

  static clearCooldowns() {
    CloudflareImageProvider.exhaustedUntil.clear();
  }

  private static credKey(entry: Pick<CloudflareCredentialEntry, 'accountId' | 'apiToken'>): string {
    return `${entry.accountId}::${entry.apiToken}`;
  }

  private static isQuotaOrAuthFailure(status?: number, message?: string): boolean {
    if (status === 401 || status === 402 || status === 403 || status === 429) {
      return true;
    }
    const lower = (message || '').toLowerCase();
    return /(limit|quota|exceeded|neuron|rate|exhausted|insufficient|credit|billing|unauthorized|invalid token|authentication|capacity|allocation)/.test(
      lower
    );
  }

  async getCredentialPool(): Promise<CloudflareCredentialEntry[]> {
    const entries: CloudflareCredentialEntry[] = [];
    const seen = new Set<string>();

    const pushEntry = (label: string, accountId: string, apiToken: string, modelName: string) => {
      const cleanAcc = accountId.trim();
      const cleanTok = apiToken.trim();
      if (!cleanAcc || !cleanTok) return;
      const key = `${cleanAcc}::${cleanTok}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push({
        label: label || `Key #${entries.length + 1}`,
        accountId: cleanAcc,
        apiToken: cleanTok,
        modelName: modelName || '@cf/black-forest-labs/flux-1-schnell',
      });
    };

    try {
      const record = await prisma.aIProvider.findUnique({
        where: { providerKey: 'cloudflare' },
      });

      if (record?.isEnabled) {
        const modelName = record.modelName || '@cf/black-forest-labs/flux-1-schnell';
        let primaryAccountId = (record.baseUrl || config.ai.cloudflareAccountId || '').trim();
        let parsedConfig: any = null;

        if (record.configJson) {
          try {
            parsedConfig = JSON.parse(record.configJson);
            if (!primaryAccountId && parsedConfig?.accountId) {
              primaryAccountId = String(parsedConfig.accountId).trim();
            }
          } catch {}
        }

        // Primary key(s) from record.apiKey (supports single key or comma/newline-separated keys)
        if (record.apiKey && primaryAccountId) {
          const primaryTokens = record.apiKey
            .split(/[\r\n,]+/)
            .map((t) => t.trim())
            .filter(Boolean);
          primaryTokens.forEach((tok, idx) => {
            pushEntry(
              idx === 0 ? 'Key #1 (Primary)' : `Key #${entries.length + 1}`,
              primaryAccountId,
              tok,
              modelName
            );
          });
        }

        // Additional / ordered accounts stored in configJson.accounts
        if (Array.isArray(parsedConfig?.accounts)) {
          parsedConfig.accounts.forEach((acc: any, idx: number) => {
            const accId = String(acc?.accountId || primaryAccountId || '').trim();
            const tok = String(acc?.apiToken || acc?.apiKey || '').trim();
            const lbl = String(acc?.label || '').trim() || `Key #${idx + 1}`;
            pushEntry(lbl, accId, tok, modelName);
          });
        }

        if (entries.length > 0) {
          return entries;
        }
      }
    } catch (err: any) {
      logger.warn(`[CloudflareAI] Could not load DB credentials: ${err.message}`);
    }

    if (config.ai.cloudflareApiToken && config.ai.cloudflareAccountId) {
      const envTokens = config.ai.cloudflareApiToken
        .split(/[\r\n,]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      envTokens.forEach((tok, idx) => {
        pushEntry(
          idx === 0 ? 'Env Key #1' : `Env Key #${idx + 1}`,
          config.ai.cloudflareAccountId,
          tok,
          '@cf/black-forest-labs/flux-1-schnell'
        );
      });
    }

    return entries;
  }

  async getCredentials(): Promise<{ accountId: string; apiToken: string; modelName: string } | null> {
    const pool = await this.getCredentialPool();
    if (pool.length === 0) return null;
    const now = Date.now();
    const active = pool.find((entry) => {
      const until = CloudflareImageProvider.exhaustedUntil.get(CloudflareImageProvider.credKey(entry));
      return !until || until <= now;
    });
    const chosen = active || pool[0];
    return {
      accountId: chosen.accountId,
      apiToken: chosen.apiToken,
      modelName: chosen.modelName,
    };
  }

  private async invokeWithCredential(
    creds: CloudflareCredentialEntry,
    options: ImageGenerationOptions,
    model: string
  ): Promise<{
    url: string;
    localPath: string;
    provider?: string;
    model?: string;
    fileSizeBytes?: number;
  }> {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/ai/run/${model}`;
    const payload: Record<string, any> = {
      prompt: options.prompt.substring(0, 2048),
    };
    if (typeof options.steps === 'number' && options.steps >= 1) {
      payload.steps = Math.min(8, Math.max(1, Math.round(options.steps)));
    }

    const response = await axios.post(endpoint, payload, {
      headers: {
        Authorization: `Bearer ${creds.apiToken}`,
        'Content-Type': 'application/json',
      },
      responseType: 'arraybuffer',
      timeout: 45000,
    });

    let imageBuffer: Buffer;
    const rawBuffer = Buffer.from(response.data);
    const rawText = rawBuffer.toString('utf-8');

    if (rawText.startsWith('{')) {
      try {
        const json = JSON.parse(rawText);
        if (json.result?.image) {
          imageBuffer = Buffer.from(json.result.image, 'base64');
        } else if (json.errors && json.errors.length > 0) {
          throw new Error(json.errors.map((e: any) => e.message).join(', '));
        } else {
          imageBuffer = rawBuffer;
        }
      } catch (parseErr: any) {
        if (parseErr.message && !parseErr.message.includes('JSON')) {
          throw parseErr;
        }
        imageBuffer = rawBuffer;
      }
    } else {
      imageBuffer = rawBuffer;
    }

    const targetDir = path.dirname(options.outputPath);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    fs.writeFileSync(options.outputPath, imageBuffer);
    const relPath = path.relative(config.storage.uploadDir, options.outputPath).replace(/\\/g, '/');
    const fileSizeBytes = imageBuffer.length;

    logger.info(`[CloudflareAI] Successfully generated image via ${creds.label} (${fileSizeBytes} bytes): ${relPath}`);

    return {
      url: `/uploads/${relPath}`,
      localPath: options.outputPath,
      provider: `Cloudflare Workers AI (${model})`,
      model,
      fileSizeBytes,
    };
  }

  async generateImage(options: ImageGenerationOptions): Promise<{
    url: string;
    localPath: string;
    provider?: string;
    model?: string;
    fileSizeBytes?: number;
  }> {
    const pool = await this.getCredentialPool();
    if (pool.length === 0) {
      throw new Error(
        'Cloudflare Workers AI is not configured. Please provide both your Cloudflare Account ID and API Token in Settings.'
      );
    }

    const now = Date.now();
    const healthy: CloudflareCredentialEntry[] = [];
    const cooledDown: CloudflareCredentialEntry[] = [];

    for (const entry of pool) {
      const until = CloudflareImageProvider.exhaustedUntil.get(CloudflareImageProvider.credKey(entry)) || 0;
      if (until <= now) {
        healthy.push(entry);
      } else {
        cooledDown.push(entry);
      }
    }

    // Try healthy keys in configured order first; if all are in cooldown, try cooled-down keys as last resort
    const orderedKeys = [...healthy, ...cooledDown];
    const errors: string[] = [];

    for (let i = 0; i < orderedKeys.length; i++) {
      const entry = orderedKeys[i];
      const model = options.model || entry.modelName || '@cf/black-forest-labs/flux-1-schnell';
      const cKey = CloudflareImageProvider.credKey(entry);

      logger.info(
        `[CloudflareAI] (${entry.label}, ${i + 1}/${orderedKeys.length}) Synthesizing image with model "${model}" for prompt: "${options.prompt.substring(0, 50)}..."`
      );

      try {
        const result = await this.invokeWithCredential(entry, options, model);
        CloudflareImageProvider.exhaustedUntil.delete(cKey);
        return result;
      } catch (err: any) {
        const status = err.response?.status as number | undefined;
        const errorMsg = err.response?.data
          ? Buffer.isBuffer(err.response.data)
            ? err.response.data.toString('utf-8')
            : JSON.stringify(err.response.data)
          : err.message;

        errors.push(`${entry.label}: ${errorMsg}`);

        if (CloudflareImageProvider.isQuotaOrAuthFailure(status, errorMsg)) {
          CloudflareImageProvider.exhaustedUntil.set(cKey, Date.now() + QUOTA_COOLDOWN_MS);
          logger.warn(
            `[CloudflareAI] ${entry.label} hit limit/auth error (status=${status ?? 'n/a'}). Marking cooldown & switching to next key... (${errorMsg})`
          );
        } else {
          logger.warn(
            `[CloudflareAI] ${entry.label} failed (${errorMsg}). Trying next available key...`
          );
        }
      }
    }

    logger.error(`[CloudflareAI] All ${orderedKeys.length} credential(s) failed: ${errors.join(' | ')}`);
    throw new Error(`Cloudflare Workers AI error: ${errors.join(' | ')}`);
  }
}

