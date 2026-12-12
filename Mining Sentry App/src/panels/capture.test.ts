import { captureView3D, composeView3D, registerView3DCapture, type View3DPicture } from "./capture";

/** A 2D context that records its calls, with the state each call was made in. */
function recordingContext() {
  const calls: { name: string; args: unknown[]; font?: string; fill?: string }[] = [];
  const state: Record<string | symbol, unknown> = {
    measureText: (t: string) => ({ width: 6 * t.length }),
  };
  const ctx = new Proxy(state, {
    get(t, key) {
      if (key in t) return t[key];
      return (...args: unknown[]) =>
        calls.push({ name: String(key), args, font: t.font as string, fill: t.fillStyle as string });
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
  height: 800,
  dpr: 2,
  background: "#122233",
  title: "3D HEIGHT MAP",
  subtitle: "belt 800 mm  ·  spacing 300 mm",
  overlay: "Board is SILENT - nothing is printed.\nPress the blue USER button 1×.",
  labels: [
    { text: "▲ BELT TRAVEL", x: 120, y: 90, colour: "#0091d5", font: "700 11px Inter" },
    { text: "S1", x: 300, y: 40, colour: "#6d5df6", font: "700 13px Inter" },
  ],
  colours: { ink: "#e6edf5", muted: "#8a9bb0", raised: "#1a2d41", warn: "#e08600" },
};

test("composeView3D paints the background, the image and every text of the panel", () => {
  const { ctx, calls } = recordingContext();
  const image = {} as CanvasImageSource;

  composeView3D(ctx, image, picture);

  const fillRect = calls.find((c) => c.name === "fillRect")!;
  expect(fillRect.args).toEqual([0, 0, 1600, 800]);
  expect(fillRect.fill).toBe("#122233");
  expect(calls.find((c) => c.name === "drawImage")!.args).toEqual([image, 0, 0, 1600, 800]);
  expect(calls.filter((c) => c.name === "setTransform").at(-1)!.args).toEqual([2, 0, 0, 2, 0, 0]);
  // The box is centred across the 800 × 400 CSS px view and at 0.55 of its height from the
  // bottom (y 180): 2 lines of 16 px and 12 px padding.
  expect(calls.filter((c) => c.name === "fillText").map((c) => [...c.args, c.fill])).toEqual([
    ["▲ BELT TRAVEL", 120, 90, "#0091d5"],
    ["S1", 300, 40, "#6d5df6"],
    ["3D HEIGHT MAP", 8, 8, "#e6edf5"],
    ["belt 800 mm  ·  spacing 300 mm", 8, 28, "#8a9bb0"],
    ["Board is SILENT - nothing is printed.", 400, 164, "#e6edf5"],
    ["Press the blue USER button 1×.", 400, 180, "#e6edf5"],
  ]);
  expect(calls.find((c) => c.name === "roundRect")!.args).toEqual([400 - 123, 152, 246, 56, 8]);
});

test("without an overlay no box is drawn", () => {
  const { ctx, calls } = recordingContext();
  composeView3D(ctx, {} as CanvasImageSource, { ...picture, overlay: null });
  expect(calls.some((c) => c.name === "roundRect")).toBe(false);
  expect(calls.filter((c) => c.name === "fillText")).toHaveLength(4);
});

test("captureView3D asks the open 3D view, and gives null when it is closed", async () => {
  expect(await captureView3D()).toBeNull();
  const withdraw = registerView3DCapture(() => "data:image/png;base64,3D");
  expect(await captureView3D()).toBe("data:image/png;base64,3D");
  withdraw();
  expect(await captureView3D()).toBeNull();
});
