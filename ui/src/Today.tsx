import { useState, type ReactNode } from "react";
import { api, usePoll, type Item } from "./api";
import { Card } from "./Board";
import { Button, Checkbox, Markdown, Empty, ErrorText, PageHeader, Panel, Skeleton, Tag } from "./ui";

type Row = Record<string, any>;
type Day = {
  headline?: string; must_do?: Row[]; needs_you?: Row[]; waiting_on?: Row[]; plan?: Row[];
  notes?: string; sources?: Record<string, string>; written_at?: string;
};

function Link({ href, children }: { href?: string; children: ReactNode }) {
  return href ? <a className="hover:text-content-accent" href={href} target="_blank" rel="noreferrer">{children}</a> : <>{children}</>;
}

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
      setStatus("The Assistant is writing your day. It shows here when done.");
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
  const doneCount = day?.must_do?.filter((m) => m.done).length ?? 0;
  return (
    <div className="container-7xl">
      <PageHeader
        title={greeting()}
        sub={data ? <span className="tabular-nums">{data.date}{day?.written_at && ` · brief written at ${day.written_at}`}</span> : " "}
        aside={<Button onClick={refresh}>Refresh my day</Button>}
      />
      {(status || err) && <div className="-mt-3 mb-4">{status && <p role="status" className="text-content-secondary">{status}</p>}<ErrorText>{err}</ErrorText></div>}
      {!data && <Skeleton className="h-28" />}
      {day?.headline && <p className="type-h2 mb-8 max-w-3xl">{day.headline}</p>}
      {data && !day && (
        <div className="mb-6">
          <Empty text="No brief yet today. The Assistant reads the board, GitHub and your connectors, then writes it here."
            action={<Button variant="primary" onClick={refresh}>Write my day</Button>} />
        </div>
      )}
      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div className="flex flex-col gap-4">
          {!!day?.must_do?.length && (
            <Panel title="Must do" aside={<span className="type-body-sm text-content-secondary tabular-nums">{doneCount} of {day.must_do.length}</span>}>
              {day.must_do.map((m, n) => (
                <Checkbox key={n} checked={!!m.done} onChange={(v) => toggle(n, v)}>
                  <Link href={m.link}>{m.title}</Link>
                  {m.why && <span className="block type-body-sm text-content-secondary">{m.why}</span>}
                </Checkbox>
              ))}
            </Panel>
          )}
          <Panel title="On the board" aside={<span className="type-body-sm text-content-secondary tabular-nums">{mine.length} need you</span>}>
            {mine.length === 0 ? (
              <p className="text-content-secondary">Nothing on the board waits for you. <a className="text-content-accent" href="#/board">Add work</a></p>
            ) : (
              <div className="flex flex-col gap-2">{mine.map((i) => <Card key={i.id} i={i} />)}</div>
            )}
          </Panel>
        </div>
        <div className="flex flex-col gap-4">
          {!!day?.needs_you?.length && (
            <Panel title="Needs you">
              <ul className="divide-y divide-line">
                {day.needs_you.map((r, n) => (
                  <li key={n} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-2">
                      {r.source && <Tag>{r.source}</Tag>}
                      <span className="font-medium">{r.who}</span>
                    </div>
                    <p className="mt-1"><Link href={r.link}>{r.what}</Link></p>
                    {r.next && <p className="type-body-sm text-content-secondary">Next: {r.next}</p>}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {!!day?.waiting_on?.length && (
            <Panel title="Waiting on others">
              <ul className="divide-y divide-line">
                {day.waiting_on.map((r, n) => (
                  <li key={n} className="flex gap-2 py-2.5 first:pt-0 last:pb-0">
                    <span className="font-medium">{r.who}</span>
                    <span className="min-w-0 flex-1"><Link href={r.link}>{r.what}</Link></span>
                    <span className="type-body-sm text-content-secondary tabular-nums">{r.since}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {day?.notes && <Panel title="Worth knowing"><Markdown text={day.notes} /></Panel>}
        </div>
        <div className="flex flex-col gap-4">
          {!!day?.plan?.length && (
            <Panel title="Plan">
              <ol className="flex flex-col gap-2">
                {day.plan.map((p, n) => (
                  <li key={n} className="flex gap-3">
                    <span className="w-12 shrink-0 type-code leading-5 text-content-secondary tabular-nums">{p.time}</span>
                    <span>{p.title}</span>
                  </li>
                ))}
              </ol>
            </Panel>
          )}
          {day?.sources && (
            <Panel title="Sources">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                {Object.entries(day.sources).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-content-secondary">{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
