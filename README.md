# Social Autopilot

Pick a **platform** and a **niche**, press **Run Autopilot**, and it does the rest on your own computer:

1. **Research** what is performing in your niche and have **Gemini** summarize the patterns
2. **Pick** the best-matching video from your video folder, plus a thumbnail from your thumbnail folder
3. **Write** the title, description and hashtags from those patterns (original wording, not copied)
4. **Choose a time** from your own account's past performance
5. **Publish** or schedule it

Platforms: **YouTube, TikTok, Instagram, Facebook**. Select several and you get one run per platform.

- Runs with `npm start` on your PC. The dashboard opens at `http://localhost:3000`.
- Your video and thumbnail folders are normal folders on your disk (`media/videos`, `media/thumbnails`).
- **Supabase** (Postgres) stores your settings, runs and login tokens.
- Anyone who clones this repo uses their own Supabase project, API keys and accounts, and picks their own niche.

## Quick start

You need Node 20 or newer.

```
npm install
cp .env.example .env        # Windows: copy .env.example .env
```

1. **Supabase:** create a free project at supabase.com. Open **SQL Editor**, paste the contents of `supabase/schema.sql`, press **Run**. In **Project Settings > API** copy the project URL and the `service_role` (or new "secret") key into `.env` as `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. This key stays on your PC; the browser never sees it.
2. **Gemini:** create a key at aistudio.google.com/apikey and put it in `.env` as `GEMINI_API_KEY`. `GEMINI_MODEL` defaults to `gemini-3.5-flash`; change it if your key uses another model.
3. **Check:** `npm run check` tells you what is still missing and prints the redirect addresses to register with each platform.
4. **Platform keys** (only for the platforms you use, see below).
5. **Start:** `npm start`, then open `http://localhost:3000`.
6. Press **Connect** on each platform, add videos (drop them in `media/videos` or use **Add videos**), pick your niche, press **Run Autopilot**.

### Platform keys

Register the redirect address exactly as `npm run check` prints it (by default `http://localhost:3000/oauth/<name>`).

| Platform | Where | Put in `.env` |
|---|---|---|
| **YouTube** | Google Cloud Console: enable *YouTube Data API v3*, create an **API key** and an **OAuth client (Web)** with redirect `.../oauth/google` | `YOUTUBE_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| **Facebook + Instagram** | developers.facebook.com: one app. Add Facebook Login with redirect `.../oauth/meta`. Instagram needs a professional account linked to your Page | `META_APP_ID`, `META_APP_SECRET` |
| **TikTok** | developers.tiktok.com: add *Login Kit* and *Content Posting API*, redirect `.../oauth/tiktok` | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` |

TikTok may require an **https** redirect address. If so, run a tunnel such as ngrok, set `APP_URL` in `.env` to its https address, and register that address instead.

## What each platform really allows

These limits come from the platforms' APIs, not from this app.

| | Niche research | Posting | Scheduling | Thumbnail |
|---|---|---|---|---|
| **YouTube** | Yes. Search and upload each have their own daily bucket of 100 calls; all other calls share 10,000 units a day | Yes | Native: YouTube publishes it even if your PC is off | Yes, needs a verified channel |
| **Facebook** | Other Pages need **Page Public Content Access** (business verification plus App Review). Without it, paste competitor Page IDs or reference posts | Yes, Page videos | Native, PC can be off | Yes |
| **Instagram** | Hashtag search needs **Instagram Public Content Access** (App Review). Max **30 different hashtags per 7 days** | Reels | None in the API: **Autopilot publishes at the chosen time itself, so keep it running** | Used as the Reel cover |
| **TikTok** | **No public trend search.** The Research API is only for approved researchers. Paste reference posts in Options | Yes. **Unaudited apps can only post privately**; you can also choose "send to drafts" | None in the API: **keep Autopilot running** until the time | Not supported (TikTok picks a frame) |

Also worth knowing:
- Google may restrict uploads from new, unaudited YouTube API projects to private. If that happens, apply for the YouTube API compliance audit.
- A TikTok audit checks that your app shows creators a consent and privacy choice before posting. A fully automatic flow may not pass it. "Send to drafts" is the safest automated option.
- While your Google OAuth consent screen is in **Testing**, refresh tokens expire after 7 days. Publish the consent screen (it can stay unverified for personal use).
- Instagram documents resumable video upload for apps using **Facebook Login for Business**. If Instagram refuses the upload, create your Meta app as a Business-type app with that login.
- Instagram Reel covers need a public link, so the thumbnail is parked in a private Supabase Storage bucket (`covers`, created automatically) for a few hours.
- Supabase free projects pause after about a week without use. Open the Supabase dashboard to resume it.
- The AI cannot watch your videos. It matches them using the file name and an optional description file (below). Better descriptions give better matches.

## Your video and thumbnail folders

- Pair a thumbnail with a video by giving them the same name: `trip.mp4` and `trip.jpg`. Unpaired thumbnails are chosen by the AI.
- Optional: add `trip.json` next to the video so the AI knows what it is about:
  ```json
  { "topic": "3 day Hunza itinerary", "description": "Costs, route and tips", "keywords": ["travel", "pakistan"] }
  ```
- Use other folders with `VIDEO_DIR` and `THUMBNAIL_DIR` in `.env`.
- A video is not posted twice to the same platform unless you turn on **Allow re-posting**.

## Options worth knowing

- **Wait for my approval:** pauses before publishing and shows an *Approve and publish* button.
- **Publish right away** skips the analytics step. Otherwise the time comes from your last posts. With fewer than 5 past posts it uses typical high-activity hours.
- **Extra keywords:** what to search beyond the niche name.
- If Autopilot is stopped and started again, unfinished runs carry on. A run that was in the middle of publishing is marked *Needs attention* instead, so nothing is posted twice by accident.

## Safety

- There is no login screen because this is meant for your own PC. It only listens on `127.0.0.1`, rejects requests from other sites, and rejects other host names. **Do not expose it to the internet** (do not set `HOST=0.0.0.0`) unless you add your own login in front of it.
- Platform tokens are stored in your Supabase `connections` table. Row-level security is on with no public policies, so only your secret key can read it. Never put that key in the browser or in git (`.env` is git-ignored).
- Limit of 30 runs per 24 hours, to protect API quotas and AI cost.
- The AI is told to write original copy and not to invent claims. Read what it writes before relying on it, especially with approval turned off.
- Follow each platform's rules on original content and automation. Posting many near-identical videos can get an account limited.

## Project layout

```
server.js          web server + API, starts the scheduler
public/            dashboard (plain HTML/JS, no build step)
supabase/schema.sql  the database tables
src/pipeline.js    the five stages, the runner and the scheduler
src/llm.js         the three Gemini prompts
src/schedule.js    best publish time from your analytics
src/db.js          all Supabase access
src/media.js       your video and thumbnail folders
src/platforms/     one adapter per platform: research, ownPerformance, publish
scripts/check.js   npm run check
test/              npm test
```

To add a platform, create `src/platforms/<name>.js` with `research`, `ownPerformance`, `publish`, `limits`, `nativeSchedule`, `minLeadMin`, register it in `src/platforms/index.js` and `src/config.js`, and add a tile in `public/app.js`.

## Status

`npm test` runs 21 tests: the scheduling and text logic, the Gemini request format, and the whole pipeline and web server against a fake database, fake AI and fake platforms (all five stages, approval, retry, restart safety, the Instagram/TikTok-style scheduler).

The real platform calls follow each API's current documentation but have **not been run against live accounts**, and the Supabase and Gemini calls have not been run against a live project, so expect to adjust a few fields on first contact, especially TikTok and Instagram. Check the **Activity** log on a run to see exactly where something stopped.
