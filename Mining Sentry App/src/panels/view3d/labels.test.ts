import { NoColorSpace, ShaderLib, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from "three";
import { clearLabelCache, labelMap, labelMaterial, labelTexture, mmPerPixel, spriteScale } from "./labels";

const FONT = "11px sans-serif";

beforeEach(clearLabelCache);

test("labelTexture caches by text, size and colour", () => {
  const a = labelTexture("200", 11, "#94a1b2", FONT);
  expect(a.canvas).toBeInstanceOf(HTMLCanvasElement);
  // Without a 2D context the width is estimated from the characters.
  expect(a.width).toBeCloseTo(3 * 0.55 * 11, 6);
  expect(a.height).toBeGreaterThanOrEqual(11);
  // Two canvas pixels per pixel.
  expect(a.canvas.width).toBe(Math.ceil(2 * a.width));

  expect(labelTexture("200", 11, "#94a1b2", FONT)).toBe(a);
  expect(labelTexture("400", 11, "#94a1b2", FONT)).not.toBe(a);
  expect(labelTexture("200", 13, "#94a1b2", FONT)).not.toBe(a);
  expect(labelTexture("200", 11, "#5f6a7a", FONT)).not.toBe(a);

  // An outline takes 0.15 of the font size on either side.
  const outlined = labelTexture("200", 11, "#94a1b2", FONT, "#121820");
  expect(outlined.width).toBeCloseTo(a.width + 2 * 0.15 * 11, 6);

  clearLabelCache();
  expect(labelTexture("200", 11, "#94a1b2", FONT)).not.toBe(a);
});

test("a label's texture carries premultiplied alpha, so that it keeps its ink when scaled down", () => {
  const { canvas } = labelTexture("200", 11, "#94a1b2", FONT);
  const map = labelMap(canvas);
  expect(map.image).toBe(canvas);
  expect(map.premultiplyAlpha).toBe(true);
  // Scaled down and shown in the colours it was drawn in.
  expect(map.colorSpace).toBe(NoColorSpace);
  expect(labelMaterial(map)).toMatchObject({ map, premultipliedAlpha: true, transparent: true, depthTest: false });
});

test("a label has one size on the screen at any distance", () => {
  const { canvas } = labelTexture("200", 11, "#94a1b2", FONT);
  expect(labelMaterial(labelMap(canvas)).sizeAttenuation).toBe(false);
  expect(Math.abs(spriteScale(13, 32, 800) - 0.009319)).toBeLessThan(1e-6);
  expect(Math.abs(mmPerPixel(3000, 32, 800) - 2.1506)).toBeLessThan(1e-3);
});

test("a label is shown in the colours it was drawn in, read one step finer", () => {
  const material = labelMaterial(labelMap(labelTexture("200", 11, "#94a1b2", FONT).canvas));
  const shader = { fragmentShader: ShaderLib.sprite.fragmentShader } as WebGLProgramParametersWithUniforms;
  // What the patch replaces is there under its name.
  expect(shader.fragmentShader).toContain("#include <map_fragment>");
  expect(shader.fragmentShader).toContain("#include <colorspace_fragment>");
  material.onBeforeCompile(shader, {} as WebGLRenderer);
  expect(shader.fragmentShader).toContain("texture2D( map, vMapUv, -1.0 )");
  expect(shader.fragmentShader).not.toContain("<map_fragment>");
  expect(shader.fragmentShader).not.toContain("<colorspace_fragment>");
});
