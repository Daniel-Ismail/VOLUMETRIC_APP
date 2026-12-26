// The view as the labels of the scene need it: they have one size on the screen, whatever the
// distance they are seen from.

import { createContext, useContext } from "react";
import { FOV_DEG } from "./camera";
import { mmPerPixel, spriteScale } from "./labels";

export interface LabelView {
  /** The view's angle from top to bottom (degrees) and its height (px). */
  fovDeg: number;
  heightPx: number;
  /** From the camera to the point it looks at (mm). */
  distanceMm: number;
}

/** What holds until the camera has been placed. */
export const FIRST_VIEW: LabelView = { fovDeg: FOV_DEG, heightPx: 800, distanceMm: 3000 };

export const LabelViewContext = createContext<LabelView>(FIRST_VIEW);

/** The scale of a sprite per px of its size, and the length in the scene that shows as one px (mm). */
export function useLabelView(): { scalePerPx: number; mmPerPx: number } {
  const { fovDeg, heightPx, distanceMm } = useContext(LabelViewContext);
  return { scalePerPx: spriteScale(1, fovDeg, heightPx), mmPerPx: mmPerPixel(distanceMm, fovDeg, heightPx) };
}
