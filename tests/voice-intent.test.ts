import { describe, expect, it } from "vitest";
import { classifySpokenFollowUp, decideSilentTurn, isNoise, MAX_SILENT_RELISTENS, micErrorMessage, normalizeSpeech, resolveRecognitionLang } from "@/components/study/whiteboard/voiceIntent";

describe("spoken follow-up intent", () => {
  it.each([
    "yes", "Yes!", "yeah", "Yep.", "got it", "Got it, thanks", "makes sense", "That makes sense.", "yes, that makes sense",
    "carry on", "continue", "Continue please", "next", "ok continue", "Okay, carry on", "yes carry on", "um, yes", "I understand",
    "yup", "mhm", "mm-hmm", "uh-huh", "Uh huh.",
  ])("hears %j as carry on", (s) => {
    expect(classifySpokenFollowUp(s)).toBe("continue");
  });

  it.each(["yego", "Yego!", "nibyo", "ni byo", "ego", "komeza", "yego, komeza", "Yego murakoze"])("hears Kinyarwanda %j as carry on", (s) => {
    expect(classifySpokenFollowUp(s)).toBe("continue");
  });

  it.each(["oui", "Oui !", "ouais", "d'accord", "D’accord", "daccord", "je comprends", "compris", "J'ai compris", "c'est bon", "continuer", "on continue", "oui, continue"])(
    "hears French %j as carry on",
    (s) => {
      expect(classifySpokenFollowUp(s)).toBe("continue");
    },
  );

  it.each([
    "explain more simply", "Explain it more simply, please", "Can you explain that more simply?", "simpler", "too complicated",
    "That's too complicated", "I don't understand", "i dont understand", "I didn’t understand that", "I'm confused", "no", "not really",
    "explain it simply", "make it simple", "I'm lost", "im lost", "you lost me",
  ])("hears %j as explain more simply", (s) => {
    expect(classifySpokenFollowUp(s)).toBe("simpler");
  });

  it.each(["oya", "Oya.", "ntabwo numva", "sinumva", "subiramo"])("hears Kinyarwanda %j as explain more simply", (s) => {
    expect(classifySpokenFollowUp(s)).toBe("simpler");
  });

  it.each(["non", "Non.", "je ne comprends pas", "Je ne comprends pas.", "pas compris", "plus simple", "explique plus simplement", "c'est trop compliqué"])(
    "hears French %j as explain more simply",
    (s) => {
      expect(classifySpokenFollowUp(s)).toBe("simpler");
    },
  );

  it.each([
    "give me an example", "Give me an example.", "can you show another example?", "explain in more detail",
    "Explain that in more detail step by step", "why does the cell need oxygen?", "yes, but why is that?", "yes but give me an example",
    "explain more simply with an example", "what is ATP", "how does it work", "tell me more", "yego, ariko kuki?", "oui mais pourquoi ?",
  ])("sends %j to the tutor as a follow-up", (s) => {
    expect(classifySpokenFollowUp(s)).toBe("ask");
  });

  it.each(["", "uh", "um", "umm", "hmm", "hm", "er", "ah", "...", "…", "?!", "uh, um", "  "])("ignores filler or noise %j", (s) => {
    expect(classifySpokenFollowUp(s)).toBe("ignore");
    expect(isNoise(s)).toBe(true);
  });

  it("normalizes punctuation, case and filler words", () => {
    expect(normalizeSpeech("  Um, YES... carry on! ")).toBe("yes carry on");
    expect(normalizeSpeech("I don’t get it")).toBe("i dont get it");
    expect(normalizeSpeech("D'accord")).toBe("daccord");
  });
});

describe("microphone error messages", () => {
  it("says nothing for an aborted listen", () => {
    expect(micErrorMessage("aborted")).toBeNull();
  });
  it("explains blocked microphones, silence and connection trouble", () => {
    expect(micErrorMessage("not-allowed")).toMatch(/Microphone access is off/);
    expect(micErrorMessage("service-not-allowed")).toMatch(/Microphone access is off/);
    expect(micErrorMessage("no-speech")).toMatch(/didn't hear/);
    expect(micErrorMessage("audio-capture")).toMatch(/No microphone found/);
    expect(micErrorMessage("network")).toMatch(/connect/);
    expect(micErrorMessage("weird")).toMatch(/Couldn't hear/);
  });
});

describe("speech recognition language", () => {
  it("maps bare language codes to a default region", () => {
    expect(resolveRecognitionLang("en")).toBe("en-US");
    expect(resolveRecognitionLang("fr")).toBe("fr-FR");
    expect(resolveRecognitionLang("rw")).toBe("rw-RW");
    expect(resolveRecognitionLang("sw")).toBe("sw-KE");
    expect(resolveRecognitionLang("FR")).toBe("fr-FR");
  });

  it("keeps full BCP-47 tags, with canonical casing", () => {
    expect(resolveRecognitionLang("fr-CA")).toBe("fr-CA");
    expect(resolveRecognitionLang("en-GB")).toBe("en-GB");
    expect(resolveRecognitionLang("fr_ca")).toBe("fr-CA");
    expect(resolveRecognitionLang("zh-hant-tw")).toBe("zh-Hant-TW");
    expect(resolveRecognitionLang("rw-RW")).toBe("rw-RW");
  });

  it("uses the first usable candidate: lesson language, then browser language, then browser list", () => {
    expect(resolveRecognitionLang("fr", "en-GB")).toBe("fr-FR");
    expect(resolveRecognitionLang(undefined, "fr-FR", ["en-US"])).toBe("fr-FR");
    expect(resolveRecognitionLang(undefined, "rw")).toBe("rw-RW");
    expect(resolveRecognitionLang("", null, ["", "fr-BE"])).toBe("fr-BE");
    expect(resolveRecognitionLang(42 as unknown as string, "fr")).toBe("fr-FR");
  });

  it("falls back to en-US only when no language is available", () => {
    expect(resolveRecognitionLang()).toBe("en-US");
    expect(resolveRecognitionLang(undefined, null, "")).toBe("en-US");
    expect(resolveRecognitionLang("not a language", "<")).toBe("en-US");
  });
});

describe("silence and filler re-listen cap", () => {
  const confirm = { auto: true, voiceMode: true, onConfirm: true };

  /** Replays turns the way the mic's onend handler does: filler counts like silence, a real reply resets. */
  function replay(turns: string[]) {
    let silent = 0;
    const outcomes: string[] = [];
    for (const said of turns) {
      if (said && classifySpokenFollowUp(said) !== "ignore") {
        silent = 0;
        outcomes.push("reply");
        continue;
      }
      const d = decideSilentTurn({ silent, ...confirm });
      silent = d.silent;
      outcomes.push(d.outcome);
    }
    return { silent, outcomes };
  }

  it.each(["uh", "hmm", "...", "um, uh"])("classifies filler %j as ignore", (s) => {
    expect(classifySpokenFollowUp(s)).toBe("ignore");
  });

  it("retries silence twice, then stops", () => {
    expect(replay(["", "", ""])).toEqual({ silent: MAX_SILENT_RELISTENS + 1, outcomes: ["relisten", "relisten", "stop"] });
  });

  it("counts repeated filler like silence, so noise can't reopen the mic forever", () => {
    expect(replay(["uh", "hmm", "uh"])).toEqual({ silent: MAX_SILENT_RELISTENS + 1, outcomes: ["relisten", "relisten", "stop"] });
    const long = replay(Array.from({ length: 10 }, () => "uh"));
    expect(long.outcomes.filter((o) => o === "relisten")).toHaveLength(MAX_SILENT_RELISTENS);
    expect(long.silent).toBeGreaterThan(MAX_SILENT_RELISTENS);
  });

  it("counts mixed silence and filler together", () => {
    expect(replay(["", "uh", "hmm"]).outcomes).toEqual(["relisten", "relisten", "stop"]);
  });

  it("starts the count again after a real reply", () => {
    expect(replay(["uh", "yes", "hmm", "", "uh"]).outcomes).toEqual(["relisten", "reply", "relisten", "relisten", "stop"]);
  });

  it("doesn't auto re-listen for a tapped (manual) turn or outside the confirm beat", () => {
    expect(decideSilentTurn({ silent: 0, auto: false, voiceMode: true, onConfirm: true })).toEqual({ silent: 0, outcome: "none" });
    expect(decideSilentTurn({ silent: 0, auto: true, voiceMode: true, onConfirm: false })).toEqual({ silent: 0, outcome: "none" });
    expect(decideSilentTurn({ silent: 0, auto: true, voiceMode: false, onConfirm: true })).toEqual({ silent: 0, outcome: "none" });
  });
});
