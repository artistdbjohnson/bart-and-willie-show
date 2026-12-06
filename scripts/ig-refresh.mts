// Turn an Apify Instagram dataset into the site's cached rail.
//
//   npm run ig:refresh -- path/to/dataset.json            (array, {"items":[...]}, or one JSON object per line)
//   cat dataset.json | npm run ig:refresh -- -
//   npm run ig:refresh -- dataset.json --dry-run          (writes ./.ig-out/ only, uploads nothing)
//
// Needs the detailed Apify data (carousel children and video links). For every post it uploads
// WebP images (640w and 1080w), and for every video a web MP4 (H.264, max 720p short side,
// faststart) re-hosted in the PUBLIC Blob store "bart-and-willie-media", then writes
// ig/manifest.json (media[] per post, schema 2). Needs ffmpeg and ffprobe on the PATH.
// The write token is MEDIA_BLOB_READ_WRITE_TOKEN, or pass --token-env-file <file> to read
// BLOB_READ_WRITE_TOKEN from a .env file (the one for the media store, never the leads store).
// Full steps: scripts/IG-REFRESH.md

import { execFile } from "node:child_process";
import { createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { del, list, put } from "@vercel/blob";
// sharp ships with Next.js (optional dependency), so it is already in node_modules.
import sharp from "sharp";

const run = promisify(execFile);

const MEDIA_BASE =
  process.env.IG_MEDIA_BASE_URL || "https://2jwdkvit1309ihiw.public.blob.vercel-storage.com";
const MANIFEST_URL = process.env.IG_MANIFEST_URL || `${MEDIA_BASE}/ig/manifest.json`;
const USERNAME = "bartandwillieshow";
const MAX_POSTS = 12;
const MAX_VIDEO_BYTES = 250_000_000;
const YEAR = 31_536_000;

type Child = {
  type?: string;
  displayUrl?: string;
  videoUrl?: string;
  audioUrl?: string;
  dimensionsWidth?: number;
  dimensionsHeight?: number;
};

type Item = Child & {
  shortCode?: string;
  url?: string;
  caption?: string | null;
  timestamp?: string;
  likesCount?: number;
  ownerUsername?: string;
  ownerFullName?: string;
  images?: string[];
  childPosts?: Child[];
};

type ManifestMedia = {
  type: "image" | "video";
  src: string;
  src640?: string | null;
  poster?: string | null;
  poster640?: string | null;
  width: number | null;
  height: number | null;
  duration?: number | null;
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
  media: ManifestMedia[];
};

type Manifest = {
  /** Stays 1 so the site code that is already deployed keeps reading it. `schema` 2 adds media[]. */
  version: 1;
  schema?: 2;
  username: string;
  fullName: string;
  fetchedAt: string;
  source: string;
  posts: ManifestPost[];
};

type Slide = { video: boolean; image: string; videoUrl?: string; audioUrl?: string };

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

async function get(value: string) {
  const url = new URL(value);
  if (!instagramCdn(url)) throw new Error(`blocked host ${url.hostname}`);
  let last = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120000), redirect: "follow" });
      if (response.ok && response.body) return response;
      last = `status ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((done) => setTimeout(done, 1500 * (attempt + 1)));
  }
  throw new Error(`download failed (${last})`);
}

async function downloadImage(value: string) {
  const response = await get(value);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 25_000_000) throw new Error("image too large");
  return bytes;
}

/** Stream to disk so a long video never sits in memory. */
async function downloadFile(value: string, path: string) {
  const response = await get(value);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > MAX_VIDEO_BYTES) throw new Error("video too large");
  await pipeline(Readable.fromWeb(response.body as never), createWriteStream(path));
}

async function probe(path: string) {
  const { stdout } = await run("ffprobe", [
    "-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration",
    "-of", "json", path,
  ]);
  const data = JSON.parse(stdout) as {
    streams?: { codec_type: string; width?: number; height?: number }[];
    format?: { duration?: string };
  };
  const video = data.streams?.find((stream) => stream.codec_type === "video");
  return {
    width: video?.width ?? null,
    height: video?.height ?? null,
    hasAudio: Boolean(data.streams?.some((stream) => stream.codec_type === "audio")),
    duration: data.format?.duration ? Math.round(Number(data.format.duration) * 10) / 10 : null,
  };
}

/** Web H.264 MP4: short side at most 720, about 1.5 Mbps cap, moov atom first so it starts fast. */
async function transcode(input: string, audio: string | null, output: string) {
  const scale =
    "scale=w='if(gt(iw,ih),-2,min(720,iw))':h='if(gt(iw,ih),min(720,ih),-2)',format=yuv420p";
  const ffArgs = ["-y", "-v", "error", "-i", input];
  if (audio) ffArgs.push("-i", audio);
  ffArgs.push(
    "-map", "0:v:0", "-map", audio ? "1:a:0" : "0:a:0?",
    "-vf", scale,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "26",
    "-maxrate", "1500k", "-bufsize", "3000k", "-profile:v", "high", "-level", "4.0",
    "-c:a", "aac", "-b:a", "96k", "-ac", "2", "-shortest",
    "-movflags", "+faststart", output,
  );
  await run("ffmpeg", ffArgs, { maxBuffer: 10_000_000 });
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

function slidesOf(item: Item): Slide[] {
  const children = (item.childPosts ?? []).filter((child) => child.displayUrl);
  if (children.length > 0) {
    return children.map((child) => ({
      video: child.type === "Video" || Boolean(child.videoUrl),
      image: child.displayUrl as string,
      videoUrl: child.videoUrl,
      audioUrl: child.audioUrl,
    }));
  }
  if (item.videoUrl || item.type === "Video") {
    return [{ video: true, image: item.displayUrl as string, videoUrl: item.videoUrl, audioUrl: item.audioUrl }];
  }
  if (item.type === "Sidecar" && (item.images?.length ?? 0) > 1) {
    return (item.images as string[]).map((image) => ({ video: false, image }));
  }
  return [{ video: false, image: item.displayUrl as string }];
}

const token = (() => {
  let value = process.env.MEDIA_BLOB_READ_WRITE_TOKEN;
  if (!value && envFile) value = readEnvFile(envFile, "BLOB_READ_WRITE_TOKEN");
  return value;
})();
const outDir = resolve(process.cwd(), ".ig-out");
let uploadedBytes = 0;

async function store(pathname: string, data: Buffer, contentType: string) {
  uploadedBytes += data.length;
  if (dry) {
    const file = resolve(outDir, pathname.replace(/\//g, "__"));
    writeFileSync(file, data);
    return `${MEDIA_BASE}/${pathname}`;
  }
  const result = await put(pathname, data, {
    access: "public",
    token,
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType,
    cacheControlMaxAge: YEAR,
    multipart: data.length > 8_000_000,
  });
  return result.url;
}

/** Image copies for one slide. Slide 0 uses the cover names the rail has always used. */
async function storeImage(source: Buffer, shortcode: string, index: number) {
  const base = index === 0 ? `ig/${shortcode}` : `ig/${shortcode}/${index}`;
  const urls: Record<number, string> = {};
  let width: number | null = null;
  let height: number | null = null;
  for (const w of [640, 1080] as const) {
    const { data, info } = await sharp(source)
      .rotate()
      .resize({ width: w, withoutEnlargement: true })
      .webp({ quality: 80, effort: 5 })
      .toBuffer({ resolveWithObject: true });
    if (w === 1080) {
      width = info.width;
      height = info.height;
    }
    urls[w] = await store(`${base}-${w}.webp`, data, "image/webp");
  }
  return { w640: urls[640], w1080: urls[1080], width, height };
}

async function processPost(item: Item, shortcode: string, scratch: string) {
  const media: ManifestMedia[] = [];
  let cover: { w640: string; w1080: string } | null = null;
  const slides = slidesOf(item);
  for (let index = 0; index < slides.length; index += 1) {
    const slide = slides[index];
    const image = await storeImage(await downloadImage(slide.image), shortcode, index);
    if (index === 0) cover = { w640: image.w640, w1080: image.w1080 };
    if (!slide.video) {
      media.push({
        type: "image",
        src: image.w1080,
        src640: image.w640,
        width: image.width,
        height: image.height,
      });
      continue;
    }
    if (!slide.videoUrl) {
      // No playable file in the dataset: the still frame stands in for it.
      media.push({ type: "image", src: image.w1080, src640: image.w640, width: image.width, height: image.height });
      continue;
    }
    const raw = join(scratch, `${shortcode}-${index}-in.mp4`);
    const audio = join(scratch, `${shortcode}-${index}-in.m4a`);
    const out = join(scratch, `${shortcode}-${index}.mp4`);
    try {
      await downloadFile(slide.videoUrl, raw);
      let audioPath: string | null = null;
      if (!(await probe(raw)).hasAudio && slide.audioUrl) {
        await downloadFile(slide.audioUrl, audio);
        audioPath = audio;
      }
      await transcode(raw, audioPath, out);
      const info = await probe(out);
      const url = await store(`ig/${shortcode}/${index}.mp4`, readFileSync(out), "video/mp4");
      media.push({
        type: "video",
        src: url,
        poster: image.w1080,
        poster640: image.w640,
        width: info.width,
        height: info.height,
        duration: info.duration,
      });
    } finally {
      for (const file of [raw, audio, out]) rmSync(file, { force: true });
    }
  }
  return { media, cover: cover as { w640: string; w1080: string } };
}

function pathnameOf(url: string) {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    return "";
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
  if (!dry && !token) fail("set MEDIA_BLOB_READ_WRITE_TOKEN or pass --token-env-file (media store only)");
  await run("ffmpeg", ["-version"]).catch(() => fail("ffmpeg is not installed"));
  await run("ffprobe", ["-version"]).catch(() => fail("ffprobe is not installed"));

  const previous = dry || force ? null : await currentManifest();
  const known = new Map((previous?.posts ?? []).map((post) => [post.shortcode, post]));
  if (dry) mkdirSync(outDir, { recursive: true });
  const scratch = mkdtempSync(join(tmpdir(), "ig-refresh-"));

  const posts: ManifestPost[] = [];
  let reused = 0;
  let failed = 0;
  try {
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
      if (old?.media && old.media.length === slidesOf(item).length) {
        posts.push({ ...old, ...base });
        reused += 1;
        continue;
      }
      try {
        const { media, cover } = await processPost(item, shortcode, scratch);
        posts.push({ ...base, width: media[0].width, height: media[0].height, images: cover, media });
        console.log(`  ${shortcode}: ${media.map((m) => m.type).join(", ")}`);
      } catch (error) {
        failed += 1;
        console.warn(`skip ${shortcode}: ${error instanceof Error ? error.message : error}`);
        if (old?.media) posts.push({ ...old, ...base });
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (posts.length === 0) fail("every post failed, leaving the site's cache untouched");

  const manifest: Manifest = {
    version: 1,
    schema: 2,
    username: items[0].ownerUsername || USERNAME,
    fullName: items[0].ownerFullName || "The Bart and Willie Show",
    fetchedAt: new Date().toISOString(),
    source: "apify/instagram-post-scraper",
    posts,
  };
  const body = `${JSON.stringify(manifest, null, 1)}\n`;

  if (dry) {
    writeFileSync(resolve(outDir, "manifest.json"), body);
    console.log(
      `dry run: ${posts.length} posts (${reused} reused, ${failed} failed), ${(uploadedBytes / 1e6).toFixed(1)} MB in ${outDir}`,
    );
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

  // Drop images and videos for posts that have rolled out of the window.
  const keep = new Set<string>(["ig/manifest.json"]);
  for (const post of posts) {
    keep.add(pathnameOf(post.images.w640));
    keep.add(pathnameOf(post.images.w1080));
    for (const item of post.media) {
      for (const url of [item.src, item.src640, item.poster, item.poster640]) if (url) keep.add(pathnameOf(url));
    }
  }
  const stale: string[] = [];
  let staleBytes = 0;
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: "ig/", cursor, token });
    for (const blob of page.blobs) {
      if (!keep.has(blob.pathname)) {
        stale.push(blob.url);
        staleBytes += blob.size;
      }
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  if (stale.length) await del(stale, { token });

  console.log(
    `ig:refresh ok: ${posts.length} posts (${reused} reused, ${posts.length - reused - failed} new, ${failed} failed), ` +
      `${(uploadedBytes / 1e6).toFixed(1)} MB uploaded, ${stale.length} old files removed (${(staleBytes / 1e6).toFixed(1)} MB)`,
  );
  console.log(`manifest: ${MANIFEST_URL}`);
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
