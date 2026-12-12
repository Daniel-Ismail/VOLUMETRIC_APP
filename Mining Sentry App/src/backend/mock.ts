// A backend for a plain browser: a simulated belt in the live manual state, published at
// 15 Hz as real snapshot bytes, and every command answered from a small state, so each panel
// runs without the app. The scene, the commands and the windows' data live in mock/.

import { MAGIC } from "./decode";
import type { Backend } from "./types";
import { mockCommands, tareLine } from "./mock/commands";
import { RATE_HZ, newMockState, publish } from "./mock/scene";

type Listener = (payload: unknown) => void;

/** How long a command's footer message stays (s), as in the engine. */
const FLASH_S = 4;
/** How long the mock's file dialog takes to answer (ms). */
const PICK_DELAY_MS = 150;

export function mockBackend(): Backend & { dispose(): void } {
  const listeners = new Map<string, Set<Listener>>();
  const t0 = performance.now();
  const st = newMockState();
  let seq = 0;
  let last = 0;
  let latest: Uint8Array = new Uint8Array(0);

  function emit(event: string, payload: unknown) {
    for (const cb of listeners.get(event) ?? []) cb(payload);
  }

  function now(): number {
    return (performance.now() - t0) / 1000;
  }

  function tick() {
    const t = now();
    const dt = Math.min(Math.max(t - last, 0), 5);
    last = t;
    seq += 1;
    if (!st.paused) {
      st.sceneT += dt;
      st.sceneFrame += 1;
    }
    latest = publish(st, seq, t, dt);
    if (st.tareTest && t - st.tareTest.start >= st.tareTest.seconds) {
      st.tareTest = null;
      st.tareUndo.push(st.tareExists);
      st.tareExists = true;
      tareLine(st, "tare saved · 8x8 S1 S2 S3");
      emit("toast", { text: "tare saved", tone: "ok", ms: 3000 });
      saved();
    }
  }

  /** The settings were saved: the engine says so with settings-changed. */
  function saved() {
    emit("settings-changed", structuredClone(st.settings));
  }

  function flash(text: string, seconds = FLASH_S) {
    st.flash = { text, until: now() + seconds };
  }

  tick();
  const timer = setInterval(tick, 1000 / RATE_HZ);

  const commands = mockCommands({ st, now, emit, saved, flash });

  return {
    /** Stops the scene; the last snapshot stays. */
    dispose() {
      clearInterval(timer);
    },
    async snapshot(since) {
      if (seq > Number(since)) return latest;
      const empty = new Uint8Array(16);
      empty.set(MAGIC, 0);
      new DataView(empty.buffer).setBigUint64(8, BigInt(seq), true);
      return empty;
    },
    async invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
      const run = commands[cmd];
      if (!run) throw `unknown command '${cmd}'`;
      return run(args) as T;
    },
    listen(event, cb) {
      const set = listeners.get(event) ?? new Set<Listener>();
      listeners.set(event, set);
      set.add(cb);
      return () => {
        set.delete(cb);
      };
    },
    async pickFile() {
      await new Promise((resolve) => setTimeout(resolve, PICK_DELAY_MS));
      return "C:\\MiningSentry\\exports\\recordings\\tof_rec_frames.csv";
    },
  };
}
