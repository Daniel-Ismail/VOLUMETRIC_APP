// The commands of a panel's buttons that are on their way: a button takes no second click
// until its command has answered.

import { useCallback, useRef, useState } from "react";

/**
 * The keys whose task is running, and `run(key, task)`, which starts `task` unless the key's
 * last one is still running and clears the key when it settles (resolved or rejected). Use as
 * `<Button disabled={pending.has(key)} onClick={() => void run(key, task)}>`.
 */
export function usePending<K>(): [ReadonlySet<K>, (key: K, task: () => Promise<unknown>) => Promise<void>] {
  const [pending, setPending] = useState<ReadonlySet<K>>(new Set());
  // Read by a second click that arrives before the disabled button is drawn.
  const running = useRef(new Set<K>());
  const run = useCallback(async (key: K, task: () => Promise<unknown>) => {
    if (running.current.has(key)) return;
    running.current.add(key);
    setPending(new Set(running.current));
    try {
      await task();
    } catch {
      // The task reports its own failures.
    } finally {
      running.current.delete(key);
      setPending(new Set(running.current));
    }
  }, []);
  return [pending, run];
}
