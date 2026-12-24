export type LicenceState = "active" | "grace" | "ended" | "none";
export const STATE_BADGE: Record<LicenceState, { tone: "mint" | "amber" | "coral" | "sage"; label: string }> = {
  active: { tone: "mint", label: "Licensed" }, grace: { tone: "amber", label: "Grace period" }, ended: { tone: "coral", label: "Licence ended" }, none: { tone: "sage", label: "No licence" },
};
