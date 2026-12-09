// Shared components. Built to DESIGN.md, the UI Skills reference implementation (ui-skills.com), the UI Skills
// playbook, and the baseline-ui / fixing-accessibility skills. Read those before adding anything here.
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog } from "@base-ui/react/dialog";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { marked } from "marked";
import DOMPurify from "dompurify";
import type { ButtonHTMLAttributes, ReactNode, InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

export function cn(...c: ClassValue[]) {
  return twMerge(clsx(c));
}

// Buttons: DESIGN.md sizes and variants.
const SIZES = {
  lg: "h-10 px-5 gap-2 rounded-xl",
  md: "h-8 px-3 gap-1.5 rounded-lg",
  sm: "h-7 px-2 gap-1 rounded-lg",
};
const VARIANTS = {
  primary: "bg-fill-inverse text-content-inverse",
  secondary: "bg-fill text-content-primary ring-1 ring-line hover:bg-fill-subtle",
  ghost: "bg-transparent text-content-secondary hover:bg-fill-strong hover:text-content-primary",
  danger: "bg-transparent text-danger hover:bg-danger-subtle",
};
export type ButtonVariant = keyof typeof VARIANTS;

export function buttonClass(variant: ButtonVariant = "secondary", size: keyof typeof SIZES = "md", className?: string) {
  return cn(
    "inline-flex shrink-0 cursor-pointer items-center justify-center py-0 text-sm font-[450] whitespace-nowrap select-none",
    "disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5 [&_svg]:shrink-0",
    SIZES[size],
    VARIANTS[variant],
    className,
  );
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: keyof typeof SIZES }) {
  return <button type="button" className={buttonClass(variant, size, className)} {...p} />;
}

// Fields: the reference input.
const field = cn(
  "w-full rounded-lg bg-surface px-3 py-2.5 text-sm text-content-primary ring-1 ring-line outline-none",
  "placeholder:text-content-muted focus-visible:ring-2 focus-visible:ring-content-primary",
  "aria-invalid:ring-danger",
);

export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(field, className)} {...p} />;
}

export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(field, "resize-y", className)} {...p} />;
}

/** A native select, styled as a field, with its own chevron. */
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cn("relative block", className)}>
      <select className={cn(field, "cursor-pointer appearance-none pr-9")} {...p}>{children}</select>
      <Chevron className="pointer-events-none absolute top-1/2 right-3 size-3.5 -translate-y-1/2 rotate-90 text-content-muted" />
    </span>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-[450]">{label}</span>
      {children}
      {hint && <span className="type-body-sm text-content-secondary">{hint}</span>}
    </label>
  );
}

// Layout.

/** Page title block, as on the reference pages: breadcrumbs, a large title, a muted line. */
export function PageHeader({ title, sub, aside, crumbs }: { title: ReactNode; sub?: ReactNode; aside?: ReactNode; crumbs?: [string, string?][] }) {
  return (
    <header className="pt-14 pb-10">
      {crumbs && <Breadcrumbs items={crumbs} />}
      <div className={cn("flex flex-wrap items-end gap-x-4 gap-y-3", crumbs && "mt-6")}>
        <div className="min-w-0 flex-1">
          <h1 className="type-h1 text-balance">{title}</h1>
          {sub && <div className="mt-2 text-content-secondary">{sub}</div>}
        </div>
        {aside && <div className="flex flex-wrap items-center gap-2">{aside}</div>}
      </div>
    </header>
  );
}

export function Breadcrumbs({ items }: { items: [string, string?][] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 font-[450]">
        {items.map(([label, href], n) => {
          const last = n === items.length - 1;
          return (
            <li key={n} className="flex items-center gap-1">
              {href && !last ? (
                <a href={href} className="text-content-secondary hover:text-content-primary">{label}</a>
              ) : (
                <span className={last ? "text-content-muted" : "text-content-secondary"}>{label}</span>
              )}
              {!last && <Chevron className="size-3.5 text-content-muted" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** A titled group: a small label, as the reference's "Skills ›", then the content. */
export function Section({ label, count, aside, children, className }: { label: string; count?: number; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("mb-10", className)}>
      <div className="mb-1 flex min-h-8 items-center gap-2">
        <h2 className="font-[450] text-content-secondary">{label}</h2>
        {count !== undefined && <span className="text-content-muted tabular-nums">{count}</span>}
        {aside && <div className="ml-auto flex items-center gap-2">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** The reference card: a bordered surface for a group of controls. */
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-lg bg-surface p-4 ring-1 ring-line", className)}>{children}</div>;
}

/** The reference list row: icon tile, title with muted meta, one line of description, optional controls. */
export function Row({
  href, icon, title, meta, description, aside, tone, onClick, active, wrap,
}: {
  href?: string; icon?: ReactNode; title: ReactNode; meta?: ReactNode; description?: ReactNode; aside?: ReactNode;
  tone?: "accent"; onClick?: () => void; active?: boolean; wrap?: boolean;
}) {
  const body = (
    <>
      {icon && (
        <span className={cn("flex size-10 shrink-0 items-center self-start mt-0.5 justify-center rounded-xl border border-line",
          tone === "accent" ? "bg-fill-accent text-content-accent" : "text-content-secondary")}>{icon}</span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        {wrap ? (
          <span className="break-words font-[450]">{title}{meta && <span className="ml-2 text-content-muted">{meta}</span>}</span>
        ) : (
          <span className="flex min-w-0 items-center gap-x-3">
            <span className="min-w-0 truncate font-[450]">{title}</span>
            {meta && <span className="flex shrink-0 items-center font-[450] text-content-muted">{meta}</span>}
          </span>
        )}
        {description && <span className={cn(wrap ? "break-words" : "truncate", tone === "accent" ? "text-content-accent" : "text-content-secondary")}>{description}</span>}
      </span>
    </>
  );
  const cls = "flex min-w-0 flex-1 items-center gap-3 pt-3 pb-4 text-left";
  return (
    <div className={cn("flex items-center gap-3 border-b border-line", active && "bg-fill-subtle")}>
      {href ? <a href={href} className={cn(cls, "hover:opacity-80")}>{body}</a>
        : onClick ? <button type="button" onClick={onClick} aria-current={active ? "true" : undefined} className={cls}>{body}</button>
        : <div className={cls}>{body}</div>}
      {aside && <div className="flex shrink-0 items-center gap-2">{aside}</div>}
    </div>
  );
}

export function Dot() {
  return <span aria-hidden="true" className="mx-1.5 text-content-muted">·</span>;
}

export function Empty({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 border-b border-line pt-3 pb-5">
      <p className="text-content-secondary">{text}</p>
      {action}
    </div>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="type-body-sm text-danger">{children}</p> : null;
}

/** Loading placeholder shaped like the rows it replaces. No animation. */
export function SkeletonRows({ n = 3 }: { n?: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: n }, (_, k) => (
        <div key={k} className="flex items-center gap-3 border-b border-line pt-3 pb-4">
          <div className="size-10 rounded-xl bg-fill-strong" />
          <div className="flex flex-1 flex-col gap-2">
            <div className="h-3.5 w-1/3 rounded bg-fill-strong" />
            <div className="h-3.5 w-2/3 rounded bg-fill-subtle" />
          </div>
        </div>
      ))}
    </div>
  );
}

// Controls.

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-content-secondary">
      <BaseSwitch.Root
        checked={checked}
        onCheckedChange={onChange}
        className="flex h-5 w-9 shrink-0 rounded-full bg-content-extra-muted p-0.5 data-checked:bg-fill-inverse"
      >
        <BaseSwitch.Thumb className="size-4 rounded-full bg-fill shadow-xs data-checked:translate-x-4" />
      </BaseSwitch.Root>
      {label}
    </label>
  );
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 border-b border-line pt-3 pb-4">
      <BaseCheckbox.Root
        checked={checked}
        onCheckedChange={onChange}
        className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded ring-1 ring-content-muted data-checked:bg-fill-inverse data-checked:ring-fill-inverse"
      >
        <BaseCheckbox.Indicator className="text-content-inverse">
          <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M2.5 6.5l2.5 2.5 4.5-5.5" />
          </svg>
        </BaseCheckbox.Indicator>
      </BaseCheckbox.Root>
      <span className={cn("min-w-0", checked && "text-content-muted line-through")}>{children}</span>
    </label>
  );
}

const backdrop = "fixed inset-0 z-40 min-h-dvh bg-black/20";
const popup = "fixed top-1/2 left-1/2 z-50 flex max-w-[calc(100vw-2.5rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-surface p-5 shadow-lg ring-1 ring-line";

/** Asks before a destructive or irreversible action. */
export function ConfirmButton({
  label, title, description, confirm, onConfirm, disabled,
}: { label: string; title: string; description: string; confirm: string; onConfirm: () => void; disabled?: boolean }) {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger className={buttonClass("danger")} disabled={disabled}>{label}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={backdrop} />
        <AlertDialog.Popup className={cn(popup, "w-96")}>
          <div className="flex flex-col gap-1">
            <AlertDialog.Title className="font-[450]">{title}</AlertDialog.Title>
            <AlertDialog.Description className="text-content-secondary">{description}</AlertDialog.Description>
          </div>
          <div className="flex justify-end gap-2">
            <AlertDialog.Close className={buttonClass("secondary")}>Cancel</AlertDialog.Close>
            <AlertDialog.Close className={buttonClass("primary")} onClick={onConfirm}>{confirm}</AlertDialog.Close>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

/** A controlled dialog for long content, such as a run log. */
export function Sheet({ open, onClose, title, actions, children }: { open: boolean; onClose: () => void; title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdrop} />
        <Dialog.Popup className={cn(popup, "h-[80dvh] w-[52rem]")}>
          <div className="flex items-center gap-2">
            <Dialog.Title className="font-[450]">{title}</Dialog.Title>
            <div className="ml-auto flex gap-2">
              {actions}
              <Dialog.Close className={buttonClass("ghost")}>Close</Dialog.Close>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto rounded-lg bg-surface-subtle p-3">{children}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Markdown from agents, sanitized before it reaches the page. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true, breaks: true }) as string);
  return <div className={cn("prose-lite", className)} dangerouslySetInnerHTML={{ __html: html }} />;
}

// Icons: outline, 1.5px stroke beside regular text (playbook).

function Svg({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" className={cn("size-4", className)}>
      {children}
    </svg>
  );
}

export function Chevron({ className }: { className?: string }) {
  return <Svg className={className}><path d="M6 4l4 4-4 4" /></Svg>;
}

const ICONS: Record<string, ReactNode> = {
  intake: <path d="M2.5 9.5h3l1 2h3l1-2h3M2.5 9.5l2-6h7l2 6v3.5h-11z" />,
  plan: <path d="M3 4h10M3 8h10M3 12h6" />,
  spec: <path d="M4 2.5h5.5L12 5v8.5H4zM9.5 2.5V5H12M6 8h4M6 10.5h4" />,
  ready: <circle cx="8" cy="8" r="5" />,
  building: <path d="M9.5 3.5l3 3-6 6H3.5v-3zM8 5l3 3" />,
  pr: <><circle cx="4.5" cy="4" r="1.5" /><circle cx="4.5" cy="12" r="1.5" /><circle cx="11.5" cy="12" r="1.5" /><path d="M4.5 5.5v5M11.5 10.5V7a2 2 0 00-2-2H7.5M9 3.5L7.5 5 9 6.5" /></>,
  done: <path d="M3.5 8.5l3 3 6-7" />,
  dropped: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />,
  question: <><circle cx="8" cy="8" r="5.5" /><path d="M6.5 6.5a1.5 1.5 0 113 0c0 1-1.5 1.25-1.5 2.25M8 11v.01" /></>,
  agent: <><rect x="3" y="4.5" width="10" height="8" rx="2" /><path d="M8 2.5v2M6 8.5v.01M10 8.5v.01" /></>,
  run: <path d="M5 3.5l7 4.5-7 4.5z" />,
  terminal: <><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M5 6.5l2 1.5-2 1.5M8.5 10H11" /></>,
  mail: <><rect x="2.5" y="3.5" width="11" height="9" rx="1.5" /><path d="M3 4.5l5 4 5-4" /></>,
  github: <><circle cx="8" cy="8" r="5.5" /><path d="M6.5 13.2v-1.7c0-.6.2-1 .5-1.3-1.7-.2-3-.9-3-2.9 0-.6.2-1.1.6-1.5-.1-.2-.2-.8.1-1.5 0 0 .5-.2 1.6.6a5 5 0 012.8 0c1.1-.8 1.6-.6 1.6-.6.3.7.2 1.3.1 1.5.4.4.6.9.6 1.5 0 2-1.3 2.7-3 2.9.3.3.5.8.5 1.4v1.6" /></>,
  chat: <path d="M3 4h10v6.5H7l-3 2.5v-2.5H3z" />,
  calendar: <><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" /></>,
  wait: <><circle cx="8" cy="8" r="5.5" /><path d="M8 5v3l2 1.5" /></>,
};

export function Icon({ name, className }: { name: string; className?: string }) {
  return <Svg className={className}>{ICONS[name] ?? ICONS.ready}</Svg>;
}
