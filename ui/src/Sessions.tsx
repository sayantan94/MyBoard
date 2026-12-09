import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, usePoll } from "./api";
import { Button, ErrorText, Field, Icon, Input, Row, cn } from "./ui";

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
  const short = (p: string) => p.replace(/^\/Users\/[^/]+/, "~");
  return (
    <div className="container-7xl flex min-h-0 flex-1 flex-col gap-6 pt-8 pb-5 md:flex-row">
      <aside className="flex w-full shrink-0 flex-col md:w-72">
        <h1 className="type-h2 mb-4">Sessions</h1>
        <Field label="Folder">
          <Input placeholder="Your project" value={cwd} onChange={(e) => setCwd(e.target.value)} />
        </Field>
        <div className="mt-3 flex gap-2">
          <Button variant="primary" onClick={() => start("claude")}>New Claude</Button>
          <Button onClick={() => start("shell")}>New shell</Button>
        </div>
        <div className="mt-2"><ErrorText>{err}</ErrorText></div>
        <div className="mt-6 min-h-0 overflow-y-auto">
          {list?.map((s) => (
            <Row key={s.info.id} onClick={() => setCur(s.info.id)} active={s.info.id === active}
              icon={<Icon name="terminal" />} title={s.info.title}
              meta={!s.alive ? "ended" : undefined}
              description={short(s.info.cwd)}
              aside={<Button size="sm" variant="ghost" aria-label={`End ${s.info.title}`} onClick={() => end(s.info.id)}>
                <Icon name="dropped" />
              </Button>} />
          ))}
        </div>
      </aside>
      <div className={cn("min-h-80 min-w-0 flex-1 overflow-hidden rounded-lg p-3 ring-1 ring-line")}>
        {active !== null ? (
          <Term key={active} id={active} />
        ) : (
          <div className="flex h-full max-w-md flex-col items-start justify-center gap-3 p-6">
            <p className="text-content-secondary">Claude Code or a shell, in the browser. A session keeps running when you close the tab.</p>
            <Button variant="primary" onClick={() => start("claude")}>New Claude</Button>
          </div>
        )}
      </div>
    </div>
  );
}
