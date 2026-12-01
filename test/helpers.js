// In-memory stand-in for src/db.js so the whole pipeline can be tested without Supabase.
const path = require('path');
const crypto = require('crypto');

function installFakeDb() {
  const jobs = new Map(), used = new Set(), conns = new Map();
  const settings = new Map();
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const fake = {
    jobs, conns,
    checkDatabase: async () => {},
    claimLegacyData: async () => [],
    getSettings: async (userId) => clone(settings.get(userId) || {}),
    saveSettings: async (userId, s) => { settings.set(userId, clone(s)); },
    allConnections: async (userId) => [...conns].filter(([key]) => key.startsWith(`${userId}|`)).map(([key, info]) => ({ provider: key.slice(userId.length + 1), info })),
    createJob: async (row) => {
      const j = { id: crypto.randomUUID(), status: 'queued', stage: 'research', steps: {}, data: {}, log: [], result: null, error: null, scheduledAt: null, createdAt: new Date().toISOString(), ...clone(row) };
      jobs.set(j.id, j); return clone(j);
    },
    getJob: async (id, userId) => (jobs.has(id) && (!userId || jobs.get(id).userId === userId) ? clone(jobs.get(id)) : null),
    saveJob: async (j) => { jobs.set(j.id, clone(j)); },
    listJobs: async (n = 12, userId) => [...jobs.values()].filter((j) => j.userId === userId).reverse().slice(0, n).map(clone),
    countJobsSince: async (_ms, userId) => [...jobs.values()].filter((j) => j.userId === userId).length,
    jobsByStatus: async (s) => [...jobs.values()].filter((j) => s.includes(j.status)).map(clone),
    dueJobs: async () => [...jobs.values()].filter((j) => j.status === 'scheduled' && j.scheduledAt && new Date(j.scheduledAt) <= new Date()).map(clone),
    usedNames: async (p, userId) => new Set([...used].filter((k) => k.startsWith(`${userId}|${p}|`)).map((k) => k.split('|')[2])),
    markUsed: async (p, n, _job, userId) => { used.add(`${userId}|${p}|${n}`); },
    getSecret: async () => ({}), saveConnection: async (p, s, info, userId) => { conns.set(`${userId}|${p}`, info); }, updateSecret: async () => {},
    tempImageUrl: async () => 'https://example.test/cover.jpg',
  };
  const file = require.resolve('../src/db');
  require.cache[file] = { id: file, filename: file, loaded: true, exports: fake };
  return fake;
}

async function waitFor(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error('timed out');
}
module.exports = { installFakeDb, waitFor, path };
