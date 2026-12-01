# Social Autopilot

Pick a **platform** and a **niche**, press **Run Autopilot**, and it does the rest on your own computer:

1. **Research** what is performing in your niche and have **Gemini** summarize the patterns
2. **Pick** the best-matching video from your video folder, plus a thumbnail from your thumbnail folder
3. **Write** the title, description and hashtags from those patterns (original wording, not copied)
4. **Choose a time** from your own account's past performance
5. **Publish** or schedule it

Platforms: **YouTube, Instagram, Facebook**. Select several and you get one run per platform.

- Runs with `npm start` on your PC. The dashboard opens at `http://localhost:3000`.
- Your video and thumbnail folders are normal folders on your disk (`media/videos`, `media/thumbnails`).
- **Supabase** (Postgres and Auth) stores each account's settings, runs and platform login tokens.
- Anyone who clones this repo uses their own Supabase project, API keys and accounts, and picks their own niche.

## Clone and use from GitHub

On the GitHub repository page, choose **Code** and copy the HTTPS clone URL. In the commands below, replace `OWNER` and `REPOSITORY` with the matching parts of that URL. Each method creates its own copy of the project and needs its own `.env` configuration.

### Android with Termux

1. Install [Termux from F-Droid](https://f-droid.org/packages/com.termux/) (the Play Store build may be outdated), then open Termux.
2. Install Git and Node.js and clone the repository:
   ```sh
   pkg update
   pkg install git nodejs-lts
   git clone https://github.com/OWNER/REPOSITORY.git
   cd REPOSITORY
   npm install
   ```
3. Continue with the [quick start](#quick-start) to create `.env` and add your own credentials. Open `http://localhost:3000` in a browser on the same phone.
4. Keep Termux and the app running for scheduled posts. Android may pause background apps, and scheduled publishing will not happen while the app is stopped.

### Computer (Windows, macOS, or Linux)

1. Install [Git](https://git-scm.com/downloads) and [Node.js 20 or newer](https://nodejs.org/).
2. In PowerShell, Terminal, or a command prompt, clone and install:
   ```sh
   git clone https://github.com/OWNER/REPOSITORY.git
   cd REPOSITORY
   npm install
   ```
3. Continue with the [quick start](#quick-start), then open `http://localhost:3000`.

On Windows PowerShell, if script execution blocks `npm`, use the Windows command launcher instead (for example, `npm.cmd install`, `npm.cmd run check`, and `npm.cmd start`).

### Web browser with GitHub Codespaces

Codespaces runs the project in a GitHub-hosted development environment; it is not permanent production hosting.

1. Sign in to GitHub, open this repository, select **Code > Codespaces > Create codespace on ...**, and wait for the VS Code browser workspace to load.
2. Open the terminal and run `npm install`. Create `.env` from `.env.example` using `cp .env.example .env`, then edit `.env` in the workspace.
3. In the **Ports** panel, forward port `3000` and copy its forwarded address (usually an `https://...app.github.dev` URL). In `.env`, set `APP_URL` to that exact address and `HOST=0.0.0.0`. Keep the port visibility **Private**. Add your credentials to `.env` as described below.
4. Run `npm run check`, then register the redirect URIs it prints with Supabase, Google, and/or Meta as applicable. Restart the app after setting `APP_URL` or changing credentials.
5. Run `npm start`, then open the forwarded port address. Keep the Codespace running while the app needs to publish scheduled posts. Back up videos stored in the Codespace; deleting the Codespace deletes its local files.

## Quick start

After cloning and installing with one of the options above, you need Node 20 or newer. Copy `.env.example` to `.env` (on Windows PowerShell, use `Copy-Item .env.example .env`) and add your own credentials using the guide below.

1. **Create the credentials below** for the services and platforms you plan to use. The key names in `.env.example` show where each value goes.
2. **Set up Supabase email sign-in:** in Supabase **Authentication > URL Configuration**, set the Site URL to the value of `APP_URL` and allow that URL as a redirect. Keep email confirmation enabled. Configure SMTP in **Authentication > SMTP Settings** for reliable delivery to real inboxes; Supabase's built-in sender is rate-limited.
3. **Check your configuration:** run `npm run check`. It reports missing values and prints the exact OAuth redirect URIs to register. Register the URI for each platform you use before connecting it.
4. **Start:** run `npm start`, then open `http://localhost:3000` on Android/computer, or the forwarded address in Codespaces. Create an account with your email and confirm it from your inbox before signing in.
5. Press **Connect** for each platform, add videos (drop them in `media/videos` or use **Add videos**), pick your niche, then press **Run Autopilot**.

### Create API keys and OAuth credentials

These are separate credentials: API keys let the app call an API, while OAuth client credentials let users authorize their platform accounts. Create your own credentials in your own provider accounts. Names in bold below must match the variables in `.env`.

#### Supabase (required for accounts and saved data)

1. Create a project at [Supabase](https://supabase.com/dashboard). Save its database password somewhere secure; it is not one of this app's `.env` values.
2. In the project, open **SQL Editor**, paste the contents of `supabase/schema.sql`, and press **Run**. Run it again after upgrading an existing installation; it migrates the old single-user data, which the first account to sign in will own.
3. Open **Project Settings > API** (in some dashboard versions this is **Project Settings > API Keys**). Copy the project URL, a publishable/anon key, and a server-side secret key:
   - Project URL -> `SUPABASE_URL`
   - Publishable key (or legacy `anon` key) -> `SUPABASE_ANON_KEY`
   - Secret key (or legacy `service_role` key) -> `SUPABASE_SECRET_KEY`
4. Keep `SUPABASE_SECRET_KEY` private. It bypasses database row-level security and must only be used by the local server. Never paste it into browser code, publish it, or use it as `SUPABASE_ANON_KEY`.

#### Gemini (required for AI research and copy)

1. Open [Google AI Studio API keys](https://aistudio.google.com/apikey) and sign in with your Google account.
2. Create an API key (or select an existing key for a Google Cloud project with Gemini API access) and copy its value to `GEMINI_API_KEY`.
3. Keep the key private. `GEMINI_MODEL` defaults to `gemini-3.5-flash`; change it only if your key or account uses a different available model.

#### YouTube (Google Cloud)

1. Open the [Google Cloud Console](https://console.cloud.google.com/), create or select a project, and enable **YouTube Data API v3** from **APIs & Services > Library**.
2. Under **APIs & Services > Credentials**, choose **Create credentials > API key**. Copy the key to `YOUTUBE_API_KEY`. In the key's settings, restrict API access to **YouTube Data API v3**. Because this app calls the API from your server, only add an application/IP restriction if you know the server's outbound IP address is stable.
3. Configure the OAuth consent screen under **Google Auth Platform** (or **APIs & Services > OAuth consent screen** in the older console). Fill in the app name and required contact details. Under **Audience**, choose **External** if you are signing in with a personal Google account or users outside your Google Workspace organization. Choose **Internal** only when every user belongs to that organization. If the app is in **Testing**, add the Google account you will use as a test user.
4. Under **Clients** (or **APIs & Services > Credentials**), create an **OAuth client ID** with application type **Web application**. Add the exact Google redirect URI printed by `npm run check` under **Authorized redirect URIs**. For the default local setup it is `http://localhost:3000/oauth/google`.
5. Copy the OAuth client's ID to `GOOGLE_CLIENT_ID` and its client secret to `GOOGLE_CLIENT_SECRET`. These are not the YouTube API key. Keep the client secret private. When you first use **Connect YouTube**, sign in to the Google account that owns the channel and grant access.

If Google shows **403: org_internal** (“can only be used within its organization”), the OAuth app is restricted to organization members. In the Google Cloud project that owns the client ID in `.env`, change **Google Auth Platform > Audience > User type** to **External**. If the app is in **Testing**, add your Google account under **Test users** and save. Confirm `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` belong to that same project, then restart the app and connect again. If the organization does not allow an external audience, create the OAuth credentials in a project where you can configure one. This is a Google Cloud setting; changing app code or the YouTube API key will not resolve this error.

#### Facebook and Instagram (Meta)

One Meta app supplies credentials for both Facebook Pages and Instagram professional accounts.

1. Create an app at [Meta for Developers](https://developers.facebook.com/apps/). Choose an app type/use case that supports Facebook Login and the Pages/Instagram permissions required by your accounts. Add **Facebook Login** (or **Facebook Login for Business**, if required for your setup).
2. In the app dashboard, open **App settings > Basic**. Copy **App ID** to `META_APP_ID` and reveal/copy **App Secret** to `META_APP_SECRET`. Treat the App Secret as a password; do not put it in frontend code or publish it.
3. In the Facebook Login product's settings, add the exact Meta redirect URI printed by `npm run check` to **Valid OAuth Redirect URIs**. For the default local setup it is `http://localhost:3000/oauth/meta`.
4. During development, add the people who will connect accounts as app admins, developers, or testers as appropriate. For other users or live publishing, configure the requested permissions and complete Meta's app review and business verification requirements. The Instagram account must be professional and linked to a Facebook Page that you can manage.
5. Set `META_GRAPH_VERSION` to a supported Graph API version only if you need to override the default shown in `.env.example`. When you press **Connect Facebook** or **Connect Instagram**, authorize the Meta account with access to the relevant Page.

#### Put the values in `.env` safely

- Copy `.env.example` to `.env` in the project folder and paste each credential beside its matching variable. Do not add quotes unless the value itself contains spaces; do not share screenshots of the file.
- Only YouTube and Meta credentials are needed for the platforms you use. Supabase and Gemini are needed for the app's account/data storage and AI features.
- Keep `.env` on your computer. It is ignored by Git; never commit it, paste secrets into `README.md`, or send them in chat. If a key or secret is exposed, revoke/rotate it in the provider dashboard immediately, then update `.env` and restart the app.
- After editing `.env`, run `npm run check` again. Restart `npm start` after changing credentials.
## What each platform really allows

These limits come from the platforms' APIs, not from this app.

| | Niche research | Posting | Scheduling | Thumbnail |
|---|---|---|---|---|
| **YouTube** | Yes. Search and upload each have their own daily bucket of 100 calls; all other calls share 10,000 units a day | Yes | Native: YouTube publishes it even if your PC is off | Yes, needs a verified channel |
| **Facebook** | Other Pages need **Page Public Content Access** (business verification plus App Review). Without it, paste competitor Page IDs or reference posts | Yes, Page videos | Native, PC can be off | Yes |
| **Instagram** | Hashtag search needs **Instagram Public Content Access** (App Review). Max **30 different hashtags per 7 days** | Reels | None in the API: **Autopilot publishes at the chosen time itself, so keep it running** | Used as the Reel cover |

Also worth knowing:
- Google may restrict uploads from new, unaudited YouTube API projects to private. If that happens, apply for the YouTube API compliance audit.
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

- The dashboard requires a verified Supabase email account. Sessions use HTTP-only cookies, and each account's settings, social platform tokens, and runs are stored separately. The media folders are local to the computer and shared by accounts on that installation. Existing single-user database rows are assigned to the first account that signs in after applying the schema migration.
- The app is designed for your own PC. It listens on `127.0.0.1`, rejects requests from other sites, and rejects other host names. **Do not expose it to the internet** (do not set `HOST=0.0.0.0`) without reviewing and deploying it as a properly secured service.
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

`npm test` runs 21 tests: the scheduling and text logic, the Gemini request format, and the whole pipeline and web server against a fake database, fake AI and fake platforms (all five stages, approval, retry, restart safety, the Instagram-style scheduler).

The real platform calls follow each API's current documentation but have **not been run against live accounts**, and the Supabase and Gemini calls have not been run against a live project, so expect to adjust a few fields on first contact, especially Instagram. Check the **Activity** log on a run to see exactly where something stopped.
