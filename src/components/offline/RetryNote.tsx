"use client";
// A plain note that something didn't go through, with a Retry button. Says so when the connection is the reason.
import { CloudOff, RotateCcw, TriangleAlert } from "lucide-react";
import { useOnline } from "@/lib/client/offline";
import { Button, cn } from "@/components/ui";

export function RetryNote({
  children,
  onRetry,
  busy,
  retryLabel = "Retry",
  offline: offlineProp,
  className,
}: {
  children: React.ReactNode;
  onRetry?: () => void;
  busy?: boolean;
  retryLabel?: string;
  /** Show it as a connection problem (default: when the browser is offline). */
  offline?: boolean;
  className?: string;
}) {
  const online = useOnline();
  const offline = offlineProp ?? !online;
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-3 py-2 text-[13.5px] leading-snug",
        offline ? "bg-sage/80 text-ink-2" : "bg-coral/10 text-[#8f3a26]",
        className,
      )}
      data-testid="retry-note"
    >
      <span className="flex min-w-0 flex-1 items-start gap-2">
        {offline ? <CloudOff className="mt-0.5 size-4 shrink-0 text-moss" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
        <span className="min-w-0">{children}</span>
      </span>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-8" loading={busy} onClick={onRetry} icon={<RotateCcw className="size-3.5" />}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
