import { NextResponse } from "next/server";
import { isLeadsAdmin, unauthorized } from "@/lib/leads-auth";
import { listRoster } from "@/lib/leads-blob";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!isLeadsAdmin(request)) return unauthorized();
  const subscribers = await listRoster();
  return NextResponse.json(
    { subscribers },
    { headers: { "Cache-Control": "no-store" } },
  );
}
