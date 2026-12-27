/** Changes settings in the text of an .mdp file. */
const same = (a: string, b: string) => a.toLowerCase().replace(/[-_]/g, "") === b.toLowerCase().replace(/[-_]/g, "");

/** Sets options, wherever they stand in the file, or adds them at the end; null takes one out. Comments stay. */
export function withOptions(mdp: string, options: Record<string, string | number | null>): string {
  const left = new Map(Object.entries(options));
  const lines = mdp.trimEnd().split(/\r?\n/).flatMap((line) => {
    const found = line.match(/^(\s*)([\w-]+)(\s*=\s*)([^;]*?)(\s*;.*)?$/);
    const name = found && [...Object.keys(options)].find((option) => same(option, found[2]));
    if (!name) return [line];
    const value = left.get(name);
    left.delete(name);
    // Given twice: the first line has the new value already
    if (value === undefined || value === null) return [];
    return [`${found![1]}${found![2]}${found![3]}${value}${found![5] ?? ""}`];
  });
  for (const [name, value] of left) if (value !== null) lines.push(`${name.padEnd(15)} = ${value}`);
  return lines.join("\n") + "\n";
}

export function option(mdp: string, name: string): string | null {
  for (const line of mdp.split(/\r?\n/)) {
    const found = line.match(/^\s*([\w-]+)\s*=\s*([^;]*)/);
    if (found && same(found[1], name)) return found[2].trim();
  }
  return null;
}
