import { useState } from "react";
import { api, usePoll, ago, fl } from "./api";
import { useSetup } from "./Settings";
import { Button, ErrorText, Input, PageHeader, Panel, Sheet, Skeleton, Switch, Tag, cn, surface } from "./ui";

type Agent = { role: string; enabled: boolean; every_min: number; slots: number; last_start: number };
type Run = { id: number; role: string; slot: string; item: number | null; started: number; ended: number | null; status: string };

const ABOUT: Record<string, string> = {
  planner: "Turns intakes into stories.",
  refiner: "Reads the code and writes a spec per story.",
  worker: "Builds a ready story in its own worktree and opens a draft PR.",
  reconciler: "Moves PR items by their GitHub state. No model calls.",
  assistant: "Writes your day to the Today page. Read only.",
};
const SINGLE = ["reconciler", "assistant"];
const TONE: Record<string, "neutral" | "accent" | "danger" | "inverse"> = {
  running: "inverse", ok: "neutral", failed: "danger", timeout: "danger", lost: "danger", stopped: "neutral",
};

function AgentCard({ a, busy, reload, blocked }: { a: Agent; busy: number; reload: () => void; blocked: boolean }) {
  const [err, setErr] = useState("");
  const call = (p: Promise<unknown>) => p.then(() => { setErr(""); reload(); }, (e) => setErr(e.message));
  const save = (p: Partial<Agent>) => call(api(`/agents/${a.role}`, "PUT", { ...a, ...p }));
  return (
    <Panel
      title={<span className="capitalize">{a.role}</span>}
      aside={<>{busy > 0 && <Tag tone="inverse">{busy} running</Tag>}<Switch checked={a.enabled} onChange={(v) => save({ enabled: v })} label="Auto" /></>}
      className={cn(!a.enabled && "bg-fill-subtle")}
    >
      <p className="text-content-secondary">{ABOUT[a.role]}</p>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-content-secondary">
          Every
          <Input type="number" min={1} className="w-16 tabular-nums" value={a.every_min}
            onChange={(e) => save({ every_min: Number(e.target.value) })} />
          min
        </label>
        {!SINGLE.includes(a.role) && (
          <label className="flex items-center gap-2 text-content-secondary">
            Slots
            <Input type="number" min={1} max={8} className="w-16 tabular-nums" value={a.slots}
              onChange={(e) => save({ slots: Number(e.target.value) })} />
          </label>
        )}
        <Button className="ml-auto" disabled={blocked} onClick={() => call(api(`/agents/${a.role}/run`, "POST"))}>Run now</Button>
      </div>
      {blocked && <p className="mt-3 type-body-sm text-content-secondary">Waits for a project. <a className="text-content-accent" href="#/settings">Pick one in Settings</a></p>}
      <p className="mt-3 type-body-sm text-content-muted tabular-nums">Last start {a.last_start ? `${ago(a.last_start)} ago` : "never"}</p>
      <ErrorText>{err}</ErrorText>
    </Panel>
  );
}

export function Agents() {
  const [data, reload] = usePoll<{ agents: Agent[]; runs: Run[]; running: number[] }>("/agents", 3000);
  const [cfg] = useSetup();
  const repoOk = cfg?.checks.find((c) => c.id === "repo")?.ok ?? true;
  const [log, setLog] = useState<{ id: number; text: string } | null>(null);
  const showLog = async (id: number) => setLog({ id, text: await api<string>(`/runs/${id}/log`) });
  return (
    <div className="container-7xl">
      <PageHeader
        title="Agents"
        sub={cfg && (
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            <span>Project <code className="type-code text-content-primary">{cfg.config.repo || "not set"}</code></span>
            <span>Base <code className="type-code text-content-primary">{cfg.config.base}</code></span>
            <span>Tests <code className="type-code text-content-primary">{cfg.config.test || "not set"}</code></span>
            <a className="text-content-accent" href="#/settings">Change settings</a>
          </span>
        )}
      />
      {!data && <Skeleton className="h-40" />}
      {data && (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {data.agents.map((a) => (
              <AgentCard key={a.role} a={a} reload={reload} blocked={!repoOk && ["planner", "refiner", "worker"].includes(a.role)}
                busy={data.runs.filter((r) => r.role === a.role && data.running.includes(r.id)).length} />
            ))}
          </div>
          <h2 className="type-h2 mt-10 mb-3">Runs</h2>
          {data.runs.length === 0 ? (
            <p className="text-content-secondary">No runs yet. Use Run now on a role above.</p>
          ) : (
            <div className={cn(surface, "overflow-x-auto")}>
              <table className="w-full text-left tabular-nums">
                <thead className="type-body-sm text-content-secondary">
                  <tr className="border-b border-line">
                    {["Run", "Role", "Slot", "Item", "Started", "Took", "Status", ""].map((h) => (
                      <th key={h} scope="col" className="px-4 py-2.5 font-normal">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.runs.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2 type-code">#{r.id}</td>
                      <td className="px-4 py-2 capitalize">{r.role}</td>
                      <td className="px-4 py-2 type-code">{r.slot}</td>
                      <td className="px-4 py-2">{r.item ? <a className="type-code text-content-accent" href={`#/item/${r.item}`}>{fl(r.item)}</a> : ""}</td>
                      <td className="px-4 py-2 text-content-secondary">{ago(r.started)} ago</td>
                      <td className="px-4 py-2 text-content-secondary">{r.ended ? `${Math.max(1, Math.round((r.ended - r.started) / 60000))} min` : ""}</td>
                      <td className="px-4 py-2"><Tag tone={TONE[r.status] ?? "neutral"}>{r.status}</Tag></td>
                      <td className="px-4 py-2">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" onClick={() => showLog(r.id)}>Log</Button>
                          {data.running.includes(r.id) && (
                            <Button size="sm" variant="danger" onClick={() => api(`/runs/${r.id}/stop`, "POST").then(reload)}>Stop</Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <Sheet open={!!log} onClose={() => setLog(null)} title={log ? `Run #${log.id}` : ""}
        actions={log && <Button size="md" onClick={() => showLog(log.id)}>Reload</Button>}>
        <pre className="type-code break-words whitespace-pre-wrap">{log?.text || "Nothing logged yet."}</pre>
      </Sheet>
    </div>
  );
}
