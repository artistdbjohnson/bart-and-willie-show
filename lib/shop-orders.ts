import { addShopOrder as persistShopOrder, type ShopOrder } from "@/lib/leads-blob";

export type { ShopOrder };
export type ShopSize = ShopOrder["size"];
export type ShopPiece = ShopOrder["piece"];

const SIZES = ["S", "M", "L", "XL", "XXL"] as const;
const PIECES = ["tee", "hoodie"] as const;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function addShopOrder(
  entry: Omit<ShopOrder, "id">,
) {
  return persistShopOrder(entry);
}

export function cleanShopOrder(input: {
  name?: unknown;
  email?: unknown;
  piece?: unknown;
  size?: unknown;
  note?: unknown;
  locale?: unknown;
  company?: unknown;
}) {
  if (typeof input.company === "string" && input.company.trim()) {
    return { honeypot: true as const };
  }
  const name = String(input.name ?? "")
    .replace(/[\u0000-\u001F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const email = String(input.email ?? "").trim().toLowerCase();
  const note = String(input.note ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
  if (name.length < 1 || name.length > 80) return { error: "name" as const };
  if (!EMAIL.test(email) || email.length > 160) return { error: "email" as const };
  if (!PIECES.includes(input.piece as ShopPiece)) return { error: "piece" as const };
  if (!SIZES.includes(input.size as ShopSize)) return { error: "size" as const };
  return {
    entry: {
      name,
      email,
      piece: input.piece as ShopPiece,
      size: input.size as ShopSize,
      note,
      createdAt: new Date().toISOString(),
    } satisfies Omit<ShopOrder, "id">,
  };
}
