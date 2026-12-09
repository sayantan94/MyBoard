import { useEffect, useState } from "react";
import { Today } from "./Today";
import { Board, Actions, ItemPage } from "./Board";
import { Agents } from "./Agents";
import { Sessions } from "./Sessions";
import { usePoll, type Item } from "./api";
import { cn } from "./ui";

const NAV = [
  ["today", "Today"],
  ["board", "Board"],
  ["actions", "Actions"],
  ["agents", "Agents"],
  ["sessions", "Sessions"],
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

export function App() {
  const [page, arg] = useHash().split("/");
  const [items] = usePoll<Item[]>("/items", 10000);
  const waiting = items?.filter((i) => i.needs_you).length ?? 0;
  const current = page === "item" ? "board" : page;
  return (
    <div className="flex h-dvh flex-col">
      <nav aria-label="Main" className="border-b border-line bg-page pt-[env(safe-area-inset-top)]">
        <div className="container-7xl flex h-14 items-center gap-1 overflow-x-auto">
          <a href="#/today" className="mr-4 font-mono text-sm font-medium">fleet-line</a>
          {NAV.map(([k, label]) => (
            <a
              key={k}
              href={`#/${k}`}
              aria-current={current === k ? "page" : undefined}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm whitespace-nowrap",
                current === k ? "bg-fill-strong text-content-primary" : "text-content-secondary hover:bg-fill-subtle hover:text-content-primary",
              )}
            >
              {label}
              {k === "actions" && waiting > 0 && (
                <span className="rounded-md bg-fill-accent px-1.5 type-body-sm text-content-accent tabular-nums">{waiting}</span>
              )}
            </a>
          ))}
        </div>
      </nav>
      <main className={cn("min-h-0 flex-1", page === "sessions" ? "flex" : "overflow-y-auto pb-16")}>
        {page === "today" && <Today />}
        {page === "board" && <Board />}
        {page === "actions" && <Actions />}
        {page === "item" && <ItemPage id={Number(arg)} />}
        {page === "agents" && <Agents />}
        {page === "sessions" && <Sessions />}
      </main>
    </div>
  );
}
