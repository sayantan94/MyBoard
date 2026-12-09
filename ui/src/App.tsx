import { useEffect, useState } from "react";
import { Today } from "./Today";
import { Board, Actions, ItemPage } from "./Board";
import { Agents } from "./Agents";
import { Sessions } from "./Sessions";
import { Settings, useSetup } from "./Settings";
import { usePoll, type Item } from "./api";
import { cn } from "./ui";
import { ThemeSwitch } from "./theme";

const NAV = [
  ["today", "Today"],
  ["board", "Board"],
  ["actions", "Actions"],
  ["agents", "Agents"],
  ["sessions", "Sessions"],
  ["settings", "Settings"],
] as const;

function useHash() {
  const read = () => location.hash.slice(2) || "today";
  const [h, setH] = useState(read);
  useEffect(() => {
    const f = () => setH(read());
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  return h;
}

function Logo() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <rect x="2.5" y="2.5" width="4" height="11" rx="1" />
      <rect x="9.5" y="2.5" width="4" height="6" rx="1" />
    </svg>
  );
}

export function App() {
  const [page, arg] = useHash().split("/");
  const [items] = usePoll<Item[]>("/items", 10000);
  const waiting = items?.filter((i) => i.needs_you).length ?? 0;
  const [setup] = useSetup();
  const todo = setup?.checks.filter((c) => !c.ok) ?? [];
  const current = page === "item" ? "board" : page;
  return (
    <div className="flex h-dvh flex-col">
      <header className="shrink-0 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <div className="container-5xl flex h-12 items-center gap-6">
          <a href="#/today" className="inline-flex shrink-0 items-center gap-2 font-[450]"><Logo />MyBoard</a>
          <nav aria-label="Main" className="-mx-2 flex min-w-0 items-center overflow-x-auto">
            {NAV.map(([k, label]) => (
              <a
                key={k}
                href={`#/${k}`}
                aria-current={current === k ? "page" : undefined}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 font-[450]",
                  current === k ? "text-content-primary" : "text-content-secondary hover:text-content-primary",
                )}
              >
                {label}
                {k === "actions" && waiting > 0 && (
                  <span className="text-content-accent tabular-nums" aria-label={`${waiting} waiting`}>{waiting}</span>
                )}
              </a>
            ))}
          </nav>
          <div className="ml-auto"><ThemeSwitch /></div>
        </div>
      </header>
      {setup && !setup.ready && page !== "settings" && (
        <div className="container-page mt-4">
          <div>
          <a href="#/settings" role="status" className="flex items-center gap-3 rounded-lg bg-fill-accent px-3 py-2.5 text-content-accent">
            <span className="font-[450]">Finish setup to start the agents</span>
            <span className="min-w-0 truncate opacity-80">{todo[0]?.label}{todo.length > 1 && ` and ${todo.length - 1} more`}</span>
            <span className="ml-auto shrink-0 font-[450]">Settings</span>
          </a>
          </div>
        </div>
      )}
      <main className={cn("min-h-0 flex-1", page === "sessions" ? "flex" : "overflow-y-auto pb-24")}>
        {page === "today" && <Today />}
        {page === "board" && <Board />}
        {page === "actions" && <Actions />}
        {page === "item" && <ItemPage id={Number(arg)} />}
        {page === "agents" && <Agents />}
        {page === "sessions" && <Sessions key={arg} initial={arg ? Number(arg) : undefined} />}
        {page === "settings" && <Settings />}
      </main>
    </div>
  );
}
