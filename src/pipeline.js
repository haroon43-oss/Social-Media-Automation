const db = require('./db');
const media = require('./media');
const llm = require('./llm');
const platforms = require('./platforms');
const { PLATFORMS } = require('./config');
const { summarize, parseReference, fit, normTag } = require('./common');
const { bestSlot } = require('./schedule');

const MAX_PARALLEL = 3;
const MAX_RUNS_PER_DAY = 30;
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

// ---------------------------------------------------------------------------
// Stages. Each returns { data, next, status, result, scheduledAt }.
// The runner saves it and moves straight on to `next`, so one click drives the whole chain.
// ---------------------------------------------------------------------------
const handlers = {
  // 1. Learn what is working in the niche
  async research(ctx) {
    const { adapter, settings, platform, job, log } = ctx;
    let items = [], why = '';
    try { items = await adapter.research(ctx); }
    catch (e) { why = e.message; await log(`Live research unavailable: ${why}`); }
    if (!items.length && settings.referenceText) {
      items = parseReference(settings.referenceText);
      await log('Using the reference posts you pasted in Options.');
    }
    if (!items.length) throw new Error(why || 'No competitor posts found. Try different keywords, or paste reference posts in Options.');

    const summary = summarize(items);
    const analysis = await llm.analyze({ niche: job.niche, platform: PLATFORMS[platform].label, items: items.slice(0, 15), summary });
    await log(`Analyzed ${items.length} posts.`);
    return { data: { research: { items: items.slice(0, 15).map(({ rank, ...rest }) => rest), summary }, analysis }, next: 'select' };
  },

  // 2. Pick the video that fits the trends best, plus a thumbnail
  async select(ctx) {
    const { platform, settings, job, adapter, log } = ctx;
    const lib = await media.listLibrary();
    if (!lib.videos.length) throw new Error(`Your video folder is empty. Add videos to ${media.dirs().videos} and run again.`);
    const used = settings.allowRepost ? new Set() : await db.usedNames(platform, job.userId);
    const pool = lib.videos.filter((v) => !used.has(v.name));
    if (!pool.length) throw new Error(`Every video in your folder was already posted to ${PLATFORMS[platform].label}. Add new videos or turn on "Allow re-posting".`);
    const thumbs = adapter.supportsThumbnail ? lib.thumbs : [];

    let videoName = pool[0].name, thumbName = null, reason = 'Only unused video in your folder.';
    if (pool.length > 1 || thumbs.length > 1) {
      const r = await llm.pickAssets({ platform: PLATFORMS[platform].label, niche: job.niche, analysis: job.data.analysis, videos: pool.slice(0, 60), thumbs: thumbs.slice(0, 60) });
      if (pool.some((v) => v.name === r.videoName)) { videoName = r.videoName; reason = r.reason || reason; }
      thumbName = r.thumbName || null;
    }
    const video = pool.find((v) => v.name === videoName);
    const thumb = thumbs.find((t) => t.base === video.base) // same file name = the thumbnail you meant for it
      || thumbs.find((t) => t.name === thumbName)
      || (thumbs.length ? thumbs[Math.floor(Math.random() * thumbs.length)] : null);
    await log(`Picked ${video.name}${thumb ? ` with thumbnail ${thumb.name}` : ''}.`);
    return { data: { selection: { videoName, thumbName: thumb?.name || null, info: video.info || null, reason } }, next: 'metadata' };
  },

  // 3. Title, description, hashtags
  async metadata(ctx) {
    const { adapter, platform, settings, job } = ctx;
    const sel = job.data.selection;
    const md = await llm.writeMetadata({
      platform: PLATFORMS[platform].label, niche: job.niche, analysis: job.data.analysis, summary: job.data.research?.summary,
      video: sel.info || `File name: ${sel.videoName}`, limits: adapter.limits, language: settings.language, tone: settings.tone, format: settings.format,
    });
    const lim = adapter.limits;
    const title = fit(String(md.title || '').replace(/\s+/g, ' ').trim(), lim.title);
    const description = String(md.description || '').trim().slice(0, lim.description);
    const hashtags = [...new Set((md.hashtags || []).map(normTag).filter(Boolean))].slice(0, lim.hashtags);
    if (!title) throw new Error('The AI returned an empty title. Run again.');
    return { data: { metadata: { title, description, hashtags } }, next: 'schedule' };
  },

  // 4. Choose the publish time from your own analytics
  async schedule(ctx) {
    const { platform, adapter, settings, log, job } = ctx;
    let at = null, reason = 'Publishing right away (your setting).', basedOn = 0;
    if (settings.publishMode !== 'now') {
      let history = [];
      try { history = await adapter.ownPerformance(ctx); }
      catch (e) { await log(`Could not read your analytics: ${e.message}`); }
      const recent = await db.listJobs(40, job.userId);
      const taken = recent.filter((j) => j.platform === platform && j.data?.schedule?.at && new Date(j.data.schedule.at) > new Date()).map((j) => j.data.schedule.at);
      const slot = bestSlot({ history, tz: settings.timezone || 'UTC', minLeadMin: adapter.minLeadMin, taken });
      at = slot.at.toISOString(); reason = slot.reason; basedOn = history.length;
      await log(reason);
    }
    const needsApproval = settings.autoPublish === false;
    return { data: { schedule: { at, reason, basedOn } }, next: needsApproval ? null : 'publish', status: needsApproval ? 'awaiting_approval' : undefined };
  },

  // 5. Upload (or park it for the built-in scheduler)
  async publish(ctx) {
    const { job, adapter, platform, fromScheduler, log } = ctx;
    if (job.result?.id) return { status: 'done' }; // never post twice
    const sel = job.data.selection, md = job.data.metadata, sch = job.data.schedule || {};
    let at = sch.at ? new Date(sch.at) : null;
    if (at && at.getTime() < Date.now() + adapter.minLeadMin * 60000) at = adapter.nativeSchedule ? new Date(Date.now() + (adapter.minLeadMin + 5) * 60000) : null;

    // Instagram cannot schedule: park the run; the scheduler below publishes it when due.
    if (!adapter.nativeSchedule && at && !fromScheduler) {
      await log(`Waiting until ${at.toISOString()} to publish. Keep Autopilot running until then.`);
      return { status: 'scheduled', scheduledAt: at.toISOString() };
    }
    const video = await media.resolve('videos', sel.videoName);
    const thumb = sel.thumbName ? await media.resolve('thumbs', sel.thumbName).catch(() => null) : null;
    await log('Uploading…');
    const res = await adapter.publish(ctx, { video, thumb, metadata: md, scheduledAt: adapter.nativeSchedule ? at : null });
    await db.markUsed(platform, sel.videoName, job.id, job.userId);
    await log(adapter.nativeSchedule && at ? `Scheduled for ${at.toISOString()}.` : 'Published.');
    return { result: { ...res, scheduledFor: adapter.nativeSchedule && at ? at.toISOString() : null, doneAt: Date.now() }, status: 'done', scheduledAt: null };
  },
};

async function runFrom({ jobId, stage, fromScheduler }) {
  const job = await db.getJob(jobId);
  if (!job) return;
  const adapter = platforms[job.platform];
  const log = async (msg) => { job.log.push({ t: Date.now(), stage: job.stage, msg: String(msg).slice(0, 400) }); await db.saveJob(job); };

  for (let current = stage; current;) {
    job.status = 'running'; job.stage = current; job.error = null;
    job.steps[current] = { state: 'running', at: Date.now() };
    await db.saveJob(job);
    try {
      const out = await handlers[current]({ job, adapter, platform: job.platform, userId: job.userId, keywords: job.keywords, settings: job.settings, fromScheduler, log });
      Object.assign(job.data, out.data || {});
      if (out.result) job.result = out.result;
      if ('scheduledAt' in out) job.scheduledAt = out.scheduledAt;
      job.steps[current] = { state: 'done', at: Date.now() };
      if (out.next) { current = out.next; continue; }
      job.status = out.status || 'done';
      current = null;
    } catch (e) {
      console.error(`[${job.platform}/${current}]`, e);
      job.status = 'failed';
      job.error = String(e.message || e).slice(0, 600);
      job.steps[current] = { state: 'failed', at: Date.now() };
      current = null;
    }
    await db.saveJob(job);
  }
}

// ---- tiny in-process queue: a few runs at once, never the same run twice ----
const waiting = [];
const active = new Set();
function enqueue(jobId, stage, opts = {}) { waiting.push({ jobId, stage, ...opts }); pump(); }
function pump() {
  while (active.size < MAX_PARALLEL) {
    const i = waiting.findIndex((t) => !active.has(t.jobId));
    if (i < 0) return;
    const [t] = waiting.splice(i, 1);
    active.add(t.jobId);
    runFrom(t).catch((e) => console.error('Run crashed:', e)).finally(() => { active.delete(t.jobId); pump(); });
  }
}

async function createJobs({ userId, platforms: ids, niche, keywords }) {
  if (!Array.isArray(ids) || !ids.length) throw fail('Pick at least one platform.');
  niche = String(niche || '').trim().slice(0, 80);
  if (!niche) throw fail('Choose or type a niche.');
  const list = [...new Set(ids)];
  for (const p of list) if (!PLATFORMS[p]) throw fail(`Unknown platform: ${p}`);
  const kws = (Array.isArray(keywords) ? keywords : []).map((k) => String(k).trim().slice(0, 60)).filter(Boolean).slice(0, 8);

  if ((await db.countJobsSince(864e5, userId)) + list.length > MAX_RUNS_PER_DAY) throw fail(`Limit of ${MAX_RUNS_PER_DAY} runs per 24 hours reached. This protects your API quotas.`, 429);
  const connected = new Set((await db.allConnections(userId)).map((c) => c.provider));
  for (const p of list) if (!connected.has(PLATFORMS[p].provider)) throw fail(`Connect ${PLATFORMS[p].label} first.`);

  const { niche: _n, keywords: _k, platforms: _p, ...settings } = await db.getSettings(userId);
  const created = [];
  for (const p of list) {
    const job = await db.createJob({ userId, platform: p, niche, keywords: kws.length ? kws : [niche], settings });
    enqueue(job.id, 'research');
    created.push(job.id);
  }
  return created;
}

// Approve a run that is waiting, or retry one that failed
async function resume(jobId, userId) {
  const j = await db.getJob(jobId, userId);
  if (!j) throw fail('Run not found.', 404);
  const stage = j.status === 'awaiting_approval' ? 'publish' : j.status === 'failed' ? j.stage : null;
  if (!stage) throw fail('This run is not waiting for you.');
  j.status = 'queued'; j.error = null;
  await db.saveJob(j);
  enqueue(j.id, stage);
}

// After a restart: carry on where runs stopped (but never re-run a publish blindly)
async function recoverJob(j) {
  if (!j || !['queued', 'running'].includes(j.status)) return;
  if (j.stage === 'publish' && j.status === 'running') {
    j.status = 'failed';
    j.error = 'Autopilot stopped while publishing. Check the platform to see whether it posted; press Try again only if it did not.';
    await db.saveJob(j);
  } else enqueue(j.id, j.stage, { fromScheduler: j.stage === 'publish' && !!j.scheduledAt });
}
async function recover() {
  for (const j of await db.jobsByStatus(['queued', 'running'])) await recoverJob(j);
}
async function recoverLegacy(jobIds) {
  for (const id of jobIds) await recoverJob(await db.getJob(id));
}

// Instagram has no scheduling API, so this publishes parked runs when their time comes
function startScheduler() {
  const tick = async () => {
    try {
      for (const j of await db.dueJobs()) { j.status = 'queued'; await db.saveJob(j); enqueue(j.id, 'publish', { fromScheduler: true }); }
    } catch (e) { console.error('Scheduler:', e.message); }
  };
  setInterval(tick, 60000).unref();
  tick();
}

module.exports = { createJobs, resume, recover, recoverLegacy, startScheduler };
