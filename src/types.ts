/** How much of each file to keep. */
export type Mode = 'full' | 'compact' | 'minimal';

/** Layout of the snapshot. */
export type Format = 'xml' | 'markdown' | 'plain';

export const MODES: readonly Mode[] = ['full', 'compact', 'minimal'];
export const FORMATS: readonly Format[] = ['xml', 'markdown', 'plain'];

/** Options for {@link packContext}. Every field is optional. */
export interface PackOptions {
  /** Directory to pack. Default: the current working directory. */
  root?: string;
  /** Only pack files matching one of these globs (gitignore-style, `{a,b}` braces allowed). */
  include?: string[];
  /** Also skip files matching these globs. */
  exclude?: string[];
  /** Only pack files with these extensions, e.g. `['ts', 'tsx']`. */
  ext?: string[];
  /**
   * Pack only files changed in Git. `true`: uncommitted changes (staged, unstaged and
   * untracked). A ref such as `'main'`: those plus everything changed since branching from it.
   */
  diff?: boolean | string;
  /** Skip files larger than this many bytes. Default: 250 KiB. */
  maxFileSize?: number;
  /** Default: `'compact'`. */
  mode?: Mode;
  /** Default: `'xml'`. */
  format?: Format;
  /** A task for the model, added after the snapshot. */
  prompt?: string;
  /** Include the directory tree. Default: true. */
  tree?: boolean;
  /** Respect `.gitignore` files and `.git/info/exclude`. Default: true. */
  gitignore?: boolean;
  /** Respect `.dockerignore` at the root. Default: true. */
  dockerignore?: boolean;
  /** Absolute paths that are never packed, such as the output file. */
  skipPaths?: string[];
}

/** One file in the snapshot. */
export interface PackedFile {
  /** Path relative to the root, with `/` separators. */
  path: string;
  /** Language id used for stripping, or `'text'`. */
  language: string;
  /** Size on disk in bytes. */
  bytes: number;
  /** Estimated tokens of the file as it is on disk. */
  originalTokens: number;
  /** Estimated tokens of the packed content. */
  tokens: number;
  /** The packed content. */
  content: string;
}

export type SkipReason = 'binary' | 'too-large' | 'unreadable';

/** A file that matched the filters but was left out. Ignored files are not listed. */
export interface SkippedFile {
  path: string;
  reason: SkipReason;
  bytes?: number;
}

export interface PackTotals {
  files: number;
  /** Estimated tokens of the whole snapshot, tree and tags included. */
  tokens: number;
  /** Estimated tokens of the same snapshot with every file as it is on disk (before stripping). */
  originalTokens: number;
  bytes: number;
}

export interface PackResult {
  /** Absolute path of the packed directory. */
  root: string;
  mode: Mode;
  format: Format;
  /** The snapshot text. */
  output: string;
  files: PackedFile[];
  skipped: SkippedFile[];
  /** The directory tree, or `''` when disabled. */
  tree: string;
  totals: PackTotals;
}
