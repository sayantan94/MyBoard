import { useEffect, useState, type ReactNode } from "react";
import { api, usePoll } from "./api";
import { Button, ErrorText, Input, PageHeader, Panel, Skeleton, Textarea, buttonClass, cn } from "./ui";

export type Check = { id: string; ok: boolean; label: string; fix: string };
export type Config = {
  repo: string; base: string; test: string; build: string; claude_args: string[];
  timeout_min: number; assistant_notes: string; port: number;
};
export type Setup = { config: Config; home: string; checks: Check[]; ready: boolean };

export function useSetup(ms = 30000) {
  return usePoll<Setup>("/setup", ms);
}

function Mark({ ok }: { ok: boolean }) {
  return ok ? (
    <svg aria-label="Done" viewBox="0 0 16 16" className="size-4 shrink-0 text-content-primary" fill="none" stroke="currentColor" strokeWidth="1.75">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  ) : (
    <svg aria-label="To do" viewBox="0 0 16 16" className="size-4 shrink-0 text-red-600" fill="none" stroke="currentColor" strokeWidth="1.75">
      <circle cx="8" cy="8" r="5.5" />
    </svg>
  );
}

export function Checklist({ checks }: { checks: Check[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {checks.map((c) => (
        <li key={c.id} className="flex gap-2.5">
          <span className="mt-0.5"><Mark ok={c.ok} /></span>
          <span className="min-w-0">
            <span className={cn(!c.ok && "font-medium")}>{c.label}</span>
            {c.fix && <span className="block break-words type-body-sm text-content-secondary">{c.fix}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="type-body-sm text-content-secondary">{hint}</span>}
    </label>
  );
}

type Connector = { id: string; name: string; kind: string; target: string; ok: boolean; status: string };

/** Starts Claude Code with /mcp open in a Sessions terminal, where each connector can be signed in. */
async function openMcp() {
  const s = await api<{ id: number }>("/sessions", "POST", { cmd: "claude", cwd: "~", title: "Connectors", input: "/mcp" });
  location.hash = `#/sessions/${s.id}`;
}

/** Opens a connector's claude.ai sign-in page. The tab opens at once so the browser does not block it. */
async function signIn(c: Connector) {
  if (c.kind !== "claude.ai") return openMcp();
  const tab = window.open("", "_blank");
  try {
    const { url } = await api<{ url: string }>("/connectors/login", "POST", { id: c.id });
    if (tab) tab.location.href = url; else location.href = url;
  } catch (e) {
    tab?.close();
    throw e;
  }
}

function Connectors() {
  const [list, setList] = useState<Connector[] | null>(null);
  const [pending, setPending] = useState("");
  const [err, setErr] = useState("");
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    setErr("");
    try { setList(await api<Connector[]>("/connectors")); }
    catch (e: any) { setErr(e.message); }
    finally { setChecking(false); }
  };
  useEffect(() => { check(); }, []);
  return (
    <Panel
      title="Connectors"
      aside={<Button size="sm" variant="ghost" disabled={checking} onClick={check}>{checking ? "Checking" : "Check again"}</Button>}
    >
      <p className="mb-4 text-content-secondary">
        The Assistant reads your mail, calendar and chat through Claude Code connectors. Sign in to each one here, once.
      </p>
      {!list && !err && <Skeleton className="h-24" />}
      {list && list.length === 0 && <p className="mb-4 text-content-secondary">No connectors yet.</p>}
      {list && list.length > 0 && (
        <ul className="mb-4 divide-y divide-line rounded-lg ring-1 ring-line">
          {list.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
              <Mark ok={c.ok} />
              <span className="min-w-0">
                <span className="block">{c.name}</span>
                <span className="block truncate type-body-sm text-content-secondary">{c.kind === "claude.ai" ? "claude.ai connector" : c.target}</span>
              </span>
              <span className={cn("ml-auto shrink-0 type-body-sm", c.ok ? "text-content-secondary" : "text-red-600")}>
                {c.ok ? "Reachable" : c.status}
              </span>
              <Button size="sm" disabled={pending === c.id} onClick={() => {
                setPending(c.id);
                setErr("");
                signIn(c).catch((e) => setErr(e.message)).finally(() => setPending(""));
              }}>Sign in</Button>
            </li>
          ))}
        </ul>
      )}
      <ErrorText>{err}</ErrorText>
      <div className="flex flex-wrap items-center gap-2">
        <a className={buttonClass("primary")} href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Add a connector</a>
        <Button variant="ghost" onClick={() => openMcp().catch((e) => setErr(e.message))}>Open /mcp in Sessions</Button>
      </div>
      <p className="mt-3 type-body-sm text-content-secondary">
        Reachable means Claude Code can reach the connector, not that you are signed in. If the Today page says a source
        needs sign-in, press Sign in on it and approve on claude.ai. Add a connector opens claude.ai, where Gmail, Google
        Calendar, Slack and others live; new ones show up here, and agent runs pick them up on their next start.
      </p>
    </Panel>
  );
}

export function Settings() {
  const [setup, reload] = useSetup(60000);
  const [repos] = usePoll<string[]>("/repos", 600000);
  const [cfg, setCfg] = useState<Config | null>(null);
  const [args, setArgs] = useState("");
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (setup && !cfg) {
      setCfg(setup.config);
      setArgs(setup.config.claude_args.join(" "));
    }
  }, [setup, cfg]);

  if (!setup || !cfg) return <div className="container-3xl pt-10"><Skeleton className="h-64" /></div>;

  const set = (p: Partial<Config>) => { setCfg({ ...cfg, ...p }); setSaved(""); };
  const pick = async (repo: string) => {
    set({ repo });
    try {
      const d = await api<{ base: string; test: string }>(`/detect?repo=${encodeURIComponent(repo)}`);
      setCfg((c) => c && { ...c, repo, base: d.base || c.base, test: d.test || c.test });
    } catch { /* keep what is typed */ }
  };
  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      await api("/config", "PUT", { ...cfg, claude_args: args.split(/\s+/).filter(Boolean) });
      reload();
      setSaved("Saved. Agents use these settings from their next run.");
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const q = cfg.repo.toLowerCase();
  const all = repos ?? [];
  const typed = all.includes(cfg.repo) ? [] : all.filter((r) => q && r.toLowerCase().includes(q));
  const matches = typed.length ? typed : all;
  const failing = setup.checks.filter((c) => !c.ok).length;

  return (
    <div className="container-3xl">
      <PageHeader title="Settings" sub="MyBoard works on one project. Pick it, and the agents can start." />
      <div className="flex flex-col gap-6">
        <Panel
          title="Setup"
          aside={<span className={cn("type-body-sm", failing ? "text-red-600" : "text-content-secondary")}>
            {failing ? `${failing} to do` : "Ready"}
          </span>}
        >
          <Checklist checks={setup.checks} />
        </Panel>

        <form className="flex flex-col gap-6" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Panel title="Project">
            <div className="flex flex-col gap-4">
              <Field label="Folder" hint="A git repo with a GitHub remote. Picking one fills in the branch and test command.">
                <Input value={cfg.repo} placeholder="~/code/my-app" onChange={(e) => set({ repo: e.target.value })}
                  onBlur={() => cfg.repo && pick(cfg.repo)} />
              </Field>
              {repos && repos.length > 0 && (
                <div>
                  <p className="mb-1.5 type-body-sm text-content-secondary">Git repos on this Mac</p>
                  <ul className="max-h-56 overflow-y-auto rounded-lg ring-1 ring-line">
                    {matches.map((r) => (
                      <li key={r}>
                        <button type="button" onClick={() => pick(r)} aria-pressed={r === cfg.repo}
                          className={cn("block w-full truncate px-3 py-2 text-left type-code",
                            r === cfg.repo ? "bg-fill-accent text-content-accent" : "hover:bg-fill-subtle")}>
                          {r}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Base branch" hint="Pull requests target it.">
                  <Input value={cfg.base} onChange={(e) => set({ base: e.target.value })} />
                </Field>
                <Field label="Test command" hint="The Worker runs it before every PR.">
                  <Input className="font-mono" value={cfg.test} placeholder="npm test" onChange={(e) => set({ test: e.target.value })} />
                </Field>
                <Field label="Build command" hint="Optional. Runs before the tests.">
                  <Input className="font-mono" value={cfg.build} placeholder="npm run build" onChange={(e) => set({ build: e.target.value })} />
                </Field>
                <Field label="Run time limit" hint="Minutes before a run is stopped.">
                  <Input type="number" min={5} className="tabular-nums" value={cfg.timeout_min}
                    onChange={(e) => set({ timeout_min: Number(e.target.value) })} />
                </Field>
              </div>
            </div>
          </Panel>

          <Connectors />

          <Panel title="Agents">
            <div className="flex flex-col gap-4">
              <Field label="Claude Code arguments"
                hint="Added to every agent run. bypassPermissions lets agents run tests and git without asking; they only work in your repo and their own worktrees.">
                <Input className="font-mono" value={args} onChange={(e) => { setArgs(e.target.value); setSaved(""); }} />
              </Field>
              <Field label="What the Assistant reads for Today" hint="Your connectors and what matters to you. It only reads.">
                <Textarea rows={3} value={cfg.assistant_notes} onChange={(e) => set({ assistant_notes: e.target.value })} />
              </Field>
            </div>
          </Panel>

          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" disabled={busy}>Save settings</Button>
            {saved && <p role="status" className="text-content-secondary">{saved}</p>}
            <ErrorText>{err}</ErrorText>
          </div>
          <p className="type-body-sm text-content-muted">Stored in <code className="type-code">{setup.home}/myboard.toml</code></p>
        </form>
      </div>
    </div>
  );
}
