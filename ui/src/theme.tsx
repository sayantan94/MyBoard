import { useEffect, useState } from "react";
import { cn } from "./ui";

type Theme = "system" | "light" | "dark";
const media = matchMedia("(prefers-color-scheme: dark)");

function apply(t: Theme) {
  document.documentElement.classList.toggle("dark", t === "dark" || (t === "system" && media.matches));
}

const OPTIONS: [Theme, string, string][] = [
  ["system", "System", "M2.5 3.5h11v7h-11zM6 13.5h4M8 10.5v3"],
  ["light", "Light", "M8 5.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5zM8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1"],
  ["dark", "Dark", "M13 9.5A5.5 5.5 0 016.5 3a5.5 5.5 0 106.5 6.5z"],
];

/** System, light or dark. Kept in this browser; System follows the OS. */
export function ThemeSwitch() {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("theme") as Theme) || "system");
  useEffect(() => {
    localStorage.setItem("theme", theme);
    apply(theme);
    const f = () => apply(theme);
    media.addEventListener("change", f);
    return () => media.removeEventListener("change", f);
  }, [theme]);
  return (
    <div role="group" aria-label="Theme" className="flex shrink-0 items-center rounded-lg p-0.5 ring-1 ring-line">
      {OPTIONS.map(([t, label, d]) => (
        <button
          key={t}
          type="button"
          aria-label={label}
          aria-pressed={theme === t}
          title={label}
          onClick={() => setTheme(t)}
          className={cn(
            "flex size-7 items-center justify-center rounded-md",
            theme === t ? "bg-fill-strong text-content-primary" : "text-content-muted hover:text-content-primary",
          )}
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d={d} />
          </svg>
        </button>
      ))}
    </div>
  );
}
