/**
 * Seeds a realistic sample university on the LOCAL database, so the lecturer and dean "This week" views, exam review,
 * marking and course set-up have real content to show and test.
 *
 *   npx tsx scripts/seed-sample-class.ts [password]
 *
 * Needs the dev server (BASE, default http://localhost:3100), the demo AI model (DEMO_LLM, default
 * http://localhost:4020/v1) and DATABASE_URL pointing at localhost. It refuses to run against anything else.
 *
 * What it makes, through the app's own HTTP API as each person would (sign-up, email check, invitations, courses,
 * join codes, material, exams, quizzes, lessons, tutor chats):
 *   - one private university with two departments and three courses, an owner, an admin, a head of department and
 *     a lecturer per course;
 *   - 40 students with two weeks of varied activity: tests and quizzes with right and wrong answers on different
 *     ideas, tutor questions, lesson questions, a few students who keep failing one idea, some who stopped coming,
 *     two under-16 bridge students whose written answers wait for the lecturer, and one who never started.
 * The only raw SQL moves the times of what each action wrote into the past (the app writes "now"), sets join dates
 * two weeks back, and rebuilds the per-day activity counters to match those times. Shapes are always the app's own.
 *
 * Every address is @example.com. The sign-in list and the numbers each course should show are printed and written to
 * /tmp/sample-class.json (OUT_JSON), for tests/e2e/lecturer.mjs.
 */
import fs from "node:fs";
import postgres from "postgres";

const DB_URL = process.env.DATABASE_URL || "postgres://elimora:elimora@localhost/elimora";
const BASE = (process.env.BASE || process.env.ELIMORA_TEST_URL || "http://localhost:3100").replace(/\/$/, "");
const DEMO_LLM = process.env.DEMO_LLM || "http://localhost:4020/v1";
const OUT_JSON = process.env.OUT_JSON || "/tmp/sample-class.json";
const PASSWORD = process.argv[2] || process.env.SEED_PASSWORD || "Sample-class-2026";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}
if (!LOCAL_HOSTS.has(hostOf(DB_URL))) {
  console.error(`Refusing to run: DATABASE_URL must point at localhost (it points at "${hostOf(DB_URL) || "?"}").`);
  process.exit(2);
}
if (!LOCAL_HOSTS.has(hostOf(BASE))) {
  console.error(`Refusing to run: BASE must be a local dev server (it is "${hostOf(BASE) || "?"}").`);
  process.exit(2);
}
if (PASSWORD.length < 8) {
  console.error("The password must have at least 8 characters.");
  process.exit(2);
}

const sql = postgres(DB_URL, { max: 4, transform: postgres.camel, onnotice: () => {} });
const RUN = Date.now().toString(36).slice(-5);
const DAY = 86_400_000;
const NOW = Date.now();
const mockTakers: string[] = [];
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* A small browser-like client (cookies, Origin, its own address)      */
/* ------------------------------------------------------------------ */

let ipSeq = Math.floor(Math.random() * 200);
class Client {
  cookies = new Map<string, string>();
  ip = `198.19.${(ipSeq >> 8) % 250}.${(ipSeq++ % 250) + 1}`;
  constructor(public label: string) {}
  async req<T = any>(method: string, path: string, body?: unknown): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const headers: Record<string, string> = { origin: BASE, "x-forwarded-for": this.ip };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: "manual" });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const k = pair.slice(0, i), v = pair.slice(i + 1);
      if (!v || /max-age=0/i.test(c)) this.cookies.delete(k);
      else this.cookies.set(k, v);
    }
    const text = await res.text();
    if (res.status >= 400) throw new Error(`${this.label}: ${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
    try {
      return (text ? JSON.parse(text) : null) as T;
    } catch {
      return text as T;
    }
  }
  get = <T = any>(p: string) => this.req<T>("GET", p); // eslint-disable-line @typescript-eslint/no-explicit-any
  post = <T = any>(p: string, b: unknown = {}) => this.req<T>("POST", p, b); // eslint-disable-line @typescript-eslint/no-explicit-any
  patch = <T = any>(p: string, b: unknown) => this.req<T>("PATCH", p, b); // eslint-disable-line @typescript-eslint/no-explicit-any
  put = <T = any>(p: string, b: unknown) => this.req<T>("PUT", p, b); // eslint-disable-line @typescript-eslint/no-explicit-any
}

async function mailLink(to: string, kind: string): Promise<string> {
  for (let i = 0; i < 60; i++) {
    const [m] = await sql<{ bodyText: string }[]>`select body_text from mail_outbox where lower(to_email) = ${to.toLowerCase()} and kind = ${kind} order by created_at desc limit 1`;
    const link = m?.bodyText.match(/https?:\/\/\S+/)?.[0];
    if (link) return link.replace(/^https?:\/\/[^/]+/, "");
    await sleep(200);
  }
  throw new Error(`no ${kind} mail for ${to}`);
}

async function register(c: Client, body: Record<string, unknown> & { email: string; name: string }) {
  await c.post("/api/register", { password: PASSWORD, ...body });
  await c.get(await mailLink(body.email, "verify_email"));
  const me = await c.get<{ user: { id: string } }>("/api/me");
  return me.user.id;
}

const slug = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z ]/g, "").trim().replace(/\s+/g, ".");
const emailFor = (name: string) => `${slug(name)}.${RUN}@example.com`;

/* ------------------------------------------------------------------ */
/* Courses, material and questions                                     */
/* ------------------------------------------------------------------ */

type Q =
  | { type: "mcq"; prompt: string; options: string[]; answer: number; concept: string; topic: string; marks: number; explanation: string; wrong?: number }
  | { type: "tf"; prompt: string; answer: boolean; concept: string; topic: string; marks: number; explanation: string }
  | { type: "fill"; prompt: string; answer: string; accept: string[]; concept: string; topic: string; marks: number; explanation: string; wrongText: string }
  | { type: "free"; prompt: string; modelAnswer: string; keyPoints: string[]; concept: string; topic: string; marks: number; explanation: string; goodAnswer: string };

/** The demo model writes questions of these types in this order; edits keep each question's type. */
const SLOT_TYPES = ["mcq", "tf", "mcq", "fill", "tf", "free"] as const;

interface CourseSpec {
  key: "bio" | "sta" | "acc";
  name: string;
  code: string;
  department: string;
  level: string;
  lecturer: string;
  materialTitle: string;
  material: string;
  /** The idea a few students keep getting wrong. */
  target: string;
  week1: Q[];
  week2: Q[];
  chatsThisWeek: string[];
  chatsLastWeek: string[];
}

const BIO_NOTES = `Unit 3: Cell respiration

Why cells respire. Every living cell needs energy to stay alive: to move, to grow and to build new molecules. Cells get this energy by respiration, which releases the energy stored in glucose and keeps it as ATP, a molecule the cell can use straight away.

Aerobic respiration. Aerobic respiration uses oxygen. Glucose and oxygen react to give carbon dioxide, water and up to 38 ATP from one glucose molecule. It happens mainly in the mitochondria. Each mitochondrion has a folded inner membrane, the cristae, which gives a large surface for making ATP.

Muscle cells. Cells that use a lot of energy, such as muscle cells, contain many mitochondria, because they need a lot of ATP to contract.

Anaerobic respiration. Without oxygen, cells respire anaerobically in the cytoplasm. Anaerobic respiration releases far less energy: only 2 ATP per glucose. In human muscle it makes lactic acid, which causes tiredness and cramp during hard exercise. The lactic acid is broken down later, when oxygen is available again.

Fermentation. In yeast, anaerobic respiration is called fermentation. It makes ethanol and carbon dioxide. Bakers use the carbon dioxide to make bread rise, and brewers use the ethanol.

Comparing the two. Aerobic respiration needs oxygen, happens in the mitochondria and releases up to 38 ATP. Anaerobic respiration needs no oxygen, happens in the cytoplasm and releases 2 ATP.`;

const STA_NOTES = `Week 1-2: Describing data and probability

The mean is the sum of the values divided by how many values there are. The median is the middle value of a sorted list. The mode is the value that appears most often.

Standard deviation measures spread: how far values usually are from the mean. It is never negative, it is 0 when every value is the same, and it is measured in the same units as the data. Two groups can have the same mean but very different standard deviations: the group with the larger standard deviation is more spread out.

Probability. The probability of an event is a number from 0 to 1. For a fair die, each face has probability 1/6. A probability can never be more than 1.

Sampling. A random sample gives every member of the population the same chance of being chosen, so it avoids bias. Asking only your friends gives a convenience sample, which is usually not typical of the whole population.`;

const ACC_NOTES = `Unit 1-2: Foundations and adjustments

The accounting equation: Assets = Liabilities + Equity. Double entry means every transaction affects at least two accounts, with equal debits and credits. A trial balance lists all ledger balances to check that total debits equal total credits.

Depreciation spreads the cost of a non-current asset over its useful life. It is an expense, not a cash payment. Straight-line depreciation charges the same amount every year: (cost - scrap value) / useful life. Reducing balance depreciation charges a fixed percentage of the remaining book value, so the charge falls each year. Accumulated depreciation is the total depreciation charged on an asset so far.

Accruals and prepayments. An accrued expense is an expense used in the period but not yet paid, such as unpaid rent at the year end; it is a current liability. A prepayment is an expense paid in advance for a later period; it is a current asset.`;

const COURSES: CourseSpec[] = [
  {
    key: "bio",
    name: "Cell Biology",
    code: "BIO 1101",
    department: "School of Health Sciences",
    level: "Year 1",
    lecturer: "Grace Uwimana",
    materialTitle: "Unit 3: Cell respiration",
    material: BIO_NOTES,
    target: "Anaerobic respiration",
    week1: [
      { type: "mcq", prompt: "Where does aerobic respiration mainly take place?", options: ["Nucleus", "Mitochondria", "Ribosomes", "Cell membrane"], answer: 1, concept: "Mitochondria", topic: "Cell structure", marks: 1, explanation: "Aerobic respiration happens mainly in the mitochondria." },
      { type: "tf", prompt: "Anaerobic respiration releases more energy than aerobic respiration.", answer: false, concept: "Anaerobic respiration", topic: "Respiration", marks: 1, explanation: "Anaerobic gives 2 ATP per glucose; aerobic gives up to 38." },
      { type: "mcq", prompt: "How many ATP does anaerobic respiration make from one glucose?", options: ["2", "6", "38", "None"], answer: 0, concept: "Anaerobic respiration", topic: "Respiration", marks: 1, explanation: "Only 2 ATP per glucose." },
      { type: "fill", prompt: "In yeast, anaerobic respiration makes ethanol and carbon ____.", answer: "dioxide", accept: ["CO2"], concept: "Fermentation", topic: "Respiration", marks: 1, explanation: "Fermentation makes ethanol and carbon dioxide.", wrongText: "monoxide" },
      { type: "tf", prompt: "Muscle cells contain many mitochondria.", answer: true, concept: "Mitochondria", topic: "Cell structure", marks: 1, explanation: "They use a lot of energy, so they need a lot of ATP." },
      { type: "free", prompt: "Explain why muscle cells contain many mitochondria.", modelAnswer: "Muscle cells use a lot of energy to contract; aerobic respiration in the mitochondria releases that energy as ATP, so they need many mitochondria.", keyPoints: ["Muscle cells use a lot of energy", "Respiration that makes ATP happens in the mitochondria"], concept: "Energy in muscle cells", topic: "Cell structure", marks: 2, explanation: "See the notes on muscle cells.", goodAnswer: "Muscles use lots of energy to contract and the mitochondria make the ATP by respiration." },
    ],
    week2: [
      { type: "mcq", prompt: "Which gas is used up in aerobic respiration?", options: ["Carbon dioxide", "Oxygen", "Nitrogen", "Hydrogen"], answer: 1, concept: "Aerobic respiration", topic: "Respiration", marks: 1, explanation: "Aerobic respiration uses oxygen." },
      { type: "tf", prompt: "Anaerobic respiration in human muscle makes lactic acid.", answer: true, concept: "Anaerobic respiration", topic: "Respiration", marks: 1, explanation: "Without oxygen, muscles make lactic acid." },
      { type: "mcq", prompt: "How many ATP can aerobic respiration release from one glucose?", options: ["2", "4", "Up to 38", "100"], answer: 2, concept: "Aerobic respiration", topic: "Respiration", marks: 2, explanation: "Up to 38 ATP per glucose." },
      { type: "fill", prompt: "Anaerobic respiration happens in the ____ of the cell.", answer: "cytoplasm", accept: [], concept: "Anaerobic respiration", topic: "Respiration", marks: 1, explanation: "Anaerobic respiration happens in the cytoplasm.", wrongText: "nucleus" },
      { type: "tf", prompt: "Fermentation in yeast makes ethanol.", answer: true, concept: "Fermentation", topic: "Respiration", marks: 1, explanation: "Yeast makes ethanol and carbon dioxide." },
      { type: "free", prompt: "Compare aerobic and anaerobic respiration: where each happens and how much energy each releases.", modelAnswer: "Aerobic respiration needs oxygen, happens in the mitochondria and releases up to 38 ATP. Anaerobic respiration needs no oxygen, happens in the cytoplasm and releases only 2 ATP.", keyPoints: ["Aerobic needs oxygen, anaerobic does not", "Aerobic in mitochondria, anaerobic in cytoplasm", "Up to 38 ATP compared with 2 ATP"], concept: "Comparing respiration types", topic: "Respiration", marks: 4, explanation: "See 'Comparing the two' in the notes.", goodAnswer: "Aerobic uses oxygen in the mitochondria and gives more ATP; anaerobic has no oxygen and gives 2 ATP." },
    ],
    chatsThisWeek: [
      "Why does anaerobic respiration make so little ATP?",
      "What is the difference between aerobic and anaerobic respiration?",
      "Where exactly does anaerobic respiration happen in the cell?",
      "Why do my muscles hurt after running? Is it lactic acid?",
      "What do the cristae in a mitochondrion do?",
      "Can you explain fermentation in yeast again?",
    ],
    chatsLastWeek: ["What is ATP used for?", "Why do muscle cells have many mitochondria?", "What does respiration release from glucose?"],
  },
  {
    key: "sta",
    name: "Business Statistics",
    code: "STA 2104",
    department: "School of Business",
    level: "Year 2",
    lecturer: "Patrick Nshimiyimana",
    materialTitle: "Week 1-2: Describing data and probability",
    material: STA_NOTES,
    target: "Standard deviation",
    week1: [
      { type: "mcq", prompt: "The mean of 4, 6, 8 and 10 is:", options: ["6", "7", "8", "28"], answer: 1, concept: "Mean", topic: "Describing data", marks: 1, explanation: "(4 + 6 + 8 + 10) / 4 = 7." },
      { type: "tf", prompt: "A standard deviation can be negative.", answer: false, concept: "Standard deviation", topic: "Describing data", marks: 1, explanation: "Spread is never negative." },
      { type: "mcq", prompt: "Which number tells you how far values usually are from the mean?", options: ["Median", "Mode", "Standard deviation", "Sample size"], answer: 2, concept: "Standard deviation", topic: "Describing data", marks: 2, explanation: "Standard deviation measures spread around the mean." },
      { type: "fill", prompt: "The middle value of a sorted list is the ____.", answer: "median", accept: [], concept: "Median", topic: "Describing data", marks: 1, explanation: "The median is the middle value.", wrongText: "mean" },
      { type: "tf", prompt: "If every value in a data set is the same, the standard deviation is 0.", answer: true, concept: "Standard deviation", topic: "Describing data", marks: 1, explanation: "No spread means a standard deviation of 0." },
      { type: "free", prompt: "Explain why a random sample is better than asking only your friends.", modelAnswer: "A random sample gives everyone in the population the same chance of being picked, so it avoids bias; friends are a convenience sample and usually not typical of everyone.", keyPoints: ["Everyone has the same chance of being chosen", "Friends are not typical, so the result is biased"], concept: "Sampling", topic: "Sampling", marks: 4, explanation: "See 'Sampling' in the notes.", goodAnswer: "Random sampling gives everyone a fair chance so there is less bias than asking friends who are like me." },
    ],
    week2: [
      { type: "mcq", prompt: "A fair die is rolled once. What is the probability of getting a 6?", options: ["1/6", "1/2", "1/3", "6"], answer: 0, concept: "Probability", topic: "Probability", marks: 1, explanation: "One face out of six." },
      { type: "tf", prompt: "The probability of an event can be greater than 1.", answer: false, concept: "Probability", topic: "Probability", marks: 1, explanation: "Probabilities go from 0 to 1." },
      { type: "mcq", prompt: "Two classes have the same mean mark. Class A has a standard deviation of 2 and class B of 9. Which is true?", options: ["Class A's marks are more spread out", "Class B's marks are more spread out", "Both are equally spread out", "Class B has a higher mean"], answer: 1, concept: "Standard deviation", topic: "Describing data", marks: 2, explanation: "A larger standard deviation means more spread." },
      { type: "fill", prompt: "The value that appears most often in a data set is the ____.", answer: "mode", accept: [], concept: "Mode", topic: "Describing data", marks: 1, explanation: "The mode is the most frequent value.", wrongText: "median" },
      { type: "tf", prompt: "Standard deviation is measured in the same units as the data.", answer: true, concept: "Standard deviation", topic: "Describing data", marks: 1, explanation: "It is in the units of the data." },
      { type: "free", prompt: "A shop's daily sales have a mean of 200,000 RWF and a standard deviation of 50,000 RWF. Explain what the standard deviation tells the owner.", modelAnswer: "On a typical day sales are about 50,000 RWF above or below the 200,000 RWF average, so the owner can expect sales to vary by roughly that much.", keyPoints: ["Sales usually differ from the mean by about 50,000 RWF", "It shows how much daily sales vary"], concept: "Interpreting spread", topic: "Describing data", marks: 4, explanation: "Standard deviation is the usual distance from the mean.", goodAnswer: "Most days the sales are around 50,000 RWF more or less than 200,000, so it shows how much sales change." },
    ],
    chatsThisWeek: [
      "I still don't understand standard deviation. Can you explain it simply?",
      "Why can't a standard deviation be negative?",
      "How do I compare the spread of two classes?",
      "What is the difference between the median and the mean?",
      "How do I find the probability of rolling a 6?",
    ],
    chatsLastWeek: ["What is a random sample?", "How do I work out the mean?"],
  },
  {
    key: "acc",
    name: "Financial Accounting",
    code: "ACC 1102",
    department: "School of Business",
    level: "Year 1",
    lecturer: "Diane Mukeshimana",
    materialTitle: "Unit 1-2: Foundations and adjustments",
    material: ACC_NOTES,
    target: "Depreciation",
    week1: [
      { type: "mcq", prompt: "Which is the accounting equation?", options: ["Assets = Liabilities + Equity", "Assets = Income - Expenses", "Equity = Assets + Liabilities", "Cash = Profit"], answer: 0, concept: "Accounting equation", topic: "Foundations", marks: 1, explanation: "Assets = Liabilities + Equity." },
      { type: "tf", prompt: "Every transaction affects at least two accounts.", answer: true, concept: "Double entry", topic: "Foundations", marks: 1, explanation: "That is double entry." },
      { type: "mcq", prompt: "A machine costs 1,000,000 RWF, lasts 5 years and has no scrap value. Straight-line depreciation per year is:", options: ["100,000 RWF", "200,000 RWF", "500,000 RWF", "1,000,000 RWF"], answer: 1, concept: "Depreciation", topic: "Non-current assets", marks: 2, explanation: "1,000,000 / 5 = 200,000 RWF a year." },
      { type: "fill", prompt: "A list of all ledger balances used to check that debits equal credits is a trial ____.", answer: "balance", accept: [], concept: "Trial balance", topic: "Foundations", marks: 1, explanation: "It is the trial balance.", wrongText: "sheet" },
      { type: "tf", prompt: "Depreciation is a cash payment made each year.", answer: false, concept: "Depreciation", topic: "Non-current assets", marks: 1, explanation: "Depreciation is an expense, not a cash payment." },
      { type: "free", prompt: "Explain why a business records depreciation.", modelAnswer: "To spread the cost of a non-current asset over the years it is used, so each year's profit carries a fair share of the cost and the asset's value in the books is realistic.", keyPoints: ["Spreads the cost over the useful life", "Matches the cost to the years that benefit"], concept: "Why depreciation matters", topic: "Non-current assets", marks: 4, explanation: "See 'Depreciation' in the notes.", goodAnswer: "It spreads the cost of the asset over the years it is used so each year's profit is fair." },
    ],
    week2: [
      { type: "mcq", prompt: "Rent of 300,000 RWF for December is still unpaid at the year end. This is:", options: ["An accrued expense", "A prepayment", "Income", "A non-current asset"], answer: 0, concept: "Accruals", topic: "Adjustments", marks: 1, explanation: "An expense used but not yet paid is accrued." },
      { type: "tf", prompt: "A prepayment is shown as a current asset.", answer: true, concept: "Prepayments", topic: "Adjustments", marks: 1, explanation: "It is paid in advance, so it is an asset." },
      { type: "mcq", prompt: "A vehicle bought for 12,000,000 RWF is depreciated at 25% a year on the reducing balance. Depreciation in year 2 is:", options: ["3,000,000 RWF", "2,250,000 RWF", "6,000,000 RWF", "750,000 RWF"], answer: 1, concept: "Depreciation", topic: "Non-current assets", marks: 2, explanation: "Year 1: 3,000,000; book value 9,000,000; year 2: 25% of 9,000,000 = 2,250,000 RWF." },
      { type: "fill", prompt: "The total depreciation charged on an asset so far is called accumulated ____.", answer: "depreciation", accept: [], concept: "Depreciation", topic: "Non-current assets", marks: 1, explanation: "Accumulated depreciation.", wrongText: "profit" },
      { type: "tf", prompt: "Under straight-line depreciation the charge is the same every year.", answer: true, concept: "Depreciation", topic: "Non-current assets", marks: 1, explanation: "Straight-line charges the same each year." },
      { type: "free", prompt: "Explain the difference between an accrual and a prepayment.", modelAnswer: "An accrual is an expense used in the period but not yet paid (a liability); a prepayment is paid in advance for a later period (an asset).", keyPoints: ["Accrual: used but not yet paid, a liability", "Prepayment: paid in advance, an asset"], concept: "Accruals and prepayments", topic: "Adjustments", marks: 4, explanation: "See 'Accruals and prepayments'.", goodAnswer: "An accrual is not paid yet but used, a prepayment is paid early for next period." },
    ],
    chatsThisWeek: [
      "How is reducing balance depreciation different from straight-line?",
      "Is depreciation a cash payment?",
      "What is accumulated depreciation?",
      "What is the difference between an accrual and a prepayment?",
    ],
    chatsLastWeek: ["What is the accounting equation?", "How do I check a trial balance?"],
  },
];
/** What the demo model writes for a quiz or an unedited exam (tests/e2e/demo-llm.mjs): the mock exam and the quiz. */
const DEMO_QUESTIONS: Q[] = COURSES[0].week1.map((q, i) => (i === 5 ? { ...q, concept: "Mitochondria" } : { ...q }));

for (const c of COURSES) {
  for (const set of [c.week1, c.week2]) {
    set.forEach((q, i) => {
      if (q.type !== SLOT_TYPES[i]) throw new Error(`${c.key}: question ${i + 1} must be ${SLOT_TYPES[i]}`);
    });
  }
}

/* ------------------------------------------------------------------ */
/* Students and what each one does                                     */
/* ------------------------------------------------------------------ */

type Profile = "strong" | "average" | "struggling" | "repeater" | "inactive" | "never";
interface Seat {
  course: CourseSpec["key"];
  profile: Profile;
}
interface StudentSpec {
  name: string;
  seats: Seat[];
  /** Under 16 (a bridge-programme student): no AI marking until a guardian agrees, so written answers wait. */
  minor?: boolean;
}

// Fictional names. Each list gives, per course, the profile of each seat, in order.
const NAMES = [
  "Aline Mukamana", "Jean Claude Habimana", "Divine Uwase", "Eric Niyonzima", "Chantal Ingabire", "Olivier Mugisha",
  "Sandrine Umutoni", "Fabrice Ndayisaba", "Josiane Nyirahabimana", "Kevin Hakizimana", "Ange Uwamahoro", "Yves Iradukunda",
  "Clarisse Mukeshimana", "Moses Byiringiro", "Esther Umuhoza", "Thierry Nkurunziza", "Gloria Isimbi", "Samuel Tuyishime",
  "Nadine Uwera", "Emmanuel Kwizera", "Belyse Ishimwe", "Arsene Manzi", "Solange Mutoni", "Didier Rukundo",
  "Pacifique Uwizeye", "Honorine Nyiransabimana", "Jonathan Gatete", "Lydia Umwali", "Christian Ntwari", "Keza Ingabire",
  "Benjamin Shema", "Alice Kayitesi", "Prince Mucyo", "Vanessa Uwineza", "Gilbert Habiyaremye", "Ruth Nyiramana",
  "Elie Niyitegeka", "Liliane Mukandayisenga", "Fred Mutabazi", "Joyce Ikirezi",
];
const PLAN: Record<CourseSpec["key"], Profile[]> = {
  // 16 seats: 4 strong, 4 average, 3 repeaters, 2 struggling, 2 inactive, 1 never.
  bio: ["strong", "average", "repeater", "strong", "average", "struggling", "repeater", "inactive", "strong", "average", "repeater", "never", "strong", "average", "struggling", "inactive"],
  // 14 seats (the last two also take accounting).
  sta: ["average", "strong", "repeater", "struggling", "average", "repeater", "inactive", "strong", "average", "repeater", "never", "strong", "average", "struggling"],
  // 12 seats: 10 own, plus the last two statistics students.
  acc: ["strong", "repeater", "average", "struggling", "inactive", "strong", "repeater", "average", "never", "average"],
};
const ACC_SHARED: Profile[] = ["average", "repeater"];

function buildStudents(): StudentSpec[] {
  const out: StudentSpec[] = [];
  let n = 0;
  for (const p of PLAN.bio) out.push({ name: NAMES[n++], seats: [{ course: "bio", profile: p }] });
  for (const p of PLAN.sta) out.push({ name: NAMES[n++], seats: [{ course: "sta", profile: p }] });
  for (const p of PLAN.acc) out.push({ name: NAMES[n++], seats: [{ course: "acc", profile: p }] });
  // The last two statistics students also take accounting.
  const shared = out.filter((s) => s.seats[0].course === "sta").slice(-2);
  shared.forEach((s, i) => s.seats.push({ course: "acc", profile: ACC_SHARED[i] }));
  // Two under-16 bridge students in Cell Biology (one average, one strong): their written answers wait for the lecturer.
  out[1].minor = true;
  out[3].minor = true;
  if (out.length !== 40) throw new Error(`expected 40 students, planned ${out.length}`);
  return out;
}

/** A deterministic 0..1 number for a name and a salt, so the same plan gives the same days and answers. */
function hash01(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return (h % 10000) / 10000;
}

/** Which questions (0..5) a student gets wrong on a test, by profile. Free answers: wrong = left blank. */
function wrongOn(course: CourseSpec, test: Q[], profile: Profile, who: string, salt: string): Set<number> {
  const r = hash01(who + salt);
  const target = test.map((q, i) => (q.concept === course.target ? i : -1)).filter((i) => i >= 0);
  switch (profile) {
    case "strong":
      return new Set(r < 0.5 ? [] : [r < 0.75 ? 3 : 4]);
    case "average": {
      const pool = [0, 1, 2, 3, 4].filter((i) => !target.includes(i) || r > 0.6);
      const a = pool[Math.floor(r * pool.length)];
      const b = pool[(Math.floor(r * pool.length) + 2) % pool.length];
      return new Set([a, b]);
    }
    case "repeater":
      return new Set(target);
    case "struggling":
    case "inactive":
      return profile === "struggling" ? new Set([0, 1, 2, 3, 5]) : new Set([1, 3]);
    default:
      return new Set();
  }
}

function answerFor(q: Q, wrong: boolean): unknown {
  switch (q.type) {
    case "mcq":
      return wrong ? (q.answer + 1) % q.options.length : q.answer;
    case "tf":
      return wrong ? !q.answer : q.answer;
    case "fill":
      return wrong ? q.wrongText : q.answer;
    case "free":
      return wrong ? "" : q.goodAnswer;
  }
}

/* ------------------------------------------------------------------ */
/* The app's own marking, replayed on the plan for the expected counts */
/* ------------------------------------------------------------------ */

const WRONG = 0.5;
interface Graded { concept: string; score: number; max: number; pending: boolean }
/** Mirrors the app: objective answers right or wrong; the demo model gives a written answer 2 marks; minors' written answers wait. */
function gradePlan(test: Q[], answers: Record<string, unknown>, minor: boolean): Graded[] {
  return test.map((q, i) => {
    const a = answers[String(i)];
    if (q.type === "free") {
      const text = String(a ?? "").trim();
      if (!text) return { concept: q.concept, score: 0, max: q.marks, pending: false };
      if (minor) return { concept: q.concept, score: 0, max: q.marks, pending: true };
      return { concept: q.concept, score: Math.min(2, q.marks), max: q.marks, pending: false };
    }
    return { concept: q.concept, score: a === q.answer ? q.marks : 0, max: q.marks, pending: false };
  });
}
/** One outcome per marked question, as the student's memory records it (answers held for the teacher left out). */
function questionOutcomes(g: Graded[]): [string, number][] {
  return g.filter((r) => !r.pending).map((r) => [r.concept, r.max ? r.score / r.max : 0]);
}

/* ------------------------------------------------------------------ */
/* Moving what an action wrote into the past                           */
/* ------------------------------------------------------------------ */

/** Runs `fn` for one user, then moves every row it wrote for that user (times at or after the start) to `at`. */
async function doneAt<T>(userId: string, at: Date, fn: () => Promise<T>): Promise<T> {
  const [{ mark }] = await sql<{ mark: Date }[]>`select clock_timestamp() as mark`;
  const out = await fn();
  const [{ shift }] = await sql<{ shift: string }[]>`select (${at.toISOString()}::timestamptz - clock_timestamp())::text as shift`;
  const s = shift;
  await sql`update learner_events set created_at = created_at + ${s}::interval where user_id = ${userId} and created_at >= ${mark}`;
  await sql`update attempts set started_at = started_at + ${s}::interval, submitted_at = submitted_at + ${s}::interval
    where user_id = ${userId} and started_at >= ${mark}`;
  await sql`update messages m set created_at = m.created_at + ${s}::interval from chats c where c.id = m.chat_id and c.user_id = ${userId} and m.created_at >= ${mark}`;
  await sql`update chats set created_at = case when created_at >= ${mark} then created_at + ${s}::interval else created_at end,
    updated_at = updated_at + ${s}::interval where user_id = ${userId} and updated_at >= ${mark}`;
  for (const col of ["misconception_at", "last_seen_at", "updated_at", "next_review_at", "fsrs_due_at", "fsrs_last_review_at", "helped_at"]) {
    await sql`update learner_concepts set ${sql(col)} = ${sql(col)} + ${s}::interval where user_id = ${userId} and ${sql(col)} >= ${mark}`.catch(() => {});
  }
  await sql`update ai_usage set created_at = created_at + ${s}::interval where user_id = ${userId} and created_at >= ${mark}`.catch(() => {});
  return out;
}

/** A moment `daysAgo` days back, during class hours in Kigali (07:00-19:00 UTC+2), varied by `salt`. */
function when(daysAgo: number, salt: string): Date {
  const d = new Date(NOW - daysAgo * DAY);
  d.setUTCHours(6 + Math.floor(hash01(salt) * 11), Math.floor(hash01(salt + "m") * 60), 0, 0);
  // Never in the future, and never within a few minutes of now.
  return d.getTime() > NOW - 10 * 60_000 ? new Date(NOW - (30 + hash01(salt) * 120) * 60_000) : d;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function waitFor<T>(what: string, fn: () => Promise<T | null | undefined | false>, ms = 180_000): Promise<T> {
  const t = Date.now();
  while (Date.now() - t < ms) {
    const v = await fn();
    if (v) return v as T;
    await sleep(1000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function pool<T>(items: T[], n: number, fn: (x: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  }));
}

/** Reads a streamed tutor answer to its end, so the answer is saved. */
async function ask(c: Client, spaceId: string, documentId: string | null, question: string) {
  const { chat } = await c.post<{ chat: { id: string } }>("/api/chats", { spaceId, documentId });
  await c.post(`/api/chats/${chat.id}/messages`, { content: question, scope: documentId ? "document" : "space" });
}

async function main() {
  log(`Seeding the sample university (run ${RUN}) at ${BASE}`);
  await sql`delete from rate_limits`;

  // ---------------------------------------------------------- staff
  const owner = new Client("owner");
  const ownerName = "Claudine Uwase";
  const ownerEmail = emailFor(ownerName);
  const institutionName = `Kigali Hills University (sample ${RUN})`;
  const ownerId = await register(owner, { mode: "institution", institutionName, kind: "university", name: ownerName, email: ownerEmail });
  const { institution } = await owner.get<{ institution: { id: string } }>("/api/institution/overview");
  const institutionId = institution.id;
  // The demo AI model, so material is read and questions are written locally without a paid key.
  await owner.put("/api/admin/provider", { name: "Demo", baseUrl: DEMO_LLM, apiKey: "demo-key", models: [{ id: "demo", label: "Demo" }], defaultModel: "demo", embeddingModel: "demo-embed" });
  log("institution", institutionId);

  async function invite(role: string, name: string, extra: Record<string, unknown> = {}) {
    const email = emailFor(name);
    const res = await owner.post<{ results: { ok: boolean; error?: string }[] }>("/api/institution/members", { emails: [email], role, ...extra });
    if (!res.results[0]?.ok) throw new Error(`invite ${role} failed: ${res.results[0]?.error}`);
    const invitationId = (await mailLink(email, "invitation")).split("/invite/")[1];
    const c = new Client(role);
    const id = await register(c, { mode: "personal", name, email });
    await c.post(`/api/invitations/${invitationId}`, {});
    return { c, id, email, name };
  }
  const admin = await invite("admin", "Jacques Mugabo");
  const hod = await invite("coordinator", "Immaculee Nyirasafari", { department: "School of Business" });
  // If the head-of-department column exists but the invitation didn't carry it, set it as the invitation would.
  await sql`update memberships set department = 'School of Business' where user_id = ${hod.id} and institution_id = ${institutionId} and department is null`.catch(() => {});
  const lecturers: Record<string, Awaited<ReturnType<typeof invite>>> = {};
  for (const c of COURSES) lecturers[c.key] = await invite("teacher", c.lecturer);
  log("staff invited and signed up");

  // ---------------------------------------------------------- courses, material, sets, exams
  interface Made {
    spec: CourseSpec;
    id: string;
    joinCode: string;
    docId: string;
    week1: string;
    week2: string;
    mock?: string;
    draft?: string;
    quiz?: string;
    lesson?: string;
  }
  const made: Record<string, Made> = {};
  for (const spec of COURSES) {
    const { id } = await owner.post<{ id: string }>("/api/institution/courses", {
      name: spec.name, courseCode: spec.code, department: spec.department, level: spec.level, subject: spec.name, teacherIds: [lecturers[spec.key].id],
    });
    const lec = lecturers[spec.key].c;
    const { space } = await lec.get<{ space: { joinCode: string } }>(`/api/spaces/${id}`);
    // Material: published so students can open it. Cell Biology is fully set up; the others not yet (the checklist shows it).
    const doc = await lec.post<{ id: string }>(`/api/spaces/${id}/documents`, { kind: "text", title: spec.materialTitle, text: spec.material, purpose: "material", prepare: spec.key === "bio" });
    made[spec.key] = { spec, id, joinCode: space.joinCode, docId: doc.id, week1: "", week2: "" };
    log("course", spec.code, id, "code", space.joinCode);
  }
  for (const m of Object.values(made)) {
    const lec = lecturers[m.spec.key].c;
    await waitFor(`${m.spec.code} material`, async () => (await lec.get<{ document: { status: string } }>(`/api/documents/${m.docId}`)).document.status === "ready");
    const docs = await sql<{ visibility: string }[]>`select visibility from documents where id = ${m.docId}`;
    if (docs[0]?.visibility !== "published") await lec.patch(`/api/documents/${m.docId}`, { visibility: "published" }).catch(() => {});
  }

  async function makeExam(m: Made, title: string, questions: Q[] | null, opts: { mock?: boolean; minutes?: number; share?: boolean; check?: boolean } = {}) {
    const lec = lecturers[m.spec.key].c;
    const { id } = await lec.post<{ id: string }>(`/api/spaces/${m.id}/exams`, {
      title, sourceDocumentIds: [m.docId], settings: { count: 6, types: ["mcq", "tf", "fill", "free"], timeLimitMinutes: opts.minutes ?? 30, difficulty: "mixed", ...(opts.mock ? { mock: true } : {}) },
    });
    const exam = await waitFor(`exam ${title}`, async () => {
      const e = (await lec.get<{ exam: { status: string; questions: { type: string }[] } }>(`/api/exams/${id}`)).exam;
      if (e.status === "failed") throw new Error(`exam ${title} failed`);
      return e.status === "ready" ? e : null;
    });
    if (questions) {
      if (exam.questions.length !== questions.length) throw new Error(`exam ${title}: ${exam.questions.length} questions were written, expected ${questions.length}`);
      // The lecturer edits each written question into their own (an edited question counts as checked).
      for (let i = 0; i < questions.length; i++) {
        const { wrongText: _w, goodAnswer: _g, ...q } = questions[i] as Q & { wrongText?: string; goodAnswer?: string };
        void _w;
        void _g;
        await lec.patch(`/api/exams/${id}/questions/${i}`, { count: questions.length, question: { ...q, pages: [1], difficulty: "medium" } });
      }
    }
    if (opts.check !== false) await lec.post(`/api/exams/${id}/check-all`, { count: exam.questions.length });
    if (opts.share !== false) await lec.patch(`/api/exams/${id}`, { published: true });
    return id;
  }
  for (const m of Object.values(made)) {
    m.week1 = await makeExam(m, `${m.spec.code} Week 1 test`, m.spec.week1);
    m.week2 = await makeExam(m, `${m.spec.code} Week 2 test`, m.spec.week2);
    log("exams ready", m.spec.code);
  }
  // Cell Biology: a timed mock exam, and Financial Accounting: a Week 3 draft the lecturer still has to check.
  made.bio.mock = await makeExam(made.bio, "BIO 1101 Mock exam: respiration", null, { mock: true, minutes: 20 });
  made.acc.draft = await makeExam(made.acc, "ACC 1102 Week 3 test (draft)", null, { share: false, check: false });

  // Cell Biology's lesson, quiz and flashcards were made on upload ("Get it ready for students"): wait, then approve.
  {
    const lec = lecturers.bio.c;
    const sets = await waitFor("Cell Biology study sets", async () => {
      const rows = await sql<{ id: string; kind: string; status: string }[]>`select id, kind, status from study_sets where document_id = ${made.bio.docId} and kind in ('whiteboard','quiz','flashcards')`;
      return rows.length >= 3 && rows.every((r) => r.status === "ready") ? rows : null;
    }, 240_000);
    for (const s of sets) {
      await lec.patch(`/api/study-sets/${s.id}`, { approved: true });
      if (s.kind === "quiz") made.bio.quiz = s.id;
      if (s.kind === "whiteboard") made.bio.lesson = s.id;
    }
    log("Cell Biology lesson, quiz and flashcards ready and approved");
  }
  // Staff accounts and courses look two to three weeks old.
  const staffIds = [ownerId, admin.id, hod.id, ...Object.values(lecturers).map((l) => l.id)];
  await sql`update users set created_at = now() - interval '21 days' where id = any(${staffIds}::uuid[])`;
  await sql`update memberships set created_at = now() - interval '21 days' where institution_id = ${institutionId} and user_id = any(${staffIds}::uuid[])`;
  await sql`update spaces set created_at = now() - interval '18 days' where institution_id = ${institutionId}`;
  for (const m of Object.values(made)) {
    await sql`update exams set created_at = now() - interval '13 days', approved_at = case when approved_at is null then null else now() - interval '12 days' end where id = ${m.week1}`;
    await sql`update exams set created_at = now() - interval '6 days 12 hours', approved_at = case when approved_at is null then null else now() - interval '6 days 6 hours' end where id = ${m.week2}`;
  }

  // ---------------------------------------------------------- students
  const students = buildStudents();
  interface Done {
    name: string;
    email: string;
    id: string;
    minor: boolean;
    seats: Seat[];
  }
  const done: Done[] = [];
  // Expected numbers, per course, from the plan and the replayed marking.
  type Ev = { course: string; student: string; concept: string; outcome: number; at: number; source: string };
  const events: Ev[] = [];
  const attemptsPlanned: { course: string; student: string; kind: "exam" | "quiz"; at: number; mark: number | null }[] = [];
  const chatsPlanned: { course: string; student: string; at: number }[] = [];
  const lessonPlanned: { course: string; student: string; at: number }[] = [];
  const pendingPlanned: { course: string; student: string; exam: string }[] = [];
  const lastActive = new Map<string, number>();
  const touch = (course: string, student: string, at: number) => lastActive.set(`${course}|${student}`, Math.max(lastActive.get(`${course}|${student}`) ?? 0, at));

  await sql`delete from rate_limits`;
  await pool(students, 5, async (s, idx) => {
    const c = new Client(s.name);
    const email = emailFor(s.name);
    const first = made[s.seats[0].course];
    const id = await register(c, { mode: "code", code: first.joinCode, name: s.name, email, birthYear: s.minor ? new Date().getFullYear() - 15 : 2003 + (idx % 4) });
    // The welcome page redeems the code given at sign-up once the email is confirmed; do the same.
    await c.post("/api/enroll", { code: first.joinCode });
    for (const seat of s.seats.slice(1)) await c.post("/api/enroll", { code: made[seat.course].joinCode });
    // Joined two weeks ago.
    const joined = `${14 + (idx % 3)} days`;
    await sql`update space_members set joined_at = now() - ${joined}::interval where user_id = ${id}`;
    await sql`update memberships set created_at = now() - ${joined}::interval where user_id = ${id}`;
    await sql`update users set created_at = now() - ${joined}::interval - interval '1 hour' where id = ${id}`;

    // Every action of this student, oldest first, so mastery builds up in order.
    type Act = { at: Date; run: () => Promise<void> };
    const acts: Act[] = [];
    for (const seat of s.seats) {
      const m = made[seat.course];
      const spec = m.spec;
      const p = seat.profile;
      if (p === "never") continue;
      const takeTest = (examId: string, test: Q[], at: Date, salt: string, repeatWrong?: Set<number>) => {
        const wrong = repeatWrong ?? wrongOn(spec, test, p, s.name, salt);
        const answers = Object.fromEntries(test.map((q, i) => [String(i), answerFor(q, wrong.has(i))]));
        const g = gradePlan(test, answers, !!s.minor);
        const score = g.reduce((n, r) => n + r.score, 0), max = g.reduce((n, r) => n + (r.pending ? 0 : r.max), 0);
        attemptsPlanned.push({ course: spec.key, student: s.name, kind: "exam", at: at.getTime(), mark: max ? score / max : null });
        for (const [concept, outcome] of questionOutcomes(g)) events.push({ course: spec.key, student: s.name, concept, outcome, at: at.getTime(), source: `${examId}:${at.getTime()}` });
        if (g.some((r) => r.pending)) pendingPlanned.push({ course: spec.key, student: s.name, exam: examId });
        touch(spec.key, s.name, at.getTime());
        acts.push({
          at,
          run: async () => {
            const { attemptId } = await c.post<{ attemptId: string }>(`/api/exams/${examId}/start`, {});
            await c.post(`/api/attempts/${attemptId}/submit`, { answers });
          },
        });
      };
      // Week 1 test, 10 to 12 days ago: everyone who started.
      takeTest(m.week1, spec.week1, when(10 + Math.floor(hash01(s.name + "w1") * 3), s.name + spec.key + "w1"), "w1");
      if (p !== "inactive") {
        // Week 2 test, 1 to 5 days ago.
        takeTest(m.week2, spec.week2, when(1 + Math.floor(hash01(s.name + "w2") * 5), s.name + spec.key + "w2"), "w2");
      }
      // Cell Biology: the quiz and the lesson's quick question.
      if (spec.key === "bio" && m.quiz && p !== "inactive") {
        const quiz = DEMO_QUESTIONS;
        // Students who find it hard practise with the quiz this week; the others took it last week.
        const at = when((p === "repeater" || p === "struggling" ? 2 : 8) + Math.floor(hash01(s.name + "q") * 3), s.name + "quiz");
        const wrong = p === "repeater" ? new Set([1, 2]) : wrongOn(spec, quiz, p === "struggling" ? "struggling" : "strong", s.name, "quiz");
        const answers = Object.fromEntries(quiz.map((q, i) => [String(i), answerFor(q, wrong.has(i))]));
        const g = gradePlan(quiz, answers, !!s.minor);
        const score = g.reduce((n, r) => n + r.score, 0), max = g.reduce((n, r) => n + (r.pending ? 0 : r.max), 0);
        attemptsPlanned.push({ course: "bio", student: s.name, kind: "quiz", at: at.getTime(), mark: max ? score / max : null });
        for (const [concept, outcome] of questionOutcomes(g)) events.push({ course: "bio", student: s.name, concept, outcome, at: at.getTime(), source: `quiz:${at.getTime()}` });
        touch("bio", s.name, at.getTime());
        acts.push({ at, run: async () => void (await c.post(`/api/study-sets/${m.quiz}/attempt`, { answers })) });
      }
      // Lessons are an AI study tool, so the under-16s wait for a guardian's consent for them too.
      if (spec.key === "bio" && m.lesson && !s.minor && (p === "strong" || p === "repeater" || p === "average")) {
        const at = when(2 + Math.floor(hash01(s.name + "l") * 4), s.name + "lesson");
        const right = p !== "repeater";
        lessonPlanned.push({ course: "bio", student: s.name, at: at.getTime() });
        events.push({ course: "bio", student: s.name, concept: "Inside the mitochondrion", outcome: right ? 1 : 0, at: at.getTime(), source: `lesson:${m.lesson}` });
        touch("bio", s.name, at.getTime());
        acts.push({ at, run: async () => void (await c.post(`/api/study-sets/${m.lesson}/check`, { step: "s1-2", choice: right ? 0 : 1 })) });
      }
      // Tutor questions: not for the under-16s (AI waits for a guardian), never for "never".
      if (!s.minor) {
        const asksNow = p === "repeater" || p === "struggling" || (p === "average" && hash01(s.name + "ask") < 0.6) || (p === "strong" && hash01(s.name + "ask") < 0.3);
        const asksBefore = p === "inactive" || hash01(s.name + "askb") < 0.35;
        const pick = (list: string[], salt: string) => list[Math.floor(hash01(s.name + salt) * list.length)];
        const add = (q: string, at: Date) => {
          chatsPlanned.push({ course: spec.key, student: s.name, at: at.getTime() });
          touch(spec.key, s.name, at.getTime());
          acts.push({ at, run: () => ask(c, m.id, m.docId, q) });
        };
        if (asksBefore) add(pick(spec.chatsLastWeek, "cb"), when(9 + Math.floor(hash01(s.name + "cbd") * 3), s.name + spec.key + "cb"));
        if (asksNow) {
          const n = p === "repeater" || p === "struggling" ? 2 : 1;
          for (let k = 0; k < n; k++) add(pick(spec.chatsThisWeek, `c${k}`), when(1 + Math.floor(hash01(s.name + `cd${k}`) * 5), s.name + spec.key + `c${k}`));
        }
      }
    }
    // Two Cell Biology students take the timed mock exam this week (one of them under 16).
    if (s.seats[0].course === "bio" && s.seats[0].profile === "strong" && idx < 4) {
      const m = made.bio;
      const at = when(1, s.name + "mock");
      const answers = Object.fromEntries(DEMO_QUESTIONS.map((q, i) => [String(i), answerFor(q, i === 0 || i === 1)]));
      const g = gradePlan(DEMO_QUESTIONS, answers, !!s.minor);
      const score = g.reduce((n, r) => n + r.score, 0), max = g.reduce((n, r) => n + (r.pending ? 0 : r.max), 0);
      attemptsPlanned.push({ course: "bio", student: s.name, kind: "exam", at: at.getTime(), mark: max ? score / max : null });
      for (const [concept, outcome] of questionOutcomes(g)) events.push({ course: "bio", student: s.name, concept, outcome, at: at.getTime(), source: `mock:${at.getTime()}` });
      if (g.some((r) => r.pending)) pendingPlanned.push({ course: "bio", student: s.name, exam: m.mock! });
      touch("bio", s.name, at.getTime());
      acts.push({
        at,
        run: async () => {
          const { attemptId } = await c.post<{ attemptId: string }>(`/api/exams/${m.mock}/start`, {});
          await c.post(`/api/attempts/${attemptId}/submit`, { answers });
        },
      });
      mockTakers.push(s.name);
    }
    acts.sort((a, b) => a.at.getTime() - b.at.getTime());
    for (const a of acts) await doneAt(id, a.at, a.run);
    done.push({ name: s.name, email, id, minor: !!s.minor, seats: s.seats });
    if ((done.length % 10) === 0) log(`${done.length} of ${students.length} students done`);
  });

  // The per-day activity counters, rebuilt from the moved times (they were all counted "today").
  const ids = done.map((d) => d.id);
  await sql`delete from institution_activity where institution_id = ${institutionId} and user_id = any(${ids}::uuid[])`;
  await sql`insert into institution_activity (institution_id, user_id, day, events)
    select ${institutionId}::uuid, x.user_id, x.day, count(*)::int from (
      select e.user_id, (e.created_at at time zone 'Africa/Kigali')::date as day from learner_events e join spaces sp on sp.id = e.space_id
        where sp.institution_id = ${institutionId} and e.user_id = any(${ids}::uuid[])
      union all
      select c.user_id, (m.created_at at time zone 'Africa/Kigali')::date from messages m join chats c on c.id = m.chat_id join spaces sp on sp.id = c.space_id
        where m.role = 'user' and sp.institution_id = ${institutionId} and c.user_id = any(${ids}::uuid[])
      union all
      select a.user_id, (a.started_at at time zone 'Africa/Kigali')::date from attempts a join spaces sp on sp.id = a.space_id
        where sp.institution_id = ${institutionId} and a.user_id = any(${ids}::uuid[])
    ) x group by 1, 2, 3`;
  await sql`delete from activity_days where user_id = any(${ids}::uuid[])`.catch(() => {});
  await sql`insert into activity_days (user_id, day, events)
    select user_id, day, sum(events)::int from institution_activity where user_id = any(${ids}::uuid[]) group by 1, 2`.catch(() => {});

  // ---------------------------------------------------------- expected numbers and a self-check
  const weekStart = NOW - 7 * DAY;
  const prevStart = NOW - 14 * DAY;
  const expected: Record<string, unknown> = {};
  const checks: { course: string; what: string; want: unknown; got: unknown; ok: boolean }[] = [];
  for (const spec of COURSES) {
    const k = spec.key;
    const enrolled = done.filter((d) => d.seats.some((x) => x.course === k));
    // The under-16s have no learning memory until a guardian agrees, so their answers are not in these counts.
    const minors = new Set(done.filter((d) => d.minor).map((d) => d.name));
    const ev = events.filter((e) => e.course === k && !minors.has(e.student));
    // Ideas: wrong answers this week, by idea.
    const ideas = new Map<string, { wrong: number; students: Set<string>; wrongLastWeek: number; repeat: number }>();
    for (const e of ev) {
      if (e.outcome >= WRONG || e.at < prevStart) continue;
      const i = ideas.get(e.concept) ?? { wrong: 0, students: new Set(), wrongLastWeek: 0, repeat: 0 };
      if (e.at >= weekStart) {
        i.wrong++;
        i.students.add(e.student);
        if (ev.some((p) => p.student === e.student && p.concept === e.concept && p.outcome < WRONG && p.at < e.at && p.source !== e.source)) i.repeat++;
      } else i.wrongLastWeek++;
      ideas.set(e.concept, i);
    }
    const ranked = [...ideas].filter(([, v]) => v.wrong > 0)
      .sort((a, b) => b[1].wrong - a[1].wrong || b[1].students.size - a[1].students.size || a[0].localeCompare(b[0], "en", { sensitivity: "base" }))
      .slice(0, 5)
      .map(([label, v]) => ({ label, wrong: v.wrong, students: v.students.size, wrongLastWeek: v.wrongLastWeek, repeat: v.repeat, change: v.wrong - v.wrongLastWeek }));
    // Students who need help: inactive (no activity for 7 days or more) and tests (last 3 average below 50%) from the
    // plan; mastery from the stored mastery (an Elo estimate), read back below.
    const help = new Map<string, string[]>();
    for (const d of enrolled) {
      const reasons: string[] = [];
      const last = lastActive.get(`${k}|${d.name}`);
      if (!last || NOW - last >= 7 * DAY) reasons.push("inactive");
      const marks = attemptsPlanned.filter((a) => a.course === k && a.student === d.name && a.mark !== null).sort((a, b) => b.at - a.at).slice(0, 3).map((a) => a.mark as number);
      if (marks.length && marks.reduce((x, y) => x + y, 0) / marks.length < 0.5) reasons.push("tests");
      if (reasons.length) help.set(d.name, reasons);
    }
    const thisWeek = (at: number) => at >= weekStart;
    const lastWeek = (at: number) => at >= prevStart && at < weekStart;
    const chats = chatsPlanned.filter((x) => x.course === k);
    expected[k] = {
      enrolled: enrolled.length,
      examAttempts: attemptsPlanned.filter((a) => a.course === k && a.kind === "exam" && thisWeek(a.at)).length,
      quizAttempts: attemptsPlanned.filter((a) => a.course === k && a.kind === "quiz" && thisWeek(a.at)).length,
      tutorQuestions: chats.filter((x) => thisWeek(x.at)).length,
      tutorQuestionsLastWeek: chats.filter((x) => lastWeek(x.at)).length,
      studentsUsingTutor: new Set(chats.filter((x) => thisWeek(x.at)).map((x) => x.student)).size,
      lessonsUsed: new Set(lessonPlanned.filter((x) => x.course === k && thisWeek(x.at)).map((x) => x.student)).size,
      ideas: ranked,
      help: Object.fromEntries(help),
      pending: pendingPlanned.filter((p) => p.course === k).map((p) => ({ student: p.student, exam: p.exam === made[k].week1 ? "week1" : p.exam === made[k].week2 ? "week2" : "mock" })),
    };
    // Read the course's week back as its lecturer and compare.
    const week = await lecturers[k].c.get<{
      ideas: { label: string; wrong: number; students: number; repeat: number; change: number }[];
      help: { students: { name: string; reasons: { code: string }[] }[] };
      aiUse: Record<string, number>;
    }>(`/api/spaces/${made[k].id}/class-week`);
    const e = expected[k] as { [x: string]: unknown; ideas: typeof ranked; help: Record<string, string[]> };
    for (const f of ["enrolled", "examAttempts", "quizAttempts", "tutorQuestions", "tutorQuestionsLastWeek", "studentsUsingTutor", "lessonsUsed"]) {
      checks.push({ course: k, what: f, want: e[f], got: week.aiUse[f], ok: e[f] === week.aiUse[f] });
    }
    const top = (l: { label: string; wrong: number; students: number; repeat: number }[]) => l.map((i) => `${i.label}:${i.wrong}/${i.students}/r${i.repeat}`).join(", ");
    checks.push({ course: k, what: "ideas", want: top(e.ideas), got: top(week.ideas), ok: top(e.ideas) === top(week.ideas) });
    // Mastery reasons can't be replayed exactly (Elo); take them from the app's answer, then check the rest matches.
    const got = new Map(week.help.students.map((h) => [h.name, h.reasons.map((r) => r.code)]));
    for (const [name, codes] of got) if (codes.includes("mastery")) e.help[name] = [...(e.help[name] ?? []), "mastery"].sort((a, b) => ["inactive", "mastery", "tests"].indexOf(a) - ["inactive", "mastery", "tests"].indexOf(b));
    const want = Object.entries(e.help).map(([n, r]) => `${n}:${r.join("+")}`).sort().join("; ");
    const have = [...got].map(([n, r]) => `${n}:${r.join("+")}`).sort().join("; ");
    checks.push({ course: k, what: "help list", want, got: have, ok: want === have });
  }

  const out = {
    run: RUN,
    base: BASE,
    password: PASSWORD,
    institution: { id: institutionId, name: institutionName },
    accounts: {
      owner: { name: ownerName, email: ownerEmail },
      admin: { name: admin.name, email: admin.email },
      headOfDepartment: { name: hod.name, email: hod.email, department: "School of Business" },
      lecturers: Object.fromEntries(COURSES.map((c) => [c.key, { name: lecturers[c.key].name, email: lecturers[c.key].email }])),
      students: done.map((d) => ({ name: d.name, email: d.email, minor: d.minor, seats: d.seats })),
    },
    courses: Object.fromEntries(Object.values(made).map((m) => [m.spec.key, {
      id: m.id, name: m.spec.name, code: m.spec.code, department: m.spec.department, joinCode: m.joinCode, docId: m.docId,
      week1: m.week1, week2: m.week2, mock: m.mock ?? null, draft: m.draft ?? null, quiz: m.quiz ?? null, lesson: m.lesson ?? null,
      target: m.spec.target, expected: expected[m.spec.key],
    }])),
    mockTakers,
    checks,
    seededAt: new Date(NOW).toISOString(),
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(out, null, 2));

  console.log("\nSign-in (password for every account: the one you passed, or the fixed test value)");
  console.log(`  Owner                 ${ownerEmail}`);
  console.log(`  Institution admin     ${admin.email}`);
  console.log(`  Head of department    ${hod.email}  (School of Business)`);
  for (const c of COURSES) console.log(`  Lecturer ${c.code.padEnd(12)} ${lecturers[c.key].email}`);
  console.log(`  Students (${done.length}), for example ${done[0].email}, ${done[16].email}`);
  console.log(`  Full list: ${OUT_JSON}`);
  const bad = checks.filter((c) => !c.ok);
  console.log(`\nSelf-check against the app's own "This week": ${checks.length - bad.length} of ${checks.length} match`);
  for (const b of bad) console.log(`  ✗ ${b.course} ${b.what}: want ${JSON.stringify(b.want)} got ${JSON.stringify(b.got)}`);
  await sql.end();
  return bad.length ? 1 : 0;
}

main().then((code) => process.exit(code), async (err) => {
  console.error(err instanceof Error ? err.stack : err);
  await sql.end().catch(() => {});
  process.exit(1);
});
