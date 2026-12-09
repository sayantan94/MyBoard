import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, usePoll } from "./api";
import { Button, ErrorText, Input, Tag, cn, surface } from "./ui";

type Session = { alive: boolean; info: { id: number; title: string; cwd: string; cmd: string; created: number } };

const THEME = {
  background: "#ffffff", foreground: "#151515", cursor: "#151515", cursorAccent: "#ffffff",
  selectionBackground: "#e5f0ff", black: "#151515", brightBlack: "#757575", white: "#e5e5e5", brightWhite: "#ffffff",
};

function Term({ id }: { id: number }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const term = new Terminal({
      fontSize: 13, fontFamily: '"JetBrains Mono Variable", ui-monospace, monospace', cursorBlink: false, theme: THEME,
    });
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
  return <div ref={el} className="h-full w-full" />;
}

export function Sessions({ initial }: { initial?: number }) {
  const [list, reload] = usePoll<Session[]>("/sessions", 5000);
  const [cur, setCur] = useState<number | null>(initial ?? null);
  const [cwd, setCwd] = useState("");
  const [err, setErr] = useState("");
  const start = async (cmd: string) => {
    setErr("");
    try {
      const s = await api<{ id: number }>("/sessions", "POST", { cmd, cwd });
      reload();
      setCur(s.id);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const end = async (id: number) => {
    await api(`/sessions/${id}`, "DELETE");
    if (cur === id) setCur(null);
    reload();
  };
  const active = cur ?? list?.[0]?.info.id ?? null;
  return (
    <div className="container-7xl flex min-h-0 flex-1 flex-col gap-4 py-6 md:flex-row">
      <aside className="flex w-full shrink-0 flex-col gap-3 md:w-72">
        <h1 className="type-h2">Sessions</h1>
        <label className="flex flex-col gap-1.5">
          <span className="type-body-sm text-content-secondary">Folder</span>
          <Input placeholder="Your repo" value={cwd} onChange={(e) => setCwd(e.target.value)} />
        </label>
        <div className="flex gap-2">
          <Button variant="primary" onClick={() => start("claude")}>New Claude</Button>
          <Button onClick={() => start("shell")}>New shell</Button>
        </div>
        <ErrorText>{err}</ErrorText>
        <ul className="flex min-h-0 flex-col gap-1 overflow-y-auto">
          {list?.map((s) => (
            <li key={s.info.id} className={cn("flex items-start gap-1 rounded-lg", s.info.id === active ? "bg-fill-strong" : "hover:bg-fill-subtle")}>
              <button type="button" onClick={() => setCur(s.info.id)} aria-current={s.info.id === active ? "true" : undefined}
                className="min-w-0 flex-1 px-3 py-2 text-left">
                <span className="flex items-center gap-2">
                  <span className="truncate">{s.info.title}</span>
                  {!s.alive && <Tag>ended</Tag>}
                </span>
                <span className="block truncate type-code text-content-secondary">{s.info.cwd}</span>
              </button>
              <Button size="sm" variant="ghost" aria-label={`End ${s.info.title}`} className="mt-1.5 mr-1.5" onClick={() => end(s.info.id)}>
                <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M3 3l6 6M9 3l-6 6" />
                </svg>
              </Button>
            </li>
          ))}
        </ul>
      </aside>
      <div className={cn(surface, "min-h-80 min-w-0 flex-1 overflow-hidden p-3")}>
        {active !== null ? (
          <Term key={active} id={active} />
        ) : (
          <div className="flex h-full flex-col items-start justify-center gap-3 p-6">
            <p className="text-content-secondary">No sessions yet. Claude Code runs here in your repo and keeps running when you close the tab.</p>
            <Button variant="primary" onClick={() => start("claude")}>New Claude</Button>
          </div>
        )}
      </div>
    </div>
  );
}
