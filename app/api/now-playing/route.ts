import { getNowPlaying } from "@/lib/now-playing";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  return Response.json(await getNowPlaying(), {
    headers: { "Cache-Control": "no-store, must-revalidate" },
  });
}
