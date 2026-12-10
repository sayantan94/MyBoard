import { useState, type ReactNode } from "react";
import { api, usePoll, fl, ago, projectName, STAGE_LABEL, type Item, type Event } from "./api";
import { useProjects } from "./Settings";
import {
  Button, Card, ConfirmButton, Dot, Empty, ErrorText, Field, Icon, Input, Markdown, PageHeader, Row, Section,
  Select, SkeletonRows, Switch, Textarea, cn,
} from "./ui";

export function stageIcon(i: Item) {
  if (i.question) return "question";
  return ({ intake: "intake", planned: "plan", spec: "spec", spec_review: "spec", ready: "ready", building: "building",
    changes: "building", pr: "pr", done: "done", dropped: "dropped" } as Record<string, string>)[i.stage] ?? "ready";
}

/** One line on what happens next, in plain words. */
export function nextStep(i: Item) {
  if (i.question) return `Question: ${i.question}`;
  switch (i.stage) {
    case "intake": return i.lease ? "The Planner is splitting it into stories" : "Waits for the Planner";
    case "planned": return "Stories are on their way";
    case "spec": return i.lease ? "The Refiner is writing the spec" : "Waits for the Refiner";
    case "spec_review": return "Spec ready: approve it, or send it back to the Refiner with what to change";
    case "ready": return i.blocked_by.length ? `Waits on ${i.blocked_by.map(fl).join(", ")}` : "Waits for a Worker";
    case "building": return "The Worker is building it";
    case "changes": return "The Worker is making your changes";
    case "pr": return "Pull request ready for your review";
    case "done": return "Done";
    default: return STAGE_LABEL[i.stage] ?? i.stage;
  }
}

export function ItemRow({ i, wrap, hideProject }: { i: Item; wrap?: boolean; hideProject?: boolean }) {
  return (
    <Row
      wrap={wrap}
      href={`#/item/${i.id}`}
      icon={<Icon name={stageIcon(i)} />}
      tone={i.needs_you ? "accent" : undefined}
      title={i.title}
      meta={<>{!hideProject && i.project && <>{projectName(i.project)}<Dot /></>}<span className="font-mono text-xs">{fl(i.id)}</span>{i.lease && <><Dot />{i.lease}</>}<Dot /><span className="tabular-nums">{ago(i.updated)}</span></>}
      description={nextStep(i)}
    />
  );
}

function NewIntake({ project: initial, onDone, onCancel }: { project: string; onDone: () => void; onCancel: () => void }) {
  const [projects] = useProjects();
  const [project, setProject] = useState(initial || localStorage.getItem("project") || "");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [auto, setAuto] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    try {
      await api("/items", "POST", { title, body, auto_ok: auto, project });
      localStorage.setItem("project", project);
      onDone();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <Card className="mb-10">
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Project">
          {projects?.length === 0 ? (
            <span className="text-content-secondary">No projects yet. <a className="text-content-accent" href="#/settings">Add the folder your code lives in</a>.</span>
          ) : (
            <Select value={project} onChange={(e) => setProject(e.target.value)} required>
              <option value="" disabled>Pick a repo</option>
              {projects?.map((p) => <option key={p.path} value={p.path}>{p.name}  ({p.path})</option>)}
            </Select>
          )}
        </Field>
        <Field label="What do you want built?">
          <Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Fix the failing type check on main" />
        </Field>
        <Field label="Details" hint="Links, constraints, what done looks like. The Planner reads this and your code.">
          <Textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <Switch checked={auto} onChange={setAuto} label="Approve specs without asking me" />
        <ErrorText>{err}</ErrorText>
        <div className="flex gap-2">
          <Button type="submit" variant="primary" disabled={!title.trim() || !project}>Create intake</Button>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

const GROUPS: [string, (i: Item) => boolean][] = [
  ["Needs you", (i) => i.needs_you],
  ["In progress", (i) => !!i.lease || ["planned", "spec", "building", "changes"].includes(i.stage)],
  ["Up next", (i) => ["intake", "ready"].includes(i.stage)],
  ["Done", (i) => ["done", "dropped"].includes(i.stage)],
];

export function Board() {
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);
  const [items, reload] = usePoll<Item[]>(`/items${showDone ? "?all=true" : ""}`);
  const [q, setQ] = useState("");
  const [only, setOnly] = useState(() => localStorage.getItem("boardProject") ?? "");
  const pick = (p: string) => { setOnly(p); localStorage.setItem("boardProject", p); };
  const used = [...new Set((items ?? []).map((i) => i.project).filter(Boolean))].sort((a, b) => projectName(a).localeCompare(projectName(b)));
  const shown = (items ?? []).filter((i) => (!only || i.project === only) && (!q || `${fl(i.id)} ${i.title}`.toLowerCase().includes(q.toLowerCase())));
  const seen = new Set<number>();
  const groups = GROUPS.map(([label, test]) => {
    const rows = shown.filter((i) => !seen.has(i.id) && test(i));
    rows.forEach((i) => seen.add(i.id));
    return [label, rows] as const;
  });
  return (
    <div className="container-page">
      <PageHeader
        title="Board"
        sub="Everything you asked for, ordered by who acts next."
        aside={!adding && <Button variant="primary" onClick={() => setAdding(true)}>New intake</Button>}
      />
      {adding && <NewIntake project={only} onDone={() => { setAdding(false); reload(); }} onCancel={() => setAdding(false)} />}
      {items && items.length > 0 && (
        <div className="mb-8 flex flex-wrap items-center gap-3">
          {used.length > 1 && (
            <Select aria-label="Project" className="w-52" value={only} onChange={(e) => pick(e.target.value)}>
              <option value="">All projects</option>
              {used.map((p) => <option key={p} value={p}>{projectName(p)}</option>)}
            </Select>
          )}
          <Input aria-label="Search items" className="max-w-56" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          <Switch checked={showDone} onChange={setShowDone} label="Show done" />
        </div>
      )}
      {!items && <SkeletonRows />}
      {items && items.length === 0 && !adding && (
        <Empty text="Nothing here yet. Describe what you want built, and the agents take it from there."
          action={<Button variant="primary" onClick={() => setAdding(true)}>New intake</Button>} />
      )}
      {groups.filter(([, rows]) => rows.length > 0).map(([label, rows]) => (
        <Section key={label} label={label} count={rows.length}>
          {rows.map((i) => <ItemRow key={i.id} i={i} hideProject={!!only || used.length < 2} />)}
        </Section>
      ))}
      {items && items.length > 0 && shown.length === 0 && <p className="text-content-secondary">No item matches “{q}”.</p>}
    </div>
  );
}

export function Actions() {
  const [items] = usePoll<Item[]>("/items");
  const mine = (items ?? []).filter((i) => i.needs_you);
  return (
    <div className="container-page">
      <PageHeader title="Actions" sub="Specs to approve, questions to answer and pull requests to review." />
      {!items && <SkeletonRows />}
      {items && mine.length === 0 && (
        <Empty text="Nothing waits for you." action={<a className="font-[450] text-content-accent" href="#/board">Open the board</a>} />
      )}
      {mine.length > 0 && <Section label="Waiting for you" count={mine.length}>{mine.map((i) => <ItemRow key={i.id} i={i} />)}</Section>}
    </div>
  );
}

type Detail = { item: Item; parent: Item | null; events: Event[]; children: Item[] };

export function ItemPage({ id }: { id: number }) {
  const [data, reload, loadErr] = usePoll<Detail>(`/items/${id}`);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<string | null>(null);
  if (loadErr) return <div className="container-page pt-14"><ErrorText>{loadErr}</ErrorText></div>;
  if (!data) return <div className="container-page pt-14"><SkeletonRows /></div>;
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
  const crumbs: [string, string?][] = [["Board", "#/board"]];
  if (parent) crumbs.push([fl(parent.id), `#/item/${parent.id}`]);
  crumbs.push([fl(i.id)]);
  return (
    <div className="container-page">
      <PageHeader
        crumbs={crumbs}
        title={i.title}
        sub={
          <span className="flex flex-wrap items-center">
            <Icon name={stageIcon(i)} className={i.needs_you ? "mr-1.5 text-content-accent" : "mr-1.5"} />
            <span className={i.needs_you ? "text-content-accent" : ""}>{STAGE_LABEL[i.stage]}</span>
            {i.project && <><Dot /><span title={i.project}>{projectName(i.project)}</span></>}
            <Dot /><span className="capitalize">{i.kind}</span>
            {i.lease && <><Dot />{i.lease} is working on it</>}
            {i.auto_ok && <><Dot />specs auto-approved</>}
          </span>
        }
      />

      {(i.needs_you || open) && (
        <Card className="mb-10">
          <div className="flex flex-col gap-3">
            {i.question && <p><span className="font-[450] text-content-accent">Question</span> <span className="text-content-primary">{i.question}</span></p>}
            {!i.question && <p className="text-content-secondary">{nextStep(i)}.</p>}
            <Field label={i.question ? "Your answer" : ["spec_review", "pr"].includes(i.stage) ? "Changes or a question for the agent" : "Note"}>
              <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
            <ErrorText>{err}</ErrorText>
            <div className="flex flex-wrap items-center gap-2">
              {i.question && <Button variant="primary" disabled={busy || !text.trim()} onClick={() => act("answer")}>Answer</Button>}
              {i.stage === "spec_review" && !i.question && <Button variant="primary" disabled={busy} onClick={() => act("approve")}>Approve spec</Button>}
              {i.stage === "spec_review" && !i.question && <Button disabled={busy || !text.trim()} onClick={() => act("changes")}>Send to Refiner</Button>}
              {i.stage === "pr" && <Button disabled={busy || !text.trim()} onClick={() => act("changes")}>Send to Worker</Button>}
              <Button variant="ghost" disabled={busy || !text.trim()} onClick={() => act("comment")} title="Adds a note to the timeline without starting an agent">Add note</Button>
              {open && (
                <span className="ml-auto">
                  <ConfirmButton label="Drop" title={`Drop ${fl(i.id)}?`} confirm="Drop item" disabled={busy}
                    description="Agents stop working on it. Its pull request, if any, stays open on GitHub." onConfirm={() => act("drop")} />
                </span>
              )}
            </div>
          </div>
        </Card>
      )}

      {i.pr_url && (
        <Section label="Pull request">
          <Row href={i.pr_url} icon={<Icon name="pr" />} title={i.pr_url.replace("https://github.com/", "")} description="Review and merge on GitHub" />
        </Section>
      )}
      {i.blocked_by.length > 0 && (
        <Section label="Waits on">
          {i.blocked_by.map((b) => <Row key={b} href={`#/item/${b}`} icon={<Icon name="wait" />} title={fl(b)} />)}
        </Section>
      )}
      {children.length > 0 && <Section label="Stories" count={children.length}>{children.map((c) => <ItemRow key={c.id} i={c} />)}</Section>}
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          i.spec ? ["spec", "Spec", <Card className="p-6"><Markdown text={i.spec} /></Card>] : null,
          i.body ? ["request", "Request", <Card className="p-6"><Markdown text={i.body} /></Card>] : null,
          ["activity", `Activity ${events.length}`, <ol>{events.slice().reverse().map((e) => <TimelineEntry key={e.id} e={e} />)}</ol>],
        ]}
      />
    </div>
  );
}

type Tab = [string, string, ReactNode] | null;

/** Spec, request and activity share one place; the first tab that exists opens. */
function Tabs({ value, onChange, tabs }: { value: string | null; onChange: (v: string) => void; tabs: Tab[] }) {
  const list = tabs.filter((t): t is [string, string, ReactNode] => !!t);
  const cur = list.find((t) => t[0] === value) ?? list[0];
  return (
    <section className="mb-10">
      <div role="tablist" className="mb-4 flex gap-5 border-b border-line">
        {list.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={k === cur[0]} onClick={() => onChange(k)}
            className={cn("-mb-px border-b-2 pb-2 font-[450] transition-colors",
              k === cur[0] ? "border-content-primary text-content-primary" : "border-transparent text-content-muted hover:text-content-secondary")}>
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{cur[2]}</div>
    </section>
  );
}

function TimelineEntry({ e }: { e: Event }): ReactNode {
  return (
    <li className="border-b border-line pt-3 pb-4">
      <div className="flex items-center gap-1.5 font-[450]">
        <span>{e.actor === "you" ? "You" : e.actor}</span>
        <span className="text-content-muted">{e.kind}</span>
        <span className="ml-auto text-content-muted tabular-nums">{ago(e.created)}</span>
      </div>
      {e.body && <Markdown text={e.body} className="mt-1 text-content-secondary" />}
    </li>
  );
}
