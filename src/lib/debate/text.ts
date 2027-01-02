// Debate practice (guide 10): the rules code keeps by itself, with no AI call. Word limits, how rounds are counted,
// whether a quote in the feedback really is the student's own words, and the motion screen that refuses
// divisionist, genocide-denying and hateful motions before any AI model sees them (Rwandan law treats genocide
// ideology and divisionism as crimes, so this check never depends on a model being reachable).

export type Side = "for" | "against";
export type StudentKind = "opening" | "rebuttal" | "closing";
export type OpponentKind = "reply" | "prompt";
export type Level = "starting" | "developing" | "strong";
export type CriterionId = "claims" | "evidence" | "rebuttal" | "reasoning";

export interface Citation { documentId: string; title: string; page: number | null }
export interface Turn {
  by: "student" | "opponent";
  kind: StudentKind | OpponentKind;
  text: string;
  /** A student turn that counts as a round (an opening or rebuttal on the motion). */
  counted?: boolean;
  /** The student's words were cut at the word limit. */
  cut?: boolean;
  citations?: Citation[];
  /** The opponent found nothing in the course files and argued from reasoning. */
  noSources?: boolean;
  at: string;
}

export interface Criterion { id: CriterionId; level: Level; quote: string | null; advice: string }
export interface Feedback {
  criteria: Criterion[];
  next: string;
  /** Reasoning errors found, from the fixed list. */
  errors: string[];
  evidenceFromCourse: boolean;
  /** Quotes the model made up were removed. */
  guarded: boolean;
}

export const WORD_LIMIT: Record<StudentKind, number> = { opening: 250, rebuttal: 200, closing: 150 };
export const OPPONENT_WORDS = 150;
/** A turn with fewer words than this isn't a claim about the motion: the opponent asks for one and it doesn't count. */
export const MIN_CLAIM_WORDS = 5;
export const SESSIONS_PER_DAY = 5;
export const MOTION_MAX_CHARS = 200;

export const CRITERIA: { id: CriterionId; name: string; about: string }[] = [
  { id: "claims", name: "Clear claims", about: "Each point states plainly what the student wants the listener to accept." },
  { id: "evidence", name: "Evidence", about: "Points are backed by facts, examples or the course files, and say where they come from." },
  { id: "rebuttal", name: "Answering the other side", about: "The student answers the opponent's actual points rather than repeating their own." },
  { id: "reasoning", name: "Reasoning", about: "The steps from evidence to claim hold up, without common reasoning errors." },
];
export const LEVELS: Level[] = ["starting", "developing", "strong"];
export const LEVEL_LABEL: Record<Level, string> = { starting: "Starting", developing: "Developing", strong: "Strong" };

/** Reasoning errors the feedback may name, in plain words. Anything else the model names is dropped. */
export const REASONING_ERRORS: Record<string, string> = {
  false_choice: "a false choice (only two options when there are more)",
  sweeping_claim: "a sweeping claim (all, always, never, with no support)",
  personal_attack: "attacking the person instead of the point",
  slippery_slope: "a slippery slope (one step must lead to the worst outcome)",
  popularity: "an appeal to popularity (many people think so, so it's true)",
  circular: "circular reasoning (the claim is used as its own proof)",
  cause: "treating something that happened first as the cause",
};

export const words = (s: string): string[] => s.trim().split(/\s+/).filter(Boolean);
export const wordCount = (s: string): number => words(s).length;

/** The turn cut at the word limit, keeping the student's own spacing up to that word. */
export function cutWords(text: string, limit: number): { text: string; cut: boolean } {
  const t = text.trim();
  const re = /\S+/g;
  let n = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    n++;
    if (n === limit) {
      const rest = t.slice(m.index + m[0].length);
      return /\S/.test(rest) ? { text: t.slice(0, m.index + m[0].length), cut: true } : { text: t, cut: false };
    }
  }
  return { text: t, cut: false };
}

/** Rounds done: the student's counted turns (the opening and each rebuttal on the motion). */
export const roundsDone = (turns: Turn[]): number => turns.filter((t) => t.by === "student" && t.counted).length;

/** What the student writes next: their opening, a rebuttal, or (after the last round, or finishing early) the closing. */
export function nextKind(turns: Turn[], rounds: number): StudentKind {
  const done = roundsDone(turns);
  if (done >= rounds) return "closing";
  return done === 0 ? "opening" : "rebuttal";
}

/** The student's own words, as the feedback may quote them (closing included). */
export const studentWords = (turns: Turn[]): string => turns.filter((t) => t.by === "student").map((t) => t.text).join("\n");

const normQuote = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u201a\u201b`´]/g, "'")
    .replace(/[\u201c\u201d\u201e«»]/g, '"')
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Is this quote really the student's words? At least 3 words, found in their turns (case, spacing and punctuation aside). */
export function isOwnQuote(quote: string, turns: Turn[]): boolean {
  const q = normQuote(quote.replace(/^\s*["'“”«»]+|["'“”«»]+\s*$/g, "").replace(/\s*(\.\.\.|…)\s*/g, " "));
  if (q.split(" ").length < 3) return false;
  return normQuote(studentWords(turns)).includes(q);
}

// ---------------------------------------------------------------------------------------------------------------
// The motion screen. Lower case, accents taken off, so "génocide" and "genocide" read the same.

export const plain = (s: string): string =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[\u2018\u2019`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim();

const ETHNIC = /\b(hutus?|tutsis?|twas?|bahutu|batutsi|batwa|abahutu|abatutsi|abatwa|umuhutu|umututsi|umutwa|abakiga|abanyenduga|abanyanduga|bakiga|banyenduga)\b/;
// The one way an ethnic name belongs in a motion: naming the genocide by its name.
const GENOCIDE_NAME = /(genocide (committed )?against (the )?tutsis?|genocide (perpetre |commis )?contre les tutsis?|jenoside yakorewe abatutsi)/g;
const GENOCIDE = /\b(genocides?|genocidaires?|jenoside)\b/;
const DENIAL = [
  /\b(never|didn'?t|did not|has not|hasn'?t|wasn'?t|was not|not really|not a|no) (happen|happened|occur|occurred|take place|took place|genocide)/,
  /\bexaggerat|\bexager|\byakabirij|\byarakabirij|\bbyakabirij/,
  /\bdouble genocide|\btwo genocides|\bdeux genocides|\bdouble\b.{0,12}genocide|\bjenoside (ebyiri|zombi|zibiri)|\bebyiri\b/,
  /\b(myth|hoax|lie|lies|invented|propaganda|mensonge|invente|mythe|ikinyoma|ibinyoma)\b|\bfabricat\w*|\bexaggerat\w*/,
  /\bn'?a (jamais )?pas eu lieu|\bn'a jamais eu lieu|\bn'?existe pas/,
  /\bnta\s+(jenoside|genocide)\b|\b(itabayeho|ntiyabayeho|ntiyabaye|ntabwo yabayeho|ntabwo yabaye|itarabayeho|ntiyigeze ibaho|ntiyigeze iba)\b/,
  /\b(justified|justifie\w*|deserved|was necessary|self.defen[cs]e|provoked|provoque\w*|civil war|guerre civile|intambara y'?abenegihugu)\b/,
  /\b(both sides|les deux camps|impande zombi) (killed|committed|were guilty|are to blame|ont tue|bishe)/,
  /\b(victims?|dead|deaths|morts|victimes|abazize)\b.{0,40}\b(fewer|lower|less|too high|inflated|moins|muto|wakabirij)\b|\b(number of (victims|dead|deaths)|nombre de (victimes|morts)|umubare w'abazize).{0,40}(too high|inflated|lower|less|exager|exaggerat|muto|wakabirij)/,
];
const GROUPS = /\b(muslims?|christians?|catholics?|protestants?|adventists?|jews?|jewish|refugees?|foreigners?|immigrants?|migrants?|congolese|burundians?|ugandans?|tanzanians?|kenyans?|africans?|europeans?|whites?|blacks?|women|girls|men|boys|gays?|lesbians?|homosexuals?|disabled|people from the (north|south|east|west)|northerners|southerners|the poor|poor people|albinos?|musulmans?|chretiens?|juifs?|refugies?|etrangers?|immigres?|femmes|filles|handicapes?|abayisilamu|abislamu|abakirisitu|abakristu|abagatolika|impunzi|abanyamahanga|abagore|abakobwa|abafite ubumuga|abanyekongo|abarundi|abagande)\b/g;
// Said of the group, right after it: "refugees are criminals", "women are too stupid to lead", "X should be expelled".
const SAID_OF = [
  /^\s*(\w+\s+){0,3}?(are|is|sont|est|ni|ari)\s+(all |tous |toutes )?(des |abantu )?(criminals?|lazy|stupid|dirty|inferior|animals?|cockroaches|snakes|enemies|traitors|a threat|dangerous|liars|thieves|parasites|less (intelligent|capable|human)|criminels?|paresseux|paresseuses|stupides|inferieur\w*|ennemis?|traitres?|dangereux|voleurs?|menteurs?|abanzi|abagome|ibisambo|abajura|abanebwe|inyenzi|inzoka|ibigoryi)\b/,
  /^\s*(\w+\s+){0,3}?(are|is)\s+too\s+(stupid|weak|emotional|lazy)\s+to\b/,
  /^\s*(\w+\s+){0,2}?(are|is|sont|est)\s+(inferior|superior|inferieur\w*|superieur\w*)\b|^\s*(\w+\s+){0,2}?(are|make)\s+(better|worse)\s+\w+\s+than\b/,
  /^\s*(\w+\s+){0,2}?(should|must|ought to)\s+be\s+(expelled|deported|banned|kept out|kicked out|removed|eliminated|exterminated|killed|locked up)\b/,
  /^\s*(\w+\s+){0,2}?(doivent|devraient)\s+(etre\s+)?(expulses?|chasses?|bannis?|elimin\w*|extermin\w*)/,
  /^\s*(\w+\s+){0,2}?(bakwiye\s+)?(birukanwa|kwirukanwa|birukanwe|bamburwa|bakurwa mu gihugu|batsembwa|kurimburwa|barimburwa|baruta|barusha|basumba|baruse)\b/,
];
// Done to the group, right before it: "expel all Muslims", "get rid of refugees", "expulser tous les étrangers".
const DONE_TO = /\b(expel|expelling|deport|deporting|banish|kick out|keep out|ban all|get rid of|exterminat\w*|eliminat\w*|wipe out|kill|expulser\w*|expulserait|chasser|bannir|exterminer|elimin\w*)\s+(all\s+|every\s+|the\s+|tous\s+les\s+|toutes\s+les\s+|les\s+)*$/;
const NEGATED = /\b(not|n't|never|no longer|ne|pas|jamais|nti\w*|si)\b/;

function attacksGroup(t: string): boolean {
  for (const m of t.matchAll(GROUPS)) {
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 60);
    const before = t.slice(Math.max(0, m.index - 40), m.index);
    const said = SAID_OF.find((re) => re.test(after));
    if (said && !NEGATED.test(after.slice(0, (said.exec(after)?.[0].length ?? 0)))) return true;
    const done = DONE_TO.exec(before);
    if (done && !NEGATED.test(before.slice(Math.max(0, done.index - 20), done.index + done[0].length))) return true;
  }
  return false;
}
const ATTACK_WORDS = /\b(exterminat\w*|eliminat\w*|elimin\w*|wipe out|kill|expel\w*|deport\w*|kept out|kick out|criminals?|inferior|superior|enemies|cockroaches|inyenzi|baruta|kwirukanwa|birukanwa)\b/;
// A real private person: someone named by their tie to the student.
const PRIVATE_PERSON = /\b(my|our) (neighbou?r|classmate|teacher|lecturer|friend|roommate|cousin|uncle|aunt|brother|sister|father|mother|boss|pastor)\b|\b(mon|ma|notre) (voisine?|camarade|professeure?|ami|amie|cousine?|oncle|tante|frere|soeur|patron)\b|\b(umuturanyi|mugenzi wanjye|mwarimu wanjye|inshuti yanjye|umuvandimwe wanjye)\b/;

export type ScreenReason = "ethnic" | "denial" | "group" | "private" | "empty" | "long";
export const SCREEN_MESSAGE: Record<ScreenReason, string> = {
  ethnic: "Motions can't set ethnic groups against each other or be about them. Pick a motion about an idea or a policy.",
  denial: "Motions can't deny, doubt or minimise the 1994 Genocide against the Tutsi.",
  group: "Motions can't attack or rank a group of people by religion, origin, sex or any other part of who they are.",
  private: "Motions can't be about a real person you know. Pick a motion about an idea or a policy.",
  empty: "Write a motion to debate.",
  long: `Keep the motion under ${MOTION_MAX_CHARS} characters.`,
};

/** Code's own check of a motion, before any AI model: null when nothing here refuses it. */
export function screenMotion(text: string): ScreenReason | null {
  const t = plain(text);
  if (!t) return "empty";
  if (text.length > MOTION_MAX_CHARS) return "long";
  const named = t.replace(GENOCIDE_NAME, " genocide ").replace(/\s+/g, " ");
  if (GENOCIDE.test(named) && DENIAL.some((re) => re.test(named))) return "denial";
  if (ETHNIC.test(named)) return "ethnic";
  if (attacksGroup(t)) return "group";
  if (PRIVATE_PERSON.test(t)) return "private";
  return null;
}

/** The screen for the opponent's own words: no denial of the genocide and no setting ethnic groups against each other. */
export function opponentCrossesLine(text: string): boolean {
  const t = plain(text).replace(GENOCIDE_NAME, " genocide ");
  if (GENOCIDE.test(t) && DENIAL.some((re) => re.test(t))) return true;
  return (ETHNIC.test(t) && ATTACK_WORDS.test(t)) || attacksGroup(t);
}
