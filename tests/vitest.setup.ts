import { afterAll } from "vitest";
import { closeDb } from "@/lib/db";
import { closeSympyWorkers } from "@/lib/v4/sympy";

afterAll(async () => {
  closeSympyWorkers();
  await closeDb().catch(() => {});
});
