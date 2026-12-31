"use client";
import { useWhenBackOnline } from "@/lib/client/offline";

/** Runs `run` each time the connection comes back while this is on screen (for a retry shown in a note). */
export function WhenBackOnline({ run }: { run: () => void }) {
  useWhenBackOnline(run);
  return null;
}
