// Texts of the 3D scene, drawn on canvases of their own in the page's font.

import { CanvasTexture, NoColorSpace, SpriteMaterial } from "three";
import { chartFont } from "../../lib/chartAxes";

/** Canvas pixels per pixel of the text. */
const LABEL_DPR = 2;
/** The width of a character as a share of the font size, where the text cannot be measured. */
const CHAR_WIDTH = 0.55;
/** The height of a line as a share of the font size: room for ascenders and descenders. */
const LINE_HEIGHT = 1.4;
/** The width of the outline around a text that has one, as a share of the font size. */
const HALO = 0.15;

/** Reads a text scaled down from one step finer than usual: small labels keep their strokes. */
const LOD_BIAS = "-1.0";

/** The height of the view at a distance of 1. */
const viewHeight = (fovDeg: number) => 2 * Math.tan((fovDeg * Math.PI) / 360);

/**
 * The scale of a sprite that shows `px` pixels in a view of `fovDeg` degrees and
 * `viewportHeightPx` pixels from top to bottom, for a material without `sizeAttenuation`.
 */
export function spriteScale(px: number, fovDeg: number, viewportHeightPx: number): number {
  return (px * viewHeight(fovDeg)) / viewportHeightPx;
}

/** The length (mm) that shows as one pixel at `distanceMm` from the camera of such a view. */
export function mmPerPixel(distanceMm: number, fovDeg: number, viewportHeightPx: number): number {
  return (distanceMm * viewHeight(fovDeg)) / viewportHeightPx;
}

export interface LabelTexture {
  canvas: HTMLCanvasElement;
  /** The size of the text (px), not of the canvas. */
  width: number;
  height: number;
}

const cache = new Map<string, LabelTexture>();
const sizes = new Map<string, { width: number; height: number }>();
let measuring: CanvasRenderingContext2D | null | undefined;

/** The width of `text` in `font` (of `px` pixels); an estimate where it cannot be measured. */
function textWidth(ctx: CanvasRenderingContext2D | null, text: string, px: number, font: string): number {
  if (!ctx) return text.length * CHAR_WIDTH * px;
  ctx.font = font;
  return ctx.measureText(text).width;
}

/** The size on the screen (px) of a label in the page's font of `px` pixels, with its outline if it has one. */
export function labelSize(text: string, px: number, bold: boolean, halo = false): { width: number; height: number } {
  const key = `${text}|${px}|${bold}|${halo}`;
  let size = sizes.get(key);
  if (!size) {
    if (measuring === undefined) measuring = document.createElement("canvas").getContext("2d");
    const width = textWidth(measuring, text, px, chartFont(px, bold)) + (halo ? 2 * HALO * px : 0);
    size = { width, height: px * LINE_HEIGHT };
    sizes.set(key, size);
  }
  return size;
}

/**
 * `text` in `colour` and `font` (of `px` pixels) on a canvas that fits it; drawn once and kept.
 * With `halo` it has an outline of that colour, for a text that stands on changing colours.
 */
export function labelTexture(text: string, px: number, colour: string, font: string, halo?: string): LabelTexture {
  const key = halo ? `${text}|${px}|${colour}|${halo}` : `${text}|${px}|${colour}`;
  const known = cache.get(key);
  if (known) return known;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  let width = textWidth(ctx, text, px, font);
  const pad = halo ? HALO * px : 0;
  width += 2 * pad;
  const height = px * LINE_HEIGHT;
  // Setting the size clears the canvas and its state, the font included.
  canvas.width = Math.ceil(LABEL_DPR * width);
  canvas.height = Math.ceil(LABEL_DPR * height);
  if (ctx) {
    ctx.scale(LABEL_DPR, LABEL_DPR);
    ctx.font = font;
    ctx.fillStyle = colour;
    ctx.textBaseline = "middle";
    if (halo) {
      ctx.strokeStyle = halo;
      ctx.lineWidth = 2 * pad;
      ctx.lineJoin = "round";
      ctx.strokeText(text, pad, height / 2);
    }
    ctx.fillText(text, pad, height / 2);
  }
  const label = { canvas, width, height };
  cache.set(key, label);
  return label;
}

/**
 * A drawn text as a texture. The colours are weighted by their alpha before the texture is scaled
 * down; otherwise the empty pixels around the letters would darken them.
 */
export function labelMap(canvas: HTMLCanvasElement): CanvasTexture {
  const map = new CanvasTexture(canvas);
  map.premultiplyAlpha = true;
  // The colours stay as they were drawn; see `labelMaterial`.
  map.colorSpace = NoColorSpace;
  return map;
}

/**
 * The material of a sprite that shows `map`, over everything else and in one size at any distance
 * (see `spriteScale`). The text is scaled down and
 * blended in the colours it was drawn in, as the browser does with a page's text: in the
 * renderer's linear space dark letters on a light ground would fade.
 */
export function labelMaterial(map: CanvasTexture): SpriteMaterial {
  const material = new SpriteMaterial({
    map, transparent: true, premultipliedAlpha: true, depthTest: false, depthWrite: false, sizeAttenuation: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <map_fragment>", `diffuseColor *= texture2D( map, vMapUv, ${LOD_BIAS} );`)
      .replace("#include <colorspace_fragment>", "");
  };
  return material;
}

/** Forgets every drawn text and its size, for when the font has changed. */
export function clearLabelCache(): void {
  cache.clear();
  sizes.clear();
}
