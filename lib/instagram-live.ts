import { createHash } from "node:crypto";
import { get, put } from "@vercel/blob";
import { instagramCdn } from "@/lib/instagram-cdn";
import type { InstagramFeed, InstagramMedia, InstagramPost } from "@/lib/instagram-shared";

/**
 * Official path: Instagram API with Instagram Login (graph.instagram.com).
 * Switched on by setting IG_ACCESS_TOKEN on the Vercel project. No code change.
 * Docs: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started
 *
 * The 60-day token is refreshed by the daily cron (see refreshIfDue). The refreshed token
 * is kept in the PRIVATE leads Blob store (already wired to this project through
 * BLOB_READ_WRITE_TOKEN), not in the public media store and not in a Vercel env var:
 * writing a Vercel env var at runtime needs a Vercel API token with project-wide write access,
 * and the public store is world-readable.
 */
const GRAPH = process.env.IG_GRAPH_BASE || "https://graph.instagram.com"; // override only for tests
const VERSION = process.env.IG_GRAPH_VERSION || "v27.0";
const TOKEN_PATH = "system/instagram-token.json";
const FIELDS =
  "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{id,media_type,media_url,thumbnail_url}";
const LIMIT = 12;
const REFRESH_WHEN_LEFT_MS = 20 * 24 * 60 * 60 * 1000;
const RETRY_AFTER_MS = 6 * 60 * 60 * 1000;

type TokenRecord = {
  token: string;
  /** Hash of the IG_ACCESS_TOKEN env value this chain started from. A new env value starts a new chain. */
  seed: string;
  refreshedAt: string | null;
  expiresAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
};

type GraphMedia = {
  id: string;
  caption?: string;
  media_type?: "IMAGE" | "VIDEO" | "CAROUSEL_ALBUM" | string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  children?: { data?: GraphMedia[] };
};

function seedOf(token: string) {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

export function liveConfigured() {
  return Boolean(process.env.IG_ACCESS_TOKEN?.trim());
}

async function readRecord(): Promise<TokenRecord | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  try {
    const result = await get(TOKEN_PATH, { access: "private", useCache: false });
    if (!result || result.statusCode !== 200) return null;
    return JSON.parse(await new Response(result.stream).text()) as TokenRecord;
  } catch {
    return null;
  }
}

async function writeRecord(record: TokenRecord) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return false;
  try {
    await put(TOKEN_PATH, `${JSON.stringify(record)}\n`, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      cacheControlMaxAge: 0,
    });
    return true;
  } catch {
    return false;
  }
}

/** The token to call the API with: the refreshed one for this env seed, else the env value. */
async function activeToken() {
  const env = process.env.IG_ACCESS_TOKEN?.trim();
  if (!env) return null;
  const seed = seedOf(env);
  const record = await readRecord();
  const mine = record && record.seed === seed && record.token ? record : null;
  return { token: mine?.token ?? env, seed, record: mine };
}

async function graph(path: string, params: Record<string, string>, init?: RequestInit) {
  const url = new URL(`${GRAPH}/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return fetch(url, { signal: AbortSignal.timeout(10000), ...init });
}

async function graphError(response: Response) {
  try {
    const body = (await response.json()) as { error?: { message?: string; code?: number } };
    return `${response.status} ${body.error?.code ?? ""} ${body.error?.message ?? ""}`.trim();
  } catch {
    return String(response.status);
  }
}

function cdnUrl(value: string | undefined) {
  if (!value) return null;
  try {
    return instagramCdn(new URL(value)) ? value : null;
  } catch {
    return null;
  }
}

const viaImage = (url: string) => `/api/ig-image?src=${encodeURIComponent(url)}`;
const viaVideo = (url: string) => `/api/ig-media?src=${encodeURIComponent(url)}`;

/** One image or video from the API. Expiring CDN links go through our proxies. */
function toMedia(item: GraphMedia): InstagramMedia | null {
  if (item.media_type === "VIDEO") {
    const video = cdnUrl(item.media_url);
    const poster = cdnUrl(item.thumbnail_url);
    // media_url can be missing on reels with licensed audio. Then only the poster can be shown.
    if (!video && poster) return { type: "image", src: viaImage(poster) };
    if (!video || !poster) return null;
    return { type: "video", src: viaVideo(video), poster: viaImage(poster) };
  }
  const image = cdnUrl(item.media_url) ?? cdnUrl(item.thumbnail_url);
  return image ? { type: "image", src: viaImage(image) } : null;
}

function toPost(item: GraphMedia): InstagramPost | null {
  if (!item.permalink?.startsWith("https://www.instagram.com/")) return null;
  const clip = item.media_type === "VIDEO";
  const image = clip ? item.thumbnail_url || "" : item.media_url || item.thumbnail_url || "";
  if (!image) return null;
  const shortcode = item.permalink.match(/\/(?:p|reel|reels|tv)\/([^/?#]+)/)?.[1] ?? item.id;
  const slides = item.media_type === "CAROUSEL_ALBUM" ? (item.children?.data ?? []) : [item];
  const media = slides.map(toMedia).filter((entry): entry is InstagramMedia => entry !== null);
  return {
    id: shortcode,
    shortcode,
    caption: item.caption?.trim() ?? "",
    imageUrl: image,
    width: null,
    height: null,
    videoUrl: clip ? cdnUrl(item.media_url) : null,
    permalink: item.permalink,
    kind: clip ? "clip" : "post",
    timestamp: item.timestamp ?? null,
    images: null,
    media: media.length > 0 ? media : undefined,
  };
}

/** Live posts, cached by Next for an hour. Returns null on any problem so the caller falls through. */
export async function loadLive(): Promise<InstagramFeed | null> {
  const active = await activeToken();
  if (!active) return null;
  try {
    const cache = { next: { revalidate: 3600, tags: ["instagram"] } } as RequestInit;
    const [mediaResponse, profileResponse] = await Promise.all([
      graph(`${VERSION}/me/media`, { fields: FIELDS, limit: String(LIMIT), access_token: active.token }, cache),
      graph(`${VERSION}/me`, { fields: "username,name,media_count", access_token: active.token }, cache).catch(
        () => null,
      ),
    ]);
    if (!mediaResponse.ok) {
      console.error("[instagram-live] /me/media failed", await graphError(mediaResponse));
      return null;
    }
    const media = (await mediaResponse.json()) as { data?: GraphMedia[] };
    const posts = (media.data ?? []).map(toPost).filter((post): post is InstagramPost => post !== null);
    if (posts.length === 0) return null;
    const profile = profileResponse?.ok
      ? ((await profileResponse.json()) as { username?: string; name?: string; media_count?: number })
      : {};
    return {
      ok: true,
      source: "live",
      username: profile.username || "bartandwillieshow",
      fullName: profile.name || "The Bart and Willie Show",
      biography: "",
      reportedCount: typeof profile.media_count === "number" ? profile.media_count : null,
      posts,
    };
  } catch (error) {
    console.error("[instagram-live] failed", error instanceof Error ? error.message : "unknown");
    return null;
  }
}

export type RefreshResult =
  | { status: "no-token" }
  | { status: "ok-not-due"; expiresAt: string | null }
  | { status: "refreshed"; expiresAt: string; stored: boolean }
  | { status: "failed"; error: string; expiresAt: string | null };

/**
 * Refresh the long-lived token (valid 60 more days from the refresh) when it has less than
 * 20 days left, or when we do not yet know its expiry (first run after the token is pasted).
 * Meta only refreshes tokens that are at least 24 hours old and not expired, so a failed
 * attempt is retried on the next daily run.
 * Docs: https://developers.facebook.com/docs/instagram-basic-display-api/reference/refresh_access_token
 */
export async function refreshIfDue(force = false): Promise<RefreshResult> {
  const active = await activeToken();
  if (!active) return { status: "no-token" };
  const { record } = active;
  const expiresMs = record?.expiresAt ? Date.parse(record.expiresAt) : NaN;
  const known = Number.isFinite(expiresMs);
  const due = force || !known || expiresMs - Date.now() < REFRESH_WHEN_LEFT_MS;
  if (!due) return { status: "ok-not-due", expiresAt: record?.expiresAt ?? null };
  const lastTry = record?.lastAttemptAt ? Date.parse(record.lastAttemptAt) : 0;
  if (!force && Date.now() - lastTry < RETRY_AFTER_MS) {
    return { status: "ok-not-due", expiresAt: record?.expiresAt ?? null };
  }

  const base: TokenRecord = record ?? {
    token: active.token,
    seed: active.seed,
    refreshedAt: null,
    expiresAt: null,
    lastAttemptAt: null,
    lastError: null,
  };
  try {
    const response = await graph("refresh_access_token", {
      grant_type: "ig_refresh_token",
      access_token: active.token,
    }, { cache: "no-store" });
    if (!response.ok) throw new Error(await graphError(response));
    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token || !body.expires_in) throw new Error("refresh response had no token");
    const now = new Date();
    const next: TokenRecord = {
      token: body.access_token,
      seed: active.seed,
      refreshedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + body.expires_in * 1000).toISOString(),
      lastAttemptAt: now.toISOString(),
      lastError: null,
    };
    const stored = await writeRecord(next);
    return { status: "refreshed", expiresAt: next.expiresAt as string, stored };
  } catch (error) {
    const message = error instanceof Error ? error.message : "refresh failed";
    await writeRecord({ ...base, lastAttemptAt: new Date().toISOString(), lastError: message });
    return { status: "failed", error: message, expiresAt: base.expiresAt };
  }
}

/** Uncached check for the status route. Never returns the token. */
export async function liveStatus() {
  const active = await activeToken();
  if (!active) return { configured: false as const };
  let api: { ok: boolean; username?: string; error?: string };
  try {
    const response = await graph(`${VERSION}/me`, { fields: "username", access_token: active.token }, { cache: "no-store" });
    api = response.ok
      ? { ok: true, username: ((await response.json()) as { username?: string }).username }
      : { ok: false, error: await graphError(response) };
  } catch (error) {
    api = { ok: false, error: error instanceof Error ? error.message : "request failed" };
  }
  const expiresAt = active.record?.expiresAt ?? null;
  return {
    configured: true as const,
    api,
    tokenExpiresAt: expiresAt,
    daysLeft: expiresAt ? Math.floor((Date.parse(expiresAt) - Date.now()) / 86_400_000) : null,
    lastRefreshAt: active.record?.refreshedAt ?? null,
    lastError: active.record?.lastError ?? null,
    refreshedTokenStored: Boolean(active.record),
    graphVersion: VERSION,
  };
}
