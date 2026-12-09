import { useState } from "react";
import { api, usePoll, ago, fl } from "./api";
import { useSetup } from "./Settings";
import { Button, Dot, ErrorText, Field, Icon, Input, PageHeader, Row, Section, Sheet, SkeletonRows, Switch } from "./ui";

type Agent = { role: string; enabled: boolean; every_min: number; slots: number; last_start: number };
type Run = { id: number; role: string; slot: string; item: number | null; started: number; ended: number | null; status: string };

const ABOUT: Record<string, string> = {
  planner: "Turns each intake into stories",
  refiner: "Reads the code and writes a spec for each story",
  worker: "Builds a ready story in its own worktree and opens a draft PR",
  reconciler: "Moves stories by their PR state on GitHub. No model calls",
  assistant: "Writes your day to the Today page. Read only",
};
const SINGLE = ["reconciler", "assistant"];
const REPO_ROLES = ["planner", "refiner", "worker"];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const mins = (ms: number) => `${Math.max(1, Math.round(ms / 60000))} min`;

function AgentRow({ a, running, blocked, reload }: { a: Agent; running: number; blocked: boolean; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const call = (p: Promise<unknown>) => p.then(() => { setErr(""); reload(); }, (e) => setErr(e.message));
  const save = (p: Partial<Agent>) => call(api(`/agents/${a.role}`, "PUT", { ...a, ...p }));
  const schedule = a.enabled ? `every ${a.every_min} min` : "manual";
  return (
    <div>
      <Row
        onClick={() => setOpen(!open)}
        icon={<Icon name="agent" />}
        title={cap(a.role)}
        meta={<>{running > 0 ? <span className="text-content-primary">{running} running</span> : schedule}
          {!SINGLE.includes(a.role) && <><Dot />{a.slots} {a.slots === 1 ? "slot" : "slots"}</>}</>}
        description={blocked ? "Waits for a project in Settings" : ABOUT[a.role]}
        aside={<>
          <Switch checked={a.enabled} onChange={(v) => save({ enabled: v })} label="Auto" />
          <Button variant="ghost" disabled={blocked} onClick={() => call(api(`/agents/${a.role}/run`, "POST"))}>
            <Icon name="run" />Run now
          </Button>
        </>}
      />
      {open && (
        <div className="flex flex-wrap items-end gap-4 border-b border-line py-4 pl-13">
          <Field label="Every (minutes)">
            <Input type="number" min={1} className="w-28 tabular-nums" value={a.every_min} onChange={(e) => save({ every_min: Number(e.target.value) })} />
          </Field>
          {!SINGLE.includes(a.role) && (
            <Field label="Slots">
              <Input type="number" min={1} max={8} className="w-28 tabular-nums" value={a.slots} onChange={(e) => save({ slots: Number(e.target.value) })} />
            </Field>
          )}
          <p className="pb-2.5 text-content-secondary">Last started {a.last_start ? `${ago(a.last_start)} ago` : "never"}.</p>
        </div>
      )}
      <ErrorText>{err}</ErrorText>
    </div>
  );
}

function runLine(r: Run, live: boolean) {
  if (live) return `Running for ${mins(Date.now() - r.started)}`;
  const took = r.ended ? ` after ${mins(r.ended - r.started)}` : "";
  const what = { ok: "Finished", failed: "Failed", timeout: "Timed out", stopped: "Stopped", lost: "Lost when the server stopped" }[r.status] ?? r.status;
  return `${what}${took}, ${ago(r.started)} ago`;
}

export function Agents() {
  const [data, reload] = usePoll<{ agents: Agent[]; runs: Run[]; running: number[] }>("/agents", 3000);
  const [setup] = useSetup();
  const repoOk = setup?.checks.find((c) => c.id === "repo")?.ok ?? true;
  const [log, setLog] = useState<{ id: number; text: string } | null>(null);
  const showLog = async (id: number) => setLog({ id, text: await api<string>(`/runs/${id}/log`) });
  return (
    <div className="container-3xl">
      <PageHeader
        title="Agents"
        sub={setup && (
          <span>
            Working on <code>{setup.config.repo || "no project"}</code> <Dot /> base <code>{setup.config.base}</code>{" "}
            <Dot /> <a className="text-content-accent" href="#/settings">Change</a>
          </span>
        )}
      />
      {!data && <SkeletonRows n={5} />}
      {data && (
        <>
          <Section label="Roles">
            {data.agents.map((a) => (
              <AgentRow key={a.role} a={a} reload={reload} blocked={!repoOk && REPO_ROLES.includes(a.role)}
                running={data.runs.filter((r) => r.role === a.role && data.running.includes(r.id)).length} />
            ))}
          </Section>
          <Section label="Runs" count={data.runs.length}>
            {data.runs.length === 0 && <p className="border-b border-line pt-3 pb-4 text-content-secondary">No runs yet. Use Run now on a role.</p>}
            {data.runs.map((r) => {
              const live = data.running.includes(r.id);
              const bad = ["failed", "timeout", "lost"].includes(r.status);
              return (
                <Row
                  key={r.id}
                  icon={<Icon name={live ? "run" : bad ? "dropped" : "done"} className={bad ? "text-red-600" : ""} />}
                  title={<>{cap(r.role)}{r.item && <> on <a className="hover:underline" href={`#/item/${r.item}`}>{fl(r.item)}</a></>}</>}
                  meta={<><span className="tabular-nums">#{r.id}</span><Dot />{r.slot}</>}
                  description={runLine(r, live)}
                  aside={<>
                    <Button variant="ghost" onClick={() => showLog(r.id)}>Log</Button>
                    {live && <Button variant="danger" onClick={() => api(`/runs/${r.id}/stop`, "POST").then(reload)}>Stop</Button>}
                  </>}
                />
              );
            })}
          </Section>
        </>
      )}
      <Sheet open={!!log} onClose={() => setLog(null)} title={log ? `Run #${log.id}` : ""}
        actions={log && <Button onClick={() => showLog(log.id)}>Reload</Button>}>
        <pre className="type-code break-words whitespace-pre-wrap">{log?.text || "Nothing logged yet."}</pre>
      </Sheet>
    </div>
  );
}
