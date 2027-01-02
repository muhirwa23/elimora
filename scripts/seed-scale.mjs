// LOCAL TEST DATA ONLY. Grows the sample school (scripts/seed-sample-class.ts) to a realistic size, so the class view
// and the head-of-department view can be measured: COURSES copies of Cell Biology in the head of department's
// department, each with STUDENTS students whose exam, quiz, mastery and activity history is copied from the sample
// students (so the numbers look like a real class). Nothing here signs anyone in or sends mail.
//   COURSES=6 STUDENTS=400 node scripts/seed-scale.mjs        add (removes an earlier scale copy first)
//   node scripts/seed-scale.mjs --remove                      remove it again
// Refuses to run against anything but a local database.
import fs from "node:fs";
import crypto from "node:crypto";
import postgres from "postgres";

const URL_ = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(URL_)) throw new Error("seed-scale runs on a local database only.");
const sql = postgres(URL_, { max: 4, onnotice: () => {} });
const seed = JSON.parse(fs.readFileSync(process.env.SEED_JSON || "/tmp/sample-class.json", "utf8"));
const COURSES = Number(process.env.COURSES || 6);
const STUDENTS = Number(process.env.STUDENTS || 400);
const inst = seed.institution.id;
const uuid = () => crypto.randomUUID();

async function remove() {
  const spaces = await sql`select id from spaces where institution_id = ${inst} and name like 'Scale %'`;
  const ids = spaces.map((s) => s.id);
  if (ids.length) {
    await sql`delete from attempts where space_id = any(${ids}::uuid[])`;
    await sql`delete from spaces where id = any(${ids}::uuid[])`;
  }
  const users = await sql`delete from users where email like 'scale-%@example.com' returning id`;
  console.log(`removed ${ids.length} scale courses and ${users.length} scale students`);
}

await remove();
if (process.argv.includes("--remove")) {
  await sql.end();
  process.exit(0);
}

const cols = async (table) => (await sql`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table} order by ordinal_position`).map((r) => r.column_name);
async function insert(table, rows) {
  if (!rows.length) return;
  const c = Object.keys(rows[0]);
  for (let i = 0; i < rows.length; i += 1000) await sql`insert into ${sql(table)} ${sql(rows.slice(i, i + 1000), c)}`;
}
const jsonCols = {};
async function fix(table, rows) {
  // postgres-js reads jsonb as objects; write them back as json.
  jsonCols[table] ??= (await sql`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table} and data_type = 'jsonb'`).map((r) => r.column_name);
  return rows.map((r) => {
    const o = { ...r };
    for (const k of jsonCols[table]) if (o[k] !== null && o[k] !== undefined) o[k] = sql.json(o[k]);
    return o;
  });
}

const bio = seed.courses.bio.id;
const hod = await sql`select department from memberships where institution_id = ${inst} and user_id = (select id from users where email = ${seed.accounts.headOfDepartment.email})`;
const department = hod[0]?.department || "School of Business";
const [space] = await sql`select * from spaces where id = ${bio}`;
const staff = await sql`select * from space_members where space_id = ${bio} and role <> 'student'`;
const docs = await sql`select * from documents where space_id = ${bio}`;
const sets = await sql`select * from study_sets where space_id = ${bio}`;
const exams = await sql`select * from exams where space_id = ${bio}`;
const templates = await sql`select u.* from users u join space_members m on m.user_id = u.id where m.space_id = ${bio} and m.role = 'student' order by u.email`;
const tIds = templates.map((t) => t.id);
const byUser = (rows) => rows.reduce((m, r) => m.set(r.user_id, [...(m.get(r.user_id) ?? []), r]), new Map());
const tMember = byUser(await sql`select * from memberships where institution_id = ${inst} and user_id = any(${tIds}::uuid[])`);
const tAttempts = byUser(await sql`select * from attempts where space_id = ${bio} and user_id = any(${tIds}::uuid[])`);
const tIntegrity = new Map((await sql`select i.* from attempt_integrity i join attempts a on a.id = i.attempt_id where a.space_id = ${bio}`).map((r) => [r.attempt_id, r]));
const tMastery = byUser(await sql`select * from mastery where space_id = ${bio} and user_id = any(${tIds}::uuid[])`);
const tConcepts = byUser(await sql`select * from learner_concepts where space_id = ${bio} and user_id = any(${tIds}::uuid[])`);
const tEvents = byUser(await sql`select * from learner_events where space_id = ${bio} and user_id = any(${tIds}::uuid[])`);
const tAbilities = byUser(await sql`select * from learner_abilities where space_id = ${bio} and user_id = any(${tIds}::uuid[])`);
const tDays = byUser(await sql`select * from activity_days where user_id = any(${tIds}::uuid[])`);
const tInstDays = byUser(await sql`select * from institution_activity where institution_id = ${inst} and user_id = any(${tIds}::uuid[])`);
const eventCols = (await cols("learner_events")).filter((c) => c !== "id");
const FIRST = ["Aline", "Eric", "Claudine", "Patrick", "Diane", "Olivier", "Chantal", "Emmanuel", "Josiane", "Fabrice", "Sandrine", "Innocent", "Vestine", "Kevin", "Solange", "Thierry"];
const LAST = ["Uwase", "Niyonzima", "Mukamana", "Habimana", "Ingabire", "Nshimiyimana", "Uwimana", "Mugisha", "Iradukunda", "Hakizimana", "Umutoni", "Ndayisaba"];

const started = Date.now();
for (let c = 1; c <= COURSES; c++) {
  const spaceId = uuid();
  await insert("spaces", await fix("spaces", [{ ...space, id: spaceId, name: `Scale ${c}: Cell Biology`, course_code: `SCL ${100 + c}`, department }]));
  await insert("space_members", staff.map((s) => ({ ...s, space_id: spaceId })));
  const docMap = new Map(docs.map((d) => [d.id, uuid()]));
  await insert("documents", docs.map((d) => ({ ...d, id: docMap.get(d.id), space_id: spaceId })));
  const setMap = new Map(sets.map((s) => [s.id, uuid()]));
  await insert("study_sets", await fix("study_sets", sets.map((s) => ({ ...s, id: setMap.get(s.id), space_id: spaceId, document_id: s.document_id ? docMap.get(s.document_id) ?? null : null }))));
  const examMap = new Map(exams.map((e) => [e.id, uuid()]));
  await insert("exams", await fix("exams", exams.map((e) => ({ ...e, id: examMap.get(e.id), space_id: spaceId, source_document_ids: (e.source_document_ids ?? []).map((d) => docMap.get(d) ?? d), reference_document_ids: (e.reference_document_ids ?? []).map((d) => docMap.get(d) ?? d) }))));

  const users = [], members = [], seats = [], attempts = [], integrity = [], mastery = [], concepts = [], events = [], abilities = [], days = [], instDays = [];
  for (let i = 0; i < STUDENTS; i++) {
    const t = templates[i % templates.length];
    const id = uuid();
    const name = `${FIRST[(i * 7 + c) % FIRST.length]} ${LAST[(i * 5 + c * 3) % LAST.length]}`;
    users.push({ ...t, id, email: `scale-${c}-${i}@example.com`, name, birth_year: 2004, needs_guardian_consent: false });
    for (const m of tMember.get(t.id) ?? []) members.push({ ...m, id: uuid(), user_id: id });
    seats.push({ space_id: spaceId, user_id: id, role: "student", joined_at: new Date(Date.now() - 20 * 86400_000), added_by: null });
    for (const a of tAttempts.get(t.id) ?? []) {
      const aid = uuid();
      attempts.push({ ...a, id: aid, user_id: id, space_id: spaceId, exam_id: a.exam_id ? examMap.get(a.exam_id) ?? null : null, set_id: a.set_id ? setMap.get(a.set_id) ?? null : null });
      const ig = tIntegrity.get(a.id);
      if (ig) integrity.push({ ...ig, attempt_id: aid });
    }
    for (const r of tMastery.get(t.id) ?? []) mastery.push({ ...r, user_id: id, space_id: spaceId });
    for (const r of tConcepts.get(t.id) ?? []) concepts.push({ ...r, user_id: id, space_id: spaceId });
    for (const r of tEvents.get(t.id) ?? []) events.push(Object.fromEntries(eventCols.map((k) => [k, k === "user_id" ? id : k === "space_id" ? spaceId : r[k]])));
    for (const r of tAbilities.get(t.id) ?? []) abilities.push({ ...r, user_id: id, space_id: spaceId });
    for (const r of tDays.get(t.id) ?? []) days.push({ ...r, user_id: id });
    for (const r of tInstDays.get(t.id) ?? []) instDays.push({ ...r, user_id: id });
  }
  await insert("users", users);
  await insert("memberships", members);
  await insert("space_members", seats);
  await insert("attempts", await fix("attempts", attempts));
  await insert("attempt_integrity", await fix("attempt_integrity", integrity));
  await insert("mastery", mastery);
  await insert("learner_concepts", concepts);
  await insert("learner_events", await fix("learner_events", events));
  await insert("learner_abilities", abilities);
  await insert("activity_days", days);
  await insert("institution_activity", instDays);
  console.log(`course ${c}: ${spaceId}  ${STUDENTS} students, ${attempts.length} attempts, ${events.length} learning events`);
}
for (const t of ["users", "memberships", "space_members", "attempts", "attempt_integrity", "mastery", "learner_concepts", "learner_events", "learner_abilities", "activity_days", "institution_activity", "exams", "study_sets", "documents", "spaces"]) await sql`analyze ${sql(t)}`;
console.log(`done in ${((Date.now() - started) / 1000).toFixed(1)} s, department "${department}"`);
await sql.end();
