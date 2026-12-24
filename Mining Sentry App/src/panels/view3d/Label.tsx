// A text in the scene that always faces the camera.

import { useEffect, useMemo } from "react";
import { chartFont } from "../../lib/chartAxes";
import { labelMap, labelMaterial, labelTexture } from "./labels";

/** Labels and marks are drawn last, over the surface and the lines, so that they always read. */
export const LABEL_ORDER = 10;

/** Labels are drawn larger than their nominal size, sharp on a maximised card and a close zoom. */
const OVERSIZE = 2;

interface Props {
  text: string;
  at: [x: number, y: number, z: number];
  /** The font size (px). */
  px: number;
  bold?: boolean;
  colour: string;
  /** The colour of an outline around the text. */
  halo?: string;
  /** The size of one px of the text in the scene (mm). */
  mmPerPx: number;
  /** The point of the text that sits at `at`: 0, 0 its bottom left, 1, 1 its top right. */
  anchor?: [number, number];
}

export function Label({ text, at, px, bold = false, colour, halo, mmPerPx, anchor = [0.5, 0.5] }: Props) {
  const drawn = OVERSIZE * px;
  const { canvas, width, height } = labelTexture(text, drawn, colour, chartFont(drawn, bold), halo);
  const mm = mmPerPx / OVERSIZE;
  // Made here and not as elements: the scene's renderer marks the maps of its elements as sRGB.
  const { map, material } = useMemo(() => {
    const texture = labelMap(canvas);
    return { map: texture, material: labelMaterial(texture) };
  }, [canvas]);
  useEffect(
    () => () => {
      map.dispose();
      material.dispose();
    },
    [map, material],
  );
  return (
    <sprite
      material={material}
      position={at}
      scale={[width * mm, height * mm, 1]}
      center={anchor}
      renderOrder={LABEL_ORDER}
    />
  );
}
