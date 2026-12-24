import type { Warning } from "../../backend/types";
import { newestFirst, sensorOf } from "./warnings";

test("the newest warning stands first and the list given is left as it is", () => {
  const at = (key: string, since_ms: number): Warning => ({ key, text: key, tone: "bad", since_ms });
  const active = [at("wander", 10), at("differs", 30), at("wobble", 10)];
  expect(newestFirst(active).map((w) => w.key)).toEqual(["differs", "wander", "wobble"]);
  expect(active.map((w) => w.key)).toEqual(["wander", "differs", "wobble"]);
});

test("a key names its sensor after the colon", () => {
  expect(["no-data:1", "dirty:3", "blocked:12", "wander", "dirty", "dirty:0"].map(sensorOf)).toEqual([
    0, 2, 11, null, null, null,
  ]);
});
