// File paths as the engine returns them (Windows or POSIX separators).

/** The name of a written file without its folders. */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
