// The picture of the 3D view for SNAPSHOT: the WebGL image with the title, the subtitle, the
// overlay box and every label drawn over it, as the panel shows them.

export const LABEL_FAMILY = "'Source Sans 3 Variable', system-ui, sans-serif";
const TITLE_FONT = `700 13px ${LABEL_FAMILY}`;
const SUBTITLE_FONT = `11px ${LABEL_FAMILY}`;
const OVERLAY_FONT = `13px ${LABEL_FAMILY}`;
/** Where the title and the subtitle sit on the panel (CSS px), as its classes place them. */
const TITLE_AT = { x: 8, y: 8 };
const SUBTITLE_Y = 28;
/** The overlay box: line height, padding and corner radius (CSS px). */
const OVERLAY_LINE = 16;
const OVERLAY_PAD = 12;
const OVERLAY_RADIUS = 8;

/** A label as drawn: its text centred on (x, y) in CSS px of the view. */
export interface CaptureLabel {
  text: string;
  x: number;
  y: number;
  colour: string;
  font: string;
}

/** Everything the picture holds besides the WebGL image. */
export interface View3DPicture {
  /** The picture's size in pixels: the WebGL canvas's. */
  width: number;
  height: number;
  /** Pixels per CSS px. */
  dpr: number;
  background: string;
  title: string;
  subtitle: string;
  overlay: string | null;
  labels: CaptureLabel[];
  colours: { ink: string; muted: string; raised: string; warn: string };
}

/** Draws the picture: the theme's background, the WebGL image, then the texts over it. */
export function composeView3D(ctx: CanvasRenderingContext2D, image: CanvasImageSource, pic: View3DPicture): void {
  const { width, height, dpr, colours } = pic;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = pic.background;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const l of pic.labels) {
    ctx.font = l.font;
    ctx.fillStyle = l.colour;
    ctx.fillText(l.text, l.x, l.y);
  }

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = TITLE_FONT;
  ctx.fillStyle = colours.ink;
  ctx.fillText(pic.title, TITLE_AT.x, TITLE_AT.y);
  ctx.font = SUBTITLE_FONT;
  ctx.fillStyle = colours.muted;
  ctx.fillText(pic.subtitle, TITLE_AT.x, SUBTITLE_Y);

  if (pic.overlay) {
    const lines = pic.overlay.split("\n");
    ctx.font = OVERLAY_FONT;
    const w = Math.max(...lines.map((t) => ctx.measureText(t).width)) + 2 * OVERLAY_PAD;
    const h = lines.length * OVERLAY_LINE + 2 * OVERLAY_PAD;
    const cx = width / dpr / 2;
    // Centred at 0.55 of the height from the bottom, as the viewer's box.
    const top = 0.45 * (height / dpr) - h / 2;
    ctx.beginPath();
    ctx.roundRect(cx - w / 2, top, w, h, OVERLAY_RADIUS);
    ctx.fillStyle = colours.raised;
    ctx.fill();
    ctx.strokeStyle = colours.warn;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = colours.ink;
    lines.forEach((t, i) => ctx.fillText(t, cx, top + OVERLAY_PAD + i * OVERLAY_LINE));
  }
}

let capturer: (() => string | null) | null = null;

/** The open 3D view registers how it takes its picture; returns the function that withdraws it. */
export function registerView3DCapture(fn: () => string | null): () => void {
  capturer = fn;
  return () => {
    if (capturer === fn) capturer = null;
  };
}

/** The 3D view as the panel shows it, as a base64 PNG data URL, or null when it is not open. */
export async function captureView3D(): Promise<string | null> {
  return capturer ? capturer() : null;
}
