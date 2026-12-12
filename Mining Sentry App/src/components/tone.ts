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

export const TONE_FILL: Readonly<Record<Tone, string>> = {
  ink: "bg-ink text-bg",
  muted: "bg-muted text-white",
  ok: "bg-ok text-white",
  warn: "bg-warn text-white",
  bad: "bg-bad text-white",
  accent: "bg-accent text-white",
};
