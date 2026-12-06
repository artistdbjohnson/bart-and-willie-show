import { createHash, randomUUID } from "crypto";
import { del, get, list, put } from "@vercel/blob";

const ROSTER_PREFIX = "roster/";
const ORDERS_PREFIX = "shop-orders/";

export type Subscriber = {
  id: string;
  name: string;
  email: string;
  createdAt: string;
};

export type ShopOrder = {
  id: string;
  name: string;
  email: string;
  piece: "tee" | "hoodie";
  size: "S" | "M" | "L" | "XL" | "XXL";
  note: string;
  createdAt: string;
};

type BlobKind = "roster" | "orders";

function requireToken() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error("BLOB_READ_WRITE_TOKEN is not set");
  }
}

function rosterPath(email: string) {
  const id = createHash("sha256").update(email).digest("hex");
  return { id, pathname: `${ROSTER_PREFIX}${id}.json` };
}

async function readJson<T>(pathname: string): Promise<T | null> {
  const result = await get(pathname, { access: "private", useCache: false });
  if (!result || result.statusCode !== 200) return null;
  const text = await new Response(result.stream).text();
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function listPathnames(prefix: string): Promise<string[]> {
  const pathnames: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    for (const blob of page.blobs) pathnames.push(blob.pathname);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return pathnames;
}

async function putPrivate(pathname: string, value: unknown, overwrite: boolean) {
  requireToken();
  await put(pathname, `${JSON.stringify(value)}
`, {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: overwrite,
    contentType: "application/json",
    cacheControlMaxAge: 0,
  });
}

export async function addSubscriber(
  entry: { name: string; email: string; createdAt: string },
): Promise<{ persisted: true; duplicate: boolean; id: string }> {
  const { id, pathname } = rosterPath(entry.email);
  const existing = await readJson<Subscriber>(pathname);
  const next: Subscriber = existing
    ? { ...existing, name: entry.name, email: entry.email }
    : { id, name: entry.name, email: entry.email, createdAt: entry.createdAt };
  await putPrivate(pathname, next, true);
  return { persisted: true, duplicate: Boolean(existing), id };
}

export async function addShopOrder(
  entry: Omit<ShopOrder, "id">,
): Promise<{ persisted: true; id: string }> {
  const id = randomUUID();
  const pathname = `${ORDERS_PREFIX}${id}.json`;
  const next: ShopOrder = { id, ...entry };
  await putPrivate(pathname, next, false);
  return { persisted: true, id };
}

export async function listRoster(): Promise<Subscriber[]> {
  requireToken();
  const rows: Subscriber[] = [];
  for (const pathname of await listPathnames(ROSTER_PREFIX)) {
    const row = await readJson<Subscriber>(pathname);
    if (row?.email && row.name) rows.push(row);
  }
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows;
}

export async function listOrders(): Promise<ShopOrder[]> {
  requireToken();
  const rows: ShopOrder[] = [];
  for (const pathname of await listPathnames(ORDERS_PREFIX)) {
    const row = await readJson<ShopOrder>(pathname);
    if (row?.email && row.name && row.piece && row.size) rows.push(row);
  }
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows;
}

export async function deleteLead(
  kind: BlobKind,
  key: string,
): Promise<{ deleted: boolean; id?: string }> {
  requireToken();
  const needle = key.trim().toLowerCase();
  if (!needle) return { deleted: false };

  if (kind === "roster") {
    const byHash = rosterPath(needle);
    const direct = `${ROSTER_PREFIX}${needle}.json`;
    const candidates = [byHash.pathname, direct];
    for (const pathname of candidates) {
      const row = await readJson<Subscriber>(pathname);
      if (row) {
        await del(pathname);
        return { deleted: true, id: row.id };
      }
    }
    const rows = await listRoster();
    const match = rows.find((row) => row.id.toLowerCase() === needle || row.email === needle);
    if (!match) return { deleted: false };
    await del(`${ROSTER_PREFIX}${match.id}.json`);
    return { deleted: true, id: match.id };
  }

  const direct = `${ORDERS_PREFIX}${needle}.json`;
  const existing = await readJson<ShopOrder>(direct);
  if (existing) {
    await del(direct);
    return { deleted: true, id: existing.id };
  }
  const rows = await listOrders();
  const match = rows.find((row) => row.id.toLowerCase() === needle || row.email === needle);
  if (!match) return { deleted: false };
  await del(`${ORDERS_PREFIX}${match.id}.json`);
  return { deleted: true, id: match.id };
}
