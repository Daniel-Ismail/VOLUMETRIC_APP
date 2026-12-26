import { colorAt, rgbHex } from "../../lib/palette";
import { zoneAt, zoneFill, zoneText, zoneTitle } from "./zones";

test("a zone takes the palette's colour at its place in the range; one without a value has none", () => {
  const css = (t: number) => rgbHex(colorAt("BLUE", t));
  expect(zoneFill(100, 0, 400, "BLUE")).toBe(css(0.25));
  expect(zoneFill(300, 200, 400, "BLUE")).toBe(css(0.5));
  expect(zoneFill(900, 0, 400, "BLUE")).toBe(css(1));
  expect(zoneFill(-5, 0, 400, "BLUE")).toBe(css(0));
  expect(zoneFill(Number.NaN, 0, 400, "BLUE")).toBeNull();
});

test("the zone under a point is counted row by row; beside the map there is none", () => {
  expect(zoneAt(0, 0, 160, 8)).toBe(0);
  expect(zoneAt(159, 0, 160, 8)).toBe(7);
  expect(zoneAt(25, 45, 160, 8)).toBe(17);
  expect(zoneAt(25, 45, 160, 4)).toBe(4);
  expect(zoneAt(160, 10, 160, 8)).toBeNull();
  expect(zoneAt(10, -1, 160, 8)).toBeNull();
});

test("a zone's text is its distance in the display unit; no reading is 0, no mean a dash", () => {
  expect(zoneText(812.4, "mm")).toBe("812");
  expect(zoneText(812.4, "cm")).toBe("81.2");
  expect(zoneText(812.4, "in")).toBe("31.98");
  expect(zoneText(0, "in")).toBe("0");
  expect(zoneText(-3, "cm")).toBe("0");
  expect(zoneText(Number.NaN, "mm")).toBe("—");
});

test("a zone's title names its row and column and its value", () => {
  expect(zoneTitle(17, 152.4, 8, "mm")).toBe("3,2: 152 mm");
  expect(zoneTitle(0, 805, 4, "cm")).toBe("1,1: 80.5 cm");
  expect(zoneTitle(0, 0, 8, "cm")).toBe("1,1: 0 cm");
  expect(zoneTitle(0, Number.NaN, 8, "mm")).toBe("1,1: —");
});
