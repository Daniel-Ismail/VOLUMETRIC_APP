// One sensor's map of where its outliers happen, looking down as the TOP VIEW does.

import { useEffect, useRef } from "react";
import type { SpikeHeatmap } from "../../backend/types";
import { themeColour } from "../../lib/theme";
import { useSize } from "../../lib/useSize";
import { useApp } from "../../state/store";
import { sensorColor } from "../sensors";
import { spikeColor } from "./cmap";

/**
 * The hits of one sensor, a square cell per zone coloured on the scale 0..`vmax` that all
 * sensors share, row 0 at the bottom; its name and maximum above, its counts below.
 */
export function Heatmap({ map, vmax }: { map: SpikeHeatmap; vmax: number }) {
  const theme = useApp((s) => s.resolvedTheme);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useSize(box);
  const side = Math.min(size.w, size.h);
  const colour = sensorColor(map.sensor - 1, theme);
  const name = `S${map.sensor}`;

  // One canvas pixel per zone; the browser scales it up without smoothing. Empty zones take
  // the panel colour, so a theme switch repaints it with the other canvases.
  useEffect(() => {
    const el = canvas.current;
    const { res, hits } = map;
    if (!el || res < 1) return;
    if (el.width !== res || el.height !== res) {
      el.width = res;
      el.height = res;
    }
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const panel = themeColour("surface");
    for (let r = 0; r < res; r++) {
      for (let c = 0; c < res; c++) {
        ctx.fillStyle = spikeColor((hits[r * res + c] ?? 0) / vmax, panel);
        ctx.fillRect(c, res - 1 - r, 1, 1);
      }
    }
  }, [map, vmax, theme]);

  return (
    <figure className="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
      <figcaption className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-2 text-sm font-semibold text-ink">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-sm" style={{ background: colour }} />
          {name}
        </span>
        <span className="overflow-hidden whitespace-pre text-muted">{map.max_text}</span>
      </figcaption>
      <div ref={box} className="flex min-h-0 flex-1 items-center justify-center">
        <canvas
          ref={canvas}
          role="img"
          aria-label={`${name} outliers per zone`}
          className="border-2 [image-rendering:pixelated]"
          style={{ width: side, height: side, borderColor: colour }}
        />
      </div>
      <p className="overflow-hidden whitespace-pre text-xs leading-5 text-ink-2">{map.text}</p>
    </figure>
  );
}
