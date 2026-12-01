require('dotenv').config();
const path = require('path');
const fs = require('fs');
const { pipeline: pipe } = require('stream/promises');
const express = require('express');
const { env, PORT, APP_URL } = require('./src/config');
const db = require('./src/db');
const auth = require('./src/auth');
const userAuth = require('./src/user-auth');
const media = require('./src/media');
const autopilot = require('./src/pipeline');

const app = express();
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  if (!e.status) console.error(e);
  res.status(e.status || 500).json({ error: e.message || 'Something went wrong.' });
});

const hosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]', new URL(APP_URL()).hostname]);
app.use((req, res, next) => (hosts.has(req.hostname) ? next() : res.status(403).send('Host not allowed.')));
app.use('/api', (req, res, next) => (req.method === 'GET' || req.get('x-requested-with') === 'autopilot' ? next() : res.status(403).json({ error: 'Blocked request.' })));
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const publicAuthRoutes = new Set(['/api/auth/register', '/api/auth/login', '/api/auth/session', '/api/auth/logout']);
const claimedUsers = new Set();
app.use('/api', (req, res, next) => {
  if (publicAuthRoutes.has(req.originalUrl.split('?')[0])) return next();
  userAuth.getUserFromRequest(req, res).then(async (user) => {
    if (!user) return res.status(401).json({ error: 'Please sign in to continue.' });
    req.user = user;
    if (!claimedUsers.has(user.id)) {
      const legacyJobs = await db.claimLegacyData(user.id);
      if (legacyJobs.length) await autopilot.recoverLegacy(legacyJobs);
      claimedUsers.add(user.id);
    }
    next();
  }).catch((e) => {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.message || 'Authentication failed.' });
  });
});

app.get('/api/auth/me', (req, res) => res.json({ user: { id: req.user.id, email: req.user.email } }));
app.post('/api/auth/register', wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim();
  const password = String(req.body?.password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Object.assign(new Error('Enter a valid email address.'), { status: 400 });
  if (password.length < 8) throw Object.assign(new Error('Password must be at least 8 characters.'), { status: 400 });
  const result = await userAuth.signUp(email, password);
  if (result.session) userAuth.setSessionCookies(res, result.session);
  res.json({ confirmationRequired: !result.session });
}));
app.post('/api/auth/login', wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim();
  const password = String(req.body?.password || '');
  if (!email || !password) throw Object.assign(new Error('Enter your email and password.'), { status: 400 });
  const result = await userAuth.signIn(email, password);
  userAuth.setSessionCookies(res, result.session);
  res.json({ ok: true });
}));
app.post('/api/auth/session', wrap(async (req, res) => {
  const result = await userAuth.getUserFromTokens(req.body?.access_token, req.body?.refresh_token);
  userAuth.setSessionCookies(res, result.session);
  res.json({ ok: true });
}));
app.post('/api/auth/logout', (req, res) => {
  userAuth.clearSessionCookies(res);
  res.json({ ok: true });
});

app.get('/api/state', wrap(async (req, res) => {
  const [settings, conns, lib] = await Promise.all([db.getSettings(req.user.id), db.allConnections(req.user.id), media.listLibrary()]);
  res.json({
    settings,
    connections: Object.fromEntries(conns.map((c) => [c.provider, c.info])),
    configured: auth.configured(),
    dirs: media.dirs(),
    library: { videos: lib.videos.map(({ name, size }) => ({ name, size })), thumbs: lib.thumbs.map(({ name }) => ({ name })) },
  });
}));

app.put('/api/settings', wrap(async (req, res) => { await db.saveSettings(req.user.id, req.body || {}); res.json({ ok: true }); }));

app.get('/api/auth/:provider', wrap(async (req, res) => res.json({ url: auth.buildAuthUrl(req.params.provider, req.user.id) })));
app.get('/oauth/:provider', async (req, res) => {
  try {
    if (req.query.error) throw new Error(String(req.query.error_description || req.query.error));
    await auth.handleCallback(req.params.provider, String(req.query.code || ''), String(req.query.state || ''));
    res.redirect(`/?connected=${encodeURIComponent(req.params.provider)}`);
  } catch (e) { console.error(e.message); res.redirect(`/?error=${encodeURIComponent(e.message)}`); }
});

app.post('/api/run', wrap(async (req, res) => res.json({ jobIds: await autopilot.createJobs({ ...req.body, userId: req.user.id }) })));
app.post('/api/jobs/:id/resume', wrap(async (req, res) => { await autopilot.resume(req.params.id, req.user.id); res.json({ ok: true }); }));
app.get('/api/jobs', wrap(async (req, res) => {
  const jobs = await db.listJobs(12, req.user.id);
  res.json(jobs.map(({ settings, keywords, userId, ...j }) => j)); // private job data is not needed in the browser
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
    await db.checkDatabase(); // proves the Supabase keys work and the tables exist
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
