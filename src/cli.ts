#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { clipboardCommands, clipboardHint, copyToClipboard } from './clipboard.js';
import { palette } from './color.js';
import { PackError } from './errors.js';
import { packContext } from './pack.js';
import { DEFAULT_MAX_FILE_SIZE } from './scanner.js';
import { contextWarning, displayRoot, fmt, formatSummary, jsonReport } from './summary.js';
import { renderTree } from './tree.js';
import { FORMATS, MODES, type Format, type Mode } from './types.js';
import { VERSION } from './version.js';

const FALLBACK_FILE = '.context-pack.txt';

const HELP = `pack-context ${VERSION}: pack a repository into a token-optimized snapshot for AI chats

Usage
  npx pack-context [dir] [options]          dir defaults to the current directory

Selecting files
  -i, --include <glob>      only files matching the glob, e.g. "src/**/*.ts" (repeatable)
  -e, --exclude <glob>      skip files matching the glob (repeatable)
      --ext <list>          only these extensions, e.g. ts,tsx,py
      --diff [branch]       only files changed in Git: uncommitted changes, plus everything
                            changed since branching from <branch> when given
      --max-file-size <kb>  skip larger files (default 250; accepts 1mb)
      --no-gitignore        ignore .gitignore files
      --no-dockerignore     ignore .dockerignore

Packing
  -m, --mode <mode>         full | compact | minimal (default compact)
                              full     files as they are
                              compact  strip comments, docstrings, license headers, blank lines
                              minimal  outlines: imports, types and signatures, bodies collapsed
  -f, --format <format>     xml | markdown | plain (default xml)
  -p, --prompt <text>       add a task for the model after the snapshot
      --no-tree             leave out the directory tree

Output (default: copy to the clipboard)
  -o, --out <file>          write the snapshot to a file instead
      --stdout              print the snapshot to stdout, for piping
  -c, --copy                also copy when using --out or --stdout
      --dry-run             show the tree, token counts and savings; copy nothing
      --json                print stats and the file list as JSON instead of the summary
      --top <n>             show the n largest files (default 5, 0 to hide)
      --no-color, --color   force colors off or on

  -h, --help                show this help
  -v, --version             show the version

Ignored by default: .gitignore and .dockerignore rules, a .contextignore file, dependencies,
build output, lockfiles, minified files, binary and media files, and secrets such as .env.

Examples
  npx pack-context
  npx pack-context -i "src/**/*.ts" --mode minimal
  npx pack-context --diff main -p "Review these changes"
  npx pack-context --stdout | pbcopy
`;

class UsageError extends Error {}

interface CliOptions {
  dir: string;
  include: string[];
  exclude: string[];
  ext: string[];
  diff: string | undefined;
  maxFileSize: number;
  mode: Mode;
  format: Format;
  prompt: string | undefined;
  out: string | undefined;
  stdout: boolean;
  copy: boolean;
  dryRun: boolean;
  json: boolean;
  top: number;
  tree: boolean;
  gitignore: boolean;
  dockerignore: boolean;
  color: boolean | undefined;
}

/** `--diff` takes an optional branch: `--diff main` when `main` is not a path, else bare `--diff`. */
function normalizeDiffFlag(argv: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--') {
      out.push(...argv.slice(i));
      break;
    }
    if (arg === '--diff') {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('-') && !existsSync(resolve(next))) {
        out.push(`--diff=${next}`);
        i++;
      } else {
        out.push('--diff=');
      }
      continue;
    }
    out.push(arg);
  }
  return out;
}

function parseSize(value: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(k|kb|kib|m|mb|mib)?$/i.exec(value.trim());
  if (!m || Number(m[1]) <= 0) throw new UsageError(`--max-file-size expects a size such as 250 or 1mb, got "${value}"`);
  const unit = (m[2] ?? 'kb').toLowerCase();
  return Math.round(Number(m[1]) * 1024 * (unit.startsWith('m') ? 1024 : 1));
}

function oneOf<T extends string>(flag: string, value: string | undefined, allowed: readonly T[], fallback: T): T {
  if (value === undefined) return fallback;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new UsageError(`${flag} must be one of ${allowed.join(', ')}, got "${value}"`);
}

function parseCli(argv: readonly string[]): CliOptions | 'help' | 'version' {
  const { values, positionals } = parseArgs({
    args: normalizeDiffFlag(argv),
    allowPositionals: true,
    strict: true,
    options: {
      include: { type: 'string', short: 'i', multiple: true },
      exclude: { type: 'string', short: 'e', multiple: true },
      ext: { type: 'string', multiple: true },
      diff: { type: 'string' },
      'max-file-size': { type: 'string' },
      mode: { type: 'string', short: 'm' },
      format: { type: 'string', short: 'f' },
      prompt: { type: 'string', short: 'p' },
      out: { type: 'string', short: 'o' },
      stdout: { type: 'boolean' },
      copy: { type: 'boolean', short: 'c' },
      'dry-run': { type: 'boolean' },
      json: { type: 'boolean' },
      top: { type: 'string' },
      'no-tree': { type: 'boolean' },
      'no-gitignore': { type: 'boolean' },
      'no-dockerignore': { type: 'boolean' },
      color: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.help) return 'help';
  if (values.version) return 'version';
  if (positionals.length > 1) throw new UsageError(`expected one directory, got ${positionals.length}: ${positionals.join(' ')}`);

  let top = 5;
  if (values.top !== undefined) {
    if (!/^\d+$/.test(values.top)) throw new UsageError(`--top expects a whole number, got "${values.top}"`);
    top = Number(values.top);
  }
  const options: CliOptions = {
    dir: positionals[0] ?? '.',
    include: values.include ?? [],
    exclude: values.exclude ?? [],
    ext: values.ext ?? [],
    diff: values.diff,
    maxFileSize: values['max-file-size'] === undefined ? DEFAULT_MAX_FILE_SIZE : parseSize(values['max-file-size']),
    mode: oneOf('--mode', values.mode, MODES, 'compact'),
    format: oneOf('--format', values.format, FORMATS, 'xml'),
    prompt: values.prompt,
    out: values.out,
    stdout: values.stdout === true,
    copy: values.copy === true,
    dryRun: values['dry-run'] === true,
    json: values.json === true,
    top,
    tree: values['no-tree'] !== true,
    gitignore: values['no-gitignore'] !== true,
    dockerignore: values['no-dockerignore'] !== true,
    color: values['no-color'] ? false : values.color ? true : undefined,
  };
  if (options.json && options.stdout) throw new UsageError('--json and --stdout both print to stdout; use --out for the snapshot');
  if (options.dryRun && (options.out || options.stdout || options.copy)) {
    throw new UsageError('--dry-run writes nothing; leave out --out, --stdout and --copy');
  }
  if (options.out === '') throw new UsageError('--out needs a file name');
  return options;
}

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseCli(argv);
  if (parsed === 'help') {
    process.stdout.write(HELP);
    return 0;
  }
  if (parsed === 'version') {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  const opts = parsed;
  const err = palette(process.stderr, opts.color);
  const outPath = opts.out ? resolve(opts.out) : undefined;

  const result = await packContext({
    root: opts.dir,
    include: opts.include,
    exclude: opts.exclude,
    ext: opts.ext,
    ...(opts.diff !== undefined ? { diff: opts.diff === '' ? true : opts.diff } : {}),
    maxFileSize: opts.maxFileSize,
    mode: opts.mode,
    format: opts.format,
    ...(opts.prompt ? { prompt: opts.prompt } : {}),
    tree: opts.tree,
    gitignore: opts.gitignore,
    dockerignore: opts.dockerignore,
    skipPaths: [...(outPath ? [outPath] : []), resolve(FALLBACK_FILE)],
  });

  if (result.files.length === 0) {
    if (opts.json) process.stdout.write(`${JSON.stringify(jsonReport(result, { clipboard: null, file: null }), null, 2)}\n`);
    const filters = opts.include.length || opts.exclude.length || opts.ext.length || opts.diff !== undefined;
    process.stderr.write(
      `${err.red('✖')} No files to pack in ${displayRoot(result.root)}.` +
        (filters ? ' Check --include, --exclude, --ext and --diff.' : ' Every file is ignored, binary or too large.') +
        (result.skipped.length ? ` ${result.skipped.length} skipped (see --json).` : '') +
        '\n',
    );
    return 1;
  }

  if (opts.dryRun) {
    const out = palette(process.stdout, opts.color);
    const tokens = new Map(result.files.map((f) => [f.path, f.tokens]));
    const lines = formatSummary(result, out, { top: 0, maxFileSize: opts.maxFileSize });
    lines.splice(2, 0, renderTree(result.files.map((f) => f.path), { tokens }), '');
    const warning = contextWarning(result.totals.tokens, out);
    if (warning) lines.push('', warning);
    lines.push('', out.dim('Dry run: nothing copied or written.'));
    process.stdout.write(`${lines.join('\n')}\n`);
    return 0;
  }

  const wantCopy = opts.copy || (!opts.out && !opts.stdout && !opts.json);
  let clipboard: string | null = null;
  let file: string | null = null;
  const notes: string[] = [];

  if (opts.stdout) process.stdout.write(result.output);
  if (outPath) {
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, result.output, 'utf8');
    file = outPath;
    notes.push(`${err.green('✔')} Wrote ${opts.out} (${fmt(result.totals.tokens)} tokens)`);
  }
  if (wantCopy) {
    const commands = clipboardCommands();
    const copied = await copyToClipboard(result.output, commands);
    if (copied.ok) {
      clipboard = copied.name;
      notes.push(`${err.green('✔')} Copied ${fmt(result.totals.tokens)} tokens to the clipboard ${err.dim(`(${copied.name})`)}`);
    } else {
      const fallback = resolve(FALLBACK_FILE);
      await writeFile(fallback, result.output, 'utf8');
      file = fallback;
      const why = commands.length === 0 ? 'No clipboard available' : `No clipboard tool worked (${copied.reasons.join('; ')})`;
      const hint = clipboardHint();
      notes.push(
        `${err.yellow('⚠')} ${why}. Saved to ${FALLBACK_FILE} instead.` + (hint ? ` ${hint}` : '') + err.dim(' Or use --stdout / --out.'),
      );
    }
  }

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(jsonReport(result, { clipboard, file }), null, 2)}\n`);
    return 0;
  }
  const lines = formatSummary(result, err, { top: opts.top, maxFileSize: opts.maxFileSize });
  lines.push('', ...notes);
  const warning = contextWarning(result.totals.tokens, err);
  if (warning) lines.push(warning);
  process.stderr.write(`${lines.join('\n')}\n`);
  return 0;
}

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(0); // e.g. `pack-context --stdout | head`
  throw error;
});

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const p = palette(process.stderr);
    if (error instanceof UsageError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
      process.stderr.write(`pack-context: ${(error as Error).message}\nRun "pack-context --help" for usage.\n`);
      process.exitCode = 2;
    } else if (error instanceof PackError) {
      process.stderr.write(`${p.red('✖')} ${error.message}\n`);
      process.exitCode = 2;
    } else {
      process.stderr.write(`pack-context: unexpected error\n${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      process.exitCode = 1;
    }
  },
);

