// Verifies that the database schema matches what Better Auth expects. Exit 1 on any difference.
import { getMigrations } from "better-auth/db/migration";
import { auth } from "../src/lib/identity/server";

async function main() {
  const { toBeCreated, toBeAdded } = await getMigrations(auth().options);
  const diff = [
    ...toBeCreated.map((t) => `create table ${t.table}`),
    ...toBeAdded.map((t) => `add to ${t.table}: ${Object.keys(t.fields).join(", ")}`),
  ];
  if (diff.length) {
    console.error("auth schema differs from Better Auth:\n" + diff.join("\n"));
    process.exit(1);
  }
  console.log("auth schema ok");
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
