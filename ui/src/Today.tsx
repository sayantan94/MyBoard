import { useState } from "react";
import { api, usePoll, type Item } from "./api";
import { ItemRow } from "./Board";
import { Button, Checkbox, Dot, Empty, ErrorText, Icon, Markdown, PageHeader, Row, Section, SkeletonRows } from "./ui";

type Rec = Record<string, any>;
type Day = {
  headline?: string; must_do?: Rec[]; needs_you?: Rec[]; waiting_on?: Rec[]; plan?: Rec[];
  notes?: string; sources?: Record<string, string>; written_at?: string;
};

const SOURCE_ICON: Record<string, string> = { github: "github", mail: "mail", email: "mail", chat: "chat", slack: "chat", board: "spec", calendar: "calendar" };

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export function Today() {
  const [data, reload] = usePoll<{ date: string; day: Day | null }>("/today", 30000);
  const [items] = usePoll<Item[]>("/items", 10000);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const day = data?.day ?? null;
  const mine = (items ?? []).filter((i) => i.needs_you);
  const refresh = async () => {
    setErr("");
    try {
      await api("/agents/assistant/run", "POST");
      setStatus("The Assistant is writing your day. It appears here in a few minutes.");
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const toggle = async (n: number, done: boolean) => {
    if (!day?.must_do) return;
    const must_do = day.must_do.map((m, k) => (k === n ? { ...m, done } : m));
    await api("/today", "PUT", { ...day, must_do });
    reload();
  };
  const sources = Object.entries(day?.sources ?? {});
  const unread = sources.filter(([, v]) => !/^read/i.test(v));
  const date = data?.date ? new Date(`${data.date}T12:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }) : "";

  return (
    <div className="container-3xl">
      <PageHeader
        title={greeting()}
        sub={<span>{date}{day?.written_at && <> <Dot /> brief written at <span className="tabular-nums">{day.written_at}</span></>}</span>}
        aside={<Button onClick={refresh}>Refresh my day</Button>}
      />
      {(status || err) && <div className="-mt-6 mb-8">{status && <p role="status" className="text-content-secondary">{status}</p>}<ErrorText>{err}</ErrorText></div>}
      {!data && <SkeletonRows />}

      {day?.headline && <p className="type-h2 mb-12 max-w-prose text-pretty">{day.headline}</p>}
      {data && !day && (
        <Section label="Your day">
          <Empty text="No brief yet today. The Assistant reads your board, GitHub, mail and calendar, then writes it here."
            action={<Button variant="primary" onClick={refresh}>Write my day</Button>} />
        </Section>
      )}

      {!!day?.must_do?.length && (
        <Section label="Must do" count={day.must_do.length}>
          {day.must_do.map((m, n) => (
            <Checkbox key={n} checked={!!m.done} onChange={(v) => toggle(n, v)}>
              <span className="block font-[450]">{m.link ? <a href={m.link} target="_blank" rel="noreferrer" className="hover:underline">{m.title}</a> : m.title}</span>
              {m.why && <span className="block text-content-secondary">{m.why}</span>}
            </Checkbox>
          ))}
        </Section>
      )}

      <Section label="On the board" count={mine.length}>
        {items && mine.length === 0 && (
          <Empty text="Nothing on the board waits for you." action={<a className="font-[450] text-content-accent" href="#/board">Add work</a>} />
        )}
        {mine.map((i) => <ItemRow key={i.id} i={i} />)}
      </Section>

      {!!day?.needs_you?.length && (
        <Section label="Needs you" count={day.needs_you.length}>
          {day.needs_you.map((r, n) => (
            <Row key={n} href={r.link || undefined} icon={<Icon name={SOURCE_ICON[r.source] ?? "chat"} />}
              title={r.what} meta={<>{r.who}{r.source && <><Dot />{r.source}</>}</>}
              description={r.next ? `Next: ${r.next}` : undefined} />
          ))}
        </Section>
      )}

      {!!day?.plan?.length && (
        <Section label="Plan">
          {day.plan.map((p, n) => (
            <Row key={n} icon={<span className="font-mono text-xs tabular-nums">{p.time}</span>} title={p.title} />
          ))}
        </Section>
      )}

      {!!day?.waiting_on?.length && (
        <Section label="Waiting on others" count={day.waiting_on.length}>
          {day.waiting_on.map((r, n) => (
            <Row key={n} href={r.link || undefined} icon={<Icon name="wait" />} title={r.what}
              meta={<>{r.who}{r.since && <><Dot /><span className="tabular-nums">{r.since}</span></>}</>} />
          ))}
        </Section>
      )}

      {day?.notes && <Section label="Worth knowing"><Markdown text={day.notes} className="max-w-prose" /></Section>}

      {sources.length > 0 && (
        <p className="type-body-sm text-content-secondary">
          Read {sources.filter(([, v]) => /^read/i.test(v)).map(([k]) => k).join(", ") || "nothing"}.
          {unread.length > 0 && <> Not read: {unread.map(([k, v]) => `${k} (${v})`).join(", ")}. <a className="text-content-accent" href="#/settings">Connect in Settings</a></>}
        </p>
      )}
    </div>
  );
}
