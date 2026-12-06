import { NextResponse } from "next/server";
import { isLeadsAdmin, unauthorized } from "@/lib/leads-auth";
import { deleteLead, listOrders, listRoster } from "@/lib/leads-blob";

export const runtime = "nodejs";

function csvEscape(value: string) {
  if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

export async function GET(request: Request) {
  if (!isLeadsAdmin(request)) return unauthorized();
  const roster = await listRoster();
  const orders = await listOrders();
  const format = new URL(request.url).searchParams.get("format");
  if (format === "csv") {
    const lines = [
      "kind,id,name,email,piece,size,note,createdAt",
      ...roster.map((row) =>
        ["roster", row.id, row.name, row.email, "", "", "", row.createdAt]
          .map(csvEscape)
          .join(","),
      ),
      ...orders.map((row) =>
        ["order", row.id, row.name, row.email, row.piece, row.size, row.note, row.createdAt]
          .map(csvEscape)
          .join(","),
      ),
    ];
    return new Response(`\uFEFF${lines.join("\n")}\n`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="bart-willie-leads.csv"',
        "Cache-Control": "no-store",
      },
    });
  }
  return NextResponse.json(
    { roster, orders },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function DELETE(request: Request) {
  if (!isLeadsAdmin(request)) return unauthorized();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const data = body as { kind?: unknown; id?: unknown; email?: unknown };
  const kind =
    data.kind === "orders" || data.kind === "order"
      ? "orders"
      : data.kind === "roster"
        ? "roster"
        : null;
  const key = String(data.id ?? data.email ?? "").trim();
  if (!kind || !key) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const result = await deleteLead(kind, key);
  if (!result.deleted) {
    return NextResponse.json({ deleted: false }, { status: 404 });
  }
  return NextResponse.json({ deleted: true, id: result.id });
}
