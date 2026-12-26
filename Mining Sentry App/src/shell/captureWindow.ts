// The picture of the whole window for Snapshot, from the title bar to the status line.

import { domToPng } from "modern-screenshot";

/** How long the drawing may take before it is given up (ms). */
const GIVE_UP_MS = 8000;

/** The copy that is drawn: the button that asked for the picture is off meanwhile, and is shown as it was. */
function undim(copy: Node): void {
  if (!(copy instanceof Element)) return;
  for (const button of copy.querySelectorAll<HTMLElement>("[data-snapshot-button]")) button.style.opacity = "1";
}

/** The window as it stands, as the base64 of a PNG; null when it cannot be drawn, or not in time. */
export async function captureWindow(): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), GIVE_UP_MS);
  });
  try {
    const drawing = domToPng(document.documentElement, {
      scale: 1,
      onCloneNode: undim,
      // Else a scrolled area is drawn from its top.
      features: { restoreScrollPosition: true },
    });
    const url = await Promise.race([drawing, late]);
    return url?.split(",")[1] || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
