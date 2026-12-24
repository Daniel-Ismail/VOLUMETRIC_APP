import type { Warning } from "../backend/types";
import { sensorStatus } from "./sensors";

const none = [false, false, false];
const warn = (key: string, text = ""): Warning => ({ key, text, tone: "bad", since_ms: 0 });

test("the status of a sensor follows its own warning", () => {
  expect(sensorStatus([], none, 1)).toEqual({ text: "OK", tone: "ok" });
  expect(sensorStatus([warn("no-data:2")], none, 2)).toEqual({ text: "No data", tone: "bad" });
  expect(sensorStatus([warn("blocked:2")], none, 2)).toEqual({ text: "Blocked", tone: "bad" });
  expect(sensorStatus([warn("dirty:2")], none, 2)).toEqual({ text: "Window dirty", tone: "warn" });
  expect(sensorStatus([warn("dirty:2")], none, 1).text).toBe("OK");
  // Set aside comes before anything else.
  expect(sensorStatus([warn("no-data:2")], [false, true, false], 2)).toEqual({ text: "Set aside", tone: "muted" });
});

test("a warning about several sensors reaches each one it names", () => {
  const blocked = [warn("blocked", "blocked zones S1 2  S3 3  ·  clean the windows")];
  expect([1, 2, 3].map((k) => sensorStatus(blocked, none, k).text)).toEqual(["Blocked", "OK", "Blocked"]);
  const dirty = [warn("dirty", "WINDOW DIRTY S1  ·  blocked zones S1 20  S2 3")];
  expect([1, 2, 3].map((k) => sensorStatus(dirty, none, k).text)).toEqual(["Window dirty", "Blocked", "OK"]);
});

test("a sensor that has sent nothing yet is not OK", () => {
  expect(sensorStatus([], none, 1, false)).toEqual({ text: "No data", tone: "bad" });
});
