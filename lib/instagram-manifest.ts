import type { InstagramFeed, InstagramMedia, InstagramPost } from "@/lib/instagram-shared";

/**
 * Cached copy of the show's recent posts, written by `npm run ig:refresh`.
 * Images and the manifest live in the PUBLIC Blob store "bart-and-willie-media"
 * (never in the private leads store). Reading needs no token.
 */
export const MEDIA_BASE =
  process.env.IG_MEDIA_BASE_URL || "https://2jwdkvit1309ihiw.public.blob.vercel-storage.com";
export const MANIFEST_URL = process.env.IG_MANIFEST_URL || `${MEDIA_BASE}/ig/manifest.json`;
export const MANIFEST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

type ManifestPost = {
  id: string;
  shortcode: string;
  caption: string;
  permalink: string;
  kind: "clip" | "post";
  timestamp: string | null;
  width: number | null;
  height: number | null;
  images: { w640: string; w1080: string };
  /** Schema 2: every image and video in the post. Absent in older caches. */
  media?: ManifestMedia[];
};

type ManifestMedia = {
  type: "image" | "video";
  src: string;
  src640?: string | null;
  poster?: string | null;
  poster640?: string | null;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
};

export type InstagramManifest = {
  version: 1;
  /** 2 = every post has media[]. Older caches have no media[] and still work. */
  schema?: 1 | 2;
  username: string;
  fullName?: string;
  fetchedAt: string;
  source: string;
  posts: ManifestPost[];
};

function ownImage(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.endsWith(".public.blob.vercel-storage.com");
  } catch {
    return false;
  }
}

export async function readManifest(): Promise<InstagramManifest | null> {
  try {
    // ?s=2 gives the schema-2 manifest its own fetch-cache entry, so an older cached copy cannot hide the media.
    const response = await fetch(`${MANIFEST_URL}?s=2`, {
      next: { revalidate: 3600, tags: ["instagram"] },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as Partial<InstagramManifest>;
    if (data.version !== 1 || !Array.isArray(data.posts) || !data.fetchedAt) return null;
    return data as InstagramManifest;
  } catch {
    return null;
  }
}

export function manifestAge(manifest: InstagramManifest, now = Date.now()) {
  const at = Date.parse(manifest.fetchedAt);
  return Number.isFinite(at) ? now - at : Infinity;
}

function mediaFrom(post: ManifestPost): InstagramMedia[] | undefined {
  if (!Array.isArray(post.media) || post.media.length === 0) return undefined;
  const out: InstagramMedia[] = [];
  for (const item of post.media) {
    if (!item || (item.type !== "image" && item.type !== "video") || !ownImage(item.src)) return undefined;
    if (item.type === "video" && !ownImage(item.poster)) return undefined;
    out.push({
      type: item.type,
      src: item.src,
      src640: ownImage(item.src640) ? item.src640 : null,
      poster: ownImage(item.poster) ? item.poster : null,
      poster640: ownImage(item.poster640) ? item.poster640 : null,
      width: typeof item.width === "number" ? item.width : null,
      height: typeof item.height === "number" ? item.height : null,
    });
  }
  return out;
}

export function feedFromManifest(manifest: InstagramManifest): InstagramFeed | null {
  const posts = manifest.posts
    .filter(
      (post) =>
        post?.shortcode &&
        typeof post.permalink === "string" &&
        post.permalink.startsWith("https://www.instagram.com/") &&
        ownImage(post.images?.w640) &&
        ownImage(post.images?.w1080),
    )
    .map<InstagramPost>((post) => ({
      id: post.shortcode,
      shortcode: post.shortcode,
      caption: post.caption ?? "",
      imageUrl: post.images.w1080,
      width: post.width,
      height: post.height,
      videoUrl: null,
      permalink: post.permalink,
      kind: post.kind,
      timestamp: post.timestamp,
      images: post.images,
      media: mediaFrom(post),
    }));
  if (posts.length === 0) return null;
  return {
    ok: true,
    source: "manifest",
    username: manifest.username || "bartandwillieshow",
    fullName: manifest.fullName || "The Bart and Willie Show",
    biography: "",
    reportedCount: null,
    posts,
  };
}
