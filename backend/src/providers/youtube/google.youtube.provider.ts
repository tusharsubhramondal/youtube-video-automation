import { google } from 'googleapis';
import fs from 'fs';
import { YouTubeProvider, YouTubeUploadParams, CaptionUploadParams, CaptionUploadResult } from '../interfaces.js';
import { config } from '../../config/index.js';
import { logger } from '../../utils/logger.js';
import { prisma } from '../../services/prisma.service.js';
import { ensureYouTubeThumbnailOptimized } from '../../utils/thumbnail.util.js';

export class GoogleYouTubeProvider implements YouTubeProvider {
  name = 'Google YouTube Data API v3';
  private oauth2Client: any;
  private accountId?: string;

  constructor(tokens?: { access_token?: string; refresh_token?: string | null; accountId?: string }) {
    this.oauth2Client = new google.auth.OAuth2(
      config.youtube.clientId,
      config.youtube.clientSecret,
      config.youtube.redirectUri
    );

    if (tokens) {
      this.accountId = tokens.accountId;
      this.setCredentials(tokens);
    }

    // Auto-update tokens in database for the specific account when refreshed by Google
    this.oauth2Client.on('tokens', async (newTokens: any) => {
      logger.info('[GoogleYouTubeProvider] OAuth access token refreshed automatically by Google.');
      try {
        if (newTokens.access_token && this.accountId) {
          await prisma.youTubeAccount.update({
            where: { id: this.accountId },
            data: {
              accessToken: newTokens.access_token,
              ...(newTokens.refresh_token ? { refreshToken: newTokens.refresh_token } : {}),
            },
          });
        }
      } catch (err: any) {
        logger.error(`[GoogleYouTubeProvider] Failed to update refreshed tokens: ${err.message}`);
      }
    });
  }

  setCredentials(tokens: { access_token?: string; refresh_token?: string | null }) {
    this.oauth2Client.setCredentials({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
    });
  }

  async ensureValidToken(): Promise<void> {
    try {
      const credentials = this.oauth2Client.credentials;
      if (credentials?.refresh_token) {
        const res = await this.oauth2Client.getAccessToken();
        if (res?.token) {
          this.oauth2Client.setCredentials({
            ...this.oauth2Client.credentials,
            access_token: res.token,
          });
        }
      }
    } catch (err: any) {
      logger.warn(`[GoogleYouTubeProvider] Token refresh check warning: ${err.message}`);
    }
  }

  getAuthUrl(): string {
    const scopes = [
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.force-ssl',
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/userinfo.profile',
    ];

    return this.oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: scopes,
      prompt: 'select_account consent',
    });
  }

  async handleOAuthCallback(code: string): Promise<any> {
    try {
      const { tokens } = await this.oauth2Client.getToken(code);
      this.oauth2Client.setCredentials(tokens);

      // Fetch channel profile
      const youtube = google.youtube({ version: 'v3', auth: this.oauth2Client });
      const response = await youtube.channels.list({
        part: ['snippet'],
        mine: true,
      });

      const channel = response.data.items?.[0];
      return {
        tokens,
        channelId: channel?.id || 'unknown_channel',
        channelTitle: channel?.snippet?.title || 'YouTube Channel',
        avatarUrl: channel?.snippet?.thumbnails?.default?.url || null,
      };
    } catch (err: any) {
      if (err.message?.includes('invalid_grant') || err.response?.data?.error === 'invalid_grant') {
        throw new Error('Google authorization code has expired or was already used (invalid_grant). Please click "Connect Google Account" and authorize again.');
      }
      throw err;
    }
  }

  async uploadVideo(params: YouTubeUploadParams): Promise<{
    videoId: string;
    url: string;
    publishedAt: Date;
    thumbnailUploaded?: boolean;
    captionTrack?: CaptionUploadResult;
  }> {
    if (!fs.existsSync(params.videoFilePath)) {
      throw new Error(`Video file does not exist at: ${params.videoFilePath}`);
    }

    if (params.tokens) {
      this.setCredentials(params.tokens);
    }

    await this.ensureValidToken();

    const youtube = google.youtube({ version: 'v3', auth: this.oauth2Client });

    logger.info(`Starting YouTube video upload: "${params.title}"`);

    const insertPayload = (includeExtraFlags = true) => {
      const includePaidDetails =
        includeExtraFlags && params.hasPaidProductPlacement === true;
      const parts = includePaidDetails
        ? ['snippet', 'status', 'paidProductPlacementDetails']
        : ['snippet', 'status'];

      return {
        part: parts,
        requestBody: {
          snippet: {
            title: params.title,
            description: params.description,
            tags: params.tags,
            categoryId: params.categoryId || '22',
          },
          status: {
            privacyStatus: params.privacyStatus,
            selfDeclaredMadeForKids: Boolean(params.madeForKids),
            ...(includeExtraFlags && typeof params.containsSyntheticMedia === 'boolean'
              ? { containsSyntheticMedia: params.containsSyntheticMedia }
              : {}),
          },
          ...(includePaidDetails
            ? {
                paidProductPlacementDetails: {
                  hasPaidProductPlacement: Boolean(params.hasPaidProductPlacement),
                },
              }
            : {}),
        } as any,
        media: {
          body: fs.createReadStream(params.videoFilePath),
        },
      };
    };

    const insertVideoWithFlagFallback = async (): Promise<any> => {
      try {
        return await youtube.videos.insert(insertPayload(true));
      } catch (err: any) {
        const msg = String(err?.message || err?.response?.data?.error?.message || '');
        const isOptionalFlagRejected =
          err?.status === 400 &&
          /containsSyntheticMedia|paidProductPlacementDetails|unexpectedPart|unknown|invalid/i.test(msg);
        if (isOptionalFlagRejected) {
          logger.warn(
            `[GoogleYouTubeProvider] YouTube rejected synthetic/paid metadata flags (${msg}); retrying upload with core fields only.`
          );
          return await youtube.videos.insert(insertPayload(false));
        }
        throw err;
      }
    };

    let res: any;
    try {
      res = await insertVideoWithFlagFallback();
    } catch (uploadErr: any) {
      const isAuthError = uploadErr.status === 401 || uploadErr.code === 401 || uploadErr.message?.includes('Invalid Credentials') || uploadErr.message?.includes('invalid_grant');
      if (isAuthError && params.tokens?.refresh_token) {
        logger.warn('[GoogleYouTubeProvider] Auth error encountered during upload. Refreshing token and retrying...');
        try {
          const refreshed = await this.oauth2Client.refreshAccessToken();
          if (refreshed.credentials) {
            this.oauth2Client.setCredentials(refreshed.credentials);
            res = await insertVideoWithFlagFallback();
          } else {
            throw uploadErr;
          }
        } catch (refreshErr: any) {
          const isInvalidGrant = refreshErr.message?.includes('invalid_grant') || refreshErr.response?.data?.error === 'invalid_grant';
          if (isInvalidGrant) {
            if (this.accountId) {
              await prisma.youTubeAccount.update({
                where: { id: this.accountId },
                data: { isConnected: false },
              }).catch(() => {});
            }
            throw new Error('YouTube authorization expired (invalid_grant): Your Google OAuth session for this channel has expired or been revoked (Google Testing apps expire after 7 days). Please click "Connect Google Account" in YouTube Integration to reconnect.');
          }
          throw refreshErr;
        }
      } else {
        const isInvalidGrant = uploadErr.message?.includes('invalid_grant') || uploadErr.response?.data?.error === 'invalid_grant';
        if (isInvalidGrant) {
          if (this.accountId) {
            await prisma.youTubeAccount.update({
              where: { id: this.accountId },
              data: { isConnected: false },
            }).catch(() => {});
          }
          throw new Error('YouTube authorization expired (invalid_grant): Your Google OAuth session for this channel has expired or been revoked (Google Testing apps expire after 7 days). Please click "Connect Google Account" in YouTube Integration to reconnect.');
        }
        throw uploadErr;
      }
    }

    const videoId = res.data.id!;
    logger.info(`Uploaded video to YouTube successfully. Video ID: ${videoId}`);

    let thumbnailUploaded = false;
    // If thumbnail provided, upload thumbnail
    if (params.thumbnailPath && fs.existsSync(params.thumbnailPath)) {
      try {
        const optimized = await ensureYouTubeThumbnailOptimized(params.thumbnailPath);
        logger.info(`[GoogleYouTubeProvider] Uploading thumbnail to YouTube (${optimized.sizeBytes} bytes, ${optimized.mimeType}): ${optimized.path}`);

        const thumbRes = await youtube.thumbnails.set({
          videoId,
          media: {
            mimeType: optimized.mimeType,
            body: fs.createReadStream(optimized.path),
          },
        });
        thumbnailUploaded = true;
        logger.info(`[GoogleYouTubeProvider] Successfully uploaded thumbnail for YouTube video ${videoId}`, thumbRes.data);
      } catch (err: any) {
        logger.warn(`[GoogleYouTubeProvider] Failed to set thumbnail on YouTube: ${err.message}`);
      }
    }

    // Automated Subtitle / Closed Caption Upload
    let captionTrack: CaptionUploadResult | undefined;
    if (params.subtitlePath && fs.existsSync(params.subtitlePath)) {
      try {
        captionTrack = await this.uploadCaptions({
          videoId,
          subtitlePath: params.subtitlePath,
          language: params.subtitleLanguage || 'en',
          trackName: params.subtitleTrackName || 'Official Subtitles',
          tokens: params.tokens,
        });
        logger.info(`[GoogleYouTubeProvider] Automated subtitle track uploaded successfully for YouTube video ${videoId}`);
      } catch (captionErr: any) {
        const isPermissionErr = captionErr.status === 403 || captionErr.code === 403 || captionErr.message?.includes('insufficient');
        if (isPermissionErr) {
          logger.warn(`[GoogleYouTubeProvider] Subtitle upload requires 'youtube.force-ssl' OAuth permission. Reconnecting your YouTube channel in settings will enable automated closed caption uploads.`);
        } else {
          logger.warn(`[GoogleYouTubeProvider] Non-fatal subtitle upload issue for video ${videoId}: ${captionErr.message}`);
        }
      }
    }

    return {
      videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      publishedAt: new Date(),
      thumbnailUploaded,
      captionTrack,
    };
  }

  async uploadCaptions(params: CaptionUploadParams): Promise<CaptionUploadResult> {
    if (!fs.existsSync(params.subtitlePath)) {
      throw new Error(`Subtitle file does not exist at: ${params.subtitlePath}`);
    }

    if (params.tokens) {
      this.setCredentials(params.tokens);
    }

    await this.ensureValidToken();

    const youtube = google.youtube({ version: 'v3', auth: this.oauth2Client });

    logger.info(`[GoogleYouTubeProvider] Uploading closed caption track [${params.language} - ${params.trackName || 'Official Subtitles'}] for video ${params.videoId}`);

    const insertPayload = () => ({
      part: ['snippet'],
      requestBody: {
        snippet: {
          videoId: params.videoId,
          language: params.language,
          name: params.trackName || 'Official Subtitles',
          isDraft: false,
        },
      },
      media: {
        mimeType: '*/*',
        body: fs.createReadStream(params.subtitlePath),
      },
    });

    let res: any;
    try {
      res = await youtube.captions.insert(insertPayload());
    } catch (err: any) {
      const isAuthError = err.status === 401 || err.code === 401 || err.message?.includes('Invalid Credentials');
      if (isAuthError && params.tokens?.refresh_token) {
        logger.warn('[GoogleYouTubeProvider] Auth error during caption upload. Refreshing token and retrying...');
        try {
          const refreshed = await this.oauth2Client.refreshAccessToken();
          if (refreshed.credentials) {
            this.oauth2Client.setCredentials(refreshed.credentials);
            res = await youtube.captions.insert(insertPayload());
          } else {
            throw err;
          }
        } catch (refreshErr: any) {
          if (refreshErr.message?.includes('invalid_grant') || refreshErr.response?.data?.error === 'invalid_grant') {
            throw new Error('YouTube authorization expired (invalid_grant): Please reconnect your channel in settings to renew authorization.');
          }
          throw refreshErr;
        }
      } else {
        throw err;
      }
    }

    const captionId = res.data.id!;
    logger.info(`[GoogleYouTubeProvider] Closed caption track uploaded successfully! Caption ID: ${captionId}`);

    return {
      captionId,
      videoId: params.videoId,
      language: params.language,
      name: params.trackName || 'Official Subtitles',
    };
  }
}

