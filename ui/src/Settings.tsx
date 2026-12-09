import { useEffect, useState } from "react";
import { api, usePoll, type Project } from "./api";
import { Button, Card, Dot, ErrorText, Field, Icon, Input, PageHeader, Row, Section, SkeletonRows, Textarea, buttonClass, cn } from "./ui";

export type Check = { id: string; ok: boolean; label: string; fix: string };
export type Config = { roots: string[]; claude_args: string[]; timeout_min: number; assistant_notes: string; port: number };
export type Setup = { config: Config; home: string; checks: Check[]; ready: boolean };
type Connector = { id: string; name: string; kind: string; target: string; ok: boolean; status: string };

export function useSetup(ms = 30000) {
  return usePoll<Setup>("/setup", ms);
}

/** Projects found under the scanned folders, without the ones the last scan did not find. */
export function useProjects(ms = 60000) {
  const [list, reload] = usePoll<Project[]>("/projects", ms);
  return [list?.filter((p) => !p.missing), reload] as const;
}

function Status({ ok }: { ok: boolean }) {
  return <Icon name={ok ? "done" : "ready"} className={ok ? "" : "text-danger"} />;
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

function ProjectRow({ p, onSaved }: { p: Project; onSaved: () => void }) {
  const [edit, setEdit] = useState<Project | null>(null);
  const [err, setErr] = useState("");
  const save = async () => {
    try {
      await api("/projects", "PUT", edit);
      setEdit(null);
      onSaved();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const where = p.path.split("/").slice(0, -1).join("/");
  return (
    <div>
      <Row
        wrap
        icon={<Icon name="github" />}
        title={p.name}
        meta={<span className="font-mono text-xs">{where}</span>}
        description={p.remote
          ? <>{p.remote}<Dot />PRs to {p.base}<Dot />{p.test ? <code>{p.test}</code> : "no test command"}</>
          : <span className="text-danger">No GitHub remote, so the Worker cannot open a pull request</span>}
        aside={!edit && <Button variant="ghost" onClick={() => setEdit(p)}>Edit</Button>}
      />
      {edit && (
        <form className="flex flex-col gap-4 border-b border-line py-4 pl-13" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Base branch"><Input value={edit.base} onChange={(e) => setEdit({ ...edit, base: e.target.value })} /></Field>
            <Field label="Test command"><Input className="font-mono" value={edit.test} placeholder="npm test" onChange={(e) => setEdit({ ...edit, test: e.target.value })} /></Field>
            <Field label="Build command"><Input className="font-mono" value={edit.build} placeholder="Optional" onChange={(e) => setEdit({ ...edit, build: e.target.value })} /></Field>
          </div>
          <ErrorText>{err}</ErrorText>
          <div className="flex gap-2">
            <Button type="submit" variant="primary">Save</Button>
            <Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  );
}

function Folders({ setup, onChange }: { setup: Setup; onChange: () => void }) {
  const [projects, reloadProjects] = useProjects();
  const [add, setAdd] = useState("");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const saveRoots = async (roots: string[]) => {
    setBusy(true);
    setErr("");
    try {
      await api("/config", "PUT", { ...setup.config, roots });
      setAdd("");
      onChange();
      reloadProjects();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const rescan = async () => {
    setBusy(true);
    try { await api("/projects/scan", "POST"); reloadProjects(); onChange(); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };
  const roots = setup.config.roots;
  const shown = (projects ?? []).filter((p) => !q || p.path.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <Section label="Folders to scan" count={roots.length}>
        <p className="mb-2 max-w-prose text-content-secondary">
          MyBoard finds every git repo under these folders, and you can give the agents work in any of them.
          It looks again every ten minutes.
        </p>
        {roots.map((r) => (
          <Row key={r} icon={<Icon name="intake" />} title={<span className="font-mono text-xs">{r}</span>}
            meta={`${(projects ?? []).filter((p) => p.path.startsWith(r.replace(/\/$/, "") + "/") || p.path === r).length} repos`}
            aside={<Button variant="ghost" disabled={busy} onClick={() => saveRoots(roots.filter((x) => x !== r))}>Remove</Button>} />
        ))}
        <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); saveRoots([...roots, add]); }}>
          <Input aria-label="Folder to scan" className="max-w-sm font-mono" placeholder="~/code" value={add} onChange={(e) => setAdd(e.target.value)} />
          <Button type="submit" variant="primary" disabled={busy || !add.trim()}>Add folder</Button>
        </form>
        <div className="mt-2"><ErrorText>{err}</ErrorText></div>
      </Section>

      <Section label="Projects" count={projects?.length}
        aside={<>
          {(projects?.length ?? 0) > 8 && <Input aria-label="Search projects" className="h-8 w-48 py-0" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />}
          <Button variant="ghost" disabled={busy} onClick={rescan}>{busy ? "Scanning" : "Scan now"}</Button>
        </>}>
        {!projects && <SkeletonRows n={3} />}
        {projects?.length === 0 && <p className="border-b border-line pt-3 pb-4 text-content-secondary">No git repos found yet. Add the folder your code lives in.</p>}
        {shown.map((p) => <ProjectRow key={p.path} p={p} onSaved={reloadProjects} />)}
      </Section>
    </>
  );
}

export function Settings() {
  const [setup, reload] = useSetup(60000);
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

  if (!setup || !cfg) return <div className="container-page pt-14"><SkeletonRows n={4} /></div>;

  const set = (p: Partial<Config>) => { setCfg({ ...cfg, ...p }); setSaved(""); };
  const save = async () => {
    setBusy(true);
    setErr("");
    try {
      // Folders save on their own; keep whatever they are now.
      await api("/config", "PUT", { ...cfg, roots: setup.config.roots, claude_args: args.split(/\s+/).filter(Boolean) });
      reload();
      setSaved("Saved. Agents use these settings from their next run.");
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const failing = setup.checks.filter((c) => !c.ok);

  return (
    <div className="container-page">
      <PageHeader title="Settings" sub="Point MyBoard at the folders your code lives in. Every repo there becomes a project." />

      <Section label="Setup" aside={<span className={cn("font-[450]", failing.length ? "text-danger" : "text-content-muted")}>
        {failing.length ? `${failing.length} to do` : "Ready"}</span>}>
        {setup.checks.map((c) => (
          <Row key={c.id} wrap icon={<Status ok={c.ok} />} title={c.label} description={c.fix || undefined} />
        ))}
      </Section>

      <Folders setup={setup} onChange={reload} />

      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Section label="Agents">
          <Card>
            <div className="flex flex-col gap-4">
              <Field label="Claude Code arguments"
                hint="Added to every agent run. bypassPermissions lets agents run tests and git without asking. They work only in the item's repo and their own worktrees.">
                <Input className="font-mono" value={args} onChange={(e) => { setArgs(e.target.value); setSaved(""); }} />
              </Field>
              <Field label="Run time limit" hint="Minutes before a run is stopped.">
                <Input type="number" min={5} className="w-28 tabular-nums" value={cfg.timeout_min}
                  onChange={(e) => set({ timeout_min: Number(e.target.value) })} />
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
