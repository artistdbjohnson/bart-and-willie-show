# Instagram handover: switching the rail to the official live feed

The site already has the official connection built. It stays off until Bart's team pastes one token into
Vercel. No code change, no redeploy of code. Until then the rail shows the cached posts
(see `scripts/IG-REFRESH.md`).

It uses **Instagram API with Instagram Login**, which works for Business and Creator accounts and
does **not** need a linked Facebook Page.
Meta now recommends "Instagram API with Unified Login" for brand-new integrations, but still supports
Instagram Login. The site only needs an Instagram User access token, so a Unified Login setup later would not
change the site's code.

## What Bart's team does

### 1. Switch the account to Professional
The show's account must be a **Business** or **Creator** account (free, and reversible). A private
account becomes public when switched.
In the Instagram app: Profile, More, Settings and activity, *Account type and tools*, *Switch to
professional account*, pick a category, choose Business or Creator.
Source: https://help.instagram.com/502981923235522

### 2. Create the Meta app (about 10 minutes)
1. Go to https://developers.facebook.com/apps and **Create App**. Use case **Other**, app type **Business**.
2. On the app dashboard find the **Instagram** product and click **Set up**. *API setup with Instagram
   login* is added automatically.
Source: https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app

Meta asks you to connect a business to the app. It only has to be verified before the app is published for other people's accounts, which this setup does not need.

### 3. Add the Instagram account and generate the token
1. In the app dashboard: **Instagram > API setup with Instagram business login**.
2. **Add account** and log in to the show's Instagram account. The account must be public. You can also
   add or remove accounts under **App roles > Roles**. If the person doing this setup is not the account's
   owner, the owner has to approve the connection from their own Instagram login.
3. Click **Generate token** next to the account, log in to Instagram, and **copy the token**. Tokens from the dashboard
   are long-lived and valid for **60 days**.
4. Permission (scope) needed: **`instagram_business_basic`**. If the token is rejected with a permissions error, re-generate it and make sure the account was added through the *Instagram login* setup, not the Facebook one.

Because the app only reads the team's own account, **Standard Access is enough**: no App Review and no Business
Verification. Those are only needed to serve other people's accounts.
Sources:
https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started
https://developers.facebook.com/documentation/instagram-platform/overview (access levels)

### 4. Paste the token into Vercel
Vercel project **bart-and-willie-show** > Settings > Environment Variables > add
`IG_ACCESS_TOKEN` for **Production** (mark it *Sensitive*), then **Redeploy** once so the variable loads.
Or with the CLI: `vercel env add IG_ACCESS_TOKEN production`, paste, then `vercel --prod`.

### 5. Verify
1. Within an hour (or right after the redeploy) the rail shows the live posts.
2. Check the source and the token's health. Use the project's `CRON_SECRET`:
   ```bash
   curl -sS -H "Authorization: Bearer $CRON_SECRET" https://bart-and-willie-show.vercel.app/api/ig-status
   ```
   Good looks like `"rail":{"source":"live",...}` and `"live":{"configured":true,"api":{"ok":true,"username":"bartandwillieshow"}`.
3. Run the refresh once by hand so the token's expiry is recorded:
   ```bash
   curl -sS -H "Authorization: Bearer $CRON_SECRET" https://bart-and-willie-show.vercel.app/api/cron/daily
   ```
   The `instagramToken` field should say `refreshed` with an `expiresAt` about 60 days out.
   If it says `failed` with a message about the token being too new, that is normal for the first 24 hours.
   The daily job retries.

## What the code does (so nobody has to guess)

- **Call:** `GET https://graph.instagram.com/v27.0/me/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{id,media_type,media_url,thumbnail_url}&limit=12`
  with the token. `me` is the account the token belongs to. Cached for one hour.
  Reference: https://developers.facebook.com/docs/instagram-api/reference/ig-media
  The API version is set in code to the one shown in Meta's current docs. `IG_GRAPH_VERSION` overrides it.
- **Videos and carousels:** a video's `media_url` plays on the site (muted in the rail, with sound and controls
  in the lightbox). Every slide of a carousel (`CAROUSEL_ALBUM` `children`, images and videos mixed) is shown, with
  arrows, dots and swipe. These links expire, so on this path they are loaded through the site's own `/api/ig-image` and
  `/api/ig-media` routes. The API's `media_url` can be missing on reels with licensed music. The code then shows the
  `thumbnail_url` and links to the post. Unlike the cached copy, the live path does not know each picture's size until it loads.
- **Priority:** live API (if `IG_ACCESS_TOKEN` is set and works) > cached Apify manifest > old fallback.
  A bad or expired token falls through silently to the cached posts. Nothing breaks.
- **Keeping the token alive:** the daily cron calls
  `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=<token>`
  when fewer than 20 days remain (and on the first run). Meta allows this only if the token is at least
  24 hours old, not expired, and has `instagram_business_basic`. Each refresh gives 60 more days.
  Source: https://developers.facebook.com/docs/instagram-basic-display-api/reference/refresh_access_token
  and https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login
- **Where the refreshed token is stored:** the **private** Blob store `bart-and-willie-leads`, at
  `system/instagram-token.json`, using the project's existing `BLOB_READ_WRITE_TOKEN`. Why not the
  alternatives: changing a Vercel env var from running code needs a Vercel API token that can edit the whole
  project, and the public media store is readable by anyone. The private store has neither problem and adds no new secret.
  The file is tied to a fingerprint of the `IG_ACCESS_TOKEN` value, so pasting a brand-new token in Vercel starts a new
  chain automatically. The env var only needs updating if the token ever fully expires.
- **If it does expire** (nobody visited for 60 days, the password changed, or access was revoked): the rail
  quietly goes back to the cached posts. Generate a new token (step 3) and paste it again (step 4).
- `IG_ACCESS_TOKEN` is never sent to the browser and never logged. `/api/ig-status` needs the `CRON_SECRET` and never prints it.

## Turning it off
Delete `IG_ACCESS_TOKEN` in Vercel and redeploy. The rail goes back to the cached posts.
