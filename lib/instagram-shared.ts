// Types and helpers that are safe to import from client components.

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
