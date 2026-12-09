import { resolve } from 'node:path';
import { PackError } from './errors.js';
import { formatSnapshot } from './formatter.js';
import { detectLanguage } from './languages.js';
import { scan } from './scanner.js';
import { packContent } from './stripper.js';
import { estimateTokens } from './tokenizer.js';
import { renderTree } from './tree.js';
import { FORMATS, MODES, type PackOptions, type PackResult, type PackedFile } from './types.js';

/**
 * Scan a directory and build a token-optimized snapshot. Reads files only; copying to the
 * clipboard or writing a file is up to the caller (see `copyToClipboard`).
 */
export async function packContext(options: PackOptions = {}): Promise<PackResult> {
  const mode = options.mode ?? 'compact';
  const format = options.format ?? 'xml';
  if (!MODES.includes(mode)) throw new PackError(`Unknown mode "${mode}". Use one of: ${MODES.join(', ')}.`);
  if (!FORMATS.includes(format)) throw new PackError(`Unknown format "${format}". Use one of: ${FORMATS.join(', ')}.`);
  if (options.maxFileSize !== undefined && !(options.maxFileSize > 0)) {
    throw new PackError('maxFileSize must be a positive number of bytes.');
  }

  const root = resolve(options.root ?? '.');
  const { files: scanned, skipped } = await scan(root, options);

  const files: PackedFile[] = scanned.map((f) => {
    const content = packContent(f.text, f.path, mode);
    return {
      path: f.path,
      language: detectLanguage(f.path, f.text).id,
      bytes: f.size,
      originalTokens: estimateTokens(f.text),
      tokens: estimateTokens(content),
      content,
    };
  });

  const tree = options.tree === false || files.length === 0 ? '' : renderTree(files.map((f) => f.path));
  const render = (totalTokens: number): string =>
    formatSnapshot(format, { files, tree, totalTokens, ...(options.prompt ? { prompt: options.prompt } : {}) });
  // The header holds the total: measure with a placeholder of similar width, then fill it in.
  const tokens = estimateTokens(render(10 ** String(files.reduce((n, f) => n + f.tokens, 0)).length));
  const output = render(tokens);

  return {
    root,
    mode,
    format,
    output,
    files,
    skipped,
    tree,
    totals: {
      files: files.length,
      tokens,
      // The same snapshot with every file as it is on disk: tree and tags cost the same in both.
      originalTokens: tokens + files.reduce((n, f) => n + f.originalTokens - f.tokens, 0),
      bytes: files.reduce((n, f) => n + f.bytes, 0),
    },
  };
}
