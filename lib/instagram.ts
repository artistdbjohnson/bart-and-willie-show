import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { instagramCdn } from "@/lib/instagram-cdn";
import { feedFromManifest, manifestAge, MANIFEST_MAX_AGE_MS, readManifest } from "@/lib/instagram-manifest";
import { loadLive } from "@/lib/instagram-live";
import { INSTAGRAM_URL, type InstagramFeed, type InstagramPost } from "@/lib/instagram-shared";

const execFileAsync = promisify(execFile);

export { INSTAGRAM_URL, instagramCdn };
export type { InstagramFeed, InstagramPost };

const PROFILE = "https://www.instagram.com/bartandwillieshow/";
const PROFILE_API =
  "https://www.instagram.com/api/v1/users/web_profile_info/?username=bartandwillieshow";

const IG_HEADERS = {
  Accept: "application/json",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  "X-IG-App-ID": "936619743392459",
  Referer: PROFILE,
};

type IgNode = {
  shortcode?: string;
  is_video?: boolean;
  product_type?: string;
  display_url?: string;
  thumbnail_src?: string;
  video_url?: string;
  dimensions?: { width?: number; height?: number };
  display_resources?: { src?: string; config_width?: number; config_height?: number }[];
  edge_media_to_caption?: { edges?: { node?: { text?: string } }[] };
};

function largestImage(node: IgNode) {
  const resources = (node.display_resources ?? [])
    .filter((item) => item.src && (item.config_width ?? 0) > 0)
    .sort((a, b) => (b.config_width ?? 0) - (a.config_width ?? 0));
  const best = resources[0];
  return {
    imageUrl: best?.src || node.display_url || node.thumbnail_src || "",
    width: best?.config_width || node.dimensions?.width || null,
    height: best?.config_height || node.dimensions?.height || null,
  };
}

function playableVideo(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return instagramCdn(url) ? url.toString() : null;
  } catch {
    return null;
  }
}

async function readProfile(): Promise<string | null> {
  try {
    const response = await fetch(PROFILE_API, {
      headers: IG_HEADERS,
      signal: AbortSignal.timeout(12000),
      cache: "no-store",
    });
    if (response.ok) {
      const text = await response.text();
      if (text.trim().startsWith("{")) return text;
    }
  } catch {
    /* Node's client is sometimes refused. Curl is the next try. */
  }

  try {
    const { stdout } = await execFileAsync(
      "curl",
      [
        "-sL",
        "--max-time",
        "12",
        "-A",
        IG_HEADERS["User-Agent"],
        "-H",
        `Accept: ${IG_HEADERS.Accept}`,
        "-H",
        `X-IG-App-ID: ${IG_HEADERS["X-IG-App-ID"]}`,
        "-H",
        `Referer: ${IG_HEADERS.Referer}`,
        PROFILE_API,
      ],
      { timeout: 15000, maxBuffer: 8_000_000 },
    );
    const text = stdout.toString();
    if (text.trim().startsWith("{")) return text;
  } catch {
    return null;
  }
  return null;
}

let memory: { at: number; feed: InstagramFeed } | null = null;

/**
 * Order: 1) official API when IG_ACCESS_TOKEN is set and works,
 * 2) the Apify manifest in the public media store (fresh = under 7 days old),
 * 3) the old public-profile read, 4) a stale manifest, better than an empty rail.
 */
export async function getInstagram(): Promise<InstagramFeed> {
  const now = Date.now();
  if (memory && now - memory.at < (memory.feed.ok ? 90_000 : 4_000)) return memory.feed;
  const feed = await resolveFeed();
  memory = { at: now, feed };
  return feed;
}

async function resolveFeed(): Promise<InstagramFeed> {
  const live = await loadLive();
  if (live) return live;

  const manifest = await readManifest();
  const fromManifest = manifest ? feedFromManifest(manifest) : null;
  if (manifest && fromManifest && manifestAge(manifest) <= MANIFEST_MAX_AGE_MS) return fromManifest;

  const profile = await loadInstagram();
  if (profile.ok) return profile;

  return fromManifest ?? profile;
}

async function loadInstagram(): Promise<InstagramFeed> {
  try {
    const raw = await readProfile();
    if (!raw) return { ok: false, posts: [] };
    const payload = JSON.parse(raw) as {
      data?: {
        user?: {
          full_name?: string;
          biography?: string;
          edge_owner_to_timeline_media?: {
            count?: number;
            edges?: { node?: IgNode }[];
          };
        };
      };
    };
    const user = payload.data?.user;
    const edges = user?.edge_owner_to_timeline_media?.edges ?? [];
    const posts = edges
      .map((edge) => {
        const node = edge.node;
        if (!node?.shortcode) return null;
        const image = largestImage(node);
        if (!image.imageUrl) return null;
        const clip = Boolean(node.is_video) || node.product_type === "clips";
        const caption = node.edge_media_to_caption?.edges?.[0]?.node?.text?.trim() ?? "";
        const post: InstagramPost = {
          id: node.shortcode,
          shortcode: node.shortcode,
          caption,
          imageUrl: image.imageUrl,
          width: image.width,
          height: image.height,
          videoUrl: playableVideo(node.video_url),
          permalink: clip
            ? `https://www.instagram.com/reel/${node.shortcode}/`
            : `https://www.instagram.com/p/${node.shortcode}/`,
          kind: clip ? "clip" : "post",
        };
        return post;
      })
      .filter((post): post is InstagramPost => post !== null);

    if (posts.length === 0) return { ok: false, posts: [] };

    return {
      ok: true,
      source: "profile",
      username: "bartandwillieshow",
      fullName: user?.full_name || "The Bart and Willie Show",
      biography: user?.biography || "",
      reportedCount: user?.edge_owner_to_timeline_media?.count ?? null,
      posts,
    };
  } catch {
    return { ok: false, posts: [] };
  }
}
