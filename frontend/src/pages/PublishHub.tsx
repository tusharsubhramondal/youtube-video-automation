import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Send,
  Facebook,
  Instagram,
  Youtube,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  RefreshCw,
  Search,
  Check,
  Film,
  Clock,
  Upload,
  Loader2,
  Hash,
  ShieldCheck,
  Copy,
  Layers,
} from 'lucide-react';
import {
  publishHubService,
  metaService,
  youtubeService,
  PublishHubVideoItem,
  PublishHubReport,
} from '../services/api';
import { YouTubeAccount } from '../types';
import { Card } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { Badge } from '../components/common/Badge';

const YOUTUBE_CATEGORIES = [
  { id: '24', name: 'Entertainment (Stories, Mystery & Drama)' },
  { id: '23', name: 'Comedy & Humor (Cartoons & Skits)' },
  { id: '22', name: 'People & Blogs (Confessions & Vlogs)' },
  { id: '27', name: 'Education & Documentary' },
  { id: '1', name: 'Film & Animation' },
  { id: '28', name: 'Science & Technology' },
  { id: '10', name: 'Music & Audio' },
];

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function parseHashtagBadges(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,]+/)
        .map((t) => t.replace(/^#+/, '').trim())
        .filter(Boolean)
        .map((t) => `#${t}`)
    )
  );
}

export const PublishHub: React.FC = () => {
  const [videos, setVideos] = useState<PublishHubVideoItem[]>([]);
  const [fbAccounts, setFbAccounts] = useState<any[]>([]);
  const [ytAccounts, setYtAccounts] = useState<YouTubeAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Gallery filtering & selection
  const [sourceFilter, setSourceFilter] = useState<'all' | 'transcript' | 'project'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [activeUid, setActiveUid] = useState<string | null>(null);

  // Destination Enablement & Account Dropdowns
  const [fbEnabled, setFbEnabled] = useState(true);
  const [selectedFbId, setSelectedFbId] = useState('');
  const [fbPostMode, setFbPostMode] = useState<'reel' | 'video'>('reel');

  const [igEnabled, setIgEnabled] = useState(true);
  const [selectedIgId, setSelectedIgId] = useState('');
  const [igShareToFeed, setIgShareToFeed] = useState(true);

  const [ytEnabled, setYtEnabled] = useState(true);
  const [selectedYtId, setSelectedYtId] = useState('');
  const [ytPrivacy, setYtPrivacy] = useState<'PRIVATE' | 'UNLISTED' | 'PUBLIC'>('PRIVATE');
  const [ytCategory, setYtCategory] = useState('24');
  const [ytMadeForKids, setYtMadeForKids] = useState(false);
  const [ytPaidPromotion, setYtPaidPromotion] = useState(false);
  const [ytContainsSyntheticMedia, setYtContainsSyntheticMedia] = useState(false);
  const [ytAutoTagShorts, setYtAutoTagShorts] = useState(true);
  const [ytUploadSubtitles, setYtUploadSubtitles] = useState(true);

  // Platform-wise Custom Metadata
  const [fbTitle, setFbTitle] = useState('');
  const [fbDescription, setFbDescription] = useState('');
  const [fbHashtags, setFbHashtags] = useState('');
  const [fbThumbUrl, setFbThumbUrl] = useState<string | null>(null);

  const [igCaption, setIgCaption] = useState('');
  const [igHashtags, setIgHashtags] = useState('');

  const [ytTitle, setYtTitle] = useState('');
  const [ytDescription, setYtDescription] = useState('');
  const [ytHashtags, setYtHashtags] = useState('');
  const [ytTags, setYtTags] = useState('');
  const [ytThumbUrl, setYtThumbUrl] = useState<string | null>(null);

  // Actions state
  const [activeEditorTab, setActiveEditorTab] = useState<'all' | 'facebook' | 'instagram' | 'youtube'>('all');
  const [isGeneratingMeta, setIsGeneratingMeta] = useState(false);
  const [isUploadingThumb, setIsUploadingThumb] = useState<'fb' | 'yt' | null>(null);
  const [userApproved, setUserApproved] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishReport, setPublishReport] = useState<PublishHubReport | null>(null);

  const fbThumbRef = useRef<HTMLInputElement | null>(null);
  const ytThumbRef = useRef<HTMLInputElement | null>(null);

  const loadAll = async (preserveActive = true) => {
    try {
      setIsLoading(true);
      const [vidList, metaList, ytData] = await Promise.all([
        publishHubService.getVideos(),
        metaService.getAccounts().catch(() => []),
        youtubeService.getAccounts().catch(() => ({ accounts: [] })),
      ]);

      setVideos(vidList);
      const connectedFb = (metaList || []).filter((m: any) => m.isConnected !== false);
      setFbAccounts(connectedFb);
      if (connectedFb.length > 0) {
        setSelectedFbId((prev) => prev || connectedFb[0].id);
      } else {
        setFbEnabled(false);
      }

      const linkedIg = connectedFb.filter((m: any) => Boolean(m.instagramAccountId));
      if (linkedIg.length > 0) {
        setSelectedIgId((prev) => prev || linkedIg[0].id);
      } else {
        setIgEnabled(false);
      }

      const ytList = ytData?.accounts || [];
      setYtAccounts(ytList);
      if (ytList.length > 0) {
        setSelectedYtId((prev) => prev || ytList[0].id);
      } else {
        setYtEnabled(false);
      }

      if (vidList.length > 0 && (!preserveActive || !activeUid)) {
        const first = vidList[0];
        setActiveUid(first.uid);
        setSelectedUids([first.uid]);
        applyVideoDefaults(first);
      }
    } catch (err) {
      console.error('Failed to load Publish Hub data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadAll(false);
  }, []);

  const applyVideoDefaults = (item: PublishHubVideoItem) => {
    setFbTitle(item.defaults.facebook.title || item.title);
    setFbDescription(item.defaults.facebook.description || '');
    setFbHashtags((item.defaults.facebook.hashtags || []).join(' '));
    setFbThumbUrl(null);

    setIgCaption(item.defaults.instagram?.caption || item.defaults.facebook.description || '');
    setIgHashtags((item.defaults.instagram?.hashtags || item.defaults.facebook.hashtags || []).join(' '));

    setYtTitle(item.defaults.youtube.title || item.title);
    setYtDescription(item.defaults.youtube.description || '');
    setYtHashtags((item.defaults.youtube.hashtags || []).join(' '));
    setYtTags(item.defaults.youtube.tags || '');
    setYtCategory(item.defaults.youtube.categoryId || '24');
    setYtThumbUrl(null);
  };

  const activeVideo = useMemo(
    () => videos.find((v) => v.uid === activeUid) || null,
    [videos, activeUid]
  );

  const filteredVideos = useMemo(() => {
    return videos.filter((v) => {
      if (sourceFilter !== 'all' && v.source !== sourceFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          v.title.toLowerCase().includes(q) ||
          (v.channelHint || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [videos, sourceFilter, searchQuery]);

  const handleSelectCard = (item: PublishHubVideoItem) => {
    setActiveUid(item.uid);
    setSelectedUids([item.uid]);
    setPublishReport(null);
    applyVideoDefaults(item);
  };

  const handleToggleCheckbox = (e: React.MouseEvent, item: PublishHubVideoItem) => {
    e.stopPropagation();
    setPublishReport(null);
    setSelectedUids((prev) => {
      const exists = prev.includes(item.uid);
      const next = exists ? prev.filter((id) => id !== item.uid) : [...prev, item.uid];
      if (!exists) {
        setActiveUid(item.uid);
        applyVideoDefaults(item);
      }
      return next;
    });
  };

  const handleGenerateAiMeta = async () => {
    if (!activeVideo) return;
    setIsGeneratingMeta(true);
    try {
      const meta = await publishHubService.generateMeta({
        source: activeVideo.source,
        id: activeVideo.id,
      });
      setFbTitle(meta.facebook.title);
      setFbDescription(meta.facebook.description);
      setFbHashtags(meta.facebook.hashtags.join(' '));

      setIgCaption(meta.instagram?.caption || meta.facebook.description);
      setIgHashtags((meta.instagram?.hashtags || meta.facebook.hashtags).join(' '));

      setYtTitle(meta.youtube.title);
      setYtDescription(meta.youtube.description);
      setYtHashtags(meta.youtube.hashtags.join(' '));
      setYtTags(meta.youtube.tags);
    } catch (err: any) {
      alert(`Failed to generate metadata: ${err?.response?.data?.error || err.message}`);
    } finally {
      setIsGeneratingMeta(false);
    }
  };

  const handleThumbnailUpload = async (
    target: 'fb' | 'yt',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingThumb(target);
    try {
      const uploaded = await publishHubService.uploadThumbnail(file);
      if (target === 'fb') setFbThumbUrl(uploaded.url);
      else setYtThumbUrl(uploaded.url);
    } catch (err: any) {
      alert(`Thumbnail upload failed: ${err?.response?.data?.error || err.message}`);
    } finally {
      setIsUploadingThumb(null);
    }
  };

  const handleSyncFromFb = () => {
    setIgCaption(fbDescription);
    setIgHashtags(fbHashtags);
    setYtTitle(fbTitle.slice(0, 98));
    setYtDescription(fbDescription);
    setYtHashtags(fbHashtags);
    setYtTags(
      parseHashtagBadges(fbHashtags)
        .map((h) => h.replace(/^#/, ''))
        .join(', ')
    );
  };

  const handlePublish = async () => {
    if (selectedUids.length === 0) {
      alert('Please select at least one video from the thumbnail gallery.');
      return;
    }
    if (!fbEnabled && !igEnabled && !ytEnabled) {
      alert('Enable at least one platform (Facebook, Instagram, or YouTube) to publish.');
      return;
    }
    if (!userApproved) {
      alert('Please review and check the publication confirmation box first.');
      return;
    }

    const selectedRefs = videos
      .filter((v) => selectedUids.includes(v.uid))
      .map((v) => ({ source: v.source, id: v.id }));

    setIsPublishing(true);
    setPublishReport(null);
    try {
      const report = await publishHubService.publish({
        videos: selectedRefs,
        userApproved: true,
        facebook: {
          enabled: fbEnabled,
          metaAccountId: selectedFbId || undefined,
          postMode: fbPostMode,
          customTitle: fbTitle,
          customDescription: fbDescription,
          customHashtags: fbHashtags,
          customThumbnailUrl: fbThumbUrl || undefined,
        },
        instagram: {
          enabled: igEnabled,
          metaAccountId: selectedIgId || undefined,
          customCaption: igCaption,
          customHashtags: igHashtags,
          shareToFeed: igShareToFeed,
        },
        youtube: {
          enabled: ytEnabled,
          youtubeAccountId: selectedYtId || undefined,
          privacyStatus: ytPrivacy,
          categoryId: ytCategory,
          madeForKids: ytMadeForKids,
          containsSyntheticMedia: ytContainsSyntheticMedia,
          hasPaidProductPlacement: ytPaidPromotion,
          autoTagShorts: ytAutoTagShorts,
          uploadSubtitles: ytUploadSubtitles,
          customTitle: ytTitle,
          customDescription: ytDescription,
          customHashtags: ytHashtags,
          customTags: ytTags,
          customThumbnailUrl: ytThumbUrl || undefined,
        },
      });
      setPublishReport(report);
      setUserApproved(false);
      await loadAll(true);
    } catch (err: any) {
      alert(err?.response?.data?.error || err.message || 'Publishing failed');
    } finally {
      setIsPublishing(false);
    }
  };

  const igAccounts = useMemo(
    () => fbAccounts.filter((m) => Boolean(m.instagramAccountId)),
    [fbAccounts]
  );

  const publishButtonLabel = useMemo(() => {
    const countText = selectedUids.length > 1 ? `${selectedUids.length} Videos ` : '';
    const targets = [
      fbEnabled ? 'Facebook' : null,
      igEnabled ? 'Instagram' : null,
      ytEnabled ? 'YouTube' : null,
    ].filter(Boolean);
    if (targets.length === 0) return 'Select a Platform';
    if (targets.length === 1) return `Publish ${countText}to ${targets[0]}`;
    if (targets.length === 2) return `Publish ${countText}to ${targets[0]} & ${targets[1]}`;
    return `Publish ${countText}to Facebook, Instagram & YouTube`;
  }, [fbEnabled, igEnabled, ytEnabled, selectedUids.length]);

  const isBatch = selectedUids.length > 1;
  const fbTagPills = parseHashtagBadges(fbHashtags);
  const igTagPills = parseHashtagBadges(igHashtags);
  const ytTagPills = parseHashtagBadges(ytHashtags);

  return (
    <div className="space-y-6 pb-12">
      {/* Hero Header */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-slate-900 via-slate-900/95 to-indigo-950/40 border border-slate-800/80 p-5 md:p-6 shadow-xl">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand-500/10 border border-brand-500/30 text-brand-300 text-xs font-semibold">
              <Send className="w-3.5 h-3.5 text-brand-400" />
              Cross-Platform Distribution Studio
            </div>
            <h1 className="text-2xl font-extrabold text-white tracking-tight">
              Facebook, Instagram &amp; YouTube Publish Hub
            </h1>
            <p className="text-xs text-slate-400 max-w-2xl">
              Browse all rendered videos by thumbnail, choose your Facebook Page, Instagram Account, and YouTube Channel from dropdowns, customize titles &amp; hashtags per platform, and publish simultaneously.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              to="/settings/social"
              className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-blue-500/40 text-xs transition-colors"
            >
              <Facebook className="w-4 h-4 text-blue-400" />
              <span className="text-slate-300">Facebook:</span>
              <span className={`font-bold ${fbAccounts.length > 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                {fbAccounts.length} Pages
              </span>
            </Link>

            <Link
              to="/settings/social"
              className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-pink-500/40 text-xs transition-colors"
            >
              <Instagram className="w-4 h-4 text-pink-400" />
              <span className="text-slate-300">Instagram:</span>
              <span className={`font-bold ${igAccounts.length > 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                {igAccounts.length} Linked
              </span>
            </Link>

            <Link
              to="/youtube"
              className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-rose-500/40 text-xs transition-colors"
            >
              <Youtube className="w-4 h-4 text-rose-400" />
              <span className="text-slate-300">YouTube:</span>
              <span className={`font-bold ${ytAccounts.length > 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                {ytAccounts.length} Channels
              </span>
            </Link>
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT: Compact Thumbnail Video Gallery */}
        <div className="lg:col-span-4 space-y-3 xl:sticky xl:top-6">
          <Card className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-brand-400" />
                  Video Thumbnail Library ({filteredVideos.length})
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Click a thumbnail to customize &bull; Check multiple to batch publish
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                icon={<RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />}
                onClick={() => loadAll(true)}
              >
                Refresh
              </Button>
            </div>

            {/* Filter & Search */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
                {(['all', 'transcript', 'project'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setSourceFilter(tab)}
                    className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all ${
                      sourceFilter === tab
                        ? 'bg-brand-500/20 text-brand-300 border border-brand-500/40'
                        : 'text-slate-400 hover:text-white border border-transparent'
                    }`}
                  >
                    {tab === 'all' ? 'All Videos' : tab === 'transcript' ? 'Transcript Studio' : 'Video Projects'}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by title or channel (e.g. fisfis, rongintoon)..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-lg pl-8 pr-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-brand-500"
                />
              </div>
            </div>

            {/* Thumbnail Grid */}
            {isLoading ? (
              <div className="py-16 text-center text-xs text-slate-400 space-y-2">
                <Loader2 className="w-6 h-6 mx-auto animate-spin text-brand-400" />
                <p>Loading your rendered videos...</p>
              </div>
            ) : filteredVideos.length === 0 ? (
              <div className="py-16 text-center text-xs text-slate-400 space-y-2">
                <Film className="w-8 h-8 mx-auto text-slate-600" />
                <p>No rendered videos found matching your filter.</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 gap-2 max-h-[740px] overflow-y-auto pr-1">
                {filteredVideos.map((item) => {
                  const isActive = activeUid === item.uid;
                  const isChecked = selectedUids.includes(item.uid);
                  const hasFb = item.publications.some((p) => p.platform === 'FACEBOOK');
                  const hasIg = item.publications.some((p) => p.platform === 'INSTAGRAM');
                  const hasYt = item.publications.some((p) => p.platform === 'YOUTUBE');

                  return (
                    <div
                      key={item.uid}
                      onClick={() => handleSelectCard(item)}
                      className={`group relative rounded-lg overflow-hidden border cursor-pointer transition-all bg-slate-950 ${
                        isActive
                          ? 'border-brand-500 ring-2 ring-brand-500/30 shadow-md shadow-brand-500/10'
                          : isChecked
                            ? 'border-indigo-400/70'
                            : 'border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      {/* Compact Thumbnail Box */}
                      <div className="relative h-24 bg-slate-900 overflow-hidden">
                        {item.thumbnailUrl ? (
                          <img
                            src={item.thumbnailUrl}
                            alt={item.title}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-600">
                            <Film className="w-6 h-6" />
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-transparent to-slate-950/40" />

                        {/* Multi-select checkbox */}
                        <button
                          type="button"
                          onClick={(e) => handleToggleCheckbox(e, item)}
                          title={isChecked ? 'Deselect from publish batch' : 'Include in publish batch'}
                          className={`absolute top-1.5 left-1.5 w-4 h-4 rounded border flex items-center justify-center transition-colors ${
                            isChecked
                              ? 'bg-brand-500 border-brand-400 text-white'
                              : 'bg-slate-950/75 border-slate-600 text-transparent hover:border-white'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                        </button>

                        {/* Format & Duration pills */}
                        <span className="absolute top-1.5 right-1.5 px-1 py-0.5 rounded bg-slate-950/80 border border-slate-700/80 text-[9px] font-mono text-slate-200 leading-none">
                          {item.aspectRatio}
                        </span>

                        <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between gap-1">
                          <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-slate-950/85 text-[9px] font-mono text-white leading-none">
                            <Clock className="w-2.5 h-2.5 text-brand-400" />
                            {formatDuration(item.durationSeconds)}
                          </span>

                          <div className="flex items-center gap-0.5">
                            {hasFb && (
                              <span className="px-1 py-0.5 rounded bg-blue-500/25 border border-blue-400/50 text-[8px] font-bold text-blue-200 leading-none">
                                FB
                              </span>
                            )}
                            {hasIg && (
                              <span className="px-1 py-0.5 rounded bg-pink-500/25 border border-pink-400/50 text-[8px] font-bold text-pink-200 leading-none">
                                IG
                              </span>
                            )}
                            {hasYt && (
                              <span className="px-1 py-0.5 rounded bg-rose-500/25 border border-rose-400/50 text-[8px] font-bold text-rose-200 leading-none">
                                YT
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Compact Card Footer */}
                      <div className="p-1.5 space-y-0.5">
                        <p className="text-[11px] font-semibold text-white line-clamp-1 leading-tight">
                          {item.title}
                        </p>
                        <div className="flex items-center justify-between text-[9px] text-slate-400">
                          <span className="truncate">
                            {item.channelHint && item.channelHint !== 'Transcript Studio'
                              ? item.channelHint
                              : item.source === 'transcript'
                                ? 'Transcript'
                                : 'Project'}
                          </span>
                          <span className="shrink-0 ml-1">{new Date(item.createdAt).toLocaleDateString()}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>

        {/* RIGHT: Active Video Preview + Platform Selectors + Custom Metadata */}
        <div className="lg:col-span-8 space-y-5">
          {activeVideo ? (
            <>
              {/* Preview + AI Metadata Fill */}
              <Card className="space-y-4">
                <div className="flex flex-col sm:flex-row gap-4 items-start">
                  <div className="w-full sm:w-44 shrink-0 rounded-xl overflow-hidden bg-black border border-slate-800">
                    <video
                      key={activeVideo.videoUrl}
                      src={activeVideo.videoUrl}
                      poster={activeVideo.thumbnailUrl || undefined}
                      controls
                      className={`w-full ${
                        activeVideo.aspectRatio === '9:16' ? 'aspect-[9/16] max-h-56' : 'aspect-video'
                      } object-contain bg-black`}
                    />
                  </div>

                  <div className="flex-1 min-w-0 space-y-3">
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="info">{activeVideo.aspectRatio}</Badge>
                          <Badge variant="default">{formatDuration(activeVideo.durationSeconds)}</Badge>
                          {activeVideo.channelHint && (
                            <Badge variant="warning">{activeVideo.channelHint}</Badge>
                          )}
                        </div>
                        <h3 className="text-base font-bold text-white mt-2">
                          {activeVideo.title}
                        </h3>
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        icon={<Sparkles className="w-3.5 h-3.5 text-amber-400" />}
                        isLoading={isGeneratingMeta}
                        onClick={handleGenerateAiMeta}
                      >
                        AI Auto-Fill Titles &amp; Tags
                      </Button>
                    </div>

                    {isBatch && (
                      <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-[11px] text-indigo-200 flex items-center justify-between gap-2">
                        <span>
                          <strong>Batch Mode ({selectedUids.length} videos selected):</strong> Each video keeps its own default title &amp; description while sharing the selected channels and any custom hashtags you enter below.
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedUids(activeUid ? [activeUid] : [])}
                          className="text-indigo-300 underline shrink-0"
                        >
                          Single only
                        </button>
                      </div>
                    )}

                    {/* Previous Publications on this video */}
                    {activeVideo.publications.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {activeVideo.publications.slice(0, 4).map((pub, idx) => (
                          <a
                            key={idx}
                            href={pub.url || '#'}
                            target="_blank"
                            rel="noreferrer"
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                              pub.platform === 'FACEBOOK'
                                ? 'bg-blue-950/60 border-blue-800/60 text-blue-300'
                                : pub.platform === 'INSTAGRAM'
                                  ? 'bg-pink-950/60 border-pink-800/60 text-pink-300'
                                  : 'bg-rose-950/60 border-rose-800/60 text-rose-300'
                            }`}
                          >
                            {pub.platform === 'FACEBOOK' ? 'FB:' : pub.platform === 'INSTAGRAM' ? 'IG:' : 'YT:'} {pub.accountLabel}
                            {pub.url && <ExternalLink className="w-2.5 h-2.5" />}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </Card>

              {/* Platform View Switcher */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="inline-flex bg-slate-900 p-1 rounded-xl border border-slate-800 text-xs flex-wrap">
                  <button
                    type="button"
                    onClick={() => setActiveEditorTab('all')}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${
                      activeEditorTab === 'all'
                        ? 'bg-brand-500 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    All Platforms
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveEditorTab('facebook')}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${
                      activeEditorTab === 'facebook'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Facebook
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveEditorTab('instagram')}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${
                      activeEditorTab === 'instagram'
                        ? 'bg-pink-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Instagram
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveEditorTab('youtube')}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${
                      activeEditorTab === 'youtube'
                        ? 'bg-rose-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    YouTube
                  </button>
                </div>

                {fbEnabled && (igEnabled || ytEnabled) && (
                  <button
                    type="button"
                    onClick={handleSyncFromFb}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800"
                  >
                    <Copy className="w-3.5 h-3.5 text-brand-400" />
                    Sync FB Title &amp; Tags → IG &amp; YT
                  </button>
                )}
              </div>

              {/* Platform Cards */}
              <div
                className={`grid gap-5 ${
                  activeEditorTab === 'all' ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1'
                }`}
              >
                {/* FACEBOOK PANEL */}
                {(activeEditorTab === 'all' || activeEditorTab === 'facebook') && (
                  <Card
                    className={`space-y-4 transition-opacity ${
                      fbEnabled ? 'border-blue-500/40' : 'border-slate-800 opacity-65'
                    }`}
                  >
                    <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-xl bg-blue-950 text-blue-400 border border-blue-800/60">
                          <Facebook className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-white">Facebook Page</h3>
                          <p className="text-[11px] text-slate-400">Custom caption, hashtags &amp; format</p>
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold">
                        <input
                          type="checkbox"
                          checked={fbEnabled}
                          disabled={fbAccounts.length === 0}
                          onChange={(e) => setFbEnabled(e.target.checked)}
                          className="h-4 w-4 rounded accent-blue-500"
                        />
                        <span className={fbEnabled ? 'text-blue-300' : 'text-slate-500'}>
                          {fbEnabled ? 'Enabled' : 'Skipped'}
                        </span>
                      </label>
                    </div>

                    {fbAccounts.length === 0 ? (
                      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-2">
                        <p>No Facebook Pages connected yet.</p>
                        <Link
                          to="/settings/social"
                          className="inline-block px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold"
                        >
                          Connect Facebook Page →
                        </Link>
                      </div>
                    ) : (
                      <div className="space-y-3 text-xs">
                        <div>
                          <label className="block text-slate-300 font-medium mb-1">
                            Select Facebook Page
                          </label>
                          <select
                            value={selectedFbId}
                            onChange={(e) => setSelectedFbId(e.target.value)}
                            disabled={!fbEnabled}
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-blue-500"
                          >
                            {fbAccounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                📘 {acc.pageName} ({acc.pageId})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-slate-300 font-medium mb-1">
                            Publish Format
                          </label>
                          <select
                            value={fbPostMode}
                            onChange={(e) => setFbPostMode(e.target.value as 'reel' | 'video')}
                            disabled={!fbEnabled}
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-blue-500"
                          >
                            <option value="reel">Facebook Reel (Unified Reels &amp; Feed)</option>
                            <option value="video">Facebook Page Video (Supports Custom Thumbnail)</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-slate-300 font-medium mb-1">
                            Facebook Custom Title
                          </label>
                          <input
                            type="text"
                            value={fbTitle}
                            onChange={(e) => setFbTitle(e.target.value)}
                            disabled={!fbEnabled || isBatch}
                            placeholder={isBatch ? 'Using each video title in batch mode' : 'Enter Facebook video title...'}
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-blue-500 disabled:opacity-50"
                          />
                        </div>

                        <div>
                          <label className="block text-slate-300 font-medium mb-1">
                            Facebook Caption / Description
                          </label>
                          <textarea
                            rows={4}
                            value={fbDescription}
                            onChange={(e) => setFbDescription(e.target.value)}
                            disabled={!fbEnabled || isBatch}
                            placeholder="Write engaging hook + story description..."
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-blue-500 disabled:opacity-50"
                          />
                        </div>

                        <div>
                          <label className="flex items-center justify-between text-slate-300 font-medium mb-1">
                            <span className="flex items-center gap-1">
                              <Hash className="w-3.5 h-3.5 text-blue-400" /> Facebook Hashtags
                            </span>
                            <span className="text-[10px] text-slate-400">{fbTagPills.length} tags</span>
                          </label>
                          <input
                            type="text"
                            value={fbHashtags}
                            onChange={(e) => setFbHashtags(e.target.value)}
                            disabled={!fbEnabled}
                            placeholder="#fisfisbangla #banglastory #bengalireels"
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-blue-500"
                          />
                          {fbTagPills.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {fbTagPills.map((t) => (
                                <span
                                  key={t}
                                  className="px-2 py-0.5 rounded bg-blue-500/15 border border-blue-500/30 text-[10px] text-blue-300"
                                >
                                  {t}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        {fbPostMode === 'video' && (
                          <div className="pt-1 flex items-center justify-between gap-2">
                            <span className="text-[11px] text-slate-400">
                              Thumbnail: {fbThumbUrl ? 'Custom uploaded' : 'Video default'}
                            </span>
                            <input
                              ref={fbThumbRef}
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={(e) => handleThumbnailUpload('fb', e)}
                              className="hidden"
                            />
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!fbEnabled || isUploadingThumb === 'fb'}
                              icon={<Upload className="w-3 h-3" />}
                              onClick={() => fbThumbRef.current?.click()}
                            >
                              {isUploadingThumb === 'fb' ? 'Uploading...' : 'Custom Thumbnail'}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </Card>
                )}

                {/* INSTAGRAM PANEL */}
                {(activeEditorTab === 'all' || activeEditorTab === 'instagram') && (
                  <Card
                    className={`space-y-4 transition-opacity ${
                      igEnabled ? 'border-pink-500/40' : 'border-slate-800 opacity-65'
                    }`}
                  >
                    <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-xl bg-gradient-to-tr from-pink-950 to-purple-950 text-pink-400 border border-pink-800/60">
                          <Instagram className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-white">Instagram Reels</h3>
                          <p className="text-[11px] text-slate-400">Custom Reel caption &amp; hashtags</p>
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold">
                        <input
                          type="checkbox"
                          checked={igEnabled}
                          disabled={igAccounts.length === 0}
                          onChange={(e) => setIgEnabled(e.target.checked)}
                          className="h-4 w-4 rounded accent-pink-500"
                        />
                        <span className={igEnabled ? 'text-pink-300' : 'text-slate-500'}>
                          {igEnabled ? 'Enabled' : 'Skipped'}
                        </span>
                      </label>
                    </div>

                    {igAccounts.length === 0 ? (
                      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-2">
                        <p>
                          No linked Instagram Business/Creator accounts found. Link your Instagram account to your Facebook Page and connect it in Social Accounts.
                        </p>
                        <Link
                          to="/settings/social"
                          className="inline-block px-3 py-1.5 rounded-lg bg-pink-600 hover:bg-pink-500 text-white font-semibold"
                        >
                          Manage Social Accounts →
                        </Link>
                      </div>
                    ) : (
                      <div className="space-y-3 text-xs">
                        <div>
                          <label className="block text-slate-300 font-medium mb-1">
                            Select Instagram Account ({igAccounts.length} linked)
                          </label>
                          <select
                            value={selectedIgId}
                            onChange={(e) => setSelectedIgId(e.target.value)}
                            disabled={!igEnabled}
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-pink-500"
                          >
                            {igAccounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                📸 @{acc.instagramUsername || acc.instagramAccountId} (via {acc.pageName})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-slate-300 font-medium mb-1">
                            Instagram Reel Caption
                          </label>
                          <textarea
                            rows={4}
                            value={igCaption}
                            onChange={(e) => setIgCaption(e.target.value)}
                            disabled={!igEnabled || isBatch}
                            placeholder={isBatch ? 'Using each video caption in batch mode' : 'Write punchy Instagram Reel caption...'}
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-pink-500 disabled:opacity-50"
                          />
                        </div>

                        <div>
                          <label className="flex items-center justify-between text-slate-300 font-medium mb-1">
                            <span className="flex items-center gap-1">
                              <Hash className="w-3.5 h-3.5 text-pink-400" /> Instagram Hashtags
                            </span>
                            <span className="text-[10px] text-slate-400">{igTagPills.length} tags</span>
                          </label>
                          <input
                            type="text"
                            value={igHashtags}
                            onChange={(e) => setIgHashtags(e.target.value)}
                            disabled={!igEnabled}
                            placeholder="#fisfisbangla #banglareels #instareels"
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-pink-500"
                          />
                          {igTagPills.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1.5">
                              {igTagPills.map((t) => (
                                <span
                                  key={t}
                                  className="px-2 py-0.5 rounded bg-pink-500/15 border border-pink-500/30 text-[10px] text-pink-300"
                                >
                                  {t}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer pt-1">
                          <input
                            type="checkbox"
                            checked={igShareToFeed}
                            onChange={(e) => setIgShareToFeed(e.target.checked)}
                            disabled={!igEnabled}
                            className="h-3.5 w-3.5 rounded accent-pink-500"
                          />
                          <span>Also share Reel to main Instagram profile grid/feed</span>
                        </label>
                      </div>
                    )}
                  </Card>
                )}

                {/* YOUTUBE PANEL */}
                {(activeEditorTab === 'all' || activeEditorTab === 'youtube') && (
                  <Card
                    className={`space-y-4 transition-opacity ${
                      ytEnabled ? 'border-rose-500/40' : 'border-slate-800 opacity-65'
                    }`}
                  >
                    <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-xl bg-rose-950 text-rose-400 border border-rose-800/60">
                          <Youtube className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-white">YouTube Channel</h3>
                          <p className="text-[11px] text-slate-400">Select channel, title, tags &amp; visibility</p>
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold">
                        <input
                          type="checkbox"
                          checked={ytEnabled}
                          disabled={ytAccounts.length === 0}
                          onChange={(e) => setYtEnabled(e.target.checked)}
                          className="h-4 w-4 rounded accent-rose-500"
                        />
                        <span className={ytEnabled ? 'text-rose-300' : 'text-slate-500'}>
                          {ytEnabled ? 'Enabled' : 'Skipped'}
                        </span>
                      </label>
                    </div>

                    {ytAccounts.length === 0 ? (
                      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-2">
                        <p>No YouTube channels connected yet.</p>
                        <Link
                          to="/youtube"
                          className="inline-block px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold"
                        >
                          Connect YouTube Channels →
                        </Link>
                      </div>
                    ) : (
                      <div className="space-y-3 text-xs">
                        <div>
                          <label className="block text-slate-300 font-medium mb-1">
                            Select YouTube Channel ({ytAccounts.length} available)
                          </label>
                          <select
                            value={selectedYtId}
                            onChange={(e) => setSelectedYtId(e.target.value)}
                            disabled={!ytEnabled}
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-rose-500"
                          >
                            {ytAccounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                📺 {acc.channelTitle} {!acc.isConnected ? '(Expired - Reconnect)' : ''}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-slate-300 font-medium mb-1">Visibility</label>
                            <select
                              value={ytPrivacy}
                              onChange={(e) =>
                                setYtPrivacy(e.target.value as 'PRIVATE' | 'UNLISTED' | 'PUBLIC')
                              }
                              disabled={!ytEnabled}
                              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-white focus:ring-1 focus:ring-rose-500"
                            >
                              <option value="PRIVATE">Private (Review First)</option>
                              <option value="UNLISTED">Unlisted</option>
                              <option value="PUBLIC">Public (Immediate)</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-slate-300 font-medium mb-1">Category</label>
                            <select
                              value={ytCategory}
                              onChange={(e) => setYtCategory(e.target.value)}
                              disabled={!ytEnabled}
                              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-white focus:ring-1 focus:ring-rose-500"
                            >
                              {YOUTUBE_CATEGORIES.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div>
                          <label className="flex items-center justify-between text-slate-300 font-medium mb-1">
                            <span>YouTube Custom Title</span>
                            <span className="text-[10px] text-slate-400">{ytTitle.length}/100</span>
                          </label>
                          <input
                            type="text"
                            maxLength={100}
                            value={ytTitle}
                            onChange={(e) => setYtTitle(e.target.value)}
                            disabled={!ytEnabled || isBatch}
                            placeholder={isBatch ? 'Using each video title in batch mode' : 'Enter YouTube SEO title...'}
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-rose-500 disabled:opacity-50"
                          />
                        </div>

                        <div>
                          <label className="block text-slate-300 font-medium mb-1">
                            YouTube Description
                          </label>
                          <textarea
                            rows={4}
                            value={ytDescription}
                            onChange={(e) => setYtDescription(e.target.value)}
                            disabled={!ytEnabled || isBatch}
                            placeholder="Enter YouTube description..."
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-rose-500 disabled:opacity-50"
                          />
                        </div>

                        <div>
                          <label className="flex items-center justify-between text-slate-300 font-medium mb-1">
                            <span className="flex items-center gap-1">
                              <Hash className="w-3.5 h-3.5 text-rose-400" /> YouTube Hashtags
                            </span>
                            <span className="text-[10px] text-slate-400">{ytTagPills.length} tags</span>
                          </label>
                          <input
                            type="text"
                            value={ytHashtags}
                            onChange={(e) => setYtHashtags(e.target.value)}
                            disabled={!ytEnabled}
                            placeholder="#banglastory #shorts #rongintoon"
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-rose-500"
                          />
                        </div>

                        <div>
                          <label className="block text-slate-300 font-medium mb-1">
                            YouTube Keyword Tags (comma-separated)
                          </label>
                          <input
                            type="text"
                            value={ytTags}
                            onChange={(e) => setYtTags(e.target.value)}
                            disabled={!ytEnabled}
                            placeholder="bangla story, bangla audio story, fisfisbangla"
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-white focus:ring-1 focus:ring-rose-500"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-slate-300 font-medium mb-1">
                              Audience (Made for Kids?)
                            </label>
                            <select
                              value={ytMadeForKids ? 'yes' : 'no'}
                              onChange={(e) => setYtMadeForKids(e.target.value === 'yes')}
                              disabled={!ytEnabled}
                              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-white focus:ring-1 focus:ring-rose-500"
                            >
                              <option value="no">No (Not made for kids)</option>
                              <option value="yes">Yes (Made for kids)</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-slate-300 font-medium mb-1">
                              Paid Promotion
                            </label>
                            <select
                              value={ytPaidPromotion ? 'yes' : 'no'}
                              onChange={(e) => setYtPaidPromotion(e.target.value === 'yes')}
                              disabled={!ytEnabled}
                              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-white focus:ring-1 focus:ring-rose-500"
                            >
                              <option value="no">No</option>
                              <option value="yes">Yes (Paid / Sponsored)</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-slate-300 font-medium mb-1">
                              AI / Altered Content
                            </label>
                            <select
                              value={ytContainsSyntheticMedia ? 'yes' : 'no'}
                              onChange={(e) => setYtContainsSyntheticMedia(e.target.value === 'yes')}
                              disabled={!ytEnabled}
                              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-2 text-white focus:ring-1 focus:ring-rose-500"
                            >
                              <option value="no">No</option>
                              <option value="yes">Yes (AI / Synthetic)</option>
                            </select>
                          </div>
                        </div>

                        <div className="space-y-2 pt-1">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={ytAutoTagShorts}
                                onChange={(e) => setYtAutoTagShorts(e.target.checked)}
                                disabled={!ytEnabled}
                                className="h-3.5 w-3.5 rounded accent-rose-500"
                              />
                              <span>Auto-tag #Shorts (if 9:16 &le; 3 min)</span>
                            </label>

                            <label className="inline-flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={ytUploadSubtitles}
                                onChange={(e) => setYtUploadSubtitles(e.target.checked)}
                                disabled={!ytEnabled}
                                className="h-3.5 w-3.5 rounded accent-rose-500"
                              />
                              <span>Upload .SRT Captions (SEO)</span>
                            </label>
                          </div>

                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            {activeVideo && (
                              <a
                                href={`/api/publish-hub/srt/${activeVideo.source}/${activeVideo.id}`}
                                download
                                className="text-[11px] text-slate-300 hover:text-white underline"
                              >
                                Download .SRT File
                              </a>
                            )}

                            <div className="flex items-center gap-2 ml-auto">
                              <input
                                ref={ytThumbRef}
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                onChange={(e) => handleThumbnailUpload('yt', e)}
                                className="hidden"
                              />
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={!ytEnabled || isUploadingThumb === 'yt'}
                                icon={<Upload className="w-3 h-3" />}
                                onClick={() => ytThumbRef.current?.click()}
                              >
                                {isUploadingThumb === 'yt'
                                  ? 'Uploading...'
                                  : ytThumbUrl
                                    ? 'Thumbnail Set ✓'
                                    : 'Custom Thumbnail'}
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </Card>
                )}
              </div>

              {/* Confirmation & Simultaneous Publish Action */}
              <Card className="space-y-4 border-brand-500/30 bg-gradient-to-br from-slate-900 to-slate-950">
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-950/80 border border-slate-800 cursor-pointer text-xs">
                  <input
                    type="checkbox"
                    checked={userApproved}
                    onChange={(e) => setUserApproved(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded accent-brand-500"
                  />
                  <span className="text-slate-300 leading-relaxed">
                    <strong className="text-white inline-flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                      Confirm Publication:
                    </strong>{' '}
                    I have reviewed the selected video(s), target Facebook Page / Instagram Account / YouTube Channel, and platform-specific titles &amp; hashtags.
                  </span>
                </label>

                <Button
                  type="button"
                  variant="primary"
                  className="w-full py-3"
                  isLoading={isPublishing}
                  disabled={!userApproved || selectedUids.length === 0 || (!fbEnabled && !igEnabled && !ytEnabled)}
                  icon={<Send className="w-4 h-4" />}
                  onClick={handlePublish}
                >
                  {isPublishing ? 'Uploading & Publishing...' : publishButtonLabel}
                </Button>

                {/* Results Report */}
                {publishReport && (
                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <h4 className="text-xs font-bold text-white">Publication Results</h4>
                    {publishReport.items.map((item) => (
                      <div
                        key={item.uid}
                        className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2 text-xs"
                      >
                        <p className="font-semibold text-white">{item.title}</p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {item.facebook && (
                            <div
                              className={`p-2 rounded-lg border ${
                                item.facebook.ok
                                  ? 'bg-emerald-950/30 border-emerald-700/50 text-emerald-300'
                                  : 'bg-rose-950/30 border-rose-700/50 text-rose-300'
                              }`}
                            >
                              <div className="font-semibold flex items-center gap-1.5">
                                {item.facebook.ok ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                )}
                                Facebook ({item.facebook.pageName || 'Page'})
                              </div>
                              {item.facebook.ok ? (
                                item.facebook.url && (
                                  <a
                                    href={item.facebook.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 underline text-[11px] mt-1"
                                  >
                                    View Post <ExternalLink className="w-3 h-3" />
                                  </a>
                                )
                              ) : (
                                <p className="text-[11px] mt-1">{item.facebook.error}</p>
                              )}
                            </div>
                          )}

                          {item.instagram && (
                            <div
                              className={`p-2 rounded-lg border ${
                                item.instagram.ok
                                  ? 'bg-emerald-950/30 border-emerald-700/50 text-emerald-300'
                                  : 'bg-rose-950/30 border-rose-700/50 text-rose-300'
                              }`}
                            >
                              <div className="font-semibold flex items-center gap-1.5">
                                {item.instagram.ok ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                )}
                                Instagram ({item.instagram.username || 'Account'})
                              </div>
                              {item.instagram.ok ? (
                                item.instagram.url && (
                                  <a
                                    href={item.instagram.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 underline text-[11px] mt-1"
                                  >
                                    View Reel <ExternalLink className="w-3 h-3" />
                                  </a>
                                )
                              ) : (
                                <p className="text-[11px] mt-1">{item.instagram.error}</p>
                              )}
                            </div>
                          )}

                          {item.youtube && (
                            <div
                              className={`p-2 rounded-lg border ${
                                item.youtube.ok
                                  ? 'bg-emerald-950/30 border-emerald-700/50 text-emerald-300'
                                  : 'bg-rose-950/30 border-rose-700/50 text-rose-300'
                              }`}
                            >
                              <div className="font-semibold flex items-center gap-1.5">
                                {item.youtube.ok ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : (
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                )}
                                YouTube ({item.youtube.channelTitle || 'Channel'})
                              </div>
                              {item.youtube.ok ? (
                                <div className="space-y-1 mt-1">
                                  {item.youtube.url && (
                                    <a
                                      href={item.youtube.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 underline text-[11px]"
                                    >
                                      Watch on YouTube <ExternalLink className="w-3 h-3" />
                                    </a>
                                  )}
                                  {item.youtube.subtitlesUploaded && (
                                    <p className="text-[10px] text-emerald-400">
                                      SRT Captions Uploaded ✓
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <p className="text-[11px] mt-1">{item.youtube.error}</p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </>
          ) : (
            <Card className="py-20 text-center text-slate-400 text-xs space-y-2">
              <Film className="w-10 h-10 mx-auto text-slate-600" />
              <p>Select a video thumbnail from the left library to configure and publish.</p>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};
