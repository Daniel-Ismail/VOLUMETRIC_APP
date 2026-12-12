import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Windows builds the app on a file system that ignores case. Two entries in one folder that
// differ only in case, or two files whose import paths (the name without a script extension)
// do, would resolve to the same file there. A folder beside a file of the same base name is
// fine: imports resolve the file first.
const SCRIPT = /\.(tsx?|jsx?|mjs|cjs)$/;

function caseClashes(dir: string): string[] {
  const names = new Map<string, string>();
  const imports = new Map<string, string>();
  const clashes: string[] = [];
  const check = (seen: Map<string, string>, key: string, name: string) => {
    const other = seen.get(key);
    if (other !== undefined) clashes.push(`${join(dir, other)} / ${name}`);
    else seen.set(key, name);
  };
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = entry.name.toLowerCase();
    check(names, name, entry.name);
    if (entry.isFile() && SCRIPT.test(name)) check(imports, name.replace(SCRIPT, ""), entry.name);
    if (entry.isDirectory()) clashes.push(...caseClashes(join(dir, entry.name)));
  }
  return clashes;
}

describe("source paths", () => {
  it("no two entries in a folder differ only in case, with or without the extension", () => {
    expect(caseClashes(__dirname)).toEqual([]);
  });
});
