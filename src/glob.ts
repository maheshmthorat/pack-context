/**
 * Glob to RegExp translation with gitignore semantics:
 * `*` and `?` never match `/`, `**` spans directories, `[...]` classes, `\` escapes.
 */

const POSIX_CLASSES: Record<string, string> = {
  alnum: 'a-zA-Z0-9',
  alpha: 'a-zA-Z',
  blank: ' \\t',
  digit: '0-9',
  lower: 'a-z',
  space: ' \\t\\n\\r\\f\\v',
  upper: 'A-Z',
  xdigit: '0-9a-fA-F',
  punct: '!-\\/:-@\\[-`{-~',
};

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** Parse a `[...]` class starting at `start`. Returns null when it is not closed. */
function parseClass(glob: string, start: number): { source: string; end: number } | null {
  let i = start + 1;
  let negate = false;
  if (glob[i] === '!' || glob[i] === '^') {
    negate = true;
    i++;
  }
  let body = '';
  let first = true;
  while (i < glob.length) {
    const c = glob[i]!;
    if (c === ']' && !first) {
      return { source: negate ? `[^/${body}]` : `[${body}]`, end: i + 1 };
    }
    first = false;
    if (c === '[' && glob[i + 1] === ':') {
      const close = glob.indexOf(':]', i + 2);
      const cls = close === -1 ? undefined : POSIX_CLASSES[glob.slice(i + 2, close)];
      if (cls !== undefined) {
        body += cls;
        i = close + 2;
        continue;
      }
    }
    if (c === '\\' && i + 1 < glob.length) {
      body += escapeRe(glob[i + 1]!);
      i += 2;
      continue;
    }
    body += c === '[' || c === ']' || c === '^' || c === '\\' ? `\\${c}` : c;
    i++;
  }
  return null;
}

/** Translate one glob to an unanchored RegExp source. */
export function globToRegExpSource(glob: string): string {
  let re = '';
  let i = 0;
  const n = glob.length;
  while (i < n) {
    const c = glob[i]!;
    if (c === '*') {
      let j = i;
      while (glob[j] === '*') j++;
      const run = j - i;
      const segmentStart = i === 0 || glob[i - 1] === '/';
      const segmentEnd = j === n || glob[j] === '/';
      if (run >= 2 && segmentStart && segmentEnd) {
        if (j === n) {
          re += '.*';
          i = j;
        } else {
          re += '(?:.*/)?';
          i = j + 1;
        }
        continue;
      }
      re += '[^/]*';
      i = j;
      continue;
    }
    if (c === '?') {
      re += '[^/]';
      i++;
      continue;
    }
    if (c === '[') {
      const cls = parseClass(glob, i);
      if (cls) {
        re += cls.source;
        i = cls.end;
        continue;
      }
    }
    if (c === '\\' && i + 1 < n) {
      re += escapeRe(glob[i + 1]!);
      i += 2;
      continue;
    }
    re += escapeRe(c);
    i++;
  }
  return re;
}

/** Split on `sep` outside `{...}`. */
function splitTopLevel(s: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') {
      i++;
    } else if (c === '{') {
      depth++;
    } else if (c === '}') {
      depth = Math.max(0, depth - 1);
    } else if (c === sep && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}

const MAX_EXPANSIONS = 256;

/** Expand `{a,b}` alternatives, nested braces included: `src/*.{ts,tsx}` → two globs. */
export function expandBraces(pattern: string): string[] {
  let depth = 0;
  let open = -1;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '{') {
      if (depth === 0) open = i;
      depth++;
    } else if (c === '}' && depth > 0) {
      depth--;
      if (depth === 0) {
        const parts = splitTopLevel(pattern.slice(open + 1, i), ',');
        if (parts.length > 1) {
          const before = pattern.slice(0, open);
          const after = pattern.slice(i + 1);
          const out: string[] = [];
          for (const part of parts) {
            for (const expanded of expandBraces(before + part + after)) {
              out.push(expanded);
              if (out.length >= MAX_EXPANSIONS) return out;
            }
          }
          return out;
        }
      }
    }
  }
  return [pattern];
}

/** Split a CLI list such as `"src/**,lib/*.{js,ts}"` on commas outside braces. */
export function splitPatternList(values: readonly string[]): string[] {
  return values
    .flatMap((v) => splitTopLevel(v, ','))
    .map((v) => v.trim())
    .filter(Boolean);
}
