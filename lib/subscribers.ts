import { addSubscriber as persistSubscriber, type Subscriber } from "@/lib/leads-blob";

export type { Subscriber };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function addSubscriber(
  entry: { name: string; email: string; createdAt: string },
) {
  return persistSubscriber(entry);
}

export function cleanSignup(input: {
  name?: unknown;
  email?: unknown;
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
  if (name.length < 1 || name.length > 80) return { error: "name" as const };
  if (!EMAIL.test(email) || email.length > 160) return { error: "email" as const };
  return {
    entry: {
      name,
      email,
      createdAt: new Date().toISOString(),
    } satisfies Pick<Subscriber, "name" | "email" | "createdAt">,
  };
}
