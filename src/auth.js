const crypto = require('crypto');
const db = require('./db');
const { env, APP_URL, graph, ver } = require('./config');
const { req } = require('./http');

const gapi = () => require('googleapis').google; // loaded lazily: it is a big package
const redirectUri = (p) => `${APP_URL()}/oauth/${p}`;
const states = new Map(); // login attempts in progress: state -> { provider, at }

const PROVIDERS = {
  google: {
    required: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    params: () => ({
      client_id: env('GOOGLE_CLIENT_ID'),
      response_type: 'code',
      scope: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'].join(' '),
      access_type: 'offline',
      prompt: 'consent',
    }),
    async exchange(code) {
      const t = await req('https://oauth2.googleapis.com/token', {
        method: 'POST',
        form: { code, client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), redirect_uri: redirectUri('google'), grant_type: 'authorization_code' },
      });
      if (!t.refresh_token) throw new Error('Google did not return a refresh token. Remove this app at myaccount.google.com/permissions and connect again.');
      const me = await req('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { token: t.access_token });
      const ch = me.items?.[0];
      if (!ch) throw new Error('This Google account has no YouTube channel yet.');
      return { secret: { refreshToken: t.refresh_token }, info: { name: ch.snippet.title, channelId: ch.id } };
    },
  },

  meta: {
    required: ['META_APP_ID', 'META_APP_SECRET'],
    authUrl: () => `https://www.facebook.com/${ver()}/dialog/oauth`,
    params: () => ({
      client_id: env('META_APP_ID'),
      response_type: 'code',
      scope: [
        'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'publish_video',
        'instagram_basic', 'instagram_content_publish', 'instagram_manage_insights', 'business_management',
      ].join(','),
    }),
    async exchange(code) {
      const q = (o) => new URLSearchParams(o).toString();
      const id = env('META_APP_ID'), secret = env('META_APP_SECRET');
      let t = await req(`${graph()}/oauth/access_token?${q({ client_id: id, client_secret: secret, redirect_uri: redirectUri('meta'), code })}`);
      t = await req(`${graph()}/oauth/access_token?${q({ grant_type: 'fb_exchange_token', client_id: id, client_secret: secret, fb_exchange_token: t.access_token })}`);
      const r = await req(`${graph()}/me/accounts?${q({ fields: 'id,name,access_token,instagram_business_account{id,username}', limit: 50, access_token: t.access_token })}`);
      const pages = (r.data || []).map((p) => ({
        id: p.id, name: p.name, token: p.access_token,
        igId: p.instagram_business_account?.id || null, igUsername: p.instagram_business_account?.username || null,
      }));
      if (!pages.length) throw new Error('No Facebook Pages found. Make sure you grant access to at least one Page.');
      return {
        secret: { pages },
        info: { name: pages[0].name, pages: pages.map(({ id, name, igId, igUsername }) => ({ id, name, igId, igUsername })) }, // no tokens
      };
    },
  },

};

// Which platforms have their keys in .env (the dashboard shows this before you click Connect)
const configured = () => Object.fromEntries(Object.entries(PROVIDERS).map(([k, p]) => [k, p.required.every((v) => env(v))]));

function buildAuthUrl(provider, userId) {
  const p = PROVIDERS[provider];
  if (!p) throw new Error('Unknown account type.');
  const missing = p.required.filter((k) => !env(k));
  if (missing.length) throw new Error(`Add ${missing.join(' and ')} to .env, then restart the app.`);
  const state = crypto.randomBytes(16).toString('hex');
  states.set(state, { provider, userId, at: Date.now() });
  const base = typeof p.authUrl === 'function' ? p.authUrl() : p.authUrl;
  return `${base}?${new URLSearchParams({ ...p.params(), redirect_uri: redirectUri(provider), state })}`;
}

async function handleCallback(provider, code, state) {
  const p = PROVIDERS[provider];
  const st = states.get(state);
  states.delete(state);
  if (!p || !code || !st || st.provider !== provider || Date.now() - st.at > 15 * 60e3) throw new Error('This sign-in link expired. Press Connect again.');
  const { secret, info } = await p.exchange(code);
  await db.saveConnection(provider, secret, info, st.userId);
}

// ---- tokens for the platform adapters ----
async function secret(provider, userId) {
  const s = await db.getSecret(provider, userId);
  if (!s) throw new Error(`${provider} is not connected.`);
  return s;
}

async function googleClient(userId) {
  const s = await secret('google', userId);
  const c = new (gapi().auth.OAuth2)(env('GOOGLE_CLIENT_ID'), env('GOOGLE_CLIENT_SECRET'), redirectUri('google'));
  c.setCredentials({ refresh_token: s.refreshToken }); // access tokens refresh automatically
  return c;
}

async function metaPage(preferredId, userId) {
  const s = await secret('meta', userId);
  const p = (s.pages || []).find((x) => x.id === preferredId) || s.pages?.[0];
  if (!p) throw new Error('No Facebook Page on this connection. Reconnect and grant a Page.');
  return p; // { id, name, token, igId }
}

module.exports = { buildAuthUrl, handleCallback, configured, googleClient, metaPage, gapi };
