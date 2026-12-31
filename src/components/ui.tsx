"use client";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { Loader2, X } from "lucide-react";
import { forwardRef, useEffect, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";

/** Joins class names; later Tailwind classes win over earlier ones (e.g. a Card given bg-ink). */
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

type ButtonVariant = "primary" | "lime" | "ghost" | "outline" | "danger" | "soft";

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "sm" | "md" | "lg"; loading?: boolean; icon?: ReactNode }>(
  function Button({ variant = "primary", size = "md", loading, icon, className, children, disabled, ...rest }, ref) {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(
          "inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap",
          size === "sm" && "h-8 px-3 text-[13px]",
          size === "md" && "h-10 px-4 text-sm",
          size === "lg" && "h-12 px-6 text-[15px]",
          variant === "primary" && "bg-ink text-paper hover:bg-ink-3",
          variant === "lime" && "bg-lime text-ink hover:bg-lime-2",
          variant === "ghost" && "text-ink hover:bg-sage",
          variant === "outline" && "border border-line bg-paper text-ink hover:border-ink/30 hover:bg-cream",
          variant === "soft" && "bg-sage text-ink hover:bg-sage-2",
          variant === "danger" && "bg-coral text-white hover:brightness-95",
          className,
        )}
        {...rest}
      >
        {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
        {children}
      </button>
    );
  },
);

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      className={cn(
        "h-11 w-full rounded-xl border border-line bg-paper px-3.5 text-[15px] text-ink placeholder:text-muted/70 outline-none transition focus:border-moss focus:ring-4 focus:ring-lime/40",
        className,
      )}
      {...rest}
    />
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(
        "w-full rounded-xl border border-line bg-paper px-3.5 py-3 text-[15px] text-ink placeholder:text-muted/70 outline-none transition focus:border-moss focus:ring-4 focus:ring-lime/40",
        className,
      )}
      {...rest}
    />
  );
});

export function Label({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <span className="mb-1.5 flex items-baseline justify-between text-[13px] font-semibold text-ink-3">
      {children}
      {hint && <span className="font-normal text-muted">{hint}</span>}
    </span>
  );
}

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("rounded-[var(--radius-card)] border border-line bg-paper shadow-[var(--shadow-soft)]", className)} {...rest}>
      {children}
    </div>
  );
}

export function Badge({ tone = "sage", children, className }: { tone?: "sage" | "lime" | "ink" | "amber" | "coral" | "mint"; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        tone === "sage" && "bg-sage text-ink-3",
        tone === "lime" && "bg-lime text-ink",
        tone === "ink" && "bg-ink text-lime",
        tone === "amber" && "bg-amber/25 text-[#8a5322]",
        tone === "coral" && "bg-coral/15 text-coral",
        tone === "mint" && "bg-mint/50 text-ink",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("size-5 animate-spin text-moss", className)} />;
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cn(
        "m-auto w-[calc(100%-24px)] rounded-2xl border border-line bg-paper p-0 text-ink shadow-[var(--shadow-lift)] backdrop:bg-ink/40 backdrop:backdrop-blur-[2px]",
        wide ? "max-w-2xl" : "max-w-md",
      )}
    >
      {open && (
        <div className="animate-rise">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <h2 className="text-[17px] font-bold">{title}</h2>
            <button onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-sage" aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <div className="max-h-[min(75vh,calc(100dvh-120px))] overflow-y-auto px-5 py-4">{children}</div>
        </div>
      )}
    </dialog>
  );
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-cream/60 px-6 py-10 text-center">
      {icon && <div className="mb-3 grid size-11 place-items-center rounded-full bg-sage text-moss">{icon}</div>}
      <h3 className="text-[15px] font-bold">{title}</h3>
      {children && <p className="mt-1 max-w-sm text-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p className="rounded-xl bg-coral/10 px-3 py-2 text-sm text-[#a8391f]" role="alert">
      {children}
    </p>
  );
}

export function PageChip({ page, onClick, label }: { page: number; onClick?: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mx-0.5 inline-flex h-5 translate-y-[-1px] items-center rounded-md bg-sage px-1.5 align-middle text-[11px] font-bold text-moss transition hover:bg-lime hover:text-ink"
      title={`Open page ${page}`}
    >
      {label ?? `p. ${page}`}
    </button>
  );
}

export function Pages({ pages, onJump }: { pages?: number[]; onJump?: (p: number) => void }) {
  if (!pages?.length) return null;
  return (
    <span className="ml-1 inline">
      {[...new Set(pages)].slice(0, 4).map((p) => (
        <PageChip key={p} page={p} onClick={() => onJump?.(p)} />
      ))}
    </span>
  );
}

/**
 * The Algojua mark: an "a" whose stem becomes a "j", dotted with the sun (jua is Swahili for both "sun" and "to know").
 * `tile` draws it on its rounded square; on dark surfaces the square is lifted a step so it stays visible.
 */
export function LogoMark({ className, light, tile = true }: { className?: string; light?: boolean; tile?: boolean }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden className={cn("shrink-0", className)}>
      {tile && <rect width="64" height="64" rx="18" fill={light ? "#24504a" : "#102b2b"} />}
      <g transform="translate(2.5 0.5)">
        <circle cx="25.5" cy="31" r="9.5" stroke="#d5f07b" strokeWidth="6" />
        <path d="M38 23v19.5c0 5.5-3.6 9-9 9h-2.5" stroke="#d5f07b" strokeWidth="6" strokeLinecap="round" />
        <circle cx="38" cy="12.5" r="5" fill="#f2a65a" />
      </g>
    </svg>
  );
}

/** The wordmark: "algojua" in Manrope with a drawn j whose dot is the sun. Sized by font size. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-baseline font-display font-extrabold leading-none tracking-[-0.045em]", className)} aria-label="Algojua" role="img">
      <span aria-hidden>algo</span>
      <svg aria-hidden viewBox="0 0 27 102" className="mx-[0.005em] h-[1.02em] w-[0.27em] translate-y-[0.205em] overflow-visible">
        <circle cx="15.5" cy="12" r="8" fill="#f2a65a" />
        <path d="M15.5 36v44c0 9-5 13-12.5 13" stroke="currentColor" strokeWidth="15" fill="none" />
      </svg>
      <span aria-hidden>ua</span>
    </span>
  );
}

export function Logo({ className, light }: { className?: string; light?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-[0.42em] text-[20px]", light ? "text-paper" : "text-ink", className)}>
      <LogoMark light={light} className="size-[1.55em]" />
      <Wordmark />
    </span>
  );
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[] }) {
  return (
    <div className="inline-flex rounded-xl bg-sage p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn("min-h-11 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition sm:min-h-0", value === o.value ? "bg-paper text-ink shadow-sm" : "text-ink-3 hover:text-ink")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
