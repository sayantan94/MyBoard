import { useState, type ReactNode } from "react";
import { api, usePoll, fl, ago, STAGE_LABEL, type Item, type Event } from "./api";
import { Button, ConfirmButton, Markdown, Empty, ErrorText, Input, PageHeader, Panel, Skeleton, Switch, Tag, Textarea, cn, surface } from "./ui";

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
    <a
      href={`#/item/${i.id}`}
      className={cn(surface, "block p-3 hover:bg-fill-subtle", i.needs_you && "ring-content-accent/40")}
    >
      <div className="flex items-center gap-1.5">
        <span className="type-code text-content-secondary">{fl(i.id)}</span>
        {i.kind === "epic" && <Tag>epic</Tag>}
        {i.lease && <Tag tone="inverse">{i.lease}</Tag>}
        <span className="ml-auto type-body-sm text-content-muted tabular-nums">{ago(i.updated)}</span>
      </div>
      <p className="mt-1.5 line-clamp-3">{i.title}</p>
      {i.needs_you && (
        <p className="mt-1.5 type-body-sm text-content-accent">{i.question ? "Question for you" : STAGE_LABEL[i.stage]}</p>
      )}
      {i.blocked_by.length > 0 && (
        <p className="mt-1 type-body-sm text-content-secondary">Waits on {i.blocked_by.map(fl).join(", ")}</p>
      )}
    </a>
  );
}

function NewIntake({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [auto, setAuto] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    try {
      await api("/items", "POST", { title, body, auto_ok: auto });
      onDone();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Panel title="New intake" className="mb-6">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="flex flex-col gap-1.5">
          <span className="type-body-sm text-content-secondary">What do you want built?</span>
          <Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add CSV export to reports" />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="type-body-sm text-content-secondary">Details</span>
          <Textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)}
            placeholder="Links, constraints, what done looks like. The Planner reads this and the code." />
        </label>
        <Switch checked={auto} onChange={setAuto} label="Approve specs without asking me" />
        <ErrorText>{err}</ErrorText>
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={!title.trim()}>Create intake</Button>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Panel>
  );
}

export function Board() {
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);
  const [items, reload] = usePoll<Item[]>(`/items${showDone ? "?all=true" : ""}`);
  const [q, setQ] = useState("");
  const shown = (items ?? []).filter((i) => !q || `${fl(i.id)} ${i.title}`.toLowerCase().includes(q.toLowerCase()));
  const cols = COLUMNS.filter(([n]) => showDone || n !== "Done");
  return (
    <div className="container-7xl">
      <PageHeader
        title="Board"
        aside={
          <>
            <Input aria-label="Search items" className="w-56" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
            <Switch checked={showDone} onChange={setShowDone} label="Show done" />
            {!adding && <Button variant="primary" onClick={() => setAdding(true)}>New intake</Button>}
          </>
        }
      />
      {adding && <NewIntake onDone={() => { setAdding(false); reload(); }} onCancel={() => setAdding(false)} />}
      {items && items.length === 0 && !adding && (
        <Empty text="The board is empty. Describe what you want built, and the Planner takes it from there."
          action={<Button variant="primary" onClick={() => setAdding(true)}>New intake</Button>} />
      )}
      {(!items || items.length > 0) && (
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(13rem,1fr))]">
          {cols.map(([name, stages]) => {
            const col = shown.filter((i) => stages.includes(i.stage));
            return (
              <section key={name} aria-label={name} className="flex min-h-32 flex-col gap-2 rounded-xl bg-surface-subtle p-2">
                <h2 className="flex items-center gap-2 px-1.5 pt-1 pb-0.5 text-sm font-medium">
                  {name} <span className="text-content-muted tabular-nums">{items ? col.length : ""}</span>
                </h2>
                {!items && <Skeleton className="h-20" />}
                {col.map((i) => <Card key={i.id} i={i} />)}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Actions() {
  const [items] = usePoll<Item[]>("/items");
  const mine = (items ?? []).filter((i) => i.needs_you);
  return (
    <div className="container-3xl">
      <PageHeader title="Actions" sub="Specs to approve, questions to answer and PRs to review." />
      {!items && <Skeleton className="h-24" />}
      {items && mine.length === 0 && (
        <Empty text="Nothing waits for you." action={<a className="text-content-accent" href="#/board">Open the board</a>} />
      )}
      <div className="flex flex-col gap-2">{mine.map((i) => <Card key={i.id} i={i} />)}</div>
    </div>
  );
}

type Detail = { item: Item; parent: Item | null; events: Event[]; children: Item[] };

export function ItemPage({ id }: { id: number }) {
  const [data, reload, loadErr] = usePoll<Detail>(`/items/${id}`);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (loadErr) return <div className="container-3xl pt-10"><ErrorText>{loadErr}</ErrorText></div>;
  if (!data) return <div className="container-3xl pt-10"><Skeleton className="h-40" /></div>;
  const { item: i, parent, events, children } = data;
  const open = !["done", "dropped"].includes(i.stage);
  const act = async (action: string) => {
    setBusy(true);
    setErr("");
    try {
      await api(`/items/${id}/act`, "POST", { action, body: text });
      setText("");
      reload();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="container-3xl">
      <PageHeader
        title={i.title}
        sub={
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="type-code">{fl(i.id)}</span>
            <Tag>{i.kind}</Tag>
            <Tag tone={i.needs_you ? "accent" : "neutral"}>{STAGE_LABEL[i.stage]}</Tag>
            {i.lease && <Tag tone="inverse">{i.lease} working</Tag>}
            {parent && <>· part of <a className="text-content-accent" href={`#/item/${parent.id}`}>{fl(parent.id)} {parent.title}</a></>}
          </span>
        }
      />
      <div className="flex flex-col gap-6">
        {(i.needs_you || open) && (
          <Panel className={cn(i.needs_you && "ring-content-accent/40")}>
            {i.question && <p className="mb-3"><span className="font-medium text-content-accent">Question · </span>{i.question}</p>}
            {i.stage === "spec_review" && !i.question && <p className="mb-3">The spec below is ready for your review.</p>}
            {i.stage === "pr" && <p className="mb-3">Review and merge the PR on GitHub, or ask for changes here.</p>}
            <label className="sr-only" htmlFor="reply">{i.question ? "Your answer" : "Comment"}</label>
            <Textarea id="reply" rows={3} value={text} onChange={(e) => setText(e.target.value)}
              placeholder={i.question ? "Your answer" : "A comment or instruction for the agents"} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {i.question && <Button variant="primary" disabled={busy} onClick={() => act("answer")}>Answer</Button>}
              {i.stage === "spec_review" && <Button variant="primary" disabled={busy} onClick={() => act("approve")}>Approve spec</Button>}
              {i.stage === "pr" && <Button disabled={busy || !text.trim()} onClick={() => act("changes")}>Request changes</Button>}
              <Button disabled={busy || !text.trim()} onClick={() => act("comment")}>Comment</Button>
              {open && (
                <span className="ml-auto">
                  <ConfirmButton label="Drop" title={`Drop ${fl(i.id)}?`} confirm="Drop item" disabled={busy}
                    description="Agents stop working on it. Its PR, if any, stays open on GitHub." onConfirm={() => act("drop")} />
                </span>
              )}
            </div>
            <div className="mt-2"><ErrorText>{err}</ErrorText></div>
          </Panel>
        )}

        {i.pr_url && (
          <p>Pull request <a className="break-all text-content-accent" href={i.pr_url} target="_blank" rel="noreferrer">{i.pr_url}</a></p>
        )}
        {i.blocked_by.length > 0 && (
          <p className="text-content-secondary">Waits on {i.blocked_by.map((b) => (
            <a key={b} className="mr-2 type-code text-content-accent" href={`#/item/${b}`}>{fl(b)}</a>
          ))}</p>
        )}
        {i.body && <Section title="Description"><Prose text={i.body} /></Section>}
        {i.spec && <Section title="Spec"><Prose text={i.spec} /></Section>}
        {children.length > 0 && (
          <Section title="Stories">
            <ul className={cn(surface, "divide-y divide-line")}>
              {children.map((c) => (
                <li key={c.id}>
                  <a href={`#/item/${c.id}`} className="flex items-center gap-2 px-4 py-3 hover:bg-fill-subtle">
                    <span className="type-code text-content-secondary">{fl(c.id)}</span>
                    <span className="min-w-0 truncate">{c.title}</span>
                    <span className="ml-auto"><Tag tone={c.needs_you ? "accent" : "neutral"}>{STAGE_LABEL[c.stage]}</Tag></span>
                  </a>
                </li>
              ))}
            </ul>
          </Section>
        )}
        <Section title="Timeline">
          <ol className="flex flex-col">
            {events.slice().reverse().map((e) => (
              <li key={e.id} className="border-b border-line py-3">
                <div className="flex items-center gap-2 type-body-sm text-content-secondary">
                  <span className="font-medium text-content-primary">{e.actor}</span>
                  <Tag>{e.kind}</Tag>
                  <span className="ml-auto tabular-nums">{ago(e.created)}</span>
                </div>
                {e.body && <Markdown text={e.body} className="mt-1" />}
              </li>
            ))}
          </ol>
        </Section>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="type-h2 mb-3">{title}</h2>
      {children}
    </section>
  );
}

function Prose({ text }: { text: string }) {
  return <Markdown text={text} className={cn(surface, "p-4")} />;
}
