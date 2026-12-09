interface Node {
  dirs: Map<string, Node>;
  files: string[];
  tokens: number;
}

const newNode = (): Node => ({ dirs: new Map(), files: [], tokens: 0 });

const byName = (a: string, b: string): number => {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x === y ? (a < b ? -1 : a > b ? 1 : 0) : x < y ? -1 : 1;
};

export interface TreeOptions {
  /** Token count per file path: adds a right-aligned count to every line, with folder totals. */
  tokens?: ReadonlyMap<string, number>;
}

/**
 * Indented directory tree of the given file paths: files first, then folders (with a trailing
 * `/`), two spaces per level.
 */
export function renderTree(paths: readonly string[], options: TreeOptions = {}): string {
  const root = newNode();
  for (const path of paths) {
    const parts = path.split('/');
    let node = root;
    const tokens = options.tokens?.get(path) ?? 0;
    node.tokens += tokens;
    for (const dir of parts.slice(0, -1)) {
      let child = node.dirs.get(dir);
      if (!child) {
        child = newNode();
        node.dirs.set(dir, child);
      }
      child.tokens += tokens;
      node = child;
    }
    node.files.push(parts[parts.length - 1]!);
  }

  const rows: Array<[label: string, tokens: number]> = [];
  const walk = (node: Node, prefix: string, indent: string): void => {
    for (const file of [...node.files].sort(byName)) {
      rows.push([indent + file, options.tokens?.get(prefix + file) ?? 0]);
    }
    for (const name of [...node.dirs.keys()].sort(byName)) {
      const child = node.dirs.get(name)!;
      rows.push([`${indent}${name}/`, child.tokens]);
      walk(child, `${prefix}${name}/`, `${indent}  `);
    }
  };
  walk(root, '', '');

  if (!options.tokens) return rows.map(([label]) => label).join('\n');
  const width = Math.max(0, ...rows.map(([label]) => label.length));
  const numbers = rows.map(([, t]) => t.toLocaleString('en-US'));
  const numWidth = Math.max(0, ...numbers.map((s) => s.length));
  return rows.map(([label], i) => `${label.padEnd(width)}  ${numbers[i]!.padStart(numWidth)}`).join('\n');
}
