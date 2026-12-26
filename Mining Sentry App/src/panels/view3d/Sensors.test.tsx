import { Box3, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial, Sprite, Vector3, type LineDashedMaterial } from "three";
import { sensorColor } from "../sensors";
import { Sensors } from "./Sensors";
import { draw } from "./testing";

const props = { sx: [-300, 0, 300], half: 331, h: 800, coverage: true, theme: "dark" } as const;
const sensors = (change = {}) => <Sensors {...props} sx={[...props.sx]} {...change} />;

test("every sensor hangs over the belt with its label above it", () => {
  const { scene } = draw(sensors());
  scene.updateMatrixWorld();
  for (const [s, x] of props.sx.entries()) {
    const body = scene.getObjectByName(`sensor-body-${s + 1}`) as Mesh;
    expect(body.getWorldPosition(new Vector3()).toArray()).toEqual([x, 0, 800]);
    const { material } = body as { material: unknown };
    expect(material).toBeInstanceOf(MeshStandardMaterial);
    expect(`#${(material as MeshStandardMaterial).color.getHexString()}`).toBe(sensorColor(s, "dark"));

    const label = scene.getObjectByName(`sensor-label-${s + 1}`) as Sprite;
    expect(label).toBeInstanceOf(Sprite);
    const at = label.getWorldPosition(new Vector3());
    expect(at.x).toBe(x);
    expect(at.z).toBeGreaterThan(800);
  }
  expect(scene.getObjectByName("sensor-body-4")).toBeUndefined();
});

test("a body's size follows the footprint, down to 50 mm", () => {
  const size = (half: number) => {
    const { scene } = draw(sensors({ half }));
    const body = scene.getObjectByName("sensor-body-1") as Mesh;
    return new Box3().setFromBufferAttribute(body.geometry.attributes.position as never).getSize(new Vector3()).toArray();
  };
  const [w, l, h] = size(331);
  expect([w, l]).toEqual([expect.closeTo(52.96, 3), expect.closeTo(52.96, 3)]);
  expect(h).toBeCloseTo(0.3 * 52.96, 3);
  expect(size(100)[0]).toBeCloseTo(50, 3);
});

test("with the coverage on, a pyramid runs from each sensor to the corners of its footprint", () => {
  const { scene, render } = draw(sensors());
  scene.updateMatrixWorld();
  for (const [s, x] of props.sx.entries()) {
    const pyramid = scene.getObjectByName(`coverage-${s + 1}`)!;
    const box = new Box3().setFromObject(pyramid);
    expect(box.min.toArray()).toEqual([x - 331, -331, 0]);
    expect(box.max.toArray()).toEqual([x + 331, 331, 800]);

    const faces = pyramid.children.find((o) => o instanceof Mesh) as Mesh;
    expect(faces.geometry.index!.count).toBe(4 * 3);
    expect(faces.material).toBeInstanceOf(MeshBasicMaterial);
    expect(faces.material).toMatchObject({ transparent: true, opacity: 0.06, depthWrite: false });

    const edges = pyramid.children.find((o) => o instanceof LineSegments) as LineSegments;
    expect(edges.material as LineDashedMaterial).toMatchObject({
      isLineDashedMaterial: true, dashSize: 24, gapSize: 16, opacity: 0.45, transparent: true,
    });
    // Dashes need the distance along each edge.
    const { lineDistance } = edges.geometry.attributes;
    expect(lineDistance.count).toBe(8);
    expect(lineDistance.getX(1)).toBeCloseTo(Math.hypot(331, 331, 800), 2);
  }

  render(sensors({ theme: "light" }));
  const faces = scene.getObjectByName("coverage-1")!.children.find((o) => o instanceof Mesh) as Mesh;
  expect(faces.material).toMatchObject({ opacity: 0.035 });

  render(sensors({ coverage: false }));
  expect(scene.getObjectByName("coverage-1")).toBeUndefined();
  expect(scene.getObjectByName("sensor-body-1")).toBeDefined();
});
