"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { copy } from "@/lib/copy";
import type { Locale } from "@/lib/paths";

type Row = { name: string; email: string; locale: Locale; createdAt: string };

const LOCAL_KEY = "baw-subscribers";

function titleLines(title: string) {
  const breakAt = title.indexOf(". ");
  if (breakAt === -1) return [title];
  return [title.slice(0, breakAt + 1), title.slice(breakAt + 2)];
}

function readLocal(): Row[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as Row[]) : [];
  } catch {
    return [];
  }
}

function writeLocal(rows: Row[]) {
  localStorage.setItem(LOCAL_KEY, JSON.stringify(rows));
}

function csvEscape(value: string) {
  if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

export function SubscribeForm({ locale }: { locale: Locale }) {
  const t = copy[locale].list;
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  const [fieldError, setFieldError] = useState<"name" | "email" | null>(null);
  const [operator, setOperator] = useState(false);
  const [jersey, setJersey] = useState("##");
  useEffect(() => {
    const key = "bw-jersey";
    let n = sessionStorage.getItem(key);
    if (!n) {
      const open = Array.from({ length: 99 }, (_, i) => i + 1).filter((v) => v !== 57 && v !== 66);
      n = String(open[Math.floor(Math.random() * open.length)]);
      sessionStorage.setItem(key, n);
    }
    setJersey(n);
  }, []);

  useEffect(() => {
    setOperator(new URLSearchParams(window.location.search).get("operator") === "1");
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const company = String(new FormData(form).get("company") ?? "");
    setFieldError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setStatus("error");
      setFieldError("email");
      setMessage(t.failed);
      return;
    }
    setStatus("sending");
    setMessage("");
    try {
      const response = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, locale, company }),
      });
      const payload = (await response.json()) as {
        persisted?: boolean;
        duplicate?: boolean;
        error?: string;
        entry?: Row;
      };
      if (!response.ok || payload.error) {
        setStatus("error");
        setFieldError(payload.error === "name" || payload.error === "email" ? payload.error : null);
        setMessage(t.failed);
        return;
      }
      if (payload.entry && payload.persisted === false) {
        const local = readLocal().filter((row) => row.email !== payload.entry?.email);
        writeLocal([...local, payload.entry]);
      }
      setStatus("done");
      setMessage(t.saved);
      setName("");
      setEmail("");
    } catch {
      setStatus("error");
      setMessage(t.failed);
    }
  }

  async function exportCsv() {
    const local = readLocal();
    let server: Row[] = [];
    try {
      const response = await fetch("/api/subscribers", { cache: "no-store" });
      if (response.ok) {
        const payload = (await response.json()) as { subscribers?: Row[] };
        server = payload.subscribers ?? [];
      }
    } catch {
      server = [];
    }
    const merged = new Map<string, Row>();
    for (const row of [...server, ...local]) merged.set(row.email, row);
    const rows = [...merged.values()];
    if (rows.length === 0) return;
    const lines = [
      "name,email,locale,createdAt",
      ...rows.map((row) =>
        [row.name, row.email, row.locale, row.createdAt].map(csvEscape).join(","),
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join("\n")}\n`], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "bart-willie-subscribers.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section id="roster" className="section-snap scroll-mt-[var(--nav-clear)] border-t border-chalk/15">
      <div className="mx-auto grid max-w-6xl items-start gap-10 px-5 pt-3 pb-16 sm:px-8 md:pb-24 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-16">
        <div className="newsletter-art @container relative flex w-full max-w-[26rem] min-w-0 aspect-[1080/1039] items-end overflow-hidden">
          <picture>
            <source
              type="image/avif"
              srcSet="/hero/roster-card-720.avif 720w, /hero/roster-card-1080.avif 1080w"
              sizes="(min-width: 1024px) 26rem, calc(100vw - 2.5rem)"
            />
            <source
              type="image/webp"
              srcSet="/hero/roster-card-720.webp 720w, /hero/roster-card-1080.webp 1080w"
              sizes="(min-width: 1024px) 26rem, calc(100vw - 2.5rem)"
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/hero/roster-card-1080.jpg"
              srcSet="/hero/roster-card-720.jpg 720w, /hero/roster-card-1080.jpg 1080w"
              sizes="(min-width: 1024px) 26rem, calc(100vw - 2.5rem)"
              width={1080}
              height={1039}
              alt="Bart Scott and Willie Colon in white Jets helmets on a play-diagram field, under The Bart & Willie Show title."
              loading="lazy"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
          </picture>
          {/* Live Yellowtail Playmaker, left-aligned with the baked top title bar, just below the yellow block. The baked title stays in the art so we don't double the lockup. */}
          <p className="pointer-events-none absolute left-[24.9%] top-[80.46%] z-[1] ml-[0.12em] mt-[0.28em] font-script text-[clamp(1.65rem,8cqi,2.25rem)] leading-none text-chalk [filter:drop-shadow(0_1px_1px_rgb(0_0_0_/_0.4))]">
            Playmaker
          </p>
          <span className="absolute inset-x-0 bottom-0 h-1 bg-signal" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <div className="@container max-w-3xl">
            <h2 className="font-display text-[clamp(1.75rem,8.8cqi,3.75rem)] leading-[0.95] tracking-tight">
              {titleLines(t.title).map((line) => (
                <span key={line} className="block whitespace-nowrap">
                  {line}
                </span>
              ))}
            </h2>
            <p className="mt-6 max-w-2xl font-serif text-lg leading-relaxed text-chalk/85 md:text-xl">{t.lede}</p>
          </div>
        <form
          onSubmit={onSubmit}
          className="signup-form mt-8 border-t-4 border-signal pt-6 pb-4"
          noValidate
        >
          <div className="grid gap-5">
            <div role="presentation" className="roster">
              <div className="roster-row roster-head" aria-hidden="true">
                <span>{t.no}</span><span>{t.name}</span><span>{t.pos}</span>
              </div>
              <div className="roster-row roster-host" aria-hidden="true">
                <span className="roster-no">57</span><span>Bart Scott</span><span>LB</span>
              </div>
              <div className="roster-row roster-host" aria-hidden="true">
                <span className="roster-no">66</span><span>Willie Colon</span><span>OL</span>
              </div>
              <div className="roster-row roster-you">
                <span className="roster-no text-signal" aria-hidden="true">{jersey}</span>
                <div className="grid min-w-0 gap-1.5">
                  <Label htmlFor="signup-name">{t.name}</Label>
                  <Input
                    id="signup-name"
                    name="name"
                    autoComplete="name"
                    value={name}
                    aria-invalid={fieldError === "name"}
                    onChange={(event) => setName(event.target.value)}
                  />
                </div>
                <span className="roster-pos" aria-hidden="true">{t.fan}</span>
              </div>
              <div className="roster-row roster-you">
                <span aria-hidden="true" />
                <div className="grid min-w-0 gap-1.5">
                  <Label htmlFor="signup-email">{t.email}</Label>
                  <Input
                    id="signup-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    value={email}
                    aria-invalid={fieldError === "email"}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </div>
                <span aria-hidden="true" />
              </div>
            </div>
            <div className="absolute -left-[9999px] h-0 w-0 overflow-hidden" aria-hidden="true">
              <label htmlFor="company">Company</label>
              <input id="company" name="company" tabIndex={-1} autoComplete="off" />
            </div>
            <div className="flex flex-wrap gap-3 pt-2">
              <Button type="submit" disabled={status === "sending" || !email.trim()} aria-busy={status === "sending"} className="disabled:opacity-50">
                {status === "sending" ? "…" : t.submit}
              </Button>
              {operator ? (
                <Button type="button" variant="outline" onClick={exportCsv}>
                  {t.export}
                </Button>
              ) : null}
            </div>
            <p
              role={status === "error" ? "alert" : "status"}
              className={`font-serif text-base empty:hidden ${status === "error" ? "text-signal" : "text-chalk"}`}
            >
              {message}
            </p>
          </div>
        </form>
        <p className="mt-2 max-w-md font-serif text-base leading-relaxed text-chalk/85">{t.note}</p>
        </div>
      </div>
    </section>
  );
}
