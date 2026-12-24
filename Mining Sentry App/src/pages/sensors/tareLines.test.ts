import type { Snapshot } from "../../backend/types";
import { fixtureSnapshot } from "../../panels/testing";
import { terminalLines } from "./tareLines";

const HELP = [
  "Belt EMPTY -> set the time -> START TARE.",
  "Every zone's distance is averaged and saved;",
  "height = tare - distance from then on.",
];

function withLog(log: string[]): Snapshot {
  const snap = fixtureSnapshot();
  snap.tare = { ...snap.tare, log, test: null };
  return snap;
}

const pending = (after: string | undefined) => ({ line: "10:00:01  nothing to undo", text: "nothing to undo", after });

test("a reply takes the place of the help", () => {
  expect(terminalLines(withLog(HELP), pending(HELP[2]))).toEqual(["10:00:01  nothing to undo"]);
});

test("a reply the log already ends with is not shown twice", () => {
  const log = ["10:00:00  tare ON", "10:00:01  nothing to undo"];
  expect(terminalLines(withLog(log), pending("10:00:00  tare ON"))).toEqual(log);
});

test("a reply goes once the log has moved on", () => {
  const log = ["10:00:00  tare ON", "10:00:02  tare OFF · every zone uses the belt height"];
  expect(terminalLines(withLog(log), pending("10:00:00  tare ON"))).toEqual(log);
});

test("ten lines are kept, then the progress bar", () => {
  const log = Array.from({ length: 10 }, (_, i) => `10:00:0${i}  line ${i}`);
  const snap = withLog([...log, "[############............] 2.5 / 5 s"]);
  snap.tare.test = { progress: 0.5, text: "2.5 / 5 s", running_means_in_arrays: false };
  const lines = terminalLines(snap, pending(log[9]));
  expect(lines).toHaveLength(11);
  expect(lines[0]).toBe(log[1]);
  expect(lines[9]).toBe("10:00:01  nothing to undo");
  expect(lines[10]).toBe("[############............] 2.5 / 5 s");
});
