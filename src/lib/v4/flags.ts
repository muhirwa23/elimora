/**
 * Algojua v5.1 Frontier feature flags. Each flag is env-overridable:
 * unset / "" / "1" / "true" -> enabled (default), "0" / "false" -> disabled.
 */

export const V51_FLAG_NAMES = ["V51_STEP_LOCALIZATION", "V51_PREREQ_TUNEUP", "V51_MIXED_SET", "V51_DAILY_COLD"] as const;
export type V51FlagName = (typeof V51_FLAG_NAMES)[number];

export function readV51Flag(name: V51FlagName, env: Record<string, string | undefined> = process.env): boolean {
  const raw = env[name];
  if (raw === undefined) return true;
  const v = raw.trim().toLowerCase();
  if (v === "") return true;
  if (v === "0" || v === "false") return false;
  if (v === "1" || v === "true") return true;
  return true;
}

/** Sprint 1: deterministic step-by-step SymPy error localization in coaching hints. */
export function isStepLocalizationEnabled(): boolean {
  return readV51Flag("V51_STEP_LOCALIZATION");
}

/** Prerequisite tune-up (later sprint). */
export function isPrereqTuneupEnabled(): boolean {
  return readV51Flag("V51_PREREQ_TUNEUP");
}

/** Mixed-set gate (later sprint). */
export function isMixedSetEnabled(): boolean {
  return readV51Flag("V51_MIXED_SET");
}

/** Daily cold check (later sprint). */
export function isDailyColdEnabled(): boolean {
  return readV51Flag("V51_DAILY_COLD");
}

export interface V51Flags {
  stepLocalization: boolean;
  prereqTuneup: boolean;
  mixedSet: boolean;
  dailyCold: boolean;
}

export function getV51Flags(): V51Flags {
  return {
    stepLocalization: isStepLocalizationEnabled(),
    prereqTuneup: isPrereqTuneupEnabled(),
    mixedSet: isMixedSetEnabled(),
    dailyCold: isDailyColdEnabled(),
  };
}
