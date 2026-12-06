# The Bart & Willie Show

Site for the show. English is the default. Portuguese is under `/pt`.

```bash
npm install
npm run dev
npm run build
```

Design notes are in `docs/design-meeting.md`. Motion notes are in `docs/motion-meeting.md`.

built by dglxss

## Roster and merch orders

Signups and shop order requests are saved in the private Vercel Blob store `bart-and-willie-leads` on this project's Vercel team. Only name, email, and (for merch) piece, size, and note are stored, plus an id and time.

To read them, use the project env var `LEADS_ADMIN_SECRET`:

```bash
curl -sS -H "Authorization: Bearer $LEADS_ADMIN_SECRET" \
  https://bart-and-willie-show.vercel.app/api/admin/leads
```

CSV: add `?format=csv`. From this repo:

```bash
vercel env pull .env.local --environment production --yes
npm run leads -- list
npm run leads -- list --csv
npm run leads -- delete roster <id-or-email>
npm run leads -- delete order <id-or-email>
```

## Instagram rail

Source order: official Instagram API (when `IG_ACCESS_TOKEN` is set) > cached posts in the public Blob store
`bart-and-willie-media` (refreshed with `npm run ig:refresh`) > old public-profile read.
Daily refresh steps: `scripts/IG-REFRESH.md`. Switching to the official feed at handover: `docs/INSTAGRAM-HANDOVER.md`.
