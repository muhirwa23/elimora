import type { ReactNode } from "react";
import { InstitutionShell } from "@/components/institution/Shell";

export const metadata = { title: "Institution portal · Elimora" };

export default function PortalLayout({ children }: { children: ReactNode }) {
  return <InstitutionShell>{children}</InstitutionShell>;
}
