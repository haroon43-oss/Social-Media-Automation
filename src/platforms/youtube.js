const fs = require('fs');
const auth = require('../auth');
const { env } = require('../config');
const { clip, fit, daysAgo } = require('../common');

const publicApi = () => auth.gapi().youtube({ version: 'v3', auth: env('YOUTUBE_API_KEY') });
const ownApi = async (userId) => auth.gapi().youtube({ version: 'v3', auth: await auth.googleClient(userId) });

module.exports = {
  id: 'youtube',
  minLeadMin: 15,
  nativeSchedule: true, // YouTube publishes at publishAt by itself, even if your PC is off
  supportsThumbnail: true,
  limits: { title: 100, description: 5000, hashtags: 15 },

  // What is winning in this niche: most-viewed videos of the last 30 days, ranked by views per day.
  // Cost: 1 search call per keyword (separate daily bucket of 100) + 1 unit per 50 videos.
  async research({ keywords, settings, log }) {
    if (!env('YOUTUBE_API_KEY')) throw new Error('YOUTUBE_API_KEY is missing in .env');
    const api = publicApi();
    const after = new Date(Date.now() - 30 * 864e5).toISOString();
    const ids = new Set();
    for (const q of keywords.slice(0, 3)) {
      const s = await api.search.list({
        part: ['snippet'], q, type: ['video'], order: 'viewCount', publishedAfter: after, maxResults: 25,
        videoDuration: settings.format === 'short' ? 'short' : 'any',
      });
      (s.data.items || []).forEach((i) => i.id?.videoId && ids.add(i.id.videoId));
    }
    await log(`Found ${ids.size} candidate videos.`);
    const all = [...ids];
    const items = [];
    for (let i = 0; i < all.length; i += 50) {
      const v = await api.videos.list({ part: ['snippet', 'statistics'], id: all.slice(i, i + 50) });
      for (const x of v.data.items || []) {
        const views = Number(x.statistics?.viewCount || 0);
        items.push({
          id: x.id, title: x.snippet.title, description: clip(x.snippet.description, 400), tags: (x.snippet.tags || []).slice(0, 15),
          channel: x.snippet.channelTitle, publishedAt: x.snippet.publishedAt, url: `https://youtu.be/${x.id}`,
          metrics: { views, likes: Number(x.statistics?.likeCount || 0), comments: Number(x.statistics?.commentCount || 0) },
          rank: views / daysAgo(x.snippet.publishedAt),
        });
      }
    }
    return items.sort((a, b) => b.rank - a.rank).slice(0, 20);
  },

  // Your own recent public videos with an age-adjusted engagement score (used to pick the publish time).
  async ownPerformance({ userId }) {
    const api = await ownApi(userId);
    const ch = await api.channels.list({ part: ['contentDetails'], mine: true });
    const uploads = ch.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploads) return [];
    const pl = await api.playlistItems.list({ part: ['contentDetails'], playlistId: uploads, maxResults: 50 });
    const ids = (pl.data.items || []).map((i) => i.contentDetails.videoId);
    if (!ids.length) return [];
    const v = await api.videos.list({ part: ['snippet', 'statistics', 'status'], id: ids });
    return (v.data.items || [])
      .filter((x) => x.status?.privacyStatus === 'public')
      .map((x) => {
        const s = x.statistics || {};
        const raw = Number(s.viewCount || 0) + 5 * Number(s.likeCount || 0) + 10 * Number(s.commentCount || 0);
        return { publishedAt: x.snippet.publishedAt, score: raw / Math.sqrt(daysAgo(x.snippet.publishedAt) + 1) };
      });
  },

  async publish({ settings, userId }, { video, thumb, metadata, scheduledAt }) {
    const api = await ownApi(userId);
    const tags = metadata.hashtags;
    let description = metadata.description;
    if (!/#/.test(description)) description += `\n\n${tags.slice(0, 15).map((t) => '#' + t).join(' ')}`;
    if (settings.format === 'short' && !/#shorts/i.test(metadata.title + description)) description += ' #Shorts';

    let used = 0;
    const apiTags = tags.filter((t) => (used += t.length + 1) <= 480); // YouTube allows ~500 characters of tags in total
    const status = scheduledAt
      ? { privacyStatus: 'private', publishAt: scheduledAt.toISOString(), selfDeclaredMadeForKids: false }
      : { privacyStatus: settings.youtubePrivacy || 'private', selfDeclaredMadeForKids: false };

    const res = await api.videos.insert({
      part: ['snippet', 'status'],
      requestBody: {
        snippet: { title: fit(metadata.title, 100), description: description.slice(0, 5000), tags: apiTags, categoryId: settings.youtubeCategory || '22' },
        status,
      },
      media: { body: fs.createReadStream(video.path) },
    });
    const id = res.data.id;
    let note = null;
    if (thumb) {
      try { await api.thumbnails.set({ videoId: id, media: { body: fs.createReadStream(thumb.path) } }); }
      catch (e) { note = `Video uploaded, but the thumbnail was rejected (${e.message}). Custom thumbnails need a verified YouTube channel.`; }
    }
    return { id, url: `https://youtu.be/${id}`, note };
  },
};
