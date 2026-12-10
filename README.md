# Nolly MW

Curated Nollywood movie directory. Plays official YouTube embeds only; nothing is hosted or downloaded.

## Run locally
Do not open `index.html` via `file://` (the app fetches `movies.json`). Use a server:

    python3 -m http.server 8000   # then open http://localhost:8000

## YouTube API setup
1. Create a project at console.cloud.google.com.
2. Enable **YouTube Data API v3**.
3. Credentials → Create API key.
4. Restrict the key to YouTube Data API v3 only.
5. Run the fetcher: `YOUTUBE_API_KEY=your_key node scripts/fetch-movies.js` (Node 18+).

## Configure channels (scripts/fetch-movies.js)
- Add `{ name, channelId: 'UC...' }` or `{ name, handle: 'Handle' }` to `CHANNELS`.
- The handles shipped are **unverified**. Resolve one with
  `https://www.googleapis.com/youtube/v3/channels?part=snippet&forHandle=HANDLE&key=KEY`
  and verify with `...channels?part=snippet&id=CHANNEL_ID&key=KEY`. Confirm on youtube.com that it is the official channel, then paste the ID.
- `EXCLUDED_IDS`, `EXCLUDED_KEYWORDS`, `GENRE_KEYWORDS`, `MIN_DURATION_SECONDS` are constants at the top of the file.
- Set `"featured": true` on an entry in `movies.json` to pick the hero movie (kept across updates).

## GitHub Actions
1. Push to GitHub. 2. Settings → Secrets and variables → Actions → New repository secret named `YOUTUBE_API_KEY`.
3. Actions tab → enable workflows → "Update movie catalogue" → Run workflow. Runs daily at 03:00 UTC; check logs in the same tab.

## Deploy (static, no env vars)
- **GitHub Pages:** Settings → Pages → deploy from `main` / root.
- **Netlify:** drag the folder in, or connect the repo (no build command, publish dir `.`).
- **Vercel:** import the repo, framework "Other", no build.
Then set the canonical URL in `index.html` and the takedown email (`nyasatech1@gmail.com`).

## Status
Not yet executed or tested end to end. `movies.json` starts empty because video IDs must come from the verified fetcher.
