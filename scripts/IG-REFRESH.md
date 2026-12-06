# Instagram rail refresh (Apify cache)

The Instagram rail reads a cached copy of the show's 12 latest posts. Instagram blocks sites from
reading a public profile on their own, so a small daily job scrapes the posts, saves resized
copies of the images, and updates a manifest. The site shows them from there.

**Handle:** `bartandwillieshow` (https://www.instagram.com/bartandwillieshow/)

## What reads what

| Priority | Source | When it is used |
| --- | --- | --- |
| 1 | Official Instagram API | `IG_ACCESS_TOKEN` is set on Vercel and works (see `docs/INSTAGRAM-HANDOVER.md`) |
| 2 | Manifest in the public store | Manifest exists and is less than 7 days old |
| 3 | Old public-profile read | Manifest missing or older than 7 days (it usually fails on Vercel) |
| 4 | Stale manifest | Everything above failed. Better than an empty rail |
| 5 | "The posts are on the profile" | Nothing at all |

The permalink on every post goes to `instagram.com`.

## Where the files live

- Public Vercel Blob store **`bart-and-willie-media`** (id `store_2JwdKVit1309ihIw`).
  Public on purpose: the browser loads the images straight from it. It holds only post images and
  `ig/manifest.json`. Nothing about fans is ever put here.
- The private store `bart-and-willie-leads` holds fan sign-ups and merch requests. Do not mix.
- Files: `ig/<shortcode>-640.webp`, `ig/<shortcode>-1080.webp`, `ig/manifest.json`.
- The store is connected to a tiny helper Vercel project, `bart-and-willie-media`, only so its
  read-write token exists. The site itself reads the public URLs and needs no token for them.
  Base URL: `https://2jwdkvit1309ihiw.public.blob.vercel-storage.com` (override with `IG_MEDIA_BASE_URL`).

## The daily steps

1. **Run the Apify actor** `apify/instagram-post-scraper` (id `nH2AHrwxeTRJoN5hX`) with this input:

   ```json
   {
     "username": ["bartandwillieshow"],
     "resultsLimit": 12,
     "skipPinnedPosts": false,
     "dataDetailLevel": "detailedData"
   }
   ```

   `detailedData` is required: it is the level that returns every slide of a carousel (`childPosts`)
   and the video links. `basicData` only returns the cover of a carousel.
   Cost: pay per result, $0.0017 for the post plus $0.001 for its details on the free tier,
   12 posts is about **$0.03 a run** (about $1 a month). Cap it with `maxTotalChargeUsd: 0.10`.

2. **Export the dataset** to a JSON file (Apify MCP `get-dataset-items`, the console's JSON export, or
   `https://api.apify.com/v2/datasets/<id>/items?format=json` with your own token).

3. **Run the refresh** from the repo root:

   ```bash
   npm run ig:refresh -- path/to/dataset.json --token-env-file /path/to/media-store/.env.local
   # or pipe it in
   cat dataset.json | npm run ig:refresh -- - --token-env-file /path/to/media-store/.env.local
   ```

   The write token comes from `MEDIA_BLOB_READ_WRITE_TOKEN`, or from `BLOB_READ_WRITE_TOKEN` inside the
   file given to `--token-env-file`. Use the **media** store's token only. The script never reads the
   project's own `.env.local`.

   Needs `ffmpeg` and `ffprobe` on the machine running it.

   What it does: keeps the 12 newest posts. For every post it downloads each image and every video
   (Instagram CDN hosts only), makes 640w and 1080w WebP copies of the images (and of each video's
   poster frame), transcodes each video to a web MP4 (H.264 plus AAC, short side at most 720 px,
   about 1.5 Mbps cap, faststart so it starts playing at once), uploads everything, writes the
   manifest, then deletes images and videos for posts that rolled out. Videos are streamed through a
   temp folder and deleted right after each upload. Posts already in the manifest are reused, so a
   normal day only downloads and encodes new posts (a first run takes about 2 minutes, a normal day seconds).
   It stops without changing anything if the dataset has no usable posts. A post that fails keeps its
   previous version.

   Files: `ig/<shortcode>-640.webp` and `-1080.webp` (cover), `ig/<shortcode>/<n>.mp4` (video slide n),
   `ig/<shortcode>/<n>-640.webp` and `-1080.webp` (slide n, n above 0). `ig/manifest.json` has
   `version: 1`, `schema: 2` and `media[]` per post (`type`, `src`, `poster`, `width`, `height`).
   The old fields stay, so older code and the official-API path keep working.

   Flags: `--dry-run` (writes `./.ig-out/` and uploads nothing), `--force` (redo every image).

4. **Check it:** open the site's Instagram rail, or call the status route:

   ```bash
   curl -sS -H "Authorization: Bearer $CRON_SECRET" https://bart-and-willie-show.vercel.app/api/ig-status
   ```

   The site picks up a new manifest within an hour. The daily cron (`/api/cron/daily`) also refreshes the cache.

## A cleaner option once there is a Vercel-side secret

Vercel Cron could call the Apify API directly: an `APIFY_TOKEN` env var on the project plus a route that
runs the actor, does steps 2 and 3 in-process, and needs the media store's token as
`MEDIA_BLOB_READ_WRITE_TOKEN`. That removes any dependency on a person's computer. It was not built because
it needs two new secrets on the project. The official Instagram API (handover doc) makes this whole job unnecessary
once Bart's team connects their account, so the Apify route is meant as the bridge until then.
