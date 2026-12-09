import { readFile, readdir, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { extensionOf, hasBinaryExtension, isBinary } from './binary.js';
import { PackError } from './errors.js';
import { changedFiles } from './git.js';
import { splitPatternList } from './glob.js';
import { DEFAULT_IGNORE, IgnoreMatcher, parseIgnore } from './ignore.js';
import type { SkippedFile } from './types.js';

export const DEFAULT_MAX_FILE_SIZE = 250 * 1024;

export interface ScanOptions {
  include?: readonly string[];
  exclude?: readonly string[];
  ext?: readonly string[];
  diff?: boolean | string;
  maxFileSize?: number;
  gitignore?: boolean;
  dockerignore?: boolean;
  skipPaths?: readonly string[];
}

/** A text file selected for packing. */
export interface ScannedFile {
  path: string;
  size: number;
  text: string;
}

export interface ScanResult {
  files: ScannedFile[];
  skipped: SkippedFile[];
}

/**
 * Order: at every level, files before directories, each sorted by name, so README and manifest
 * files come before the source tree.
 */
export function comparePaths(a: string, b: string): number {
  const pa = a.split('/');
  const pb = b.split('/');
  const n = Math.min(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    if (pa[i] === pb[i]) continue;
    const aIsFile = i === pa.length - 1;
    const bIsFile = i === pb.length - 1;
    if (aIsFile !== bIsFile) return aIsFile ? -1 : 1;
    const x = pa[i]!.toLowerCase();
    const y = pb[i]!.toLowerCase();
    if (x !== y) return x < y ? -1 : 1;
    return pa[i]! < pb[i]! ? -1 : 1;
  }
  return pa.length - pb.length;
}

const toPosix = (p: string): string => (sep === '/' ? p : p.split(sep).join('/'));

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** Run `fn` over `items` with at most `limit` in flight, keeping order. */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export async function scan(rootDir: string, options: ScanOptions = {}): Promise<ScanResult> {
  const root = resolve(rootDir);
  let rootStat;
  try {
    rootStat = await stat(root);
  } catch {
    throw new PackError(`${rootDir} does not exist.`);
  }
  if (!rootStat.isDirectory()) throw new PackError(`${rootDir} is not a directory.`);

  const useGitignore = options.gitignore !== false;
  const maxFileSize = options.maxFileSize ?? DEFAULT_MAX_FILE_SIZE;
  const skip = new Set((options.skipPaths ?? []).map((p) => resolve(p)));

  const matcher = new IgnoreMatcher().add(parseIgnore(DEFAULT_IGNORE));
  if (useGitignore) {
    const exclude = await readOptional(join(root, '.git', 'info', 'exclude'));
    if (exclude) matcher.add(parseIgnore(exclude));
  }
  if (options.dockerignore !== false) {
    const docker = await readOptional(join(root, '.dockerignore'));
    if (docker) matcher.add(parseIgnore(docker, { anchored: true }));
  }

  const loaded = new Set<string>();
  /** Add the `.gitignore` and `.contextignore` of one directory (relative path), once. */
  const loadDir = async (dir: string): Promise<void> => {
    if (loaded.has(dir)) return;
    loaded.add(dir);
    const abs = join(root, dir);
    if (useGitignore) {
      const text = await readOptional(join(abs, '.gitignore'));
      if (text) matcher.add(parseIgnore(text, { base: dir }));
    }
    const ctx = await readOptional(join(abs, '.contextignore'));
    if (ctx) matcher.add(parseIgnore(ctx, { base: dir }));
  };

  const cliExclude = new IgnoreMatcher().add(parseIgnore(splitPatternList(options.exclude ?? []).join('\n'), { braces: true }));
  const includes = splitPatternList(options.include ?? []);
  const cliInclude = new IgnoreMatcher().add(parseIgnore(includes.join('\n'), { braces: true }));
  const exts = new Set(splitPatternList(options.ext ?? []).map((e) => e.replace(/^\./, '').toLowerCase()));

  const ignoredDir = (path: string): boolean => matcher.ignores(path, true) || cliExclude.ignores(path, true);
  const selected = (path: string): boolean => {
    if (cliExclude.ignores(path, false)) return false;
    if (includes.length > 0 && !cliInclude.matchesWithParents(path, false)) return false;
    if (exts.size > 0 && !exts.has(extensionOf(path))) return false;
    return !skip.has(join(root, path));
  };

  const candidates: string[] = [];
  if (options.diff) {
    const changed = await changedFiles(root, typeof options.diff === 'string' ? options.diff : undefined);
    for (const path of changed) {
      const parts = path.split('/');
      let hidden = false;
      for (let i = 0; i < parts.length && !hidden; i++) {
        const dir = parts.slice(0, i).join('/');
        await loadDir(dir);
        if (i > 0 && ignoredDir(dir)) hidden = true;
      }
      if (hidden || matcher.ignores(path, false) || !selected(path)) continue;
      try {
        if ((await stat(join(root, path))).isFile()) candidates.push(path);
      } catch {
        // deleted or renamed away since git listed it
      }
    }
  } else {
    const walk = async (dir: string): Promise<void> => {
      await loadDir(dir);
      let entries;
      try {
        entries = await readdir(join(root, dir), { withFileTypes: true });
      } catch {
        return; // unreadable directory
      }
      const subdirs: string[] = [];
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const path = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (!ignoredDir(path)) subdirs.push(path);
        } else if (entry.isFile()) {
          if (!matcher.ignores(path, false) && selected(path)) candidates.push(path);
        }
      }
      for (const sub of subdirs) await walk(sub);
    };
    await walk('');
  }
  candidates.sort(comparePaths);

  const files: ScannedFile[] = [];
  const skipped: SkippedFile[] = [];
  const results = await mapLimit(candidates, 32, async (path): Promise<ScannedFile | SkippedFile> => {
    if (hasBinaryExtension(path)) return { path, reason: 'binary' };
    const abs = join(root, path);
    try {
      const info = await stat(abs);
      if (info.size > maxFileSize) return { path, reason: 'too-large', bytes: info.size };
      const data = await readFile(abs);
      if (isBinary(data)) return { path, reason: 'binary', bytes: data.length };
      let text = data.toString('utf8');
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      return { path, size: data.length, text };
    } catch {
      return { path, reason: 'unreadable' };
    }
  });
  for (const r of results) {
    if ('text' in r) files.push(r);
    else skipped.push(r);
  }
  return { files, skipped };
}

/** Path of `abs` relative to `root` with `/` separators, or null when outside it. */
export function relativeInside(root: string, abs: string): string | null {
  const rel = relative(resolve(root), resolve(abs));
  if (!rel || rel.startsWith('..') || resolve(rel) === rel) return null;
  return toPosix(rel);
}
