const fs = require('fs');
const auth = require('../auth');
const db = require('../db');
const { graph, ver } = require('../config');
const { req, sleep } = require('../http');
const { clip, normTag } = require('../common');

const q = (o) => new URLSearchParams(o).toString();

module.exports = {
  id: 'instagram',
  minLeadMin: 15,
  nativeSchedule: false, // the Instagram API has no scheduling: Autopilot publishes at the chosen time itself (your PC must be on)
  supportsThumbnail: true, // used as the Reel cover
  captionOnly: true,
  limits: { title: 125, description: 2000, hashtags: 8, captionOnly: true },

  // Hashtag search: needs the "Instagram Public Content Access" feature (App Review).
  // Limit: 30 different hashtags per 7 days, so only a few are used per run.
  async research({ keywords, settings, log, userId }) {
    const page = await auth.metaPage(settings.metaPageId, userId);
    if (!page.igId) throw new Error('This Facebook Page has no linked Instagram professional account.');
    const tags = [...new Set(keywords.map(normTag).filter(Boolean))].slice(0, 4);
    const items = [];
    for (const tag of tags) {
      const h = await req(`${graph()}/ig_hashtag_search?${q({ user_id: page.igId, q: tag, access_token: page.token })}`);
      const id = h.data?.[0]?.id;
      if (!id) continue;
      const m = await req(`${graph()}/${id}/top_media?${q({ user_id: page.igId, fields: 'id,caption,media_type,like_count,comments_count,permalink,timestamp', limit: 25, access_token: page.token })}`);
      for (const p of m.data || []) {
        const likes = p.like_count || 0, comments = p.comments_count || 0;
        items.push({ id: p.id, title: clip((p.caption || '').split('\n')[0], 120), description: clip(p.caption, 400), tags: [], publishedAt: p.timestamp, url: p.permalink, metrics: { likes, comments }, rank: likes + 3 * comments });
      }
      await log(`Read top posts for #${tag}.`);
    }
    return items.sort((a, b) => b.rank - a.rank).slice(0, 20);
  },

  async ownPerformance({ settings, userId }) {
    const page = await auth.metaPage(settings.metaPageId, userId);
    if (!page.igId) return [];
    const r = await req(`${graph()}/${page.igId}/media?${q({ fields: 'timestamp,like_count,comments_count', limit: 50, access_token: page.token })}`);
    return (r.data || []).map((p) => ({ publishedAt: p.timestamp, score: (p.like_count || 0) + 3 * (p.comments_count || 0) }));
  },

  // Resumable upload straight from your PC (Instagram's own upload host), then publish.
  // Instagram documents resumable upload for apps using "Facebook Login for Business".
  async publish({ settings, userId }, { video, thumb, metadata }) {
    const page = await auth.metaPage(settings.metaPageId, userId);
    if (!page.igId) throw new Error('This Facebook Page has no linked Instagram professional account.');
    const caption = `${metadata.title}\n\n${metadata.description}\n\n${metadata.hashtags.map((t) => '#' + t).join(' ')}`.slice(0, 2200);

    const body = { media_type: 'REELS', upload_type: 'resumable', caption, share_to_feed: 'true', access_token: page.token };
    let note = null;
    if (thumb) {
      try { body.cover_url = await db.tempImageUrl(thumb.path); }
      catch (e) { note = `Posted without your thumbnail: ${e.message}`; }
    }
    const c = await req(`${graph()}/${page.igId}/media`, { method: 'POST', form: body });

    const file = await fs.promises.readFile(video.path);
    const up = await fetch(`https://rupload.facebook.com/ig-api-upload/${ver()}/${c.id}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${page.token}`, offset: '0', file_size: String(file.length) },
      body: file,
    });
    if (!up.ok) throw new Error(`Instagram upload failed (${up.status}): ${(await up.text()).slice(0, 300)}`);

    for (let i = 0; i < 40; i++) { // Instagram processes the video first; wait up to ~10 minutes
      const s = await req(`${graph()}/${c.id}?${q({ fields: 'status_code,status', access_token: page.token })}`);
      if (s.status_code === 'FINISHED') break;
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`Instagram could not process the video: ${s.status || s.status_code}`);
      await sleep(15000);
    }
    const p = await req(`${graph()}/${page.igId}/media_publish`, { method: 'POST', form: { creation_id: c.id, access_token: page.token } });
    let url = null;
    try { url = (await req(`${graph()}/${p.id}?${q({ fields: 'permalink', access_token: page.token })}`)).permalink; } catch { /* optional */ }
    return { id: p.id, url, note };
  },
};
