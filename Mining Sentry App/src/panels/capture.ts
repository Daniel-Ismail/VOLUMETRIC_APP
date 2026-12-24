// The picture of the 3D view for Snapshot: the scene's background and its WebGL image with the
// title, the subtitle, the labels, the legend and the overlay box drawn over it.

import { chartFont } from "../lib/chartAxes";
import { paletteStops } from "../lib/palette";
import { LEGEND_BAR, legendTexts, type LegendSpec } from "./view3d/Legend";

const TITLE_FONT = chartFont(13, true);
const SUBTITLE_FONT = chartFont(11);
const LEGEND_FONT = chartFont(11);
const OVERLAY_FONT = chartFont(13);
/** The strip above the scene that holds the title and the subtitle (CSS px), clear of the axes. */
export const CAPTURE_HEADER = 48;
/** Where they sit in it (CSS px). */
const TITLE_AT = { x: 8, y: 8 };
const SUBTITLE_Y = 28;
/** The overlay box: line height, padding and corner radius (CSS px). */
const OVERLAY_LINE = 16;
const OVERLAY_PAD = 12;
const OVERLAY_RADIUS = 8;
/** The legend's corner radius, and the gap between its labels and its bar (CSS px). */
const LEGEND_RADIUS = 3;
const LEGEND_GAP = 8;

/** A label as drawn: its text centred on (x, y) in CSS px of the scene. */
export interface CaptureLabel {
  text: string;
  x: number;
  y: number;
  colour: string;
  font: string;
}

/** Everything the picture holds besides the WebGL image. */
export interface View3DPicture {
  /** The picture's size in pixels: the WebGL canvas's and, above it, the strip. */
  width: number;
  height: number;
  /** Pixels per CSS px. */
  dpr: number;
  /** The scene's gradient, from the top to the bottom. */
  background: [top: string, bottom: string];
  title: string;
  subtitle: string;
  overlay: string | null;
  labels: CaptureLabel[];
  legend: LegendSpec | null;
  colours: { ink: string; muted: string; raised: string; warn: string };
}

/** The legend at the top right of a picture `width` CSS px wide, as the view shows it. */
function drawLegend(ctx: CanvasRenderingContext2D, legend: LegendSpec, width: number, ink: string): void {
  const { width: w, height: h, inset } = LEGEND_BAR;
  const x = width - inset - w;
  const ramp = ctx.createLinearGradient(0, inset + h, 0, inset);
  for (const [t, colour] of paletteStops(legend.palette)) ramp.addColorStop(t, colour);
  ctx.beginPath();
  ctx.roundRect(x, inset, w, h, LEGEND_RADIUS);
  ctx.fillStyle = ramp;
  ctx.fill();
  ctx.font = LEGEND_FONT;
  ctx.fillStyle = ink;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  legendTexts(legend).forEach((text, i) => ctx.fillText(text, x - LEGEND_GAP, inset + (i * h) / 2));
}

/** Draws the picture: the theme's background, the WebGL image, then the texts over it. */
export function composeView3D(ctx: CanvasRenderingContext2D, image: CanvasImageSource, pic: View3DPicture): void {
  const { width, height, dpr, colours } = pic;
  const header = CAPTURE_HEADER * dpr;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, pic.background[0]);
  sky.addColorStop(1, pic.background[1]);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, header, width, height - header);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = TITLE_FONT;
  ctx.fillStyle = colours.ink;
  ctx.fillText(pic.title, TITLE_AT.x, TITLE_AT.y);
  ctx.font = SUBTITLE_FONT;
  ctx.fillStyle = colours.muted;
  ctx.fillText(pic.subtitle, TITLE_AT.x, SUBTITLE_Y);

  // The scene starts under the strip.
  ctx.setTransform(dpr, 0, 0, dpr, 0, header);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const l of pic.labels) {
    ctx.font = l.font;
    ctx.fillStyle = l.colour;
    ctx.fillText(l.text, l.x, l.y);
  }

  if (pic.legend) drawLegend(ctx, pic.legend, width / dpr, colours.muted);

  if (pic.overlay) {
    ctx.textBaseline = "top";
    const lines = pic.overlay.split("\n");
    ctx.font = OVERLAY_FONT;
    const w = Math.max(...lines.map((t) => ctx.measureText(t).width)) + 2 * OVERLAY_PAD;
    const h = lines.length * OVERLAY_LINE + 2 * OVERLAY_PAD;
    const cx = width / dpr / 2;
    // Centred at 0.55 of the height from the bottom, as the viewer's box.
    const top = 0.45 * ((height - header) / dpr) - h / 2;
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
