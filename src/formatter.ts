import { detectLanguage } from './languages.js';
import type { Format, PackedFile } from './types.js';

export interface SnapshotInput {
  files: readonly Pick<PackedFile, 'path' | 'tokens' | 'content'>[];
  /** Directory tree, or `''` to leave it out. */
  tree: string;
  /** Total for the header; formatted as given. */
  totalTokens: number;
  prompt?: string;
}

const escapeAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const fmt = (n: number): string => n.toLocaleString('en-US');

/** A Markdown fence longer than any backtick run in the content. */
function fenceFor(content: string): string {
  let longest = 0;
  for (const m of content.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  return '`'.repeat(Math.max(3, longest + 1));
}

/**
 * XML (default): `<repository_context>` with `<directory_tree>` and one `<file>` per file. File
 * contents are not XML-escaped: models read raw code more reliably, and the tags are only
 * delimiters. The task, if any, comes after the snapshot, which is where long-context prompts
 * work best.
 */
function xml(input: SnapshotInput): string {
  const out: string[] = [`<repository_context files="${input.files.length}" estimated_tokens="${input.totalTokens}">`];
  if (input.tree) out.push('<directory_tree>', input.tree, '</directory_tree>');
  for (const f of input.files) {
    out.push(`<file path="${escapeAttr(f.path)}" tokens="${f.tokens}">`);
    if (f.content) out.push(f.content);
    out.push('</file>');
  }
  out.push('</repository_context>');
  if (input.prompt) out.push('', '<task>', input.prompt.trim(), '</task>');
  return `${out.join('\n')}\n`;
}

function markdown(input: SnapshotInput): string {
  const out: string[] = ['# Repository context', '', `${input.files.length} files · ~${fmt(input.totalTokens)} tokens`];
  if (input.tree) out.push('', '## Directory tree', '', '```text', input.tree, '```');
  out.push('', '## Files');
  for (const f of input.files) {
    const fence = fenceFor(f.content);
    out.push('', `### ${f.path} (~${fmt(f.tokens)} tokens)`, '', fence + detectLanguage(f.path).fence);
    if (f.content) out.push(f.content);
    out.push(fence);
  }
  if (input.prompt) out.push('', '## Task', '', input.prompt.trim());
  return `${out.join('\n')}\n`;
}

function plain(input: SnapshotInput): string {
  const out: string[] = [`Repository context: ${input.files.length} files, ~${fmt(input.totalTokens)} tokens`];
  if (input.tree) out.push('', 'Directory tree:', input.tree);
  for (const f of input.files) {
    out.push('', `==== ${f.path} (${fmt(f.tokens)} tokens) ====`);
    if (f.content) out.push(f.content);
  }
  if (input.prompt) out.push('', '==== Task ====', input.prompt.trim());
  return `${out.join('\n')}\n`;
}

/** Render the snapshot in the given format. */
export function formatSnapshot(format: Format, input: SnapshotInput): string {
  switch (format) {
    case 'markdown':
      return markdown(input);
    case 'plain':
      return plain(input);
    default:
      return xml(input);
  }
}
