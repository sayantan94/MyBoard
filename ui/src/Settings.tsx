import { useEffect, useState } from "react";
import { api, usePoll } from "./api";
import { Button, Card, Dot, ErrorText, Field, Icon, Input, PageHeader, Row, Section, SkeletonRows, Textarea, buttonClass, cn } from "./ui";

export type Check = { id: string; ok: boolean; label: string; fix: string };
export type Config = {
  repo: string; base: string; test: string; build: string; claude_args: string[];
  timeout_min: number; assistant_notes: string; port: number;
};
export type Setup = { config: Config; home: string; checks: Check[]; ready: boolean };
type Connector = { id: string; name: string; kind: string; target: string; ok: boolean; status: string };

export function useSetup(ms = 30000) {
  return usePoll<Setup>("/setup", ms);
}

function Status({ ok }: { ok: boolean }) {
  return <Icon name={ok ? "done" : "ready"} className={ok ? "" : "text-red-600"} />;
}

/** Claude Code with /mcp open, in a Sessions terminal: for connectors that are not on claude.ai. */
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
    <Section label="Connectors" aside={<Button variant="ghost" disabled={checking} onClick={check}>{checking ? "Checking" : "Check again"}</Button>}>
      <p className="mb-2 max-w-prose text-content-secondary">
        The Assistant reads your mail, calendar and chat through Claude connectors. Reachable means Claude Code can
        reach one, not that you are signed in: if Today says a source was not read, sign in to it here.
      </p>
      {!list && !err && <SkeletonRows n={3} />}
      {list?.map((c) => (
        <Row key={c.id} icon={<Status ok={c.ok} />} title={c.name}
          meta={c.kind === "claude.ai" ? "claude.ai" : "local"}
          description={c.ok ? "Reachable" : c.status}
          aside={<Button disabled={pending === c.id} onClick={() => {
            setPending(c.id);
            setErr("");
            signIn(c).catch((e) => setErr(e.message)).finally(() => setPending(""));
          }}>Sign in</Button>} />
      ))}
      <div className="mt-2"><ErrorText>{err}</ErrorText></div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <a className={buttonClass("secondary")} href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Add a connector</a>
        <Button variant="ghost" onClick={() => openMcp().catch((e) => setErr(e.message))}>Open /mcp in Sessions</Button>
      </div>
    </Section>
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
  const [browsing, setBrowsing] = useState(false);

  useEffect(() => {
    if (setup && !cfg) {
      setCfg(setup.config);
      setArgs(setup.config.claude_args.join(" "));
      setBrowsing(!setup.config.repo);
    }
  }, [setup, cfg]);

  if (!setup || !cfg) return <div className="container-3xl pt-14"><SkeletonRows n={4} /></div>;

  const set = (p: Partial<Config>) => { setCfg({ ...cfg, ...p }); setSaved(""); };
  const pick = async (repo: string) => {
    set({ repo });
    setBrowsing(false);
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
  const failing = setup.checks.filter((c) => !c.ok);
  const name = (p: string) => p.split("/").filter(Boolean).pop() ?? p;
  const parent = (p: string) => p.split("/").slice(0, -1).join("/");

  return (
    <div className="container-3xl">
      <PageHeader title="Settings" sub="MyBoard works on one project at a time. Pick it, and the agents can start." />

      <Section label="Setup" aside={<span className={cn("font-[450]", failing.length ? "text-red-600" : "text-content-muted")}>
        {failing.length ? `${failing.length} to do` : "Ready"}</span>}>
        {setup.checks.map((c) => (
          <Row key={c.id} wrap icon={<Status ok={c.ok} />} title={c.label} description={c.fix || undefined} />
        ))}
      </Section>

      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Section label="Project">
          {cfg.repo && !browsing ? (
            <Row icon={<Icon name="github" />} title={name(cfg.repo)} meta={<span className="font-mono text-xs">{parent(cfg.repo)}</span>}
              description={`Pull requests to ${cfg.base}. Tests: ${cfg.test || "not set"}`}
              aside={<Button variant="ghost" onClick={() => setBrowsing(true)}>Change</Button>} />
          ) : (
            <>
              <p className="mb-2 text-content-secondary">Git repos on this Mac, newest first. Picking one fills in the branch and test command.</p>
              <div className="max-h-96 overflow-y-auto">
                {(repos ?? []).map((r) => (
                  <Row key={r} onClick={() => pick(r)} active={r === cfg.repo} icon={<Icon name="github" />} title={name(r)}
                    meta={<span className="font-mono text-xs">{parent(r)}</span>} />
                ))}
              </div>
              <div className="mt-4">
                <Field label="Or type a path">
                  <Input value={cfg.repo} placeholder="~/code/my-app" onChange={(e) => set({ repo: e.target.value })}
                    onBlur={() => cfg.repo && pick(cfg.repo)} />
                </Field>
              </div>
            </>
          )}
          <Card className="mt-6">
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
          </Card>
        </Section>

        <Section label="Agents">
          <Card>
            <div className="flex flex-col gap-4">
              <Field label="Claude Code arguments"
                hint="Added to every agent run. bypassPermissions lets agents run tests and git without asking. They work only in your repo and their own worktrees.">
                <Input className="font-mono" value={args} onChange={(e) => { setArgs(e.target.value); setSaved(""); }} />
              </Field>
              <Field label="What the Assistant reads for Today" hint="Your connectors and what matters to you. It only reads.">
                <Textarea rows={3} value={cfg.assistant_notes} onChange={(e) => set({ assistant_notes: e.target.value })} />
              </Field>
            </div>
          </Card>
        </Section>

        <div className="mb-12 flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy}>Save settings</Button>
          {saved && <p role="status" className="text-content-secondary">{saved}</p>}
          <ErrorText>{err}</ErrorText>
          <span className="ml-auto type-body-sm text-content-muted">Stored in <code>{setup.home}/myboard.toml</code> <Dot /> port {cfg.port}</span>
        </div>
      </form>

      <Connectors />
    </div>
  );
}
