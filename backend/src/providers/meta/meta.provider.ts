import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { logger } from '../../utils/logger.js';
import { config } from '../../config/index.js';

export interface MetaPageInfo {
  pageId: string;
  pageName: string;
  avatarUrl?: string;
  instagramAccountId?: string;
  instagramUsername?: string;
  resolvedPageToken?: string;
}

export interface PublishReelResult {
  mediaId: string;
  platform: 'INSTAGRAM_REELS' | 'FACEBOOK_REELS';
  permalink?: string;
}

export class MetaGraphProvider {
  private apiVersion = 'v19.0';
  private baseUrl = 'https://graph.facebook.com';

  /**
   * Resolves the Page-scoped Access Token even if a User Access Token was supplied.
   */
  async resolvePageAccessToken(pageId: string, token: string): Promise<string> {
    try {
      const pageRes = await axios.get(`${this.baseUrl}/${this.apiVersion}/${pageId}`, {
        params: {
          fields: 'access_token',
          access_token: token,
        },
        timeout: 12000,
      });
      if (pageRes.data?.access_token) {
        logger.info(`[MetaProvider] Resolved Page-specific access_token directly for Page ${pageId}.`);
        return String(pageRes.data.access_token).trim();
      }
    } catch {}

    try {
      const accRes = await axios.get(`${this.baseUrl}/${this.apiVersion}/me/accounts`, {
        params: {
          fields: 'id,access_token',
          limit: 50,
          access_token: token,
        },
        timeout: 12000,
      });
      const match = (accRes.data?.data || []).find((p: any) => String(p.id) === String(pageId));
      if (match?.access_token) {
        logger.info(`[MetaProvider] Resolved Page Access Token via /me/accounts for Page ${pageId}.`);
        return String(match.access_token).trim();
      }
    } catch {}

    return token;
  }

  /**
   * Validates a Facebook Page Access Token (or User Token) and retrieves Page details
   * including any linked Instagram Business or Creator account and resolved Page token.
   */
  async validateAndGetPageDetails(pageId: string, pageAccessToken: string): Promise<MetaPageInfo> {
    try {
      logger.info(`[MetaProvider] Verifying Facebook Page ${pageId} via Graph API...`);
      const url = `${this.baseUrl}/${this.apiVersion}/${pageId}`;
      const res = await axios.get(url, {
        params: {
          fields: 'id,name,access_token,picture{url},instagram_business_account{id,username,profile_picture_url}',
          access_token: pageAccessToken,
        },
        timeout: 15000,
      });

      const data = res.data;
      const resolvedToken = data.access_token
        ? String(data.access_token).trim()
        : await this.resolvePageAccessToken(data.id || pageId, pageAccessToken);

      const pageInfo: MetaPageInfo = {
        pageId: data.id,
        pageName: data.name,
        avatarUrl: data.picture?.data?.url,
        resolvedPageToken: resolvedToken,
      };

      if (data.instagram_business_account) {
        pageInfo.instagramAccountId = data.instagram_business_account.id;
        pageInfo.instagramUsername = data.instagram_business_account.username;
        logger.info(`[MetaProvider] Found linked Instagram Business Account: @${pageInfo.instagramUsername} (${pageInfo.instagramAccountId})`);
      } else {
        logger.warn(`[MetaProvider] Facebook Page ${pageId} has no linked Instagram Business Account. Facebook Reels will work, but Instagram Reels publishing requires linking an IG Business/Creator account in Page settings.`);
      }

      return pageInfo;
    } catch (err: any) {
      const errorMsg = err.response?.data?.error?.message || err.message;
      logger.error(`[MetaProvider] Failed to validate Page Token: ${errorMsg}`);
      throw new Error(`Meta Graph API Validation Error: ${errorMsg}`);
    }
  }

  /**
   * Publishes an Instagram Reel using Meta's Resumable Binary Upload (when localFilePath is given,
   * works directly from localhost!) or URL Container Flow (when videoUrl is given).
   */
  async publishInstagramReel(params: {
    instagramAccountId: string;
    pageAccessToken: string;
    videoUrl?: string;
    localFilePath?: string;
    caption: string;
    shareToFeed?: boolean;
  }): Promise<PublishReelResult> {
    const { instagramAccountId, pageAccessToken, videoUrl, localFilePath, caption, shareToFeed = true } = params;
    logger.info(`[MetaProvider] Initiating Instagram Reel publishing on account ${instagramAccountId}...`);

    const hasPublicHttpsUrl = Boolean(
      videoUrl && /^https:\/\/(?!(?:localhost|127\.0\.0\.1)(?:[:/]|$))/i.test(videoUrl.trim())
    );

    try {
      const createContainerUrl = `${this.baseUrl}/${this.apiVersion}/${instagramAccountId}/media`;
      let containerId: string | undefined;

      // Prefer async video_url ingestion when a real public HTTPS URL (e.g. tunnel/CDN) is configured,
      // because Meta's synchronous ig-api-upload (rupload) times out (~35-39s) on longer Reels (>~60s).
      if (!hasPublicHttpsUrl && localFilePath && fs.existsSync(localFilePath)) {
        logger.info(`[MetaProvider] Initializing Instagram resumable binary upload (${path.basename(localFilePath)})...`);
        const initRes = await axios.post(createContainerUrl, null, {
          params: {
            media_type: 'REELS',
            upload_type: 'resumable',
            caption,
            share_to_feed: shareToFeed,
            access_token: pageAccessToken,
          },
          timeout: 25000,
        });

        containerId = initRes.data.id;
        const uploadUri =
          initRes.data.uri || `https://rupload.facebook.com/ig-api-upload/${this.apiVersion}/${containerId}`;

        if (!containerId) {
          throw new Error('Meta did not return a container ID for Instagram resumable upload.');
        }

        const fileBuffer = fs.readFileSync(localFilePath);
        logger.info(`[MetaProvider] Streaming ${fileBuffer.length} bytes to Instagram rupload container ${containerId}...`);

        await axios.post(uploadUri, fileBuffer, {
          headers: {
            Authorization: `OAuth ${pageAccessToken}`,
            offset: '0',
            file_size: String(fileBuffer.length),
            'Content-Type': 'application/octet-stream',
          },
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
          timeout: 180000,
        });
      } else {
        if (!videoUrl) {
          throw new Error('Either localFilePath or public videoUrl is required for Instagram Reel publishing.');
        }

        const containerRes = await axios.post(createContainerUrl, null, {
          params: {
            media_type: 'REELS',
            video_url: videoUrl,
            caption,
            share_to_feed: shareToFeed,
            access_token: pageAccessToken,
          },
          timeout: 25000,
        });
        containerId = containerRes.data.id;
      }

      if (!containerId) {
        throw new Error('Meta did not return a container ID for the Instagram Reel.');
      }
      logger.info(`[MetaProvider] Instagram Reel container created: ${containerId}. Awaiting video ingest & transcoding...`);

      // Step 2: Poll Container Status
      let isReady = false;
      const maxRetries = 30; // 30 * 4s = 120s timeout
      for (let i = 0; i < maxRetries; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        const statusRes = await axios.get(
          `${this.baseUrl}/${this.apiVersion}/${containerId}`,
          {
            params: {
              fields: 'status_code,status',
              access_token: pageAccessToken,
            },
            timeout: 15000,
          }
        );

        const statusCode = statusRes.data.status_code;
        logger.info(`[MetaProvider] Container ${containerId} status check (${i + 1}/${maxRetries}): ${statusCode}`);

        if (statusCode === 'FINISHED') {
          isReady = true;
          break;
        } else if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
          throw new Error(`Meta video processing failed with status: ${statusCode} (${statusRes.data.status || 'Unknown error'})`);
        }
      }

      if (!isReady) {
        throw new Error('Timeout waiting for Meta to finish processing Instagram Reel container.');
      }

      // Step 3: Publish Container
      const publishUrl = `${this.baseUrl}/${this.apiVersion}/${instagramAccountId}/media_publish`;
      const publishRes = await axios.post(
        publishUrl,
        null,
        {
          params: {
            creation_id: containerId,
            access_token: pageAccessToken,
          },
          timeout: 25000,
        }
      );

      const mediaId = publishRes.data.id;
      logger.info(`[MetaProvider] Instagram Reel successfully published! Media ID: ${mediaId}`);

      // Step 4: Fetch published permalink
      let permalink: string | undefined;
      try {
        const permalinkRes = await axios.get(`${this.baseUrl}/${this.apiVersion}/${mediaId}`, {
          params: {
            fields: 'permalink',
            access_token: pageAccessToken,
          },
          timeout: 10000,
        });
        permalink = permalinkRes.data.permalink;
      } catch {}

      return {
        mediaId,
        platform: 'INSTAGRAM_REELS',
        permalink,
      };
    } catch (err: any) {
      const debugInfo = err.response?.data?.debug_info;
      const apiErr = err.response?.data?.error;
      const rawMsg =
        apiErr?.error_user_msg ||
        apiErr?.message ||
        debugInfo?.message ||
        err.message;
      const isProcessingTimeout =
        debugInfo?.type === 'ProcessingFailedError' ||
        String(rawMsg).toLowerCase().includes('request processing failed');
      const hint = isProcessingTimeout
        ? ' (Meta ig-api-upload timed out processing this video from localhost — keep Instagram API Reels under ~60s, upload via Meta Business Suite, or set an HTTPS PUBLIC_BASE_URL tunnel.)'
        : '';
      logger.error(`[MetaProvider] Instagram Reel publish failed: ${rawMsg}`, err.response?.data || '');
      throw new Error(`Instagram Reels API Error: ${rawMsg}${hint}`);
    }
  }

  /**
   * Publishes a Facebook Page Reel using either direct binary upload (localFilePath, works on localhost!)
   * or remote URL ingestion (videoUrl).
   */
  async publishFacebookReel(params: {
    pageId: string;
    pageAccessToken: string;
    videoUrl?: string;
    localFilePath?: string;
    description: string;
    title?: string;
  }): Promise<PublishReelResult> {
    const { pageId, pageAccessToken, videoUrl, localFilePath, description, title } = params;
    const effectiveToken = await this.resolvePageAccessToken(pageId, pageAccessToken);
    logger.info(`[MetaProvider] Initiating Facebook Reel publishing on Page ${pageId}...`);

    try {
      // 1. Initialize Reel upload session
      const startUrl = `${this.baseUrl}/${this.apiVersion}/${pageId}/video_reels`;
      const startRes = await axios.post(
        startUrl,
        null,
        {
          params: {
            upload_phase: 'start',
            access_token: effectiveToken,
          },
          timeout: 20000,
        }
      );

      const videoId = startRes.data.video_id;
      const uploadUrl: string =
        startRes.data.upload_url || `https://rupload.facebook.com/video-upload/${this.apiVersion}/${videoId}`;
      if (!videoId) {
        throw new Error('Meta did not return a video_id for Facebook Reel upload session.');
      }

      if (localFilePath && fs.existsSync(localFilePath)) {
        logger.info(`[MetaProvider] Uploading local MP4 binary (${path.basename(localFilePath)}) to Facebook Reels session ${videoId}...`);
        const fileBuffer = fs.readFileSync(localFilePath);

        // 2a. Upload binary via rupload endpoint
        await axios.post(uploadUrl, fileBuffer, {
          headers: {
            Authorization: `OAuth ${effectiveToken}`,
            offset: '0',
            file_size: String(fileBuffer.length),
            'Content-Type': 'application/octet-stream',
          },
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
          timeout: 180000,
        });

        // 3. Finish & Publish Reel
        await axios.post(startUrl, null, {
          params: {
            upload_phase: 'finish',
            video_id: videoId,
            video_state: 'PUBLISHED',
            description,
            ...(title ? { title: title.substring(0, 255) } : {}),
            access_token: effectiveToken,
          },
          timeout: 30000,
        });

        const permalink = `https://www.facebook.com/reel/${videoId}`;
        logger.info(`[MetaProvider] Facebook Reel published via local upload! Video ID: ${videoId}`);
        return {
          mediaId: videoId,
          platform: 'FACEBOOK_REELS',
          permalink,
        };
      }

      if (!videoUrl) {
        throw new Error('Either localFilePath or public videoUrl is required for Facebook Reel publishing.');
      }

      logger.info(`[MetaProvider] Facebook Reel upload session initialized: ${videoId}. Ingesting video stream via URL...`);

      // 2b. Fallback: Publish video via Page Video URL ingestion
      const publishUrl = `${this.baseUrl}/${this.apiVersion}/${pageId}/videos`;
      const publishRes = await axios.post(
        publishUrl,
        null,
        {
          params: {
            file_url: videoUrl,
            description: description,
            title: title || description.substring(0, 60),
            access_token: effectiveToken,
          },
          timeout: 30000,
        }
      );

      const finalVideoId = publishRes.data.id || videoId;
      const permalink = `https://www.facebook.com/reel/${finalVideoId}`;

      logger.info(`[MetaProvider] Facebook Reel successfully published! Video ID: ${finalVideoId}`);

      return {
        mediaId: finalVideoId,
        platform: 'FACEBOOK_REELS',
        permalink,
      };
    } catch (err: any) {
      const errorMsg = err.response?.data?.error?.message || err.message;
      const isPermErr = String(errorMsg).includes('200') || String(errorMsg).toLowerCase().includes('permission');

      // Fallback: Meta unified Page Videos as Reels — try /videos binary upload if /video_reels returned #200
      if (isPermErr && localFilePath && fs.existsSync(localFilePath)) {
        logger.warn(`[MetaProvider] /video_reels failed (${errorMsg}); attempting fallback to /${pageId}/videos upload...`);
        try {
          const vidRes = await this.publishFacebookVideo({
            pageId,
            pageAccessToken: effectiveToken,
            localFilePath,
            title: title || description.substring(0, 80) || 'Reel',
            description,
          });
          return {
            mediaId: vidRes.mediaId,
            platform: 'FACEBOOK_REELS',
            permalink: vidRes.permalink,
          };
        } catch (fallbackErr: any) {
          logger.error(`[MetaProvider] Fallback /videos upload also failed: ${fallbackErr.message}`);
        }
      }

      logger.error(`[MetaProvider] Facebook Reel publish failed: ${errorMsg}`);
      throw new Error(
        `Facebook Reels API Error: ${errorMsg}${isPermErr ? ' — Ensure you connected using the Page Access Token from me/accounts with pages_manage_posts & pages_read_engagement permissions.' : ''}`
      );
    }
  }

  /**
   * Publishes a standard Facebook Page Video directly from disk via graph-video multipart upload
   * (supports custom thumbnail and longer videos directly from localhost).
   */
  async publishFacebookVideo(params: {
    pageId: string;
    pageAccessToken: string;
    localFilePath: string;
    title: string;
    description: string;
    thumbnailLocalPath?: string;
  }): Promise<{ mediaId: string; platform: 'FACEBOOK_VIDEO'; permalink: string }> {
    const { pageId, pageAccessToken, localFilePath, title, description, thumbnailLocalPath } = params;
    if (!fs.existsSync(localFilePath)) {
      throw new Error(`Video file not found on disk: ${localFilePath}`);
    }

    const effectiveToken = await this.resolvePageAccessToken(pageId, pageAccessToken);
    logger.info(`[MetaProvider] Uploading Facebook Page Video directly to Page ${pageId}...`);

    try {
      const form = new FormData();
      const videoBuf = fs.readFileSync(localFilePath);
      form.append('source', new Blob([videoBuf], { type: 'video/mp4' }), path.basename(localFilePath));
      form.append('title', title.substring(0, 255));
      form.append('description', description);
      form.append('access_token', effectiveToken);

      if (thumbnailLocalPath && fs.existsSync(thumbnailLocalPath)) {
        const ext = path.extname(thumbnailLocalPath).toLowerCase();
        const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
        const thumbBuf = fs.readFileSync(thumbnailLocalPath);
        form.append('thumb', new Blob([thumbBuf], { type: mime }), path.basename(thumbnailLocalPath));
      }

      const uploadUrl = `https://graph-video.facebook.com/${this.apiVersion}/${pageId}/videos`;
      const res = await fetch(uploadUrl, {
        method: 'POST',
        body: form,
      });

      const data: any = await res.json();
      if (!res.ok || data?.error) {
        throw new Error(data?.error?.message || `HTTP ${res.status}`);
      }

      const videoId = data.id;
      const permalink = `https://www.facebook.com/${pageId}/videos/${videoId}`;
      logger.info(`[MetaProvider] Facebook Page Video published! Video ID: ${videoId}`);

      return {
        mediaId: videoId,
        platform: 'FACEBOOK_VIDEO',
        permalink,
      };
    } catch (err: any) {
      logger.error(`[MetaProvider] Facebook Video publish failed: ${err.message}`);
      throw new Error(`Facebook Video API Error: ${err.message}`);
    }
  }
}

export const metaGraphProvider = new MetaGraphProvider();

