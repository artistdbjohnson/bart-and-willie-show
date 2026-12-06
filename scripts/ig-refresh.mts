// Turn an Apify Instagram dataset into the site's cached rail.
//
//   npm run ig:refresh -- path/to/dataset.json            (array, {"items":[...]}, or one JSON object per line)
//   cat dataset.json | npm run ig:refresh -- -
//   npm run ig:refresh -- dataset.json --dry-run          (writes ./.ig-out/ only, uploads nothing)
//
// Uploads resized WebP copies (640w and 1080w) and ig/manifest.json to the PUBLIC Blob store
// "bart-and-willie-media". The write token is MEDIA_BLOB_READ_WRITE_TOKEN, or pass
// --token-env-file <file> to read BLOB_READ_WRITE_TOKEN from a .env file (the one for the
// media store, never the leads store). Full steps: scripts/IG-REFRESH.md

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { del, list, put } from "@vercel/blob";
// sharp ships with Next.js (optional dependency), so it is already in node_modules.
import sharp from "sharp";

const MEDIA_BASE =
  process.env.IG_MEDIA_BASE_URL || "https://2jwdkvit1309ihiw.public.blob.vercel-storage.com";
const MANIFEST_URL = process.env.IG_MANIFEST_URL || `${MEDIA_BASE}/ig/manifest.json`;
const USERNAME = "bartandwillieshow";
const MAX_POSTS = 12;
const WIDTHS = [640, 1080] as const;

type Item = {
  shortCode?: string;
  url?: string;
  type?: string;
  caption?: string | null;
  timestamp?: string;
  displayUrl?: string;
  dimensionsWidth?: number;
  dimensionsHeight?: number;
  likesCount?: number;
  ownerUsername?: string;
  ownerFullName?: string;
};

type ManifestPost = {
  id: string;
  shortcode: string;
  caption: string;
  permalink: string;
  kind: "clip" | "post";
  timestamp: string | null;
  width: number | null;
  height: number | null;
  likes?: number;
  images: { w640: string; w1080: string };
};

type Manifest = {
  version: 1;
  username: string;
  fullName: string;
  fetchedAt: string;
  source: string;
  posts: ManifestPost[];
};

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const force = args.includes("--force");
const envFileAt = args.indexOf("--token-env-file");
const envFile = envFileAt >= 0 ? args[envFileAt + 1] : undefined;
const input = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--token-env-file");

function fail(message: string): never {
  console.error(`ig:refresh: ${message}`);
  process.exit(1);
}

function readEnvFile(path: string, key: string) {
  const text = readFileSync(resolve(path), "utf8");
  for (const line of text.split("\n")) {
    if (line.startsWith("#") || !line.includes("=")) continue;
    const eq = line.indexOf("=");
    if (line.slice(0, eq).trim() !== key) continue;
    return line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
  }
  return undefined;
}

function parseItems(text: string): Item[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  try {
    const data = JSON.parse(trimmed);
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.items)) return data.items;
    return [data];
  } catch {
    return trimmed.split("\n").map((line) => JSON.parse(line));
  }
}

function instagramCdn(url: URL) {
  return (
    url.protocol === "https:" &&
    (url.hostname.endsWith(".cdninstagram.com") || url.hostname.endsWith(".fbcdn.net"))
  );
}

async function download(value: string) {
  const url = new URL(value);
  if (!instagramCdn(url)) throw new Error(`blocked host ${url.hostname}`);
  const response = await fetch(url, { signal: AbortSignal.timeout(30000), redirect: "follow" });
  if (!response.ok) throw new Error(`image ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 25_000_000) throw new Error("image too large");
  return bytes;
}

async function currentManifest(): Promise<Manifest | null> {
  try {
    const response = await fetch(MANIFEST_URL, { cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (!response.ok) return null;
    const data = (await response.json()) as Manifest;
    return data.version === 1 && Array.isArray(data.posts) ? data : null;
  } catch {
    return null;
  }
}

async function main() {
  if (!input) fail("usage: npm run ig:refresh -- <dataset.json | -> [--dry-run] [--force] [--token-env-file file]");
  const raw = input === "-" ? readFileSync(0, "utf8") : readFileSync(resolve(input), "utf8");
  const items = parseItems(raw)
    .filter((item) => item?.shortCode && item.displayUrl)
    .sort((a, b) => (b.timestamp ?? "").localeCompare(a.timestamp ?? ""))
    .slice(0, MAX_POSTS);
  if (items.length === 0) fail("no usable posts in the dataset, leaving the site's cache untouched");

  let token = process.env.MEDIA_BLOB_READ_WRITE_TOKEN;
  if (!token && envFile) token = readEnvFile(envFile, "BLOB_READ_WRITE_TOKEN");
  if (!dry && !token) fail("set MEDIA_BLOB_READ_WRITE_TOKEN or pass --token-env-file (media store only)");

  const previous = dry || force ? null : await currentManifest();
  const known = new Map((previous?.posts ?? []).map((post) => [post.shortcode, post]));
  const outDir = resolve(process.cwd(), ".ig-out");
  if (dry) mkdirSync(outDir, { recursive: true });

  const posts: ManifestPost[] = [];
  let reused = 0;
  let failed = 0;
  for (const item of items) {
    const shortcode = item.shortCode as string;
    const clip = item.type === "Video";
    const base = {
      id: shortcode,
      shortcode,
      caption: (item.caption ?? "").trim(),
      permalink: clip
        ? `https://www.instagram.com/reel/${shortcode}/`
        : `https://www.instagram.com/p/${shortcode}/`,
      kind: (clip ? "clip" : "post") as "clip" | "post",
      timestamp: item.timestamp ?? null,
      ...(typeof item.likesCount === "number" && item.likesCount >= 0 ? { likes: item.likesCount } : {}),
    };
    const old = known.get(shortcode);
    if (old) {
      posts.push({ ...old, ...base, width: old.width, height: old.height, images: old.images });
      reused += 1;
      continue;
    }
    try {
      const source = await download(item.displayUrl as string);
      const urls: Record<string, string> = {};
      let width: number | null = null;
      let height: number | null = null;
      for (const w of WIDTHS) {
        const { data, info } = await sharp(source)
          .rotate()
          .resize({ width: w, withoutEnlargement: true })
          .webp({ quality: 80, effort: 5 })
          .toBuffer({ resolveWithObject: true });
        if (w === 1080) {
          width = info.width;
          height = info.height;
        }
        const pathname = `ig/${shortcode}-${w}.webp`;
        if (dry) {
          writeFileSync(resolve(outDir, `${shortcode}-${w}.webp`), data);
          urls[`w${w}`] = `${MEDIA_BASE}/${pathname}`;
        } else {
          const result = await put(pathname, data, {
            access: "public",
            token,
            addRandomSuffix: false,
            allowOverwrite: true,
            contentType: "image/webp",
            cacheControlMaxAge: 31_536_000,
          });
          urls[`w${w}`] = result.url;
        }
      }
      posts.push({ ...base, width, height, images: urls as ManifestPost["images"] });
    } catch (error) {
      failed += 1;
      console.warn(`skip ${shortcode}: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (posts.length === 0) fail("every image failed, leaving the site's cache untouched");

  const manifest: Manifest = {
    version: 1,
    username: items[0].ownerUsername || USERNAME,
    fullName: items[0].ownerFullName || "The Bart and Willie Show",
    fetchedAt: new Date().toISOString(),
    source: "apify/instagram-post-scraper",
    posts,
  };
  const body = `${JSON.stringify(manifest, null, 1)}\n`;

  if (dry) {
    writeFileSync(resolve(outDir, "manifest.json"), body);
    console.log(`dry run: ${posts.length} posts (${reused} reused, ${failed} failed) written to ${outDir}`);
    return;
  }

  await put("ig/manifest.json", body, {
    access: "public",
    token,
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
    cacheControlMaxAge: 60,
  });

  // Drop image copies for posts that have rolled out of the window.
  const keep = new Set(posts.map((post) => post.shortcode));
  const stale: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: "ig/", cursor, token });
    for (const blob of page.blobs) {
      const match = blob.pathname.match(/^ig\/(.+)-(?:640|1080)\.webp$/);
      if (match && !keep.has(match[1])) stale.push(blob.url);
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  if (stale.length) await del(stale, { token });

  console.log(
    `ig:refresh ok: ${posts.length} posts (${reused} reused, ${posts.length - reused} new, ${failed} failed), ${stale.length} old images removed`,
  );
  console.log(`manifest: ${MANIFEST_URL}`);
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
