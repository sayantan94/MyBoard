import { useEffect, useRef, useState } from "react";
import { api, ago, usePoll, type Item } from "./api";
import { ItemRow } from "./Board";
import { Button, Checkbox, Dot, Empty, ErrorText, Icon, Markdown, PageHeader, Row, Section, Sheet, SkeletonRows } from "./ui";

type Rec = Record<string, any>;
type Day = {
  headline?: string; must_do?: Rec[]; needs_you?: Rec[]; waiting_on?: Rec[]; plan?: Rec[];
  notes?: string; sources?: Record<string, string>; written_at?: string;
};
type Run = { id: number; role: string; started: number; ended: number | null; status: string };

const SOURCE_ICON: Record<string, string> = { github: "github", mail: "mail", email: "mail", chat: "chat", slack: "chat", board: "spec", calendar: "calendar" };

const SOURCE_NAME: Record<string, string> = { github: "GitHub", mail: "Mail", email: "Mail", board: "Board", calendar: "Calendar", chat: "Chat", slack: "Slack" };

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function Spinner() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 motion-safe:animate-spin" fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="8" r="6" className="opacity-25" />
      <path d="M14 8a6 6 0 00-6-6" strokeLinecap="round" />
    </svg>
  );
}

/** The Assistant's latest run: whether it is writing the brief now, and how the last one ended. */
function useAssistant(onDone: () => void) {
  const [data, reload] = usePoll<{ runs: Run[]; running: number[] }>("/agents", 3000);
  const run = data?.runs.find((r) => r.role === "assistant");
  const live = !!run && !!data?.running.includes(run.id);
  const was = useRef(live);
  useEffect(() => {
    if (was.current && !live) onDone();
    was.current = live;
  }, [live, onDone]);
  return { run, live, reload };
}

export function Today() {
  const [data, reloadDay] = usePoll<{ date: string; day: Day | null }>("/today", 30000);
  const [items] = usePoll<Item[]>("/items", 10000);
  const { run, live, reload: reloadRuns } = useAssistant(reloadDay);
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState("");
  const [log, setLog] = useState<string | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);

  const day = data?.day ?? null;
  const mine = (items ?? []).filter((i) => i.needs_you);
  const busy = starting || live;
  const failed = run && !live && ["failed", "timeout", "lost"].includes(run.status);

  const refresh = async () => {
    setErr("");
    setStarting(true);
    try {
      await api("/agents/assistant/run", "POST");
      reloadRuns();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setStarting(false);
    }
  };
  const showLog = async () => run && setLog(await api<string>(`/runs/${run.id}/log`));
  const toggle = async (n: number, done: boolean) => {
    if (!day?.must_do) return;
    const must_do = day.must_do.map((m, k) => (k === n ? { ...m, done } : m));
    await api("/today", "PUT", { ...day, must_do });
    reloadDay();
  };
  const sources = Object.entries(day?.sources ?? {});
  const unread = sources.filter(([, v]) => !/^read/i.test(v));
  const date = data?.date ? new Date(`${data.date}T12:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }) : "";
  const elapsed = run ? Math.max(0, Math.floor((Date.now() - run.started) / 1000)) : 0;

  return (
    <div className="container-page">
      <div className="wide">
        <PageHeader
          title={greeting()}
          sub={<span>{date}{day?.written_at && <><Dot />brief written at <span className="tabular-nums">{day.written_at}</span></>}</span>}
          aside={
            <Button onClick={refresh} disabled={busy} aria-busy={busy}>
              {busy ? <Spinner /> : <Icon name="run" />}
              {busy ? "Writing your day" : "Refresh my day"}
            </Button>
          }
        />
      </div>

      {(live || failed || err) && (
        <div role="status" className="wide -mt-4 mb-10 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface-subtle px-3 py-2.5">
          {live && <>
            <Spinner />
            <span className="font-[450]">The Assistant is reading your board, GitHub, mail and calendar</span>
            <span className="text-content-secondary tabular-nums">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</span>
            <span className="text-content-secondary">This page updates when it finishes, usually in 2 to 5 minutes.</span>
          </>}
          {failed && <>
            <Icon name="dropped" className="text-danger" />
            <span className="font-[450]">The last refresh {run!.status === "timeout" ? "timed out" : "failed"}</span>
            <span className="text-content-secondary">{ago(run!.started)} ago. The brief below is the previous one.</span>
          </>}
          {err && <ErrorText>{err}</ErrorText>}
          {run && <button type="button" onClick={showLog} className="ml-auto font-[450] text-content-accent">View log</button>}
        </div>
      )}

      {!data && <SkeletonRows />}

      {data && !day && !busy && (
        <Section label="Your day">
          <Empty text="No brief yet today. The Assistant reads your board, GitHub, mail and calendar, then writes it here."
            action={<Button variant="primary" onClick={refresh}>Write my day</Button>} />
        </Section>
      )}

      <div className="wide grid gap-x-14 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0">
          {day?.headline && <p className="mb-12 max-w-prose text-lg leading-snug font-[450] text-pretty">{day.headline}</p>}

          {!!day?.must_do?.length && (
            <Section label="Must do" count={day.must_do.filter((m) => !m.done).length}>
              {day.must_do.map((m, n) => (
                <Checkbox key={n} checked={!!m.done} onChange={(v) => toggle(n, v)}>
                  <span className="block font-[450]">{m.link ? <a href={m.link} target="_blank" rel="noreferrer" className="hover:underline">{m.title}</a> : m.title}</span>
                  {m.why && <span className="block text-content-secondary">{m.why}</span>}
                </Checkbox>
              ))}
            </Section>
          )}

          {!!day?.needs_you?.length && (
            <Section label="Needs you" count={day.needs_you.length}>
              {day.needs_you.map((r, n) => (
                <Row key={n} wrap href={r.link || undefined} icon={<Icon name={SOURCE_ICON[r.source] ?? "chat"} />}
                  title={r.what} meta={<>{r.who}{r.source && <><Dot />{r.source}</>}</>}
                  description={r.next ? `Next: ${r.next}` : undefined} />
              ))}
            </Section>
          )}

          <Section label="On the board" count={mine.length}>
            {items && mine.length === 0 && (
              <Empty text="Nothing on the board waits for you." action={<a className="font-[450] text-content-accent" href="#/board">Add work</a>} />
            )}
            {mine.map((i) => <ItemRow key={i.id} i={i} wrap />)}
          </Section>
        </div>

        <aside className="min-w-0">
          {!!day?.plan?.length && (
            <Section label="Plan">
              {day.plan.map((p, n) => (
                <div key={n} className="flex gap-3 border-b border-line pt-3 pb-4">
                  <span className="w-12 shrink-0 text-content-secondary tabular-nums">{p.time}</span>
                  <span className="min-w-0 break-words">{p.title}</span>
                </div>
              ))}
            </Section>
          )}

          {!!day?.waiting_on?.length && (
            <Section label="Waiting on others" count={day.waiting_on.length}>
              {day.waiting_on.map((r, n) => (
                <Row key={n} wrap href={r.link || undefined} title={r.what}
                  description={<>{r.who}{r.since && <><Dot /><span className="tabular-nums">{r.since}</span></>}</>} />
              ))}
            </Section>
          )}

          {day?.notes && <Section label="Worth knowing"><Markdown text={day.notes} className="text-content-secondary [&_strong]:font-[450] [&_strong]:text-content-primary" /></Section>}

          {sources.length > 0 && (
            <Section label="Sources">
              {sources.map(([k, v]) => {
                const ok = /^read/i.test(v);
                return (
                  <div key={k} className="flex items-start gap-2 border-b border-line pt-3 pb-4">
                    <Icon name={ok ? "done" : "dropped"} className={ok ? "mt-0.5 shrink-0 text-content-secondary" : "mt-0.5 shrink-0 text-danger"} />
                    <span className="min-w-0">
                      <span className="font-[450]">{SOURCE_NAME[k] ?? k[0].toUpperCase() + k.slice(1)}</span>
                      {!ok && <span className="block text-content-secondary">{v.replace(/^not read:?\s*/i, "")}</span>}
                    </span>
                  </div>
                );
              })}
              {unread.length > 0 && <a className="mt-3 inline-block font-[450] text-content-accent" href="#/settings">Connect in Settings</a>}
            </Section>
          )}
        </aside>
      </div>

      <Sheet open={log !== null} onClose={() => setLog(null)} title={run ? `Assistant run #${run.id}` : "Log"}
        actions={<Button onClick={showLog}>Reload</Button>}>
        <pre className="type-code break-words whitespace-pre-wrap">{log || "Nothing logged yet."}</pre>
      </Sheet>
    </div>
  );
}
