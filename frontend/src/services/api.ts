import axios from 'axios';
import {
  VideoProject,
  VideoScene,
  AgentExecution,
  GeneratedAsset,
  VideoRender,
  YouTubeAccount,
  PublishedVideo,
  AIProviderConfig,
  ProjectSettings,
  User,
  VoiceProfile,
} from '../types';

const api = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('autotube_token');
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const authService = {
  getMe: async (): Promise<{ user: User; token?: string }> => {
    const res = await api.get('/auth/me');
    if (res.data.data?.token) {
      localStorage.setItem('autotube_token', res.data.data.token);
    }
    return res.data.data;
  },
  login: async (email: string, password: string): Promise<{ user: User; token: string }> => {
    const res = await api.post('/auth/login', { email, password });
    if (res.data.data?.token) {
      localStorage.setItem('autotube_token', res.data.data.token);
    }
    return res.data.data;
  },
  register: async (email: string, password: string, name?: string): Promise<{ user: User; token: string }> => {
    const res = await api.post('/auth/register', { email, password, name });
    if (res.data.data?.token) {
      localStorage.setItem('autotube_token', res.data.data.token);
    }
    return res.data.data;
  },
  logout: () => {
    localStorage.removeItem('autotube_token');
  },
};

export const voiceService = {
  getVoices: async (): Promise<VoiceProfile[]> => {
    const res = await api.get('/voices');
    return res.data.data;
  },
  createVoice: async (data: Partial<VoiceProfile>): Promise<VoiceProfile> => {
    const res = await api.post('/voices', data);
    return res.data.data;
  },
  previewVoice: async (id: string): Promise<{ sampleUrl: string; duration: number }> => {
    const res = await api.post(`/voices/${id}/preview`);
    return res.data.data;
  },
  deleteVoice: async (id: string) => {
    const res = await api.delete(`/voices/${id}`);
    return res.data;
  },
};

export const projectService = {
  getProjects: async (): Promise<VideoProject[]> => {
    const res = await api.get('/projects');
    return res.data.data;
  },
  getProjectSummaryStats: async () => {
    const res = await api.get('/projects/stats/summary');
    return res.data.data;
  },
  getProjectById: async (id: string): Promise<VideoProject> => {
    const res = await api.get(`/projects/${id}`);
    return res.data.data;
  },
  createProject: async (data: Partial<VideoProject> & { enableSubtitles?: boolean }): Promise<VideoProject> => {
    const res = await api.post('/projects', data);
    return res.data.data;
  },
  updateProject: async (id: string, data: Partial<VideoProject>): Promise<VideoProject> => {
    const res = await api.put(`/projects/${id}`, data);
    return res.data.data;
  },
  deleteProject: async (id: string) => {
    const res = await api.delete(`/projects/${id}`);
    return res.data;
  },
};

export const sceneService = {
  createScene: async (projectId: string, data: Partial<VideoScene>): Promise<VideoScene> => {
    const res = await api.post(`/scenes/project/${projectId}`, data);
    return res.data.data;
  },
  updateScene: async (id: string, data: Partial<VideoScene>): Promise<VideoScene> => {
    const res = await api.put(`/scenes/${id}`, data);
    return res.data.data;
  },
  deleteScene: async (id: string) => {
    const res = await api.delete(`/scenes/${id}`);
    return res.data;
  },
  reorderScenes: async (items: { id: string; sceneNumber: number }[]) => {
    const res = await api.post('/scenes/reorder', { items });
    return res.data;
  },
};

export const agentService = {
  runPipeline: async (projectId: string, startFromStage?: string) => {
    const res = await api.post(`/agents/pipeline/${projectId}`, { startFromStage });
    return res.data;
  },
  runAgent: async (agentType: string, projectId: string, payload?: any) => {
    const res = await api.post(`/agents/run/${agentType}/${projectId}`, payload);
    return res.data;
  },
  getAgentHistory: async (projectId: string): Promise<AgentExecution[]> => {
    const res = await api.get(`/agents/history/${projectId}`);
    return res.data.data;
  },
};

export const assetService = {
  getAssets: async (projectId: string): Promise<GeneratedAsset[]> => {
    const res = await api.get(`/assets/project/${projectId}`);
    return res.data.data;
  },
  uploadAsset: async (projectId: string, formData: FormData): Promise<GeneratedAsset> => {
    const res = await api.post(`/assets/upload/${projectId}`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data;
  },
  deleteAsset: async (id: string) => {
    const res = await api.delete(`/assets/${id}`);
    return res.data;
  },
};

export const renderService = {
  triggerRender: async (projectId: string, options?: any): Promise<VideoRender> => {
    const res = await api.post(`/renders/start/${projectId}`, options);
    return res.data.data;
  },
  getRenderStatus: async (renderId: string): Promise<VideoRender> => {
    const res = await api.get(`/renders/status/${renderId}`);
    return res.data.data;
  },
  getSubtitles: async (projectId: string): Promise<GeneratedAsset> => {
    const res = await api.get(`/renders/subtitles/${projectId}`);
    return res.data.data;
  },
};

export const youtubeService = {
  getAccounts: async (): Promise<{ accounts: YouTubeAccount[]; isConfigured: boolean }> => {
    const res = await api.get('/youtube/accounts');
    return { accounts: res.data.data, isConfigured: res.data.isConfigured };
  },
  getAuthUrl: async (): Promise<string> => {
    const res = await api.get('/youtube/auth-url');
    return res.data.authUrl;
  },
  connectMockChannel: async (): Promise<YouTubeAccount> => {
    const res = await api.post('/youtube/connect-mock');
    return res.data.data;
  },
  disconnectAccount: async (id: string) => {
    const res = await api.delete(`/youtube/account/${id}`);
    return res.data;
  },
  publishVideo: async (projectId: string, payload: {
    youtubeAccountId?: string;
    title: string;
    description: string;
    tags?: string;
    categoryId?: string;
    privacyStatus: 'PRIVATE' | 'UNLISTED' | 'PUBLIC';
    uploadSubtitles?: boolean;
    userApproved: boolean;
  }): Promise<PublishedVideo & { captionTrack?: { captionId: string; language: string; name: string } }> => {
    const res = await api.post(`/youtube/publish/${projectId}`, payload);
    return res.data.data;
  },
  syncSubtitles: async (projectId: string, youtubeAccountId?: string): Promise<{
    captionId: string;
    videoId: string;
    language: string;
    name: string;
  }> => {
    const res = await api.post(`/youtube/captions/${projectId}`, { youtubeAccountId });
    return res.data.data;
  },
};

export const settingsService = {
  getSettings: async () => {
    const res = await api.get('/settings');
    return res.data.data;
  },
  saveProvider: async (data: Partial<AIProviderConfig>) => {
    const res = await api.post('/settings/providers', data);
    return res.data.data;
  },
  saveRouting: async (routing: any) => {
    const res = await api.post('/settings/routing', { routing });
    return res.data.data;
  },
  saveProjectSettings: async (projectId: string, data: Partial<ProjectSettings>) => {
    const res = await api.put(`/settings/project/${projectId}`, data);
    return res.data.data;
  },
};

export const metaService = {
  getAccounts: async () => {
    const res = await api.get('/meta/accounts');
    return res.data.data;
  },
  connectAccount: async (data: { pageId: string; pageAccessToken: string }) => {
    const res = await api.post('/meta/connect', data);
    return res.data;
  },
  disconnectAccount: async (id: string) => {
    const res = await api.delete(`/meta/accounts/${id}`);
    return res.data;
  },
  publishReel: async (data: {
    projectId: string;
    platform: 'INSTAGRAM_REELS' | 'FACEBOOK_REELS';
    metaAccountId?: string;
    caption?: string;
    title?: string;
    userApproved: boolean;
  }) => {
    const res = await api.post('/meta/publish-reel', data);
    return res.data.data;
  },
  getReels: async (projectId: string) => {
    const res = await api.get(`/meta/reels/${projectId}`);
    return res.data.data;
  },
};

export const automationService = {
  getSchedule: async () => {
    const res = await api.get('/automation/schedule');
    return res.data.data;
  },
  updateSchedule: async (data: any) => {
    const res = await api.put('/automation/schedule', data);
    return res.data.data;
  },
  getTrends: async (niche?: string) => {
    const res = await api.get('/automation/trends', { params: { niche } });
    return res.data.data;
  },
  triggerNow: async (data?: { customNiche?: string; autoPublishOverride?: boolean }) => {
    const res = await api.post('/automation/trigger-now', data || {});
    return res.data.data;
  },
};

export interface StudioGeneratedImage {
  id: string;
  filename: string;
  url: string;
  prompt: string;
  rawPrompt: string;
  style: string;
  aspectRatio: string;
  width: number;
  height: number;
  steps: number;
  model: string;
  fileSizeBytes: number;
  createdAt: string;
}

export interface StudioLogoPreset {
  id: string;
  label: string;
  url: string;
}

export const imageGeneratorService = {
  getStatus: async (): Promise<{
    isConfigured: boolean;
    provider: string;
    model: string;
    presets: { ratio: string; width: number; height: number }[];
  }> => {
    const res = await api.get('/image-generator/status');
    return res.data.data;
  },
  getHistory: async (): Promise<StudioGeneratedImage[]> => {
    const res = await api.get('/image-generator/history');
    return res.data.data;
  },
  getLogoPresets: async (): Promise<StudioLogoPreset[]> => {
    const res = await api.get('/image-generator/logo-presets');
    return res.data.data;
  },
  brandThumbnail: async (formData: FormData): Promise<StudioGeneratedImage> => {
    const res = await api.post('/image-generator/brand-thumbnail', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data;
  },
  generateImage: async (payload: {
    prompt: string;
    aspectRatio: string;
    customWidth?: number;
    customHeight?: number;
    style?: string;
    steps?: number;
  }): Promise<StudioGeneratedImage> => {
    const res = await api.post('/image-generator/generate', payload);
    return res.data.data;
  },
  deleteImage: async (id: string) => {
    const res = await api.delete(`/image-generator/${id}`);
    return res.data;
  },
};

export interface TranscriptSceneItem {
  sceneNumber: number;
  captionText: string;
  visualPrompt: string;
  durationSeconds: number;
  imageUrl?: string;
}

export type OutroChannel = 'none' | 'fisfisbangla' | 'rongintoon';

export interface TranscriptSocialMetadata {
  title: string;
  description: string;
  hashtags: string[];
  wordCount: number;
  generatedAt: string;
}

export interface TranscriptVideoItem {
  id: string;
  title: string;
  transcript: string;
  aspectRatio: '9:16' | '16:9' | '1:1';
  width: number;
  height: number;
  style: string;
  watermark: string;
  captionPosition: 'center' | 'bottom' | 'none';
  transition: 'fade' | 'cut';
  audioMode?: 'bgm' | 'tts';
  voiceStyle?: string;
  fitToAudio?: boolean;
  includeOutro?: boolean;
  outroChannel?: OutroChannel;
  bgmUrl?: string | null;
  bgmVolume: number;
  isCustomVideo?: boolean;
  hasOriginalAudioBackup?: boolean;
  hasPreWatermarkBackup?: boolean;
  socialMetadata?: TranscriptSocialMetadata;
  totalDuration: number;
  videoUrl: string;
  thumbnailUrl?: string;
  scenes: TranscriptSceneItem[];
  createdAt: string;
}

export interface TranscriptJobState {
  id: string;
  status: 'queued' | 'planning' | 'generating_images' | 'stitching' | 'completed' | 'failed';
  progress: number;
  message: string;
  totalScenes: number;
  completedScenes: number;
  scenes: TranscriptSceneItem[];
  result?: TranscriptVideoItem;
  error?: string;
}

export const transcriptStudioService = {
  getHistory: async (): Promise<TranscriptVideoItem[]> => {
    const res = await api.get('/transcript-studio/history');
    return res.data.data;
  },
  generate: async (payload: {
    transcript: string;
    aspectRatio: '9:16' | '16:9' | '1:1';
    style: string;
    secondsPerScene?: number | '';
    respectTimestamps?: boolean;
    stripRomanized?: boolean;
    watermark?: string;
    captionPosition: 'center' | 'bottom' | 'none';
    transition: 'fade' | 'cut';
    audioMode?: 'bgm' | 'tts';
    voiceStyle?: string;
    fitToAudio?: boolean;
    includeOutro?: boolean;
    outroChannel?: OutroChannel;
    bgmUrl?: string | null;
    bgmVolume: number;
    documentaryMode?: boolean;
  }): Promise<TranscriptJobState> => {
    const res = await api.post('/transcript-studio/generate', payload);
    return res.data.data;
  },
  getJob: async (jobId: string): Promise<TranscriptJobState> => {
    const res = await api.get(`/transcript-studio/jobs/${jobId}`);
    return res.data.data;
  },
  uploadBgm: async (
    file: File
  ): Promise<{ url: string; filename: string; originalName: string; durationSeconds?: number }> => {
    const formData = new FormData();
    formData.append('audio', file);
    const res = await api.post('/transcript-studio/bgm', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data;
  },
  remixAudio: async (
    id: string,
    payload: {
      mode: 'mix' | 'replace' | 'restore';
      musicUrl?: string | null;
      musicVolume?: number;
    }
  ): Promise<TranscriptVideoItem> => {
    const res = await api.post(`/transcript-studio/${id}/remix-audio`, payload);
    return res.data.data;
  },
  remixWatermark: async (
    id: string,
    payload: { watermark: string }
  ): Promise<TranscriptVideoItem> => {
    const res = await api.post(`/transcript-studio/${id}/remix-watermark`, payload);
    return res.data.data;
  },
  replaceSceneImage: async (
    id: string,
    sceneNumber: number,
    file: File
  ): Promise<TranscriptVideoItem> => {
    const fd = new FormData();
    fd.append('sceneNumber', String(sceneNumber));
    fd.append('image', file);
    const res = await api.post(`/transcript-studio/${id}/replace-scene-image`, fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data;
  },
  convertToVertical: async (
    id: string,
    payload?: {
      fitMode?: 'blur_fit' | 'crop_fill' | 'blur_landscape' | 'keep';
      startTime?: number;
      endTime?: number;
      outroChannel?: OutroChannel;
      captionPosition?: 'center' | 'bottom' | 'none';
      documentaryMode?: boolean;
    }
  ): Promise<TranscriptJobState> => {
    const res = await api.post(`/transcript-studio/${id}/convert-vertical`, payload || {});
    return res.data.data;
  },
  importCustomVideo: async (
    file: File,
    options?: { title?: string; watermark?: string }
  ): Promise<TranscriptVideoItem> => {
    const formData = new FormData();
    formData.append('video', file);
    if (options?.title) formData.append('title', options.title);
    if (options?.watermark) formData.append('watermark', options.watermark);
    const res = await api.post('/transcript-studio/import-video', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data;
  },
  generateSocialMetadataForVideo: async (
    id: string,
    payload?: { transcript?: string; outroChannel?: OutroChannel }
  ): Promise<TranscriptVideoItem> => {
    const res = await api.post(`/transcript-studio/${id}/social-metadata`, payload || {});
    return res.data.data;
  },
  generateSocialMetadataFromText: async (payload: {
    transcript: string;
    outroChannel?: OutroChannel;
    title?: string;
  }): Promise<TranscriptSocialMetadata> => {
    const res = await api.post('/transcript-studio/social-metadata', payload);
    return res.data.data;
  },
  deleteVideo: async (id: string) => {
    const res = await api.delete(`/transcript-studio/${id}`);
    return res.data;
  },
};

export interface SilencePausePoint {
  startSec: number;
  endSec: number;
  midSec: number;
  durationSec: number;
  label: string;
}

export interface AudioSegmentSpec {
  startSec: number;
  endSec: number;
}

export interface AudioStudioItem {
  id: string;
  title: string;
  kind: 'source' | 'cut' | 'merged';
  sourceId?: string;
  format: string;
  filename: string;
  url: string;
  durationSeconds: number;
  fileSizeBytes: number;
  segments?: AudioSegmentSpec[];
  detectedPauses?: SilencePausePoint[];
  transcript?: string;
  createdAt: string;
}

export const audioStudioService = {
  getHistory: async (): Promise<AudioStudioItem[]> => {
    const res = await api.get('/audio-studio/history');
    return res.data.data;
  },
  upload: async (file: File): Promise<AudioStudioItem> => {
    const formData = new FormData();
    formData.append('audio', file);
    const res = await api.post('/audio-studio/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data;
  },
  cut: async (payload: {
    sourceId: string;
    segments: AudioSegmentSpec[];
    outputFormat?: 'wav' | 'mp3';
    title?: string;
    fadeOut?: boolean;
  }): Promise<AudioStudioItem> => {
    const res = await api.post('/audio-studio/cut', payload);
    return res.data.data;
  },
  merge: async (formData: FormData): Promise<AudioStudioItem> => {
    const res = await api.post('/audio-studio/merge', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data;
  },
  detectPauses: async (id: string): Promise<AudioStudioItem> => {
    const res = await api.post(`/audio-studio/${id}/detect-pauses`);
    return res.data.data;
  },
  transcribe: async (
    id: string,
    payload?: { maxScenes?: number; referenceScript?: string }
  ): Promise<AudioStudioItem> => {
    const res = await api.post(`/audio-studio/${id}/transcribe`, payload || {});
    return res.data.data;
  },
  deleteAudio: async (id: string) => {
    const res = await api.delete(`/audio-studio/${id}`);
    return res.data;
  },
};

export interface PublishHubPublication {
  platform: 'FACEBOOK' | 'INSTAGRAM' | 'YOUTUBE';
  mode?: string;
  accountLabel: string;
  mediaId?: string;
  url?: string;
  publishedAt: string;
}

export interface PublishHubVideoItem {
  uid: string;
  source: 'transcript' | 'project';
  id: string;
  title: string;
  aspectRatio: '9:16' | '16:9' | '1:1';
  durationSeconds: number;
  videoUrl: string;
  thumbnailUrl: string | null;
  channelHint?: string;
  language?: string;
  transcriptOrTopic?: string;
  defaults: {
    facebook: {
      title: string;
      description: string;
      hashtags: string[];
    };
    instagram: {
      caption: string;
      hashtags: string[];
    };
    youtube: {
      title: string;
      description: string;
      hashtags: string[];
      tags: string;
      categoryId: string;
    };
  };
  publications: PublishHubPublication[];
  createdAt: string;
}

export interface PublishHubReport {
  total: number;
  hasErrors: boolean;
  items: Array<{
    uid: string;
    title: string;
    facebook?: { ok: boolean; pageName?: string; mediaId?: string; url?: string; error?: string };
    instagram?: { ok: boolean; username?: string; mediaId?: string; url?: string; error?: string };
    youtube?: {
      ok: boolean;
      channelTitle?: string;
      videoId?: string;
      url?: string;
      subtitlesUploaded?: boolean;
      error?: string;
    };
  }>;
}

export const publishHubService = {
  getVideos: async (): Promise<PublishHubVideoItem[]> => {
    const res = await api.get('/publish-hub/videos');
    return res.data.data;
  },
  uploadThumbnail: async (file: File): Promise<{ url: string; filename: string }> => {
    const formData = new FormData();
    formData.append('thumbnail', file);
    const res = await api.post('/publish-hub/upload-thumbnail', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data;
  },
  generateMeta: async (payload: {
    source: 'transcript' | 'project';
    id: string;
  }): Promise<PublishHubVideoItem['defaults']> => {
    const res = await api.post('/publish-hub/generate-meta', payload);
    return res.data.data;
  },
  publish: async (payload: {
    videos: Array<{ source: 'transcript' | 'project'; id: string }>;
    userApproved: boolean;
    facebook: {
      enabled: boolean;
      metaAccountId?: string;
      postMode: 'reel' | 'video';
      customTitle?: string;
      customDescription?: string;
      customHashtags?: string;
      customThumbnailUrl?: string;
    };
    instagram: {
      enabled: boolean;
      metaAccountId?: string;
      customCaption?: string;
      customHashtags?: string;
      shareToFeed?: boolean;
    };
    youtube: {
      enabled: boolean;
      youtubeAccountId?: string;
      privacyStatus: 'PRIVATE' | 'UNLISTED' | 'PUBLIC';
      categoryId?: string;
      madeForKids?: boolean;
      containsSyntheticMedia?: boolean;
      hasPaidProductPlacement?: boolean;
      autoTagShorts?: boolean;
      uploadSubtitles?: boolean;
      customTitle?: string;
      customDescription?: string;
      customHashtags?: string;
      customTags?: string;
      customThumbnailUrl?: string;
    };
  }): Promise<PublishHubReport> => {
    const res = await api.post('/publish-hub/publish', payload);
    return res.data.data;
  },
};

export interface CartoonProject {
  id: string;
  title: string;
  format: 'short' | 'long';
  channelName: string;
  hookTitle: string;
  hookSubtitle?: string;
  endCardText?: string;
  backgroundTheme:
    | 'tea-stall'
    | 'neighborhood'
    | 'living-room'
    | 'campus'
    | 'park'
    | 'haunted-house'
    | 'dark-forest';
  customBackgroundUrl?: string;
  effects?: { fog?: boolean; smoke?: boolean; darkNight?: boolean; fire?: boolean };
  genre?: 'comedy' | 'horror' | 'mystery' | 'moral';
  scriptText: string;
  shotListApproved: boolean;
  characters: any[];
  shots: any[];
  renderedVideoUrl?: string;
  qaFrames?: { label: string; timestampSec: number; url: string }[];
  createdAt: string;
  updatedAt: string;
}

export const cartoonStudioService = {
  listProjects: async (): Promise<CartoonProject[]> => {
    const res = await api.get('/cartoon-studio/projects');
    return res.data.data;
  },
  saveProject: async (project: Partial<CartoonProject>): Promise<CartoonProject> => {
    const res = await api.post('/cartoon-studio/projects', project);
    return res.data.data;
  },
  deleteProject: async (id: string): Promise<void> => {
    await api.delete(`/cartoon-studio/projects/${id}`);
  },
  parseScript: async (scriptText: string, channelName?: string) => {
    const res = await api.post('/cartoon-studio/parse-script', { scriptText, channelName });
    return res.data.data as {
      shots: any[];
      speakers: string[];
      warnings: string[];
      sfxLibrary: Record<string, string>;
    };
  },
  uploadBackground: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await api.post('/cartoon-studio/upload-background', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data as { backgroundUrl: string };
  },
  uploadVoices: async (files: File[], shotIndex?: number) => {
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    if (shotIndex !== undefined) fd.append('shotIndex', String(shotIndex));
    const res = await api.post('/cartoon-studio/upload-voices', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data as {
      originalName: string;
      shotIndex: number | null;
      audioUrl: string;
      durationSeconds: number;
      volumeEnvelope: number[];
    }[];
  },
  generateVoices: async (shots: any[], speakerVoices?: Record<string, string>) => {
    const res = await api.post('/cartoon-studio/generate-voices', { shots, speakerVoices });
    return res.data.data as {
      id: string;
      audioUrl: string;
      durationSeconds: number;
      volumeEnvelope: number[];
    }[];
  },
  startRender: async (payload: any): Promise<{ jobId: string }> => {
    const res = await api.post('/cartoon-studio/render', payload);
    return res.data.data;
  },
  getRenderStatus: async (jobId: string) => {
    const res = await api.get(`/cartoon-studio/render-status/${jobId}`);
    return res.data.data as {
      id: string;
      status: 'bundling' | 'rendering' | 'extracting_qa' | 'completed' | 'failed';
      progress: number;
      message: string;
      videoUrl?: string;
      qaFrames?: { label: string; timestampSec: number; url: string }[];
      error?: string;
    };
  },
};

export interface DocumentaryScene {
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
  prevMedia?: {
    mediaType?: 'video' | 'image';
    mediaUrl?: string;
    sourceLabel?: string;
  };
}

export interface DocumentaryProject {
  id: string;
  title: string;
  genre: 'historical' | 'mystery' | 'geopolitics' | 'true-crime';
  aspectRatio: '16:9' | '9:16';
  channelName: string;
  scriptText: string;
  narrationAudioUrl?: string;
  narrationDurationSec?: number;
  bgmUrl?: string;
  bgmVolume: number;
  scenes: DocumentaryScene[];
  renderedVideoUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export const documentaryStudioService = {
  listProjects: async (): Promise<DocumentaryProject[]> => {
    const res = await api.get('/documentary-studio/projects');
    return res.data.data;
  },
  saveProject: async (project: Partial<DocumentaryProject>): Promise<DocumentaryProject> => {
    const res = await api.post('/documentary-studio/projects', project);
    return res.data.data;
  },
  deleteProject: async (id: string): Promise<void> => {
    await api.delete(`/documentary-studio/projects/${id}`);
  },
  uploadAudio: async (file: File) => {
    const fd = new FormData();
    fd.append('audio', file);
    const res = await api.post('/documentary-studio/upload-audio', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data as { url: string; originalName: string; durationSeconds: number };
  },
  uploadSceneMedia: async (file: File) => {
    const fd = new FormData();
    fd.append('media', file);
    const res = await api.post('/documentary-studio/upload-scene-media', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res.data.data as {
      mediaType: 'video' | 'image';
      mediaUrl: string;
      sourceLabel: string;
    };
  },
  planScenes: async (payload: {
    scriptText: string;
    genre: DocumentaryProject['genre'];
    audioDurationSec?: number;
    targetSceneCount?: number;
  }) => {
    const res = await api.post('/documentary-studio/plan-scenes', payload);
    return res.data.data as {
      scenes: DocumentaryScene[];
      hasPexelsKey: boolean;
      hasPixabayKey: boolean;
    };
  },
  autoFetchBroll: async (scenes: DocumentaryScene[], preferVideo = true) => {
    const res = await api.post('/documentary-studio/auto-fetch-broll', { scenes, preferVideo });
    return res.data.data as DocumentaryScene[];
  },
  fetchSceneBroll: async (
    sceneNumber: number,
    brollQuery: string,
    preferVideo = true
  ) => {
    const res = await api.post('/documentary-studio/fetch-scene-broll', {
      sceneNumber,
      brollQuery,
      preferVideo,
    });
    return res.data.data as {
      mediaType: 'video' | 'image';
      mediaUrl: string;
      sourceLabel: string;
    };
  },
  generateAiImages: async (scenes: DocumentaryScene[], aspectRatio: '16:9' | '9:16') => {
    const res = await api.post('/documentary-studio/generate-ai-images', {
      scenes,
      aspectRatio,
    });
    return res.data.data as DocumentaryScene[];
  },
  generateSceneAiImage: async (
    sceneNumber: number,
    imagePrompt: string,
    aspectRatio: '16:9' | '9:16'
  ) => {
    const res = await api.post('/documentary-studio/generate-scene-ai', {
      sceneNumber,
      imagePrompt,
      aspectRatio,
    });
    return res.data.data as {
      mediaType: 'image';
      mediaUrl: string;
      sourceLabel: string;
    };
  },
  startRender: async (payload: Partial<DocumentaryProject>): Promise<{ jobId: string }> => {
    const res = await api.post('/documentary-studio/render', payload);
    return res.data.data;
  },
  getRenderStatus: async (jobId: string) => {
    const res = await api.get(`/documentary-studio/render-status/${jobId}`);
    return res.data.data as {
      id: string;
      status: 'preparing' | 'rendering_scenes' | 'concatenating' | 'completed' | 'failed';
      progress: number;
      message: string;
      videoUrl?: string;
      error?: string;
    };
  },
};

export default api;

