import { NextResponse } from "next/server";
import { addSubscriber, cleanSignup } from "@/lib/subscribers";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const cleaned = cleanSignup(body as Parameters<typeof cleanSignup>[0]);
  if ("honeypot" in cleaned) {
    // Silent success for bots. Nothing is stored.
    return NextResponse.json({ persisted: true, duplicate: false });
  }
  if ("error" in cleaned) {
    return NextResponse.json({ error: cleaned.error, persisted: false }, { status: 400 });
  }
  try {
    const result = await addSubscriber(cleaned.entry);
    if (!result.persisted) {
      return NextResponse.json({ error: "persist", persisted: false }, { status: 500 });
    }
    return NextResponse.json({ persisted: true, duplicate: result.duplicate });
  } catch {
    return NextResponse.json({ error: "persist", persisted: false }, { status: 500 });
  }
}
