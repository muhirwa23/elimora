import { describe, expect, it } from "vitest";
import { classifySpokenFollowUp, isNoise, micErrorMessage, normalizeSpeech } from "@/components/study/whiteboard/voiceIntent";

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
