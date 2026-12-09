import type { ReactNode } from "react";
import { api, usePoll, type Item } from "./api";
import { Card } from "./Board";

type Row = Record<string, any>;
type Day = {
  headline?: string; must_do?: Row[]; needs_you?: Row[]; waiting_on?: Row[]; plan?: Row[];
  notes?: string; sources?: Record<string, string>; written_at?: string;
};

function Link({ href, children }: { href?: string; children: ReactNode }) {
  return href ? <a href={href} target="_blank">{children}</a> : <>{children}</>;
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export function Today() {
  const [data, reload] = usePoll<{ date: string; day: Day | null }>("/today", 30000);
  const [items] = usePoll<Item[]>("/items", 10000);
  const day = data?.day ?? null;
  const mine = (items ?? []).filter((i) => i.needs_you);
  const refresh = () => api("/agents/assistant/run", "POST").then(() => alert("The Assistant is writing your day."));
  const toggle = async (n: number) => {
    if (!day?.must_do) return;
    const must_do = day.must_do.map((m, k) => (k === n ? { ...m, done: !m.done } : m));
    await api("/today", "PUT", { ...day, must_do });
    reload();
  };
  const doneCount = day?.must_do?.filter((m) => m.done).length ?? 0;
  return (
    <>
      <header>
        <h1>{greeting()}</h1>
        <span className="muted">{data?.date}{day?.written_at && ` · written ${day.written_at}`}</span>
        <button className="right" onClick={refresh}>Refresh my day</button>
      </header>
      {day?.headline && <div className="headline">{day.headline}</div>}
      {!day && <p className="empty">No brief yet today. Turn on the Assistant on the Agents page, or press Refresh my day.</p>}
      <div className="today">
        <div>
          {!!day?.must_do?.length && (
            <section className="panel">
              <h3>Must do <span className="muted">{doneCount}/{day.must_do.length}</span></h3>
              {day.must_do.map((m, n) => (
                <label key={n} className={`check ${m.done ? "done" : ""}`}>
                  <input type="checkbox" checked={!!m.done} onChange={() => toggle(n)} />
                  <span><Link href={m.link}>{m.title}</Link> <span className="muted">{m.why}</span></span>
                </label>
              ))}
            </section>
          )}
          <section className="panel">
            <h3>On the board <span className="muted">{mine.length} need you</span></h3>
            {mine.length === 0 && <p className="muted">Nothing on the board waits for you.</p>}
            {mine.map((i) => <Card key={i.id} i={i} />)}
          </section>
        </div>
        <div>
          {!!day?.needs_you?.length && (
            <section className="panel">
              <h3>Needs you</h3>
              {day.needs_you.map((r, n) => (
                <div key={n} className="line">
                  <span className="tag">{r.source}</span> <b>{r.who}</b> <Link href={r.link}>{r.what}</Link>
                  {r.next && <div className="muted">→ {r.next}</div>}
                </div>
              ))}
            </section>
          )}
          {!!day?.waiting_on?.length && (
            <section className="panel">
              <h3>Waiting on others</h3>
              {day.waiting_on.map((r, n) => (
                <div key={n} className="line"><b>{r.who}</b> <Link href={r.link}>{r.what}</Link> <span className="muted">{r.since}</span></div>
              ))}
            </section>
          )}
          {day?.notes && <section className="panel"><h3>Worth knowing</h3><div className="text">{day.notes}</div></section>}
        </div>
        <div>
          {!!day?.plan?.length && (
            <section className="panel">
              <h3>Plan</h3>
              {day.plan.map((p, n) => <div key={n} className="line"><span className="time">{p.time}</span> {p.title}</div>)}
            </section>
          )}
          {day?.sources && (
            <section className="panel">
              <h3>Sources</h3>
              {Object.entries(day.sources).map(([k, v]) => <div key={k} className="line"><b>{k}</b> <span className="muted">{v}</span></div>)}
            </section>
          )}
        </div>
      </div>
    </>
  );
}
