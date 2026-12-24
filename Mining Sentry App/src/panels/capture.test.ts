import { captureView3D, composeView3D, registerView3DCapture, type View3DPicture } from "./capture";

/** A 2D context that records its calls, with the state each call was made in. */
function recordingContext() {
  const calls: { name: string; args: unknown[]; font?: string; fill?: unknown; stroke?: unknown }[] = [];
  const state: Record<string | symbol, unknown> = {
    measureText: (t: string) => ({ width: 6 * t.length }),
    createLinearGradient: (...ends: number[]) => {
      const stops: [number, string][] = [];
      return { ends, stops, addColorStop: (at: number, colour: string) => stops.push([at, colour]) };
    },
  };
  const ctx = new Proxy(state, {
    get(t, key) {
      if (key in t) return t[key];
      return (...args: unknown[]) =>
        calls.push({ name: String(key), args, font: t.font as string, fill: t.fillStyle, stroke: t.strokeStyle });
    },
    set(t, key, value) {
      t[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

const picture: View3DPicture = {
  width: 1600,
  height: 896,
  dpr: 2,
  background: ["#151c27", "#0d1219"],
  title: "Belt in 3D",
  subtitle: "belt 800 mm  ·  spacing 300 mm",
  overlay: "Board is SILENT - nothing is printed.\nPress the blue USER button 1×.",
  legend: { palette: "THERMAL", lo: 0, hi: 800, unit: "mm" },
  colours: { ink: "#e8eef6", muted: "#94a1b2", raised: "#121820", line: "#3a4556", warn: "#ffd27a" },
};

test("composeView3D paints the background, the image and every text of the view", () => {
  const { ctx, calls } = recordingContext();
  const image = {} as CanvasImageSource;

  composeView3D(ctx, image, picture);

  const fillRect = calls.find((c) => c.name === "fillRect")!;
  expect(fillRect.args).toEqual([0, 0, 1600, 896]);
  expect(fillRect.fill).toMatchObject({ ends: [0, 0, 0, 896], stops: [[0, "#151c27"], [1, "#0d1219"]] });
  expect(calls.find((c) => c.name === "drawImage")!.args).toEqual([image, 0, 96, 1600, 800]);
  expect(calls.filter((c) => c.name === "setTransform").at(-1)!.args).toEqual([2, 0, 0, 2, 0, 96]);
  // The title stands in a strip of 48 px above the scene; the rest is placed in the scene.
  // The box is centred across the 800 × 400 CSS px scene and at 0.55 of its height from the
  // bottom (y 180): 2 lines of 16 px and 12 px padding.
  expect(calls.filter((c) => c.name === "fillText").map((c) => [...c.args, c.fill])).toEqual([
    ["Belt in 3D", 8, 8, "#e8eef6"],
    ["belt 800 mm  ·  spacing 300 mm", 8, 28, "#94a1b2"],
    ["800", 766, 16, "#94a1b2"],
    ["400", 766, 76, "#94a1b2"],
    ["0 mm", 766, 136, "#94a1b2"],
    ["Board is SILENT - nothing is printed.", 400, 164, "#e8eef6"],
    ["Press the blue USER button 1×.", 400, 180, "#e8eef6"],
  ]);
  // The legend's bar, 10 × 120 px at the top right, the bottom of the range at its foot.
  const [bar, edge, box] = calls.filter((c) => c.name === "roundRect").map((c) => c.args);
  expect(bar).toEqual([774, 16, 10, 120, 3]);
  // Its edge keeps the ends of a palette off a background of the same shade.
  expect(edge).toEqual([774.5, 16.5, 9, 119, 2.5]);
  expect(calls.filter((c) => c.name === "stroke").map((c) => c.stroke)).toEqual(["#3a4556", "#ffd27a"]);
  const ramp = calls.find((c) => c.name === "fill")!.fill as { ends: number[]; stops: [number, string][] };
  expect(ramp.ends).toEqual([0, 136, 0, 16]);
  expect(ramp.stops[0]).toEqual([0, "#0b0b24"]);
  expect(ramp.stops.at(-1)).toEqual([1, "#fff6c8"]);
  expect(box).toEqual([400 - 123, 152, 246, 56, 8]);
});

test("without an overlay and a legend no box and no bar are drawn", () => {
  const { ctx, calls } = recordingContext();
  composeView3D(ctx, {} as CanvasImageSource, { ...picture, overlay: null, legend: null });
  expect(calls.some((c) => c.name === "roundRect")).toBe(false);
  expect(calls.filter((c) => c.name === "fillText")).toHaveLength(2);
});

test("captureView3D asks the open 3D view, and gives null when it is closed", async () => {
  expect(await captureView3D()).toBeNull();
  const withdraw = registerView3DCapture(() => "data:image/png;base64,3D");
  expect(await captureView3D()).toBe("data:image/png;base64,3D");
  withdraw();
  expect(await captureView3D()).toBeNull();
});
