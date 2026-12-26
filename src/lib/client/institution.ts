"use client";
import { useApi } from "./api";
import { APP_TIME_ZONE } from "../timezone";

export interface Overview {
  institution: { id: string; name: string; kind: string; slug: string; status: string };
  role: string;
  roleLabel: string;
  permissions: {
    manageStaff: boolean; manageStudents: boolean; codes: boolean; courses: boolean; reports: boolean;
    export: boolean; licence: boolean; settings: boolean; audit: boolean; monitor: boolean;
  };
  seats: { seats: number; used: number; available: number; licence: { plan: string; endsOn: string; status: string } | null } | null;
  institutions: { id: string; name: string; role: string }[];
}

export const useOverview = () => useApi<Overview>("/api/institution/overview");

export const ROLE_LABELS: Record<string, string> = {
  owner: "Owner", admin: "Institution admin", coordinator: "Department coordinator", course_admin: "Course administrator",
  teacher: "Teacher / lecturer", contributor: "Material contributor", student: "Student",
};

export const SOURCE_LABELS: Record<string, string> = {
  owner: "Created the institution", invitation: "Invitation", org_code: "Enrollment code",
  sponsored_code: "Programme code", admin_created: "Added by staff",
};

export function fmtDate(v: string | null | undefined, withTime = false): string {
  if (!v) return "—";
  const d = new Date(v);
  return withTime
    ? d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: APP_TIME_ZONE })
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: APP_TIME_ZONE });
}

export function ago(v: string | null | undefined): string {
  if (!v) return "Never";
  const days = Math.floor((Date.now() - new Date(v).getTime()) / 864e5);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  return fmtDate(v);
}

export const pct = (v: number | string | null | undefined) => (v == null ? "—" : `${Math.round(Number(v) * 100)}%`);
