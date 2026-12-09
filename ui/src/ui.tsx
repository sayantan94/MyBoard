// Shared components, built to DESIGN.md and the baseline-ui / fixing-accessibility rules.
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog } from "@base-ui/react/dialog";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { marked } from "marked";
import DOMPurify from "dompurify";
import type { ButtonHTMLAttributes, ReactNode, InputHTMLAttributes, TextareaHTMLAttributes } from "react";

export function cn(...c: ClassValue[]) {
  return twMerge(clsx(c));
}

const SIZES = {
  lg: "h-10 px-5 gap-2 rounded-xl",
  md: "h-8 px-3 gap-1.5 rounded-lg",
  sm: "h-7 px-2 gap-1 rounded-lg",
};
const VARIANTS = {
  primary: "bg-fill-inverse text-content-inverse hover:bg-fill-inverse/90",
  secondary: "bg-fill text-content-primary ring-1 ring-line shadow-2xs hover:bg-fill-subtle",
  ghost: "bg-transparent text-content-secondary hover:bg-fill-strong hover:text-content-primary",
  danger: "bg-fill text-red-600 ring-1 ring-line shadow-2xs hover:bg-red-50",
};
export type ButtonVariant = keyof typeof VARIANTS;

export function buttonClass(variant: ButtonVariant = "secondary", size: keyof typeof SIZES = "md", className?: string) {
  return cn(
    "inline-flex shrink-0 items-center justify-center py-0 text-sm whitespace-nowrap select-none",
    "disabled:pointer-events-none disabled:opacity-40",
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

export const surface = "bg-surface rounded-xl shadow-2xs ring-1 ring-line";

export function Panel({ title, aside, className, children }: { title?: ReactNode; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn(surface, "p-4", className)}>
      {(title || aside) && (
        <div className="mb-3 flex items-center gap-2">
          {title && <h2 className="text-sm font-medium">{title}</h2>}
          {aside && <div className="ml-auto flex items-center gap-2">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Tag({ tone = "neutral", children }: { tone?: "neutral" | "accent" | "danger" | "inverse"; children: ReactNode }) {
  const tones = {
    neutral: "bg-fill-strong text-content-secondary",
    accent: "bg-fill-accent text-content-accent",
    danger: "bg-red-50 text-red-600",
    inverse: "bg-fill-inverse text-content-inverse",
  };
  return <span className={cn("inline-flex h-5 items-center rounded-md px-1.5 type-body-sm whitespace-nowrap", tones[tone])}>{children}</span>;
}

const field = "w-full rounded-lg bg-fill px-3 text-sm ring-1 ring-line shadow-2xs placeholder:text-content-muted";

export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(field, "h-8", className)} {...p} />;
}

export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(field, "resize-y py-2", className)} {...p} />;
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex items-center gap-2 text-sm text-content-secondary">
      <BaseSwitch.Root
        checked={checked}
        onCheckedChange={onChange}
        className="flex h-5 w-9 shrink-0 rounded-full bg-content-extra-muted p-0.5 data-checked:bg-fill-inverse"
      >
        <BaseSwitch.Thumb className="size-4 rounded-full bg-fill shadow-2xs data-checked:translate-x-4" />
      </BaseSwitch.Root>
      {label}
    </label>
  );
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex items-start gap-2.5 py-1.5">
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
const popup = cn(surface, "fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2 flex flex-col gap-4 p-5 max-w-[calc(100vw-2.5rem)]");

/** A button that asks before a destructive or irreversible action. */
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
            <AlertDialog.Title className="text-base font-medium">{title}</AlertDialog.Title>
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

/** A controlled dialog for larger content, such as a run log. */
export function Sheet({ open, onClose, title, actions, children }: { open: boolean; onClose: () => void; title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className={backdrop} />
        <Dialog.Popup className={cn(popup, "h-[80dvh] w-[56rem]")}>
          <div className="flex items-center gap-2">
            <Dialog.Title className="text-base font-medium">{title}</Dialog.Title>
            <div className="ml-auto flex gap-2">
              {actions}
              <Dialog.Close className={buttonClass("ghost")}>Close</Dialog.Close>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">{children}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Empty({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className={cn(surface, "flex flex-col items-start gap-3 p-6")}>
      <p className="text-content-secondary">{text}</p>
      {action}
    </div>
  );
}

export function PageHeader({ title, sub, aside }: { title: ReactNode; sub?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end gap-x-4 gap-y-3 pt-10 pb-6">
      <div className="min-w-0">
        <h1 className="type-h1">{title}</h1>
        {sub && <p className="mt-1.5 text-content-secondary">{sub}</p>}
      </div>
      {aside && <div className="ml-auto flex flex-wrap items-center gap-2">{aside}</div>}
    </header>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="type-body-sm text-red-600">{children}</p> : null;
}

/** Static loading placeholder, no animation. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("rounded-xl bg-fill-strong", className)} />;
}

/** Markdown from agents, sanitized before it reaches the page. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true, breaks: true }) as string);
  return <div className={cn("prose-lite", className)} dangerouslySetInnerHTML={{ __html: html }} />;
}
