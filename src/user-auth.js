const { createClient } = require('@supabase/supabase-js');
const { env, APP_URL } = require('./config');

const ACCESS_COOKIE = 'autopilot_access';
const REFRESH_COOKIE = 'autopilot_refresh';

function client() {
  const url = env('SUPABASE_URL'), key = env('SUPABASE_ANON_KEY');
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY are required for email sign-in.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function authError(error, status) {
  const e = new Error(error.message || 'Authentication failed.');
  e.status = status;
  throw e;
}

async function signUp(email, password) {
  const { data, error } = await client().auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    options: { emailRedirectTo: APP_URL() },
  });
  if (error) authError(error, error.status >= 500 ? 502 : 400);
  return data;
}

async function signIn(email, password) {
  const { data, error } = await client().auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error) authError(error, error.status >= 500 ? 502 : 401);
  return data;
}

function cookieOptions(maxAge) {
  return [
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`,
    ...(APP_URL().startsWith('https:') ? ['Secure'] : []),
  ].join('; ');
}

function setSessionCookies(res, session) {
  if (!session?.access_token || !session?.refresh_token) throw new Error('Supabase did not return a complete session.');
  res.setHeader('Set-Cookie', [
    `${ACCESS_COOKIE}=${encodeURIComponent(session.access_token)}; ${cookieOptions(session.expires_in || 3600)}`,
    `${REFRESH_COOKIE}=${encodeURIComponent(session.refresh_token)}; ${cookieOptions(30 * 24 * 60 * 60)}`,
  ]);
}

function clearSessionCookies(res) {
  res.setHeader('Set-Cookie', [
    `${ACCESS_COOKIE}=; ${cookieOptions(0)}`,
    `${REFRESH_COOKIE}=; ${cookieOptions(0)}`,
  ]);
}

function readCookies(req) {
  const values = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    try { values[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* malformed cookie */ }
  }
  return values;
}

async function getUserFromRequest(req, res) {
  const cookies = readCookies(req);
  if (!cookies[ACCESS_COOKIE] && !cookies[REFRESH_COOKIE]) return null;

  const auth = client().auth;
  if (cookies[ACCESS_COOKIE]) {
    const { data, error } = await auth.getUser(cookies[ACCESS_COOKIE]);
    if (!error && data.user) return data.user;
    if (error && (!error.status || error.status >= 500)) throw error;
  }

  if (!cookies[REFRESH_COOKIE]) {
    clearSessionCookies(res);
    return null;
  }
  const { data, error } = await auth.refreshSession({ refresh_token: cookies[REFRESH_COOKIE] });
  if (error && (!error.status || error.status >= 500)) throw error;
  if (error || !data.session || !data.user) {
    clearSessionCookies(res);
    return null;
  }
  setSessionCookies(res, data.session);
  return data.user;
}

async function getUserFromTokens(accessToken, refreshToken) {
  if (typeof accessToken !== 'string' || typeof refreshToken !== 'string') {
    throw Object.assign(new Error('The email confirmation link did not include a complete session.'), { status: 400 });
  }
  const auth = client().auth;
  const { data: verified, error: verifyError } = await auth.getUser(accessToken);
  const { data: refreshed, error: refreshError } = await auth.refreshSession({ refresh_token: refreshToken });
  if (verifyError || refreshError || !verified.user || !refreshed.user || verified.user.id !== refreshed.user.id || !refreshed.session) {
    throw Object.assign(new Error('The email confirmation link is invalid or has expired.'), { status: 401 });
  }
  return { user: refreshed.user, session: refreshed.session };
}

module.exports = { signUp, signIn, getUserFromRequest, getUserFromTokens, setSessionCookies, clearSessionCookies };
