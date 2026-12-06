import { timingSafeEqual } from "node:crypto";
import { getInstagram } from "@/lib/instagram";
import { liveStatus } from "@/lib/instagram-live";
import { manifestAge, readManifest } from "@/lib/instagram-manifest";

export const dynamic = "force-dynamic";

/**
 * Which Instagram source the rail is using, and the health of the official token.
 *   curl -sS -H "Authorization: Bearer $CRON_SECRET" https://bart-and-willie-show.vercel.app/api/ig-status
 * Never returns a token.
 */
function allowed(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const left = Buffer.from(token);
  const right = Buffer.from(secret);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function GET(request: Request) {
  if (!allowed(request)) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const [live, manifest, feed] = await Promise.all([liveStatus(), readManifest(), getInstagram()]);
  return Response.json(
    {
      rail: feed.ok ? { source: feed.source, posts: feed.posts.length } : { source: "fallback", posts: 0 },
      live,
      manifest: manifest
        ? { fetchedAt: manifest.fetchedAt, ageHours: Math.round(manifestAge(manifest) / 3_600_000), posts: manifest.posts.length }
        : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
