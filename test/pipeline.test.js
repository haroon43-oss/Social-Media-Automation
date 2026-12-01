// Runs the real pipeline + HTTP server with fake database, fake AI and fake platforms.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'autopilot-'));
process.env.VIDEO_DIR = path.join(tmp, 'videos');
process.env.THUMBNAIL_DIR = path.join(tmp, 'thumbs');
process.env.PORT = '3917';
process.env.HOST = '127.0.0.1';
process.env.APP_URL = 'http://localhost:3917';
fs.mkdirSync(process.env.VIDEO_DIR); fs.mkdirSync(process.env.THUMBNAIL_DIR);
fs.writeFileSync(path.join(process.env.VIDEO_DIR, 'trip.mp4'), 'x');
fs.writeFileSync(path.join(process.env.VIDEO_DIR, 'trip.json'), JSON.stringify({ topic: 'Hunza in 3 days' }));
fs.writeFileSync(path.join(process.env.VIDEO_DIR, 'other.mp4'), 'x');
fs.writeFileSync(path.join(process.env.THUMBNAIL_DIR, 'trip.jpg'), 'x');

const { installFakeDb, waitFor } = require('./helpers');
const db = installFakeDb();

const userAuthPath = require.resolve('../src/user-auth');
const fakeUserAuth = {
  signUp: async () => ({ user: { id: 'test-user', email: 'owner@example.test' }, session: null }),
  signIn: async (email, password) => {
    if (email !== 'owner@example.test' || password !== 'password-123') throw Object.assign(new Error('Invalid email or password.'), { status: 401 });
    return { user: { id: 'test-user', email }, session: { access_token: 'valid', refresh_token: 'refresh', expires_in: 3600 } };
  },
  getUserFromRequest: async (req) => {
    const cookie = req.headers.cookie || '';
    if (cookie.includes('autopilot_access=valid')) return { id: 'test-user', email: 'owner@example.test' };
    if (cookie.includes('autopilot_access=other')) return { id: 'other-user', email: 'other@example.test' };
    return null;
  },
  getUserFromTokens: async (accessToken, refreshToken) => {
    if (!accessToken || !refreshToken) throw Object.assign(new Error('Invalid confirmation.'), { status: 401 });
    return { user: { id: 'test-user', email: 'owner@example.test' }, session: { access_token: 'valid', refresh_token: 'refresh', expires_in: 3600 } };
  },
  setSessionCookies: (res) => res.setHeader('Set-Cookie', 'autopilot_access=valid; Path=/; HttpOnly'),
  clearSessionCookies: (res) => res.setHeader('Set-Cookie', 'autopilot_access=; Path=/; Max-Age=0'),
};
require.cache[userAuthPath] = { id: userAuthPath, filename: userAuthPath, loaded: true, exports: fakeUserAuth };

// fake AI
const llm = require('../src/llm');
llm.analyze = async () => ({ topics: ['travel guides'], titleFormulas: [], hooks: [] });
llm.pickAssets = async ({ videos }) => ({ videoName: 'trip.mp4', thumbName: null, reason: 'matches travel guides' });
llm.writeMetadata = async () => ({ title: 'Hunza in 3 days: the full plan', description: 'Route and costs.', hashtags: ['#Travel', 'pakistan', 'travel'] });

// fake platforms
const platforms = require('../src/platforms');
const published = [];
const fakeAdapter = (id, nativeSchedule) => ({
  id, nativeSchedule, minLeadMin: 15, supportsThumbnail: true, limits: { title: 100, description: 2000, hashtags: 5 },
  research: async () => [{ title: 'Top video', description: '#travel', tags: [], metrics: { views: 10 }, rank: 1 }],
  ownPerformance: async () => [],
  publish: async (ctx, a) => { published.push({ id, a }); return { id: `${id}-1`, url: `https://example.test/${id}`, note: null }; },
});
platforms.youtube = fakeAdapter('youtube', true);
platforms.instagram = fakeAdapter('instagram', false);

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const base = 'http://localhost:3917';
const call = (p, o = {}) => fetch(base + p, { ...o, headers: { 'X-Requested-With': 'autopilot', 'Content-Type': 'application/json', Cookie: 'autopilot_access=valid', ...(o.headers || {}) } });

(async () => {
  require('../server.js');
  await waitFor(async () => (await call('/api/state').catch(() => null))?.ok);

  await t('server blocks calls without the safety header', async () => {
    const r = await fetch(base + '/api/run', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
    assert.strictEqual(r.status, 403);
  });

  await t('server requires a verified account for protected API requests', async () => {
    const r = await fetch(base + '/api/state');
    assert.strictEqual(r.status, 401);
  });

  await t('email registration requests confirmation and login creates a session', async () => {
    const invalid = await call('/api/auth/register', { method: 'POST', body: JSON.stringify({ email: 'not-an-email', password: 'password-123' }) });
    assert.strictEqual(invalid.status, 400);
    const shortPassword = await call('/api/auth/register', { method: 'POST', body: JSON.stringify({ email: 'owner@example.test', password: 'short' }) });
    assert.strictEqual(shortPassword.status, 400);
    const registration = await call('/api/auth/register', { method: 'POST', body: JSON.stringify({ email: 'owner@example.test', password: 'password-123' }) });
    assert.strictEqual(registration.status, 200);
    assert.strictEqual((await registration.json()).confirmationRequired, true);
    const confirmation = await call('/api/auth/session', { method: 'POST', body: JSON.stringify({ access_token: 'confirmed', refresh_token: 'refresh' }) });
    assert.strictEqual(confirmation.status, 200);
    assert.match(confirmation.headers.get('set-cookie'), /autopilot_access=valid/);
    const login = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'owner@example.test', password: 'password-123' }) });
    assert.strictEqual(login.status, 200);
    assert.match(login.headers.get('set-cookie'), /autopilot_access=valid/);
  });

  await t('server blocks unknown hosts (DNS rebinding guard)', async () => {
    const status = await new Promise((resolve, reject) => {
      require('http').get({ host: '127.0.0.1', port: 3917, path: '/api/state', headers: { Host: 'evil.example' } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    assert.strictEqual(status, 403);
  });

  await t('state lists the folders', async () => {
    const s = await (await call('/api/state')).json();
    assert.strictEqual(s.library.videos.length, 2);
    assert.strictEqual(s.library.thumbs.length, 1);
  });

  await t('account data is not visible to a different signed-in user', async () => {
    const privateJob = await db.createJob({ userId: 'other-user', platform: 'youtube', niche: 'Private niche', keywords: [], settings: {} });
    await db.saveSettings('test-user', { niche: 'Travel' });
    await db.saveSettings('other-user', { niche: 'Private niche' });
    db.conns.set('other-user|google', { name: 'Private channel' });
    const ownState = await (await call('/api/state')).json();
    assert.deepStrictEqual(ownState.settings, { niche: 'Travel' });
    assert.deepStrictEqual(ownState.connections, {});
    const r = await call('/api/jobs', { headers: { Cookie: 'autopilot_access=valid' } });
    assert.deepStrictEqual(await r.json(), []);
    const other = await call('/api/jobs', { headers: { Cookie: 'autopilot_access=other' } });
    assert.strictEqual((await other.json()).length, 1);
    const otherState = await (await call('/api/state', { headers: { Cookie: 'autopilot_access=other' } })).json();
    assert.deepStrictEqual(otherState.settings, { niche: 'Private niche' });
    assert.strictEqual(otherState.connections.google.name, 'Private channel');
    const resume = await call(`/api/jobs/${privateJob.id}/resume`, { method: 'POST' });
    assert.strictEqual(resume.status, 404);
  });

  await t('refuses to run before connecting', async () => {
    const r = await call('/api/run', { method: 'POST', body: JSON.stringify({ platforms: ['youtube'], niche: 'Travel' }) });
    assert.strictEqual(r.status, 400);
    assert.match((await r.json()).error, /Connect YouTube/);
  });

  await t('upload rejects wrong file types and accepts thumbnails', async () => {
    const bad = await call('/api/upload/thumbs?name=evil.exe', { method: 'POST', body: 'x', headers: { 'Content-Type': 'application/octet-stream' } });
    assert.strictEqual(bad.status, 400);
    const good = await call('/api/upload/thumbs?name=new.png', { method: 'POST', body: 'x', headers: { 'Content-Type': 'application/octet-stream' } });
    assert.strictEqual(good.status, 200);
    assert.ok(fs.existsSync(path.join(process.env.THUMBNAIL_DIR, 'new.png')));
  });

  await t('YouTube run goes through all five stages and schedules natively', async () => {
    db.conns.set('test-user|google', { name: 'Test channel' });
    await db.saveSettings('test-user', { publishMode: 'schedule', timezone: 'UTC', autoPublish: true });
    const { jobIds } = await (await call('/api/run', { method: 'POST', body: JSON.stringify({ platforms: ['youtube'], niche: 'Travel' }) })).json();
    const job = await waitFor(async () => { const j = db.jobs.get(jobIds[0]); return ['done', 'failed'].includes(j.status) && j; });
    assert.strictEqual(job.status, 'done', job.error);
    assert.deepStrictEqual(Object.values(job.steps).map((s) => s.state), ['done', 'done', 'done', 'done', 'done']);
    assert.strictEqual(job.data.selection.thumbName, 'trip.jpg'); // paired by file name
    assert.deepStrictEqual(job.data.metadata.hashtags, ['travel', 'pakistan']); // cleaned and de-duplicated
    assert.ok(job.result.scheduledFor, 'should be scheduled on the platform');
    assert.strictEqual(published.at(-1).a.thumb.name, 'trip.jpg');
    assert.ok(published.at(-1).a.scheduledAt instanceof Date);
  });

  await t('a video is not picked twice for the same platform', async () => {
    const before = published.length;
    llm.pickAssets = async () => ({ videoName: 'trip.mp4', reason: 'again' }); // AI asks for the used one
    const { jobIds } = await (await call('/api/run', { method: 'POST', body: JSON.stringify({ platforms: ['youtube'], niche: 'Travel' }) })).json();
    const job = await waitFor(async () => { const j = db.jobs.get(jobIds[0]); return ['done', 'failed'].includes(j.status) && j; });
    assert.strictEqual(job.status, 'done', job.error);
    assert.strictEqual(job.data.selection.videoName, 'other.mp4');
    assert.strictEqual(published.length, before + 1);
  });

  await t('approval mode pauses, then publishes after approval', async () => {
    db.conns.set('test-user|google', { name: 'Test channel' });
    await db.saveSettings('test-user', { publishMode: 'now', autoPublish: false, allowRepost: true });
    const { jobIds } = await (await call('/api/run', { method: 'POST', body: JSON.stringify({ platforms: ['youtube'], niche: 'Travel' }) })).json();
    const paused = await waitFor(async () => { const j = db.jobs.get(jobIds[0]); return j.status === 'awaiting_approval' && j; });
    assert.strictEqual(paused.steps.publish, undefined);
    const r = await call(`/api/jobs/${jobIds[0]}/resume`, { method: 'POST' });
    assert.strictEqual(r.status, 200);
    const done = await waitFor(async () => { const j = db.jobs.get(jobIds[0]); return ['done', 'failed'].includes(j.status) && j; });
    assert.strictEqual(done.status, 'done', done.error);
    assert.strictEqual(done.result.scheduledFor, null);
  });

  await t('Instagram run parks until due, then the scheduler publishes it', async () => {
    db.conns.set('test-user|meta', { pages: [] });
    await db.saveSettings('test-user', { publishMode: 'schedule', timezone: 'UTC', autoPublish: true, allowRepost: true });
    const { jobIds } = await (await call('/api/run', { method: 'POST', body: JSON.stringify({ platforms: ['instagram'], niche: 'Travel' }) })).json();
    const parked = await waitFor(async () => { const j = db.jobs.get(jobIds[0]); return j.status === 'scheduled' && j; });
    assert.ok(new Date(parked.scheduledAt) > new Date());
    assert.ok(!published.some((p) => p.id === 'instagram'), 'must not publish early');
    parked.scheduledAt = new Date(Date.now() - 1000).toISOString(); // pretend the time has come
    db.jobs.set(parked.id, parked);
    require('../src/pipeline').startScheduler();
    const done = await waitFor(async () => { const j = db.jobs.get(jobIds[0]); return ['done', 'failed'].includes(j.status) && j; });
    assert.strictEqual(done.status, 'done', done.error);
    assert.ok(published.some((p) => p.id === 'instagram' && p.a.scheduledAt === null));
  });

  await t('failures are saved on the run and can be retried', async () => {
    db.conns.set('test-user|google', { name: 'Test channel' });
    await db.saveSettings('test-user', { publishMode: 'now', allowRepost: true });
    const good = platforms.youtube.research;
    platforms.youtube.research = async () => { throw new Error('quota exceeded'); };
    const loggedErrors = [];
    const originalConsoleError = console.error;
    let jobId;
    let failed;
    try {
      console.error = (...args) => loggedErrors.push(args);
      const response = await call('/api/run', { method: 'POST', body: JSON.stringify({ platforms: ['youtube'], niche: 'Travel' }) });
      jobId = (await response.json()).jobIds[0];
      failed = await waitFor(async () => { const j = db.jobs.get(jobId); return j.status === 'failed' && j; });
    } finally {
      console.error = originalConsoleError;
      platforms.youtube.research = good;
    }
    assert.match(failed.error, /quota exceeded/);
    assert.strictEqual(loggedErrors.length, 1);
    assert.strictEqual(loggedErrors[0][0], '[youtube/research]');
    assert.match(loggedErrors[0][1].message, /quota exceeded/);
    await call(`/api/jobs/${jobId}/resume`, { method: 'POST' });
    const done = await waitFor(async () => { const j = db.jobs.get(jobId); return ['done', 'failed'].includes(j.status) && j; });
    assert.strictEqual(done.status, 'done', done.error);
  });

  console.log(`\n${n} pipeline tests passed`);
  process.exit(0);
})().catch((e) => { console.error('\nFAILED:', e); process.exit(1); });
