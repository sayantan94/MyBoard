import { useEffect, useState } from "react";
import { Today } from "./Today";
import { Board, Actions, ItemPage } from "./Board";
import { Agents } from "./Agents";
import { Sessions } from "./Sessions";

const NAV = [
  ["today", "Today"],
  ["board", "Board"],
  ["actions", "Actions"],
  ["agents", "Agents"],
  ["sessions", "Sessions"],
];

function useHash() {
  const [h, setH] = useState(location.hash.slice(2) || "today");
  useEffect(() => {
    const f = () => setH(location.hash.slice(2) || "today");
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  return h;
}

export function App() {
  const [page, arg] = useHash().split("/");
  return (
    <div className="app">
      <nav>
        <b className="logo">fleet-line</b>
        {NAV.map(([k, label]) => (
          <a key={k} href={`#/${k}`} className={page === k || (page === "item" && k === "board") ? "on" : ""}>
            {label}
          </a>
        ))}
      </nav>
      <main>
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
