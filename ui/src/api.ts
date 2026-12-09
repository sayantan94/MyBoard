import { useEffect, useState, useCallback } from "react";

export type Item = {
  id: number; kind: string; stage: string; title: string; body: string; spec: string;
  parent: number | null; blocked_by: number[]; pr_url: string | null; question: string | null;
  auto_ok: boolean; version: number; lease: string | null; updated: number; needs_you: boolean; project: string;
};
export type Project = { path: string; name: string; base: string; test: string; build: string; remote: string; missing: boolean };

/** A project's folder name, from its path. */
export const projectName = (path: string) => path.split("/").filter(Boolean).pop() ?? path;
export type Event = { id: number; item: number; kind: string; actor: string; body: string; created: number };

export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ct = r.headers.get("content-type") ?? "";
  const data = ct.includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new Error(data?.error ?? String(data));
  return data as T;
}

/** Loads `path` now and every `ms` while mounted. `reload` refetches at once. */
export function usePoll<T>(path: string, ms = 5000): [T | undefined, () => void, string] {
  const [data, setData] = useState<T>();
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    api<T>(path).then((d) => { setData(d); setErr(""); }, (e) => setErr(String(e.message ?? e)));
  }, [path]);
  useEffect(() => {
    load();
    const t = setInterval(load, ms);
    return () => clearInterval(t);
  }, [load, ms]);
  return [data, load, err];
}

export const fl = (id: number) => `MB-${id}`;

export function ago(ms: number) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export const STAGE_LABEL: Record<string, string> = {
  intake: "Intake", planned: "Planned", spec: "Spec", spec_review: "Approve spec", ready: "Ready",
  building: "Building", pr: "PR review", changes: "Changes", done: "Done", dropped: "Dropped",
};
