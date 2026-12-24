// The theme classes of each tone, written out whole so the styles are generated.

import type { Tone } from "../backend/types";

export const TONE_TEXT: Readonly<Record<Tone, string>> = {
  ink: "text-ink",
  muted: "text-muted",
  ok: "text-ok",
  warn: "text-warn",
  bad: "text-bad",
  accent: "text-accent",
};

/** The chip of each tone: its soft face with its ink. */
export const TONE_FILL: Readonly<Record<Tone, string>> = {
  ink: "bg-line-soft text-ink",
  muted: "bg-line-soft text-muted",
  ok: "bg-ok-face text-ok",
  warn: "bg-warn-face text-warn",
  bad: "bg-bad-face text-bad",
  accent: "bg-accent-soft text-accent",
};

/** The border of a card that shows a warning of the tone; other tones keep the line colour. */
export const TONE_BORDER: Readonly<Record<Tone, string>> = {
  ink: "border-line",
  muted: "border-line",
  ok: "border-line",
  warn: "border-warn/60",
  bad: "border-bad/60",
  accent: "border-line",
};
