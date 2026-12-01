// Supabase (Postgres) access. Only the server talks to it, using the secret key.
const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const { env } = require('./config');

let client;
function sb() {
  if (!client) {
    if (!env('SUPABASE_URL') || !env('SUPABASE_SECRET_KEY')) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY are missing in .env');
    client = createClient(env('SUPABASE_URL'), env('SUPABASE_SECRET_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return client;
}
function must({ data, error }) {
  if (error) {
    const m = error.message || String(error);
    if (/schema cache|does not exist|relation/i.test(m)) throw new Error('Database tables are missing. Run supabase/schema.sql in the Supabase SQL Editor.');
    if (/permission denied for (?:table|schema)/i.test(m)) throw new Error('Database permissions are missing. Run supabase/schema.sql again in the Supabase SQL Editor to grant service_role access.');
    throw new Error(`Database: ${m}`);
  }
  return data;
}

async function checkDatabase() {
  must(await sb().from('settings').select('user_id').limit(1));
}

// Old single-user rows are assigned to the first account that signs in.
async function claimLegacyData(userId) {
  return must(await sb().rpc('claim_legacy_data', { owner_id: userId })) || [];
}

// ---- settings ----
async function getSettings(userId) {
  const r = must(await sb().from('settings').select('data').eq('user_id', userId).maybeSingle());
  return r?.data || {};
}
async function saveSettings(userId, data) {
  must(await sb().from('settings').upsert({ user_id: userId, data, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }));
}

// ---- connections ----
async function getSecret(provider, userId) {
  const r = must(await sb().from('connections').select('secret').eq('provider', provider).eq('user_id', userId).maybeSingle());
  return r?.secret || null;
}
async function saveConnection(provider, secret, info, userId) {
  must(await sb().from('connections').upsert({ user_id: userId, provider, secret, info, updated_at: new Date().toISOString() }, { onConflict: 'user_id,provider' }));
}
async function updateSecret(provider, secret, userId) {
  must(await sb().from('connections').update({ secret, updated_at: new Date().toISOString() }).eq('provider', provider).eq('user_id', userId));
}
// display info only; tokens never leave the server
async function allConnections(userId) {
  return must(await sb().from('connections').select('provider, info').eq('user_id', userId));
}

// ---- jobs ----
const shape = (r) => r && ({
  id: r.id, userId: r.user_id, platform: r.platform, niche: r.niche, keywords: r.keywords, settings: r.settings, status: r.status, stage: r.stage,
  steps: r.steps || {}, data: r.data || {}, log: r.log || [], result: r.result, error: r.error, scheduledAt: r.scheduled_at, createdAt: r.created_at,
});
async function createJob(row) {
  const { userId, ...data } = row;
  return shape(must(await sb().from('jobs').insert({ ...data, user_id: userId }).select().single()));
}
async function getJob(id, userId) {
  let query = sb().from('jobs').select('*').eq('id', id);
  if (userId) query = query.eq('user_id', userId);
  return shape(must(await query.maybeSingle()));
}
async function saveJob(job) {
  must(await sb().from('jobs').update({
    status: job.status, stage: job.stage, steps: job.steps, data: job.data, log: job.log, result: job.result ?? null,
    error: job.error ?? null, scheduled_at: job.scheduledAt ?? null, updated_at: new Date().toISOString(),
  }).eq('id', job.id).eq('user_id', job.userId));
}
async function listJobs(n = 12, userId) {
  return must(await sb().from('jobs').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(n)).map(shape);
}
async function countJobsSince(ms, userId) {
  const r = await sb().from('jobs').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', new Date(Date.now() - ms).toISOString());
  if (r.error) must(r);
  return r.count || 0;
}
async function jobsByStatus(statuses) { return must(await sb().from('jobs').select('*').in('status', statuses).not('user_id', 'is', null)).map(shape); }
async function dueJobs() {
  return must(await sb().from('jobs').select('*').eq('status', 'scheduled').lte('scheduled_at', new Date().toISOString()).not('user_id', 'is', null).limit(50)).map(shape);
}

// ---- used media ----
async function usedNames(platform, userId) {
  return new Set(must(await sb().from('used_media').select('name').eq('platform', platform).eq('user_id', userId)).map((r) => r.name));
}
async function markUsed(platform, name, jobId, userId) {
  must(await sb().from('used_media').upsert({ user_id: userId, platform, name, job_id: jobId }, { onConflict: 'user_id,platform,name' }));
}

// Instagram wants the Reel cover as a public link: park the small image in Supabase Storage for a few hours.
async function tempImageUrl(filePath) {
  const storage = sb().storage;
  await storage.createBucket('covers', { public: false }); // error if it exists: ignored on purpose
  const key = `${Date.now()}-${path.basename(filePath).replace(/[^\w.\-]/g, '_')}`;
  const ct = /\.png$/i.test(filePath) ? 'image/png' : 'image/jpeg';
  const up = await storage.from('covers').upload(key, await fs.promises.readFile(filePath), { contentType: ct, upsert: true });
  if (up.error) throw new Error(`Supabase Storage: ${up.error.message}`);
  const { data, error } = await storage.from('covers').createSignedUrl(key, 6 * 3600);
  if (error) throw new Error(`Supabase Storage: ${error.message}`);
  return data.signedUrl;
}

module.exports = {
  sb, checkDatabase, claimLegacyData, getSettings, saveSettings, getSecret, saveConnection, updateSecret, allConnections,
  createJob, getJob, saveJob, listJobs, countJobsSince, jobsByStatus, dueJobs, usedNames, markUsed, tempImageUrl,
};
