import { useState } from "react";
import { api, usePoll, fl, ago, STAGE_LABEL, type Item, type Event } from "./api";

const COLUMNS: [string, string[]][] = [
  ["Intake", ["intake", "planned"]],
  ["Spec", ["spec", "spec_review"]],
  ["Ready", ["ready"]],
  ["Building", ["building", "changes"]],
  ["Review", ["pr"]],
  ["Done", ["done", "dropped"]],
];

export function Card({ i }: { i: Item }) {
  return (
    <a className={`card ${i.needs_you ? "you" : ""}`} href={`#/item/${i.id}`}>
      <div className="row">
        <span className="id">{fl(i.id)}</span>
        <span className="tag">{i.kind}</span>
        {i.lease && <span className="tag run">{i.lease}</span>}
        <span className="muted right">{ago(i.updated)}</span>
      </div>
      <div className="title">{i.title}</div>
      {i.needs_you && <div className="you-line">{i.question ? "Question for you" : STAGE_LABEL[i.stage]}</div>}
      {i.blocked_by.length > 0 && <div className="muted">waits on {i.blocked_by.map(fl).join(", ")}</div>}
    </a>
  );
}

function NewIntake({ done }: { done: () => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [auto, setAuto] = useState(false);
  const [open, setOpen] = useState(false);
  if (!open) return <button className="primary" onClick={() => setOpen(true)}>+ New intake</button>;
  const save = async () => {
    await api("/items", "POST", { title, body, auto_ok: auto });
    setTitle(""); setBody(""); setOpen(false); done();
  };
  return (
    <div className="panel form">
      <input autoFocus placeholder="What do you want built?" value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea rows={6} placeholder="Details, links, constraints. The Planner reads this and the code." value={body}
        onChange={(e) => setBody(e.target.value)} />
      <label><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Auto-approve specs</label>
      <div className="row">
        <button className="primary" disabled={!title.trim()} onClick={save}>Create</button>
        <button onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}

export function Board() {
  const [showDone, setShowDone] = useState(false);
  const [items, reload] = usePoll<Item[]>(`/items${showDone ? "?all=true" : ""}`);
  const [q, setQ] = useState("");
  const shown = (items ?? []).filter((i) => !q || `${fl(i.id)} ${i.title}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <header>
        <h1>Board</h1>
        <input className="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <label><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show done</label>
        <NewIntake done={reload} />
      </header>
      <div className="columns">
        {COLUMNS.filter(([n]) => showDone || n !== "Done").map(([name, stages]) => {
          const col = shown.filter((i) => stages.includes(i.stage));
          return (
            <section key={name} className="column">
              <h3>{name} <span className="muted">{col.length}</span></h3>
              {col.map((i) => <Card key={i.id} i={i} />)}
            </section>
          );
        })}
      </div>
    </>
  );
}

export function Actions() {
  const [items] = usePoll<Item[]>("/items");
  const mine = (items ?? []).filter((i) => i.needs_you);
  return (
    <>
      <header><h1>Actions</h1><span className="muted">Everything that waits for you</span></header>
      {items && mine.length === 0 && <p className="empty">Nothing needs you. The fleet is on it.</p>}
      <div className="list">{mine.map((i) => <Card key={i.id} i={i} />)}</div>
    </>
  );
}

export function ItemPage({ id }: { id: number }) {
  const [data, reload, err] = usePoll<{ item: Item; parent: Item | null; events: Event[]; children: Item[] }>(`/items/${id}`);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  if (err) return <p className="error">{err}</p>;
  if (!data) return null;
  const { item: i, parent, events, children } = data;
  const act = async (action: string) => {
    setBusy(action);
    try { await api(`/items/${id}/act`, "POST", { action, body: text }); setText(""); reload(); }
    catch (e: any) { alert(e.message); }
    finally { setBusy(""); }
  };
  return (
    <div className="item">
      <header>
        <h1><span className="id">{fl(i.id)}</span> {i.title}</h1>
        <span className="tag">{i.kind}</span>
        <span className={`tag ${i.needs_you ? "you" : ""}`}>{STAGE_LABEL[i.stage]}</span>
        {i.lease && <span className="tag run">{i.lease} working</span>}
      </header>
      {parent && <p className="muted">Part of <a href={`#/item/${parent.id}`}>{fl(parent.id)} {parent.title}</a></p>}

      {(i.needs_you || !["done", "dropped"].includes(i.stage)) && (
        <div className={`panel ${i.needs_you ? "you" : ""}`}>
          {i.question && <p className="question"><b>Question:</b> {i.question}</p>}
          {i.stage === "spec_review" && !i.question && <p>The spec below is ready for your review.</p>}
          {i.stage === "pr" && <p>Review and merge the PR on GitHub, or ask for changes here.</p>}
          <textarea rows={3} placeholder={i.question ? "Your answer" : "Comment or instruction for the agents"}
            value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row">
            {i.question && <button className="primary" disabled={!!busy} onClick={() => act("answer")}>Answer</button>}
            {i.stage === "spec_review" && <button className="primary" disabled={!!busy} onClick={() => act("approve")}>Approve spec</button>}
            {i.stage === "pr" && <button disabled={!!busy || !text.trim()} onClick={() => act("changes")}>Request changes</button>}
            <button disabled={!!busy || !text.trim()} onClick={() => act("comment")}>Comment</button>
            <button className="danger right" disabled={!!busy} onClick={() => confirm("Drop this item?") && act("drop")}>Drop</button>
          </div>
        </div>
      )}

      {i.pr_url && <p>PR: <a href={i.pr_url} target="_blank">{i.pr_url}</a></p>}
      {i.blocked_by.length > 0 && <p className="muted">Waits on {i.blocked_by.map((b) => <a key={b} href={`#/item/${b}`}>{fl(b)} </a>)}</p>}
      {i.body && <><h3>Description</h3><div className="text">{i.body}</div></>}
      {i.spec && <><h3>Spec</h3><div className="text">{i.spec}</div></>}
      {children.length > 0 && (
        <><h3>Stories</h3><div className="list">{children.map((c) => (
          <a key={c.id} className="line" href={`#/item/${c.id}`}>
            <span className="id">{fl(c.id)}</span> {c.title} <span className={`tag ${c.needs_you ? "you" : ""}`}>{STAGE_LABEL[c.stage]}</span>
          </a>))}</div></>
      )}
      <h3>Timeline</h3>
      <div className="timeline">
        {events.slice().reverse().map((e) => (
          <div key={e.id} className="event">
            <span className="muted">{ago(e.created)}</span> <b>{e.actor}</b> <span className="tag">{e.kind}</span>
            <div className="text">{e.body}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
