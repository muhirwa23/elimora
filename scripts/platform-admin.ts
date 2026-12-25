/**
 * Grants or removes Algojua platform-admin rights (licences, institution suspension). Run on the server:
 *   npx tsx scripts/platform-admin.ts grant person@example.com
 *   npx tsx scripts/platform-admin.ts revoke person@example.com
 * There is deliberately no web route for this.
 */
import postgres from "postgres";

const [action, email] = process.argv.slice(2);
if (!["grant", "revoke"].includes(action) || !email) {
  console.error("Usage: npx tsx scripts/platform-admin.ts grant|revoke <email>");
  process.exit(1);
}
async function main(): Promise<number> {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
  const role = action === "grant" ? "platform_admin" : "user";
  const rows = await sql`update users set platform_role = ${role} where lower(email) = ${email.toLowerCase()} returning id, email_verified`;
  if (!rows.length) console.error(`No account with the email ${email}. Sign up first, then run this again.`);
  else console.log(`${email} is now ${role === "platform_admin" ? "a platform admin" : "an ordinary user"}.${rows[0].email_verified ? "" : " (Email not verified yet: they can't sign in until they verify.)"}`);
  await sql.end();
  return rows.length ? 0 : 1;
}

main().then((code) => process.exit(code), (err) => { console.error(err.message); process.exit(1); });
