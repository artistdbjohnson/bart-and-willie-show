// Types and helpers that are safe to import from client components.

/** One slide of a post: a single image or video, shown at its own aspect ratio. */
export type InstagramMedia = {
  type: "image" | "video";
  /** Image URL (1080w) or video URL (MP4). */
  src: string;
  /** Smaller copy of an image for srcset. */
  src640?: string | null;
  /** Video poster frame (1080w). */
  poster?: string | null;
  poster640?: string | null;
  width?: number | null;
  height?: number | null;
};

export type InstagramPost = {
  id: string;
  shortcode: string;
  caption: string;
  /** Source image. Expiring Instagram CDN URL, or our own copy when `images` is set. */
  imageUrl: string;
  width: number | null;
  height: number | null;
  videoUrl: string | null;
  permalink: string;
  kind: "clip" | "post";
  timestamp?: string | null;
  /** Our own resized copies (public Blob). When present the browser loads these directly. */
  images?: { w640: string; w1080: string } | null;
  /** Every image and video in the post, in order. Absent on old caches: use postMedia(). */
  media?: InstagramMedia[];
};

export type InstagramSource = "live" | "manifest" | "profile";

export type InstagramFeed =
  | {
      ok: true;
      source: InstagramSource;
      username: string;
      fullName: string;
      biography: string;
      reportedCount: number | null;
      posts: InstagramPost[];
    }
  | { ok: false; posts: [] };

export const INSTAGRAM_URL = "https://www.instagram.com/bartandwillieshow/";

/** Expiring CDN links are loaded through /api/ig-image. Our own copies load directly. */
export function instagramImage(post: InstagramPost, width: 640 | 1080 = 1080) {
  if (post.images) return width === 640 ? post.images.w640 : post.images.w1080;
  return `/api/ig-image?src=${encodeURIComponent(post.imageUrl)}`;
}

export function instagramSrcSet(post: InstagramPost) {
  return post.images ? `${post.images.w640} 640w, ${post.images.w1080} 1080w` : undefined;
}

/** The slides of a post. Old data (no `media`) becomes one slide so every source renders the same way. */
export function postMedia(post: InstagramPost): InstagramMedia[] {
  if (post.media && post.media.length > 0) return post.media;
  if (post.videoUrl) {
    return [
      {
        type: "video",
        src: `/api/ig-media?src=${encodeURIComponent(post.videoUrl)}`,
        poster: instagramImage(post, 1080),
        poster640: instagramImage(post, 640),
        width: post.width,
        height: post.height,
      },
    ];
  }
  return [
    {
      type: "image",
      src: instagramImage(post, 1080),
      src640: instagramImage(post, 640),
      width: post.width,
      height: post.height,
    },
  ];
}
