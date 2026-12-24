// The figures of a page that are read again and again while it is open.

import { useEffect, useState } from "react";
import { backend } from "../backend";

/** The figures are asked for once a second. */
const POLL_MS = 1000;

/**
 * The latest answer of `cmd`, asked for at once and then every second while the component is
 * mounted; null before the first. With new `args` the last answer stays until theirs is in, and
 * a late answer to the ones before is ignored. A changed `again` asks at once.
 */
export function usePolled<T>(cmd: string, args?: Record<string, unknown>, again = 0): T | null {
  const [data, setData] = useState<T | null>(null);
  const key = JSON.stringify(args);
  useEffect(() => {
    const given = key === undefined ? undefined : (JSON.parse(key) as Record<string, unknown>);
    let live = true;
    let asking = false;
    function ask() {
      if (asking) return;
      asking = true;
      const b = backend();
      (given === undefined ? b.invoke<T>(cmd) : b.invoke<T>(cmd, given))
        .then((answer) => {
          if (live) setData(answer);
        })
        // A failed poll keeps the figures shown; the next one asks again.
        .catch(() => {})
        .finally(() => {
          asking = false;
        });
    }
    ask();
    const id = setInterval(ask, POLL_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [cmd, key, again]);
  return data;
}
