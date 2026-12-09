import { detectLanguage, type Language } from './languages.js';
import { lex, type Syntax, type Token } from './lexer.js';
import { collapseBraceBodies, pythonSkeleton } from './skeleton.js';
import type { Mode } from './types.js';

/**
 * Turn token lines back into text: drops comments (except directives), trims trailing
 * whitespace outside strings, removes lines that only held a comment, and collapses runs of
 * blank lines into one.
 */
export function render(tokens: readonly Token[]): string {
  const lines: string[] = [];
  let buf = '';
  let hasContent = false;
  let removed = false;

  const flush = (): void => {
    if (hasContent) {
      lines.push(buf.replace(/[ \t\f\v\r]+$/, ''));
    } else if (!removed && lines.length > 0 && lines[lines.length - 1] !== '') {
      lines.push('');
    }
    buf = '';
    hasContent = false;
    removed = false;
  };

  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]!;
    switch (t.kind) {
      case 'newline':
        flush();
        break;
      case 'ws':
        buf += t.text;
        break;
      case 'comment':
        if (t.keep) {
          buf += t.text;
          hasContent = true;
        } else if (t.block && t.text.includes('\n')) {
          // A multi-line comment still separates lines (JavaScript's ASI depends on it).
          removed = true;
          flush();
          removed = true;
        } else {
          removed = true;
          if (t.block) {
            const prev = buf[buf.length - 1];
            const next = tokens[k + 1];
            if (prev !== undefined && /[ \t]/.test(prev) && next?.kind === 'ws') k++; // a /* c */ b → a b
            else if (prev !== undefined && !/\s/.test(prev) && next && next.kind !== 'ws' && next.kind !== 'newline') buf += ' '; // a/**/b → a b
          }
        }
        break;
      default:
        buf += t.text;
        hasContent = true;
    }
  }
  flush();
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}

/** Trim trailing whitespace and collapse blank lines, for text with no known syntax. */
export function normalizeWhitespace(text: string): string {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/[ \t\f\v\r]+$/, '');
    if (line === '' && (out.length === 0 || out[out.length - 1] === '')) continue;
    out.push(line);
  }
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

/** Indentation of the next line holding code, or null at the end of the file. */
function nextCodeIndent(tokens: readonly Token[], from: number): string | null {
  let indent = '';
  let atLineStart = true;
  for (let k = from; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (t.kind === 'newline') {
      indent = '';
      atLineStart = true;
    } else if (t.kind === 'ws') {
      if (atLineStart) indent = t.text;
    } else if (t.kind === 'comment' && !t.keep) {
      atLineStart = false;
    } else {
      return indent;
    }
  }
  return null;
}

const indentWidth = (s: string): number => s.replace(/\t/g, '    ').length;

/**
 * Remove Python docstrings and other standalone triple-quoted strings. A string that is the
 * only statement of a block becomes `...`, so the block stays valid.
 */
export function dropDocstrings(tokens: readonly Token[]): Token[] {
  const out = tokens.slice();
  let depth = 0;
  let atStatementStart = true;
  let continued = false;
  let indent = '';
  for (let k = 0; k < out.length; k++) {
    const t = out[k]!;
    if (t.kind === 'newline') {
      if (depth === 0 && !continued) {
        atStatementStart = true;
        indent = '';
      }
      continued = false;
      continue;
    }
    if (t.kind === 'ws') {
      if (atStatementStart && out[k - 1]?.kind !== 'code') indent = t.text;
      continue;
    }
    if (t.kind === 'comment') continue;
    if (t.kind === 'code') {
      const next = out[k + 1];
      if (next?.kind === 'string' && next.prefix === t.text) continue; // r"""…""": decided at the string
      if (t.text === '(' || t.text === '[' || t.text === '{') depth++;
      else if (t.text === ')' || t.text === ']' || t.text === '}') depth = Math.max(0, depth - 1);
      else if (t.text === '\\' && out[k + 1]?.kind === 'newline') continued = true;
      atStatementStart = false;
      continue;
    }
    if (t.kind === 'string' && t.triple && atStatementStart && depth === 0 && !/[fFbB]/.test(t.prefix ?? '')) {
      let m = k + 1;
      while (m < out.length && (out[m]!.kind === 'ws' || out[m]!.kind === 'comment')) m++;
      if (m === out.length || out[m]!.kind === 'newline') {
        const next = nextCodeIndent(out, m);
        const removable = indent === '' || (next !== null && indentWidth(next) >= indentWidth(indent));
        out[k] = removable ? { kind: 'comment', text: '' } : { kind: 'code', text: '...' };
        if (t.prefix && out[k - 1]?.kind === 'code' && out[k - 1]!.text === t.prefix) {
          out[k - 1] = { kind: 'comment', text: '' };
        }
      }
    }
    atStatementStart = false;
  }
  return out;
}

/** HTML/XML/Vue/Svelte: strip `<!-- -->` in markup and comments inside `<script>` and `<style>`. */
function stripMarkup(text: string, mode: Mode): string {
  const parts: string[] = [];
  const re = /<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    parts.push(stripHtmlComments(text.slice(last, m.index)));
    const [whole, tag, attrs = '', body = ''] = m;
    const open = whole.slice(0, whole.indexOf('>') + 1);
    const close = whole.slice(whole.lastIndexOf('<'));
    parts.push(open + embedded(tag!.toLowerCase(), attrs, body, mode) + close);
    last = m.index + whole.length;
  }
  parts.push(stripHtmlComments(text.slice(last)));
  return normalizeWhitespace(parts.join(''));
}

function embedded(tag: string, attrs: string, body: string, mode: Mode): string {
  const attr = (name: string): string | undefined =>
    new RegExp(`\\b${name}\\s*=\\s*["']?([^"'\\s>]+)`, 'i').exec(attrs)?.[1]?.toLowerCase();
  let path: string;
  if (tag === 'style') {
    const lang = attr('lang');
    path = lang === 'scss' || lang === 'sass' || lang === 'less' ? 'x.scss' : 'x.css';
  } else {
    const type = attr('type');
    if (type && !/javascript|ecmascript|module|babel|typescript|json/.test(type)) return body;
    const lang = attr('lang');
    path = type?.includes('json') ? 'x.json' : lang === 'ts' || lang === 'tsx' ? `x.${lang}` : 'x.js';
  }
  const packed = packContent(body, path, mode === 'minimal' ? 'compact' : mode);
  return packed ? `\n${packed}\n` : '';
}

const REMOVED = '\u0000';

/** Drop lines that held nothing but removed comments, then the markers themselves. */
function dropRemovedLines(text: string): string {
  if (!text.includes(REMOVED)) return text;
  return text
    .split('\n')
    .filter((line) => !(line.includes(REMOVED) && line.replaceAll(REMOVED, '').trim() === ''))
    .join('\n')
    .replaceAll(REMOVED, '');
}

function stripHtmlComments(text: string): string {
  return dropRemovedLines(text.replace(/<!--[\s\S]*?(?:-->|$)/g, REMOVED));
}

/** Markdown: strip `<!-- -->` outside code fences and inline code; fences stay verbatim. */
function stripMarkdown(text: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  let prose: string[] = [];
  const blankAtEnd = (): boolean => out.length === 0 || out[out.length - 1] === '';
  const flushProse = (): void => {
    if (prose.length === 0) return;
    const leadingBlank = prose[0]!.trim() === '';
    const trailingBlank = prose[prose.length - 1]!.trim() === '';
    const cleaned = normalizeWhitespace(dropRemovedLines(stripMarkdownComments(prose.join('\n'))));
    prose = [];
    if (cleaned !== '') {
      if (leadingBlank && !blankAtEnd()) out.push('');
      out.push(...cleaned.split('\n'));
    }
    if (trailingBlank && !blankAtEnd()) out.push('');
  };
  for (const line of text.split('\n')) {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence === null && m) {
      flushProse();
      fence = m[1]!;
      out.push(line.trimEnd());
    } else if (fence !== null) {
      out.push(line); // code samples stay verbatim
      if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && line.trim() === m[1]) fence = null;
    } else {
      prose.push(line);
    }
  }
  flushProse();
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

function stripMarkdownComments(text: string): string {
  let result = '';
  let i = 0;
  while (i < text.length) {
    const tick = /`+/.exec(text.slice(i));
    const comment = text.indexOf('<!--', i);
    const tickAt = tick ? i + tick.index : -1;
    if (comment !== -1 && (tickAt === -1 || comment < tickAt)) {
      result += text.slice(i, comment) + REMOVED;
      const end = text.indexOf('-->', comment + 4);
      i = end === -1 ? text.length : end + 3;
      continue;
    }
    if (tickAt === -1) {
      result += text.slice(i);
      break;
    }
    const run = tick![0];
    const close = text.indexOf(run, tickAt + run.length);
    const end = close === -1 ? tickAt + run.length : close + run.length;
    result += text.slice(i, end);
    i = end;
  }
  return result;
}

const LICENSE_FILE = /^(?:licen[cs]e|copying|unlicense)(?:[.-][\w.-]*)?$/i;

/** True for LICENSE, LICENSE.md, COPYING and similar files. */
export function isLicenseFile(path: string): boolean {
  return LICENSE_FILE.test(path.slice(path.lastIndexOf('/') + 1));
}

function summarizeLicense(text: string): string {
  const first = text.split('\n').find((l) => l.trim() !== '')?.trim() ?? 'License';
  return `${first}\n(full license text omitted)`;
}

function splitShebang(text: string): { shebang: string; body: string } {
  if (!text.startsWith('#!')) return { shebang: '', body: text };
  const nl = text.indexOf('\n');
  if (nl === -1) return { shebang: text, body: '' };
  return { shebang: text.slice(0, nl + 1), body: text.slice(nl + 1) };
}

function compactCode(body: string, syntax: Syntax, lang: Language, mode: Mode): string {
  let tokens = lex(body, syntax);
  if (syntax.docstrings) tokens = dropDocstrings(tokens);
  if (mode === 'minimal') {
    if (lang.skeleton === 'braces') tokens = collapseBraceBodies(tokens);
    else if (lang.skeleton === 'python') tokens = pythonSkeleton(tokens);
  }
  return render(tokens);
}

/**
 * Pack one file's text for the given mode. `full` returns it unchanged; `compact` strips
 * comments, docstrings, license headers and blank-line runs; `minimal` also collapses function
 * bodies to outlines where the language is supported.
 */
export function packContent(text: string, path: string, mode: Mode): string {
  if (mode === 'full') return text;
  const src = text.replace(/\r\n?/g, '\n');
  if (isLicenseFile(path)) return summarizeLicense(src);
  const lang = detectLanguage(path, src);
  if (lang.markup === 'html') return stripMarkup(src, mode);
  if (lang.markup === 'markdown') return stripMarkdown(src);
  const { shebang, body } = splitShebang(src);
  const packed = lang.syntax ? compactCode(body, lang.syntax, lang, mode) : normalizeWhitespace(body);
  return shebang ? (shebang + packed).replace(/\n$/, '') : packed;
}

/** Strip comments from source text, keeping every string intact. Language comes from `path`. */
export function stripComments(text: string, path: string): string {
  return packContent(text, path, 'compact');
}
