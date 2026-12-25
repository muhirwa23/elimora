/**
 * Makes and keeps the tutor's voice. Each board step's audio is generated once per voice and kept in Postgres, so a
 * lesson heard again, or by a whole class, costs no more provider requests. Several steps are spoken in one request
 * and cut at the pauses between them, which keeps far under a free tier's requests per minute.
 *
 * When the provider says "too many requests", every server instance waits as long as it asks (a shared pause kept
 * in the rate_limits table) and the browser uses the device voice meanwhile. GEMINI_TTS_RPM (optional) spaces
 * requests below a known limit before the provider has to refuse them.
 */
import { db } from "../db";
import { HttpError } from "../http";
import { rateLimit } from "../ratelimit";
import { cleanSpeechText, encodeMp3, speechKey, splitAtPauses, TTS_GROUP_CHARS, TtsError, type TtsProvider } from "./tts";

let ready: Promise<void> | null = null;
/** The table comes with migration 0007; creating it here too means a host that never ran that migration still works. */
function ensureTable(): Promise<void> {
  ready ??= db()`
    create table if not exists tts_audio (
      key text primary key, mime text not null, bytes bytea not null, ms int not null default 0,
      created_at timestamptz not null default now())`.then(
    () => undefined,
    (err) => {
      ready = null;
      throw err;
    },
  );
  return ready;
}

export async function storedSpeech(key: string): Promise<{ mime: string; bytes: Buffer } | null> {
  await ensureTable();
  const [row] = await db()<{ mime: string; bytes: Buffer }[]>`select mime, bytes from tts_audio where key = ${key}`;
  return row ? { mime: row.mime, bytes: Buffer.from(row.bytes) } : null;
}

async function storedKeys(keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  await ensureTable();
  const rows = await db()<{ key: string }[]>`select key from tts_audio where key = any(${keys})`;
  return new Set(rows.map((r) => r.key));
}

const PAUSE_KEY = "app:tts-pause";

/** Milliseconds left of a pause the provider asked for (0 = go ahead). */
export async function voicePauseMs(now = Date.now()): Promise<number> {
  const [row] = await db()<{ lastRequest: string }[]>`select last_request from rate_limits where key = ${PAUSE_KEY}`;
  return row ? Math.max(0, Number(row.lastRequest) - now) : 0;
}

async function pauseVoice(ms: number) {
  const until = Date.now() + ms;
  await db()`
    insert into rate_limits (key, count, last_request) values (${PAUSE_KEY}, 1, ${until})
    on conflict (key) do update set last_request = greatest(rate_limits.last_request, ${until}), count = rate_limits.count + 1`;
}

export interface PrepareResult {
  /** Per text: its audio is stored and can be played. */
  ready: boolean[];
  /** Set when the provider asked us to wait: how long, in ms. */
  pauseMs?: number;
}

/** Splits steps into groups of whole steps, each under TTS_GROUP_CHARS. */
export function groupSteps(texts: string[]): string[][] {
  const groups: string[][] = [];
  let cur: string[] = [];
  let len = 0;
  for (const t of texts) {
    if (cur.length && len + t.length > TTS_GROUP_CHARS) {
      groups.push(cur);
      cur = [];
      len = 0;
    }
    cur.push(t);
    len += t.length + 2;
  }
  if (cur.length) groups.push(cur);
  return groups;
}

/**
 * Makes sure these board steps have stored audio, generating what's missing in as few requests as possible.
 * Logs one JSON line per provider request (timing and sizes, never text or keys).
 */
export async function prepareSpeech(provider: TtsProvider, rawTexts: string[], env = process.env): Promise<PrepareResult> {
  const texts = rawTexts.map(cleanSpeechText);
  const keys = texts.map((t) => (t ? speechKey(provider.voiceKey, t) : ""));
  const have = await storedKeys(keys.filter(Boolean));
  const missing = [...new Set(texts.filter((t, i) => t && !have.has(keys[i])))];
  const result = () => keys.map((k) => !!k && have.has(k));
  if (!missing.length) return { ready: result() };

  for (const group of groupSteps(missing)) {
    const pause = await voicePauseMs();
    if (pause > 0) return { ready: result(), pauseMs: pause };
    const rpm = Number(env.GEMINI_TTS_RPM ?? env.TTS_RPM);
    if (rpm > 0) {
      try {
        await rateLimit("tts-upstream", rpm, 60_000);
      } catch (err) {
        if (err instanceof HttpError) return { ready: result(), pauseMs: 20_000 };
        throw err;
      }
    }
    const started = Date.now();
    try {
      const pcm = await provider.synthesize(group.join("\n\n"), AbortSignal.timeout(45_000));
      const pieces = splitAtPauses(pcm, group.map((t) => t.length));
      let bytes = 0;
      for (let i = 0; i < group.length; i++) {
        const mp3 = encodeMp3({ samples: pieces[i], sampleRate: pcm.sampleRate });
        bytes += mp3.length;
        const key = speechKey(provider.voiceKey, group[i]);
        const ms = Math.round((pieces[i].length / pcm.sampleRate) * 1000);
        await db()`insert into tts_audio (key, mime, bytes, ms) values (${key}, 'audio/mpeg', ${mp3}, ${ms}) on conflict (key) do nothing`;
        have.add(key);
      }
      console.info(JSON.stringify({ tts: "ok", provider: provider.id, ms: Date.now() - started, steps: group.length, chars: group.join("").length, audioMs: Math.round((pcm.samples.length / pcm.sampleRate) * 1000), bytes }));
    } catch (err) {
      const status = err instanceof TtsError ? err.status : 0;
      console.warn(JSON.stringify({ tts: "failed", provider: provider.id, status: status || (err instanceof Error ? err.name : "error"), ms: Date.now() - started }));
      if (status === 429) {
        const e = err as TtsError;
        // A used-up daily quota won't come back in a minute; wait longer before asking again.
        const wait = Math.min(6 * 3600_000, Math.max(e.retryAfterMs ?? 0, e.daily ? 3600_000 : 30_000));
        await pauseVoice(wait);
        return { ready: result(), pauseMs: wait };
      }
      return { ready: result() };
    }
  }
  return { ready: result() };
}
