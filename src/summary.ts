import { homedir } from 'node:os';
import { relative, sep } from 'node:path';
import type { Palette } from './color.js';
import type { PackResult } from './types.js';
import { VERSION } from './version.js';

/** Common context window sizes, largest first. */
export const CONTEXT_LIMITS: ReadonlyArray<readonly [tokens: number, label: string]> = [
  [1_000_000, '1M'],
  [200_000, '200k'],
  [128_000, '128k'],
  [32_000, '32k'],
];

export const fmt = (n: number): string => n.toLocaleString('en-US');

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Percentage change from `before` to `after`, e.g. `-54.8%`. */
export function savings(before: number, after: number): string {
  if (before === 0) return '0%';
  const pct = ((after - before) / before) * 100;
  return `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct).toFixed(1)}%`;
}

/** Root as the user would type it: relative to the working directory, or with `~`. */
export function displayRoot(root: string, cwd: string = process.cwd()): string {
  const rel = relative(cwd, root);
  if (rel === '') return '.';
  if (!rel.startsWith('..') && !rel.includes(':')) return `.${sep}${rel}`;
  const home = homedir();
  return root.startsWith(home + sep) ? `~${root.slice(home.length)}` : root;
}

/** The largest context window the snapshot no longer fits in, if any. */
export function exceededLimit(tokens: number): readonly [number, string] | undefined {
  return CONTEXT_LIMITS.find(([limit]) => tokens > limit);
}

export interface SummaryOptions {
  top: number;
  maxFileSize: number;
}

/** The report printed after packing (to stderr, so stdout stays clean for piping). */
export function formatSummary(result: PackResult, p: Palette, options: SummaryOptions): string[] {
  const lines: string[] = [];
  lines.push(`${p.bold('pack-context')} ${p.dim(VERSION)} ${p.dim('·')} ${displayRoot(result.root)} ${p.dim('·')} ${result.mode} ${p.dim('·')} ${result.format}`);
  lines.push('');

  const binary = result.skipped.filter((s) => s.reason === 'binary').length;
  const large = result.skipped.filter((s) => s.reason === 'too-large');
  const unreadable = result.skipped.filter((s) => s.reason === 'unreadable').length;
  const skippedParts = [
    binary ? `${binary} binary` : '',
    large.length ? `${large.length} over ${formatBytes(options.maxFileSize)}` : '',
    unreadable ? `${unreadable} unreadable` : '',
  ].filter(Boolean);
  const files = `${fmt(result.totals.files)} packed`;
  lines.push(`  ${p.dim('Files ')}  ${files}${skippedParts.length ? p.dim(` · skipped ${skippedParts.join(', ')}`) : ''}`);

  const { originalTokens, tokens } = result.totals;
  const change = savings(originalTokens, tokens);
  const changeText = change.startsWith('−') ? p.green(change) : p.dim(change);
  lines.push(`  ${p.dim('Tokens')}  ${fmt(originalTokens)} → ${p.bold(fmt(tokens))} (${changeText})`);

  if (large.length > 0) {
    const shown = large.slice(0, 5).map((s) => `${s.path} (${formatBytes(s.bytes ?? 0)})`);
    if (large.length > 5) shown.push(`${large.length - 5} more`);
    lines.push(`  ${p.dim('Too big')} ${shown.join(', ')} ${p.dim('(raise with --max-file-size)')}`);
  }

  if (options.top > 0 && result.files.length > 0) {
    const top = [...result.files].sort((a, b) => b.tokens - a.tokens || (a.path < b.path ? -1 : 1)).slice(0, options.top);
    const width = Math.max(...top.map((f) => fmt(f.tokens).length));
    lines.push('', `  ${p.dim(`Largest ${top.length === 1 ? 'file' : `${top.length} files`}`)}`);
    for (const f of top) lines.push(`  ${fmt(f.tokens).padStart(width + 2)}  ${f.path}`);
  }
  return lines;
}

/** A warning line when the snapshot is larger than common context windows, or undefined. */
export function contextWarning(tokens: number, p: Palette): string | undefined {
  const hit = exceededLimit(tokens);
  if (!hit) return undefined;
  const [limit, label] = hit;
  const hint = 'Narrow it with --mode minimal, --include, --ext or --diff.';
  if (limit >= 1_000_000) return p.red(`✖ ${fmt(tokens)} tokens is more than a ${label}-token context window. ${hint}`);
  if (limit >= 128_000) return p.yellow(`⚠ ${fmt(tokens)} tokens is more than a ${label}-token context window. ${hint}`);
  return p.yellow(`⚠ ${fmt(tokens)} tokens is more than a ${label}-token context window (fine for most current models).`);
}

export interface JsonReportExtra {
  clipboard: string | null;
  file: string | null;
}

/** Machine-readable stats and manifest. Contains no file contents. */
export function jsonReport(result: PackResult, extra: JsonReportExtra): object {
  const hit = exceededLimit(result.totals.tokens);
  return {
    version: VERSION,
    root: result.root,
    mode: result.mode,
    format: result.format,
    totals: {
      ...result.totals,
      savedPercent:
        result.totals.originalTokens === 0
          ? 0
          : Math.round(((result.totals.originalTokens - result.totals.tokens) / result.totals.originalTokens) * 1000) / 10,
      exceeds: hit ? hit[1] : null,
    },
    files: result.files.map(({ path, language, bytes, originalTokens, tokens }) => ({ path, language, bytes, originalTokens, tokens })),
    skipped: result.skipped,
    output: extra,
  };
}
