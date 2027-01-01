"use client";
// A quiet note while the connection is gone, and a short "sending" note when it comes back with work waiting.
// It also sends work kept on this device (flashcard ratings and the like) as soon as it can.
import { CloudOff, RefreshCw } from "lucide-react";
import { useOnline, useOutboxCount, useOutboxSending, useOutboxSync } from "@/lib/client/offline";
import { cn } from "@/components/ui";

export function OfflineBanner({ className, quiet = false }: { className?: string; /** Send kept work, but show nothing (the page shows its own status). */ quiet?: boolean }) {
  useOutboxSync();
  const online = useOnline();
  const waiting = useOutboxCount();
  const sending = useOutboxSending() && waiting > 0;
  const show = !quiet && (!online || sending);
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "pointer-events-none fixed inset-x-0 top-[max(0.5rem,env(safe-area-inset-top))] z-[70] flex justify-center px-3",
        !show && "sr-only",
        className,
      )}
      data-testid="offline-banner"
      data-state={!online ? "offline" : sending ? "sending" : "online"}
    >
      {show && (
        // Nothing in the note can be pressed, so taps go through to what is under it (a top bar's buttons).
        <p className="pointer-events-none flex max-w-md items-center gap-2 rounded-full border border-line bg-ink px-3.5 py-1.5 text-[13px] font-medium text-paper shadow-[var(--shadow-soft)] motion-safe:animate-rise">
          {!online ? (
            <>
              <CloudOff className="size-4 shrink-0 text-lime" aria-hidden />
              You&apos;re offline. Your work is saved on this device.
            </>
          ) : (
            <>
              <RefreshCw className="size-4 shrink-0 text-lime motion-safe:animate-spin" aria-hidden />
              Back online. Sending your saved work…
            </>
          )}
        </p>
      )}
    </div>
  );
}
