require('dotenv').config();
const path = require('path');
const fs = require('fs');
const { pipeline: pipe } = require('stream/promises');
const express = require('express');
const { env, PORT, APP_URL } = require('./src/config');
const db = require('./src/db');
const auth = require('./src/auth');
const media = require('./src/media');
const autopilot = require('./src/pipeline');

const app = express();
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  if (!e.status) console.error(e);
  res.status(e.status || 500).json({ error: e.message || 'Something went wrong.' });
});

// This app has no login: it is meant for your own PC. Two guards keep other websites from driving it.
const hosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]', new URL(APP_URL()).hostname]);
app.use((req, res, next) => (hosts.has(req.hostname) ? next() : res.status(403).send('Host not allowed.')));
app.use('/api', (req, res, next) => (req.method === 'GET' || req.get('x-requested-with') === 'autopilot' ? next() : res.status(403).json({ error: 'Blocked request.' })));
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/state', wrap(async (req, res) => {
  const [settings, conns, lib] = await Promise.all([db.getSettings(), db.allConnections(), media.listLibrary()]);
  res.json({
    settings,
    connections: Object.fromEntries(conns.map((c) => [c.provider, c.info])),
    configured: auth.configured(),
    dirs: media.dirs(),
    library: { videos: lib.videos.map(({ name, size }) => ({ name, size })), thumbs: lib.thumbs.map(({ name }) => ({ name })) },
  });
}));

app.put('/api/settings', wrap(async (req, res) => { await db.saveSettings(req.body || {}); res.json({ ok: true }); }));

app.get('/api/auth/:provider', wrap(async (req, res) => res.json({ url: auth.buildAuthUrl(req.params.provider) })));
app.get('/oauth/:provider', async (req, res) => {
  try {
    if (req.query.error) throw new Error(String(req.query.error_description || req.query.error));
    await auth.handleCallback(req.params.provider, String(req.query.code || ''), String(req.query.state || ''));
    res.redirect(`/?connected=${encodeURIComponent(req.params.provider)}`);
  } catch (e) { console.error(e.message); res.redirect(`/?error=${encodeURIComponent(e.message)}`); }
});

app.post('/api/run', wrap(async (req, res) => res.json({ jobIds: await autopilot.createJobs(req.body || {}) })));
app.post('/api/jobs/:id/resume', wrap(async (req, res) => { await autopilot.resume(req.params.id); res.json({ ok: true }); }));
app.get('/api/jobs', wrap(async (req, res) => {
  const jobs = await db.listJobs(12);
  res.json(jobs.map(({ settings, keywords, ...j }) => j)); // settings are not needed in the browser
}));

// Files go straight to your folders on disk
app.post('/api/upload/:kind', wrap(async (req, res) => {
  const kind = req.params.kind, name = media.safeName(req.query.name || '');
  if (!media.allowed(kind, name)) throw Object.assign(new Error(`That file type is not allowed for ${kind}.`), { status: 400 });
  const dest = media.destPath(kind, name);
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  await pipe(req, fs.createWriteStream(`${dest}.part`));
  await fs.promises.rename(`${dest}.part`, dest);
  res.json({ ok: true });
}));
app.delete('/api/library/:kind/:name', wrap(async (req, res) => {
  if (!['videos', 'thumbs'].includes(req.params.kind)) throw Object.assign(new Error('Unknown folder.'), { status: 400 });
  await fs.promises.unlink(media.destPath(req.params.kind, req.params.name));
  res.json({ ok: true });
}));

(async () => {
  try {
    await db.getSettings(); // proves the Supabase keys work and the tables exist
  } catch (e) {
    console.error(`\nCannot use the database yet: ${e.message}\nRun "npm run check" for help.\n`);
    process.exit(1);
  }
  const host = env('HOST', '127.0.0.1');
  app.listen(PORT(), host, () => {
    console.log(`\nAutopilot is running: ${APP_URL()}\n`);
    autopilot.recover().catch((e) => console.error('Recover:', e.message));
    autopilot.startScheduler();
  });
})();
