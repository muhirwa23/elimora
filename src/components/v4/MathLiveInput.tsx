"use client";

/**
 * Algojua v4 — <MathLiveInput />
 *
 * Visual math input for students: no raw LaTeX needed. Wraps MathLive's <math-field>
 * web component, which is loaded with a client-only dynamic import inside useEffect so
 * server rendering never touches it. Until it is ready (and in headless tests) a plain
 * accessible <input> fallback is shown, so typed answers are never lost.
 */

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { MathfieldElement } from "mathlive";

export interface MathLiveInputProps {
  /** Current answer as LaTeX (controlled). */
  value: string;
  /** Called with the new LaTeX whenever the student edits the answer. */
  onChange: (latex: string) => void;
  /** Called when the student presses Enter. */
  onSubmit?: () => void;
  disabled?: boolean;
  placeholder?: string;
  /** Optional unit shown after the field (e.g. "m/s", "RWF"). Not part of the value. */
  unit?: string;
  ariaLabel?: string;
  className?: string;
  id?: string;
}

type Pill = { label: string; title: string; latex: string; aria: string };

/** Quick-insert symbols so students can enter math without opening the full keyboard. */
export const QUICK_INSERTS: readonly Pill[] = [
  { label: "a/b", title: "Fraction", latex: "\\frac{#@}{#?}", aria: "Insert fraction" },
  { label: "x²", title: "Power", latex: "#@^{#?}", aria: "Insert power" },
  { label: "√", title: "Square root", latex: "\\sqrt{#0}", aria: "Insert square root" },
  { label: "π", title: "Pi", latex: "\\pi", aria: "Insert pi" },
  { label: "≤", title: "Less than or equal", latex: "\\le", aria: "Insert less than or equal" },
  { label: "≥", title: "Greater than or equal", latex: "\\ge", aria: "Insert greater than or equal" },
  { label: "×", title: "Multiply", latex: "\\times", aria: "Insert multiplication sign" },
  { label: "−", title: "Minus", latex: "-", aria: "Insert minus" },
  { label: "( )", title: "Brackets", latex: "\\left(#0\\right)", aria: "Insert brackets" },
];

/** Plain-text equivalents inserted into the fallback <input>. */
const FALLBACK_INSERTS: Record<string, string> = {
  "a/b": "/",
  "x²": "^2",
  "√": "sqrt(",
  "π": "pi",
  "≤": "<=",
  "≥": ">=",
  "×": "*",
  "−": "-",
  "( )": "()",
};

let mathliveConfigured = false;

const COLORS = {
  paper: "var(--color-paper, #fffefa)",
  cream: "var(--color-cream, #f6f5ed)",
  ink: "var(--color-ink, #102b2b)",
  moss: "var(--color-moss, #4f784f)",
  line: "var(--color-line, #d8dfd5)",
  lime: "var(--color-lime, #d5f07b)",
};

export function MathLiveInput({
  value,
  onChange,
  onSubmit,
  disabled = false,
  placeholder,
  unit,
  ariaLabel = "Your answer",
  className,
  id,
}: MathLiveInputProps) {
  const autoId = useId();
  const fieldId = id ?? `algojua-math-${autoId.replace(/:/g, "")}`;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mfRef = useRef<MathfieldElement | null>(null);
  const fallbackRef = useRef<HTMLInputElement | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  // Latest props for event listeners attached once to the math-field.
  const latest = useRef({ value, onChange, onSubmit, disabled });
  useEffect(() => {
    latest.current = { value, onChange, onSubmit, disabled };
  });

  // Mount <math-field> imperatively after a client-only dynamic import.
  useEffect(() => {
    let cancelled = false;
    let mf: MathfieldElement | null = null;
    let cleanupKeyboard: (() => void) | undefined;
    const host = hostRef.current;
    if (!host) return;

    (async () => {
      try {
        const mathlive = await import("mathlive");
        if (cancelled || !hostRef.current) return;
        const MFE = mathlive.MathfieldElement;
        if (!mathliveConfigured && MFE) {
          // Fonts/sounds ship inside the package but are not served by Next.js by default;
          // disable remote lookups so no 404s are requested. System/KaTeX fallbacks render fine.
          try {
            MFE.fontsDirectory = null;
            MFE.soundsDirectory = null;
          } catch {
            /* older builds */
          }
          mathliveConfigured = true;
        }

        mf = document.createElement("math-field") as MathfieldElement;
        mf.setAttribute("aria-label", ariaLabel);
        mf.id = fieldId;
        mf.style.display = "block";
        mf.style.width = "100%";
        mf.style.minHeight = "48px";
        mf.style.fontSize = "1.2rem";
        mf.style.padding = "6px 10px";
        mf.style.border = "none";
        mf.style.outline = "none";
        mf.style.background = "transparent";
        mf.style.color = COLORS.ink;
        mf.mathVirtualKeyboardPolicy = "manual";
        mf.smartMode = false;
        if (placeholder) mf.setAttribute("placeholder", placeholder);
        mf.readOnly = latest.current.disabled;
        mf.value = latest.current.value ?? "";

        mf.addEventListener("input", () => {
          if (!mf) return;
          const next = mf.value;
          if (next !== latest.current.value) latest.current.onChange(next);
        });
        mf.addEventListener("keydown", (ev: KeyboardEvent) => {
          if (ev.key === "Enter" && !ev.shiftKey && latest.current.onSubmit) {
            ev.preventDefault();
            latest.current.onSubmit();
          }
        });
        const syncKeyboard = () => {
          try {
            setKeyboardOpen(Boolean(window.mathVirtualKeyboard?.visible));
          } catch {
            /* ignore */
          }
        };
        window.mathVirtualKeyboard?.addEventListener?.("virtual-keyboard-toggle", syncKeyboard);
        window.mathVirtualKeyboard?.addEventListener?.("geometrychange", syncKeyboard);

        if (cancelled || !hostRef.current) return;
        hostRef.current.appendChild(mf);
        mfRef.current = mf;
        setReady(true);

        cleanupKeyboard = () => {
          window.mathVirtualKeyboard?.removeEventListener?.("virtual-keyboard-toggle", syncKeyboard);
          window.mathVirtualKeyboard?.removeEventListener?.("geometrychange", syncKeyboard);
        };
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();

    return () => {
      cancelled = true;
      cleanupKeyboard?.();
      try {
        if (window.mathVirtualKeyboard?.visible) window.mathVirtualKeyboard.hide();
      } catch {
        /* ignore */
      }
      if (mf && mf.parentNode) mf.parentNode.removeChild(mf);
      mfRef.current = null;
    };
    // Mount once; prop updates are handled by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Controlled value sync without cursor jumps: only write when it actually differs.
  useEffect(() => {
    const mf = mfRef.current;
    if (mf && mf.value !== value) mf.value = value ?? "";
  }, [value, ready]);

  useEffect(() => {
    const mf = mfRef.current;
    if (mf) mf.readOnly = disabled;
  }, [disabled, ready]);

  useEffect(() => {
    const mf = mfRef.current;
    if (!mf) return;
    mf.setAttribute("aria-label", ariaLabel);
    if (placeholder) mf.setAttribute("placeholder", placeholder);
  }, [ariaLabel, placeholder, ready]);

  const insertPill = useCallback(
    (pill: Pill) => {
      if (disabled) return;
      const mf = mfRef.current;
      if (mf && ready) {
        mf.focus();
        mf.insert(pill.latex, { selectionMode: "placeholder" });
        const next = mf.value;
        if (next !== latest.current.value) latest.current.onChange(next);
        return;
      }
      const input = fallbackRef.current;
      const text = FALLBACK_INSERTS[pill.label] ?? "";
      const current = latest.current.value ?? "";
      const start = input?.selectionStart ?? current.length;
      const end = input?.selectionEnd ?? current.length;
      const next = current.slice(0, start) + text + current.slice(end);
      latest.current.onChange(next);
      requestAnimationFrame(() => {
        if (!input) return;
        input.focus();
        const caret = start + text.length - (text === "()" || text === "sqrt(" ? 1 : 0);
        input.setSelectionRange(caret, caret);
      });
    },
    [disabled, ready],
  );

  const toggleKeyboard = useCallback(() => {
    if (disabled) return;
    const mf = mfRef.current;
    const kb = typeof window !== "undefined" ? window.mathVirtualKeyboard : undefined;
    if (!mf || !kb) {
      fallbackRef.current?.focus();
      return;
    }
    mf.focus();
    if (kb.visible) kb.hide();
    else kb.show();
    setKeyboardOpen(!kb.visible ? true : false);
    // The toggle event updates state precisely; this is an optimistic guess corrected below.
    requestAnimationFrame(() => setKeyboardOpen(Boolean(kb.visible)));
  }, [disabled]);

  const onFallbackKeyDown = (ev: ReactKeyboardEvent<HTMLInputElement>) => {
    if (ev.key === "Enter" && onSubmit) {
      ev.preventDefault();
      onSubmit();
    }
  };

  const showFallback = !ready;
  const pillStyle: CSSProperties = {
    minWidth: 36,
    height: 32,
    padding: "0 10px",
    borderRadius: 10,
    border: `1px solid ${COLORS.line}`,
    background: COLORS.paper,
    color: COLORS.ink,
    fontSize: 15,
    fontWeight: 600,
    cursor: disabled ? "not-allowed" : "pointer",
    lineHeight: 1,
  };

  return (
    <div
      className={className}
      data-testid="mathlive-input"
      data-ready={ready ? "true" : "false"}
      style={{ display: "flex", flexDirection: "column", gap: 8, opacity: disabled ? 0.6 : 1 }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "stretch",
          gap: 8,
          borderRadius: 14,
          border: `1.5px solid ${COLORS.line}`,
          background: COLORS.paper,
          padding: 4,
        }}
        onFocusCapture={(e) => {
          (e.currentTarget as HTMLDivElement).style.borderColor = COLORS.moss;
        }}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            (e.currentTarget as HTMLDivElement).style.borderColor = COLORS.line;
          }
        }}
      >
        <div style={{ flex: 1, minWidth: 0, position: "relative" }}>
          {/* math-field host (client-only) */}
          <div ref={hostRef} style={{ display: ready ? "block" : "none" }} />
          {showFallback && (
            <input
              ref={fallbackRef}
              id={`${fieldId}-fallback`}
              type="text"
              inputMode="text"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label={ariaLabel}
              placeholder={placeholder ?? "Type your answer"}
              value={value}
              disabled={disabled}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={onFallbackKeyDown}
              data-mathlive-fallback={failed ? "unavailable" : "loading"}
              style={{
                display: "block",
                width: "100%",
                minHeight: 48,
                padding: "6px 10px",
                fontSize: "1.1rem",
                border: "none",
                outline: "none",
                background: "transparent",
                color: COLORS.ink,
              }}
            />
          )}
        </div>
        {unit ? (
          <span
            aria-label={`Unit: ${unit}`}
            style={{
              alignSelf: "center",
              padding: "4px 10px",
              borderRadius: 10,
              background: COLORS.cream,
              color: COLORS.ink,
              fontWeight: 600,
              whiteSpace: "nowrap",
            }}
          >
            {unit}
          </span>
        ) : null}
      </div>

      <div role="toolbar" aria-label="Math symbols" style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
        {QUICK_INSERTS.map((pill) => (
          <button
            key={pill.label}
            type="button"
            title={pill.title}
            aria-label={pill.aria}
            disabled={disabled}
            // Keep focus/selection inside the math field.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insertPill(pill)}
            style={pillStyle}
          >
            {pill.label}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={keyboardOpen}
          aria-label={keyboardOpen ? "Hide math keyboard" : "Show math keyboard"}
          disabled={disabled || !ready}
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleKeyboard}
          style={{
            ...pillStyle,
            marginLeft: "auto",
            background: keyboardOpen ? COLORS.lime : COLORS.cream,
            borderColor: keyboardOpen ? COLORS.moss : COLORS.line,
          }}
        >
          ⌨ Keyboard
        </button>
      </div>
    </div>
  );
}

export default MathLiveInput;
