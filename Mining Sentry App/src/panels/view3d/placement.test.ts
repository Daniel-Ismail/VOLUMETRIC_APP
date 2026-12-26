import { axisPlaces, axisPlacement, labelSteps, type Placement, type ProjectedCorner } from "./placement";

/** The corners (−1, −1), (1, −1), (1, 1) and (−1, 1) at the given places on the screen. */
function corners(...at: [sx: number, sy: number][]): ProjectedCorner[] {
  const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  return at.map(([sx, sy], i) => ({ x: signs[i][0], y: signs[i][1], sx, sy, depth: 3000 }));
}

const FRONT_RIGHT = corners([100, 300], [400, 400], [700, 250], [350, 200]);

test.each<[string, ProjectedCorner[], Placement]>([
  ["front right", FRONT_RIGHT, { acrossY: -1, alongX: 1, heightCorner: { x: -1, y: -1 } }],
  [
    "front left",
    corners([400, 400], [700, 300], [350, 200], [100, 250]),
    { acrossY: -1, alongX: -1, heightCorner: { x: -1, y: 1 } },
  ],
  [
    "back right",
    corners([350, 200], [100, 250], [400, 400], [700, 300]),
    { acrossY: 1, alongX: 1, heightCorner: { x: 1, y: -1 } },
  ],
  [
    "back left",
    corners([700, 250], [350, 200], [100, 300], [400, 400]),
    { acrossY: 1, alongX: -1, heightCorner: { x: 1, y: 1 } },
  ],
])("axes_walk_with_the_view: the camera at the %s", (_, at, placement) => {
  expect(axisPlacement(at)).toEqual(placement);
  // Where the axes stood before does not hold them back.
  const opposite: Placement = {
    acrossY: placement.acrossY === 1 ? -1 : 1,
    alongX: placement.alongX === 1 ? -1 : 1,
    heightCorner: { x: 1, y: 1 },
  };
  expect(axisPlacement(at, opposite)).toEqual(placement);
});

test("edges within a pixel of each other keep the axes where they are", () => {
  // From straight ahead both side edges are as low as each other, but for half a pixel.
  const level = corners([100, 400], [700, 400.5], [600, 200.5], [200, 200]);
  expect(axisPlacement(level).alongX).toBe(-1);
  for (const alongX of [-1, 1] as const) {
    const previous: Placement = { acrossY: -1, alongX, heightCorner: { x: -1, y: -1 } };
    expect(axisPlacement(level, previous)).toEqual(previous);
  }
  // From the side it is the front and the back edge.
  const aside = corners([200, 200], [100, 400.5], [700, 400], [600, 200]);
  expect(axisPlacement(aside).acrossY).toBe(-1);
  expect(axisPlacement(aside, { acrossY: 1, alongX: 1, heightCorner: { x: 1, y: -1 } }).acrossY).toBe(1);
});

test("of two corners equally far to the left the height axis keeps its own", () => {
  // From straight above both corners on the left stand over each other.
  const above = corners([100, 400], [700, 400], [700, 200], [100, 200]);
  expect(axisPlacement(above).heightCorner).toEqual({ x: -1, y: -1 });
  const previous: Placement = { acrossY: -1, alongX: -1, heightCorner: { x: -1, y: 1 } };
  expect(axisPlacement(above, previous).heightCorner).toEqual({ x: -1, y: 1 });
  // A corner that is no longer on the left is given up.
  const right: Placement = { ...previous, heightCorner: { x: 1, y: 1 } };
  expect(axisPlacement(above, right).heightCorner).toEqual({ x: -1, y: -1 });
});

test("labels move apart on an axis that looks short", () => {
  const extent = { w: 1200, l: 800, h: 800 };
  const { acrossY, alongX, heightCorner } = axisPlacement(FRONT_RIGHT);
  const placement = { acrossY, alongX, heightCorner };
  expect(labelSteps(placement, FRONT_RIGHT, extent)).toEqual({ across: 200, along: 200 });
  // Side by side a label needs more room than one above the other.
  const flat = corners([100, 300], [190, 300], [190, 210], [100, 210]);
  expect(labelSteps(placement, flat, extent)).toEqual({ across: 400, along: 200 });
});

test("the height axis rises from the end of a floor axis at its corner, else from the corner itself", () => {
  const extent = { w: 1200, l: 800, h: 800 };
  const foot = (acrossY: -1 | 1, alongX: -1 | 1, x: -1 | 1, y: -1 | 1) => {
    const { front, side, hx, hy } = axisPlaces(extent, { acrossY, alongX, heightCorner: { x, y } }, 2);
    return { front, side, at: [hx, hy] };
  };
  // 7 px beside the floor, and beyond the rail of 20 mm.
  expect(foot(-1, 1, -1, -1)).toEqual({ front: -414, side: 634, at: [-600, -414] });
  expect(foot(-1, -1, -1, 1)).toEqual({ front: -414, side: -634, at: [-634, 400] });
  // Straight from above the corner may touch neither axis for a moment.
  expect(foot(-1, 1, -1, 1).at).toEqual([-600, 400]);
});
