// Read or delete roster signups and shop order requests.
//
//   vercel env pull .env.local --environment production --yes
//   npm run leads -- list
//   npm run leads -- list --csv
//   npm run leads -- delete roster <id-or-email>
//   npm run leads -- delete order <id-or-email>
//
// Or with curl:
//   curl -sS -H "Authorization: Bearer $LEADS_ADMIN_SECRET" \
//     https://bart-and-willie-show.vercel.app/api/admin/leads
//
// LEADS_BASE_URL can point at a preview deploy. The secret lives on the
// Vercel project as LEADS_ADMIN_SECRET (never commit it).

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function loadLocalSecret() {
  if (process.env.LEADS_ADMIN_SECRET) return;
  try {
    const text = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
    for (const line of text.split("\n")) {
      if (line.startsWith("#") || !line.includes("=")) continue;
      const eq = line.indexOf("=");
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (
        (value.startsWith("\"") && value.endsWith("\"")) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (key === "LEADS_ADMIN_SECRET" && value) {
        process.env.LEADS_ADMIN_SECRET = value;
        return;
      }
    }
  } catch {
    // use the environment only
  }
}

loadLocalSecret();

const secret = process.env.LEADS_ADMIN_SECRET;
if (!secret) {
  console.error(
    "Set LEADS_ADMIN_SECRET, or run: vercel env pull .env.local --environment production --yes",
  );
  process.exit(1);
}

const base = (process.env.LEADS_BASE_URL ?? "https://bart-and-willie-show.vercel.app").replace(
  /\/$/,
  "",
);
const args = process.argv.slice(2);
const cmd = args[0] ?? "list";

async function api(path: string, init?: RequestInit) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const text = await response.text();
  if (!response.ok) {
    console.error(`HTTP ${response.status}`);
    console.error(text);
    process.exit(1);
  }
  return text;
}

if (cmd === "list") {
  const format = args.includes("--csv") ? "?format=csv" : "";
  const text = await api(`/api/admin/leads${format}`);
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
} else if (cmd === "delete") {
  const kindArg = args[1];
  const key = args[2];
  const kind = kindArg === "order" || kindArg === "orders" ? "orders" : kindArg === "roster" ? "roster" : null;
  if (!kind || !key) {
    console.error("Usage: npm run leads -- delete roster <id-or-email>");
    console.error("       npm run leads -- delete order <id-or-email>");
    process.exit(1);
  }
  const text = await api("/api/admin/leads", {
    method: "DELETE",
    body: JSON.stringify({ kind, id: key }),
  });
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
} else {
  console.error("Usage: npm run leads -- list [--csv]");
  console.error("       npm run leads -- delete roster|order <id-or-email>");
  process.exit(1);
}
