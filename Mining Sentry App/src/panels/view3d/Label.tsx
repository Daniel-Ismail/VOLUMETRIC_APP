// A text in the scene that always faces the camera, in its size on the screen.

import { useEffect, useMemo } from "react";
import { chartFont } from "../../lib/chartAxes";
import { labelMap, labelMaterial, labelTexture } from "./labels";
import { useLabelView } from "./labelView";

/** Labels are drawn last, over the surface and the lines, so that they always read. */
const LABEL_ORDER = 10;

/** Labels are drawn larger than they are shown, so that they are sharp on any display. */
const OVERSIZE = 2;

interface Props {
  /** The name of the object in the scene. */
  name?: string;
  text: string;
  at: [x: number, y: number, z: number];
  /** The font size (px). */
  px: number;
  bold?: boolean;
  colour: string;
  /** The colour of an outline around the text. */
  halo?: string;
  /** The point of the text that sits at `at`: 0, 0 its bottom left, 1, 1 its top right. */
  anchor?: [number, number];
}

export function Label({ name, text, at, px, bold = false, colour, halo, anchor = [0.5, 0.5] }: Props) {
  const drawn = OVERSIZE * px;
  const { canvas, width, height } = labelTexture(text, drawn, colour, chartFont(drawn, bold), halo);
  const scale = useLabelView().scalePerPx / OVERSIZE;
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
      name={name}
      material={material}
      position={at}
      scale={[width * scale, height * scale, 1]}
      center={anchor}
      renderOrder={LABEL_ORDER}
      // The renderer takes the scale for mm: it would drop a label as soon as its anchor leaves the view.
      frustumCulled={false}
    />
  );
}
