const fs = require('fs');
const auth = require('../auth');
const { env, graph, graphVideo } = require('../config');
const { req } = require('../http');
const { clip, fit } = require('../common');

const appToken = () => `${env('META_APP_ID')}|${env('META_APP_SECRET')}`;
const FIELDS = 'id,title,description,created_time,length,permalink_url,reactions.summary(true).limit(0),comments.summary(true).limit(0)';
const counts = (v) => ({ likes: v.reactions?.summary?.total_count || 0, comments: v.comments?.summary?.total_count || 0 });

// Facebook's resumable upload: start -> send the file in the pieces Facebook asks for -> finish.
async function resumableUpload(page, video, fields) {
  const url = `${graphVideo()}/${page.id}/videos`;
  const s = await req(url, { method: 'POST', form: { upload_phase: 'start', file_size: String(video.size), access_token: page.token } });
  const sid = s.upload_session_id, videoId = s.video_id;
  let start = Number(s.start_offset), end = Number(s.end_offset);
  const fh = await fs.promises.open(video.path, 'r');
  try {
    while (start < end) {
      const buf = Buffer.alloc(end - start);
      await fh.read(buf, 0, buf.length, start);
      const fd = new FormData();
      fd.append('upload_phase', 'transfer');
      fd.append('upload_session_id', sid);
      fd.append('start_offset', String(start));
      fd.append('access_token', page.token);
      fd.append('video_file_chunk', new Blob([buf]), 'chunk.bin');
      const r = await fetch(url, { method: 'POST', body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`Facebook upload failed (${r.status}): ${j.error?.message || 'unknown error'}`);
      start = Number(j.start_offset); end = Number(j.end_offset);
    }
  } finally { await fh.close(); }
  const f = await req(url, { method: 'POST', form: { upload_phase: 'finish', upload_session_id: sid, access_token: page.token, ...fields } });
  if (f.success === false) throw new Error('Facebook did not accept the finished upload.');
  return videoId;
}

module.exports = {
  id: 'facebook',
  minLeadMin: 15, // Facebook requires scheduled posts to be at least 10 minutes ahead
  nativeSchedule: true,
  supportsThumbnail: true,
  limits: { title: 100, description: 2000, hashtags: 5 },

  // Reading OTHER Pages needs "Page Public Content Access" (business verification + App Review).
  // Until then, paste competitor Page IDs and/or reference posts in Options.
  async research({ keywords, settings, log }) {
    let pageIds = String(settings.competitorPages || '').split(/[\s,]+/).filter(Boolean);
    if (!pageIds.length) {
      const found = [];
      for (const q of keywords.slice(0, 3)) {
        const r = await req(`${graph()}/pages/search?${new URLSearchParams({ q, fields: 'id,name,followers_count', limit: 10, access_token: appToken() })}`);
        found.push(...(r.data || []));
      }
      pageIds = [...new Map(found.map((p) => [p.id, p])).values()]
        .sort((a, b) => (b.followers_count || 0) - (a.followers_count || 0)).slice(0, 6).map((p) => p.id);
      await log(`Found ${pageIds.length} Pages in your niche.`);
    }
    const items = [];
    for (const id of pageIds) {
      try {
        const r = await req(`${graph()}/${id}/videos?${new URLSearchParams({ fields: FIELDS, limit: 15, access_token: appToken() })}`);
        for (const v of r.data || []) {
          const m = counts(v);
          items.push({ id: v.id, title: v.title || clip(v.description, 90), description: clip(v.description, 400), tags: [], publishedAt: v.created_time, url: v.permalink_url, metrics: m, rank: m.likes + 3 * m.comments });
        }
      } catch (e) { await log(`Skipped Page ${id}: ${e.message}`); }
    }
    return items.sort((a, b) => b.rank - a.rank).slice(0, 20);
  },

  async ownPerformance({ settings, userId }) {
    const page = await auth.metaPage(settings.metaPageId, userId);
    const r = await req(`${graph()}/${page.id}/videos?${new URLSearchParams({ fields: FIELDS, limit: 50, access_token: page.token })}`);
    return (r.data || []).map((v) => { const m = counts(v); return { publishedAt: v.created_time, score: m.likes + 3 * m.comments }; });
  },

  async publish({ settings, userId }, { video, thumb, metadata, scheduledAt }) {
    const page = await auth.metaPage(settings.metaPageId, userId);
    const fields = {
      title: fit(metadata.title, 100),
      description: `${metadata.description}\n\n${metadata.hashtags.map((t) => '#' + t).join(' ')}`.trim(),
      published: scheduledAt ? 'false' : 'true',
    };
    if (scheduledAt) fields.scheduled_publish_time = String(Math.floor(scheduledAt.getTime() / 1000));
    const videoId = await resumableUpload(page, video, fields);

    let note = null;
    if (thumb) {
      try {
        const fd = new FormData();
        fd.append('source', new Blob([await fs.promises.readFile(thumb.path)]), thumb.name);
        fd.append('is_preferred', 'true');
        fd.append('access_token', page.token);
        const t = await fetch(`${graph()}/${videoId}/thumbnails`, { method: 'POST', body: fd });
        if (!t.ok) note = 'Video posted, but Facebook rejected the thumbnail.';
      } catch (e) { note = `Video posted, but the thumbnail upload failed (${e.message}).`; }
    }
    return { id: videoId, url: `https://www.facebook.com/${videoId}`, note };
  },
};
