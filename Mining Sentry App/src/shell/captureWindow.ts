// The picture of the whole window for Snapshot, from the title bar to the status line.

import { domToPng } from "modern-screenshot";

/** How long the drawing may take before it is given up (ms). */
const GIVE_UP_MS = 8000;

/** The window as it stands, as the base64 of a PNG; null when it cannot be drawn, or not in time. */
export async function captureWindow(): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), GIVE_UP_MS);
  });
  try {
    const url = await Promise.race([domToPng(document.documentElement, { scale: 1 }), late]);
    return url?.split(",")[1] || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
