import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, usePoll } from "./api";

type Session = { alive: boolean; info: { id: number; title: string; cwd: string; cmd: string; created: number } };

function Term({ id }: { id: number }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const term = new Terminal({ fontSize: 13, cursorBlink: true, theme: { background: "#0f1115" } });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el.current!);
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/sessions/${id}/ws`);
    ws.binaryType = "arraybuffer";
    const resize = () => {
      fit.fit();
      if (ws.readyState === 1) ws.send(JSON.stringify({ r: [term.cols, term.rows] }));
    };
    ws.onopen = resize;
    ws.onmessage = (m) => term.write(new Uint8Array(m.data as ArrayBuffer));
    const sub = term.onData((d) => ws.readyState === 1 && ws.send(JSON.stringify({ i: d })));
    const ro = new ResizeObserver(resize);
    ro.observe(el.current!);
    term.focus();
    return () => { ro.disconnect(); sub.dispose(); ws.close(); term.dispose(); };
  }, [id]);
  return <div className="term" ref={el} />;
}

export function Sessions() {
  const [list, reload] = usePoll<Session[]>("/sessions", 5000);
  const [cur, setCur] = useState<number | null>(null);
  const [cwd, setCwd] = useState("");
  const start = async (cmd: string) => {
    const s = await api<{ id: number }>("/sessions", "POST", { cmd, cwd });
    reload();
    setCur(s.id);
  };
  const end = async (id: number) => {
    await api(`/sessions/${id}`, "DELETE");
    if (cur === id) setCur(null);
    reload();
  };
  const active = cur ?? list?.[0]?.info.id ?? null;
  return (
    <div className="sessions">
      <aside>
        <input placeholder="Folder (default: repo)" value={cwd} onChange={(e) => setCwd(e.target.value)} />
        <div className="row">
          <button className="primary" onClick={() => start("claude")}>+ Claude</button>
          <button onClick={() => start("shell")}>+ Shell</button>
        </div>
        {list?.map((s) => (
          <div key={s.info.id} className={`line session ${s.info.id === active ? "on" : ""}`} onClick={() => setCur(s.info.id)}>
            <b>{s.info.title}</b> {!s.alive && <span className="tag">ended</span>}
            <button className="x" onClick={(e) => { e.stopPropagation(); end(s.info.id); }}>×</button>
            <div className="muted small">{s.info.cwd}</div>
          </div>
        ))}
        {list?.length === 0 && <p className="muted">No sessions. Start Claude Code in your repo or any folder.</p>}
      </aside>
      {active !== null ? <Term key={active} id={active} /> : <div className="term empty" />}
    </div>
  );
}
