import { NextResponse } from "next/server";
import { addShopOrder, cleanShopOrder } from "@/lib/shop-orders";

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
  const cleaned = cleanShopOrder(body as Parameters<typeof cleanShopOrder>[0]);
  if ("honeypot" in cleaned) {
    // Silent success for bots. Nothing is stored.
    return NextResponse.json({ persisted: true });
  }
  if ("error" in cleaned) {
    return NextResponse.json({ error: cleaned.error, persisted: false }, { status: 400 });
  }
  try {
    const result = await addShopOrder(cleaned.entry);
    if (!result.persisted) {
      return NextResponse.json({ error: "persist", persisted: false }, { status: 500 });
    }
    return NextResponse.json({ persisted: true });
  } catch {
    return NextResponse.json({ error: "persist", persisted: false }, { status: 500 });
  }
}
