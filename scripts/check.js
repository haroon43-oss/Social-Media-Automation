// npm run check: tells you what is set up and what is missing.
require('dotenv').config();
const { env, APP_URL } = require('../src/config');
const db = require('../src/db');
const auth = require('../src/auth');
const llm = require('../src/llm');
const media = require('../src/media');

const ok = (m) => console.log(`  ok       ${m}`);
const no = (m) => console.log(`  MISSING  ${m}`);

(async () => {
  console.log('\nSupabase');
  if (!env('SUPABASE_URL') || !env('SUPABASE_SECRET_KEY')) no('SUPABASE_URL / SUPABASE_SECRET_KEY in .env');
  else {
    try { await db.checkDatabase(); ok('connected, tables found'); }
    catch (e) { no(e.message); }
  }
  if (!env('SUPABASE_ANON_KEY')) no('SUPABASE_ANON_KEY in .env (required for email authentication)');
  else ok('email authentication key configured');

  console.log('\nGemini');
  if (!env('GEMINI_API_KEY')) no('GEMINI_API_KEY in .env');
  else {
    try { await llm.ask('Reply with JSON.', '{"say":"ok"}'); ok(`${env('GEMINI_MODEL', 'gemini-3.5-flash')} answered`); }
    catch (e) { no(e.message); }
  }

  console.log('\nFolders');
  const lib = await media.listLibrary();
  ok(`${lib.videos.length} videos in ${media.dirs().videos}`);
  ok(`${lib.thumbs.length} thumbnails in ${media.dirs().thumbs}`);

  console.log('\nPlatform keys (.env)');
  const c = auth.configured();
  (c.google ? ok : no)('YouTube: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET' + (env('YOUTUBE_API_KEY') ? '' : ' and YOUTUBE_API_KEY'));
  (c.meta ? ok : no)('Facebook + Instagram: META_APP_ID, META_APP_SECRET');
  console.log(`\nRedirect URIs to register with each platform:\n  ${APP_URL()}/oauth/google\n  ${APP_URL()}/oauth/meta\n`);
})();
