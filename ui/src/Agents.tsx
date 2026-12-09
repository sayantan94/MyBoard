import { useState } from "react";
import { api, usePoll, ago, fl } from "./api";

type Agent = { role: string; enabled: boolean; every_min: number; slots: number; last_start: number };
type Run = { id: number; role: string; slot: string; item: number | null; started: number; ended: number | null; status: string };

const ABOUT: Record<string, string> = {
  planner: "Turns intakes into stories",
  refiner: "Reads the code and writes a spec per story",
  worker: "Builds a ready story in its own worktree and opens a draft PR",
  reconciler: "Moves PR items by their GitHub state; no LLM",
  assistant: "Writes your day to the Today page, read only",
};
const SINGLE = ["reconciler", "assistant"];

function AgentCard({ a, busy, reload }: { a: Agent; busy: number; reload: () => void }) {
  const save = (p: Partial<Agent>) => api(`/agents/${a.role}`, "PUT", { ...a, ...p }).then(reload);
  return (
    <section className={`panel agent ${a.enabled ? "" : "off"}`}>
      <div className="row">
        <h3>{a.role}</h3>
        {busy > 0 && <span className="tag run">{busy} running</span>}
        <label className="right"><input type="checkbox" checked={a.enabled} onChange={(e) => save({ enabled: e.target.checked })} /> Auto</label>
      </div>
      <p className="muted">{ABOUT[a.role]}</p>
      <div className="row">
        every <input type="number" min={1} value={a.every_min} onChange={(e) => save({ every_min: Number(e.target.value) })} /> min
        {!SINGLE.includes(a.role) && (
          <>· slots <input type="number" min={1} max={8} value={a.slots} onChange={(e) => save({ slots: Number(e.target.value) })} /></>
        )}
        <button className="right" onClick={() => api(`/agents/${a.role}/run`, "POST").then(reload)}>Run now</button>
      </div>
      <p className="muted">last start {a.last_start ? ago(a.last_start) + " ago" : "never"}</p>
    </section>
  );
}

export function Agents() {
  const [data, reload] = usePoll<{ agents: Agent[]; runs: Run[]; running: number[] }>("/agents", 3000);
  const [cfg] = usePoll<{ config: Record<string, any>; home: string }>("/config", 60000);
  const [log, setLog] = useState<{ id: number; text: string } | null>(null);
  const showLog = async (id: number) => setLog({ id, text: await api<string>(`/runs/${id}/log`) });
  if (!data) return null;
  return (
    <>
      <header><h1>Agents</h1>
        {cfg && <span className="muted">repo <code>{cfg.config.repo}</code> · base <code>{cfg.config.base}</code> · test <code>{cfg.config.test || "not set"}</code> · edit <code>{cfg.home}/fleet.toml</code></span>}
      </header>
      <div className="agents">
        {data.agents.map((a) => (
          <AgentCard key={a.role} a={a} reload={reload}
            busy={data.runs.filter((r) => r.role === a.role && data.running.includes(r.id)).length} />
        ))}
      </div>
      <h3>Runs</h3>
      <table>
        <thead><tr><th>#</th><th>Role</th><th>Slot</th><th>Item</th><th>Started</th><th>Took</th><th>Status</th><th /></tr></thead>
        <tbody>
          {data.runs.map((r) => (
            <tr key={r.id}>
              <td>{r.id}</td><td>{r.role}</td><td>{r.slot}</td>
              <td>{r.item ? <a href={`#/item/${r.item}`}>{fl(r.item)}</a> : ""}</td>
              <td>{ago(r.started)} ago</td>
              <td>{r.ended ? `${Math.round((r.ended - r.started) / 60000)}m` : ""}</td>
              <td><span className={`tag ${r.status}`}>{r.status}</span></td>
              <td>
                <button onClick={() => showLog(r.id)}>Log</button>
                {data.running.includes(r.id) && <button className="danger" onClick={() => api(`/runs/${r.id}/stop`, "POST").then(reload)}>Stop</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {log && (
        <div className="modal" onClick={() => setLog(null)}>
          <div className="panel" onClick={(e) => e.stopPropagation()}>
            <div className="row"><h3>Run #{log.id}</h3><button className="right" onClick={() => showLog(log.id)}>Reload</button><button onClick={() => setLog(null)}>Close</button></div>
            <pre>{log.text || "(empty so far)"}</pre>
          </div>
        </div>
      )}
    </>
  );
}
