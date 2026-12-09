/**
 * A small, language-configurable state machine that splits source text into code, strings,
 * comments, regex literals, whitespace and newlines. It never needs to fully parse a language:
 * it only has to know where strings and comments start and end, so that a `//` inside
 * `"https://…"` or a `#` inside a heredoc is never mistaken for a comment.
 *
 * When in doubt it prefers to see a string over a comment: a missed comment costs a few tokens,
 * a wrongly stripped string corrupts the code.
 */

export type TokenKind = 'code' | 'ws' | 'newline' | 'string' | 'comment' | 'regex';

export interface Token {
  kind: TokenKind;
  text: string;
  /** Comment: a block comment rather than a line comment. */
  block?: boolean;
  /** Comment: a directive that changes meaning (`/// <reference>`, `//go:build`), kept by every mode. */
  keep?: boolean;
  /** String: triple-quoted. */
  triple?: boolean;
  /** String: identifier prefix touching the opening quote, such as `r`, `f` or `b`. */
  prefix?: string;
}

export interface QuoteRule {
  open: string;
  close: string;
  /** How the closing delimiter is escaped inside the string. */
  escape: 'backslash' | 'double' | 'backtick' | 'none';
  /** The string may contain raw newlines. */
  multiline: boolean;
  /** JavaScript template literal: `${ … }` holds nested code. */
  template?: boolean;
  /** Not a string when it directly follows a letter or digit (C++ `1'000`, Haskell `foldl'`). */
  notAfterWord?: boolean;
  triple?: boolean;
}

export type HeredocStyle = 'shell' | 'ruby' | 'php';

export interface Syntax {
  /** Line comment openers. */
  line?: string[];
  /** Block comment delimiters. */
  block?: Array<[string, string]>;
  /** Block comments nest (Rust, Swift, Kotlin, Haskell, OCaml). */
  nested?: boolean;
  /** Line comments only when nothing but whitespace precedes them (Dockerfile, INI). */
  lineAtStart?: boolean;
  /** Line comments only at line start or after whitespace (shell `a#b`, YAML `url#anchor`). */
  lineAfterSpace?: boolean;
  /** Text that looks like a comment opener but is not (`#[` in PHP, `#{` in Ruby). */
  notComment?: string[];
  /** Block comments whose delimiters must start a line (Ruby `=begin`/`=end`, Perl POD). */
  lineBlocks?: Array<[RegExp, RegExp]>;
  quotes?: QuoteRule[];
  /** JavaScript-style regex literals. */
  regex?: boolean;
  /** `</tag>` is never a regex. */
  jsx?: boolean;
  /** `'` is a char literal only when it looks like one; otherwise a lifetime or label (Rust, Scala). */
  charLiterals?: boolean;
  /** Raw string syntaxes. */
  rawStrings?: 'rust' | 'cpp' | 'csharp';
  heredoc?: HeredocStyle;
  /** Shell `$'…'` with backslash escapes. */
  ansiC?: boolean;
  /** YAML: a quote opens a string only at the start of a scalar. */
  yamlQuotes?: boolean;
  /** YAML block scalars (`key: |`) hold literal text. */
  yamlBlocks?: boolean;
  /** CSS `url(...)` without quotes is a single literal. */
  cssUrl?: boolean;
  /** PostgreSQL `$tag$ … $tag$` strings. */
  dollarQuotes?: boolean;
  /** Lua `[[ … ]]` strings and `--[[ … ]]` comments. */
  luaLong?: boolean;
  /** Zig `\\` multi-line string lines. */
  zigLines?: boolean;
  /** Haskell: `-->` and other symbol runs starting with `--` are operators. */
  haskellDashes?: boolean;
  /** Haskell: `'` after an identifier is a prime, not a quote. */
  primes?: boolean;
  /** Comments matching this are directives and are kept. */
  keep?: RegExp;
  /** Python docstrings (used by the stripper). */
  docstrings?: boolean;
}

const WORD = /[\p{L}\p{N}_$]/u;
const isWordChar = (c: string | undefined): boolean => c !== undefined && WORD.test(c);
const isInlineSpace = (c: string | undefined): boolean => c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v';
const HASKELL_SYMBOL = /[!#$%&*+./<=>?@\\^|~:]/;

const REGEX_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw',
  'case', 'do', 'else', 'yield', 'await', 'extends',
]);

const PY_PREFIX = /^[rRbBuUfF]{1,2}$/;

export function lex(src: string, syn: Syntax): Token[] {
  const out: Token[] = [];
  const n = src.length;
  let i = 0;
  /** Only whitespace since the last newline. */
  let lineStart = true;
  /** Last code, string or regex token. */
  let lastSig: Token | undefined;
  /** Code on the current line, whitespace removed (for YAML block scalars). */
  let lineCode = '';
  let lineIndent = 0;
  const heredocs: Array<{ tag: string; indented: boolean }> = [];

  const push = (kind: TokenKind, text: string, extra?: Partial<Token>): void => {
    const token: Token = extra ? { kind, text, ...extra } : { kind, text };
    out.push(token);
    if (kind === 'code' || kind === 'string' || kind === 'regex') {
      lastSig = token;
      lineCode += kind === 'code' ? text : '"';
    }
    if (kind !== 'ws' && kind !== 'newline') lineStart = false;
  };

  const prevChar = (at: number): string => (at > 0 ? src[at - 1]! : '\n');

  /** End index (exclusive) of a quoted body starting at `j`, just after the opener. */
  const scanQuoted = (j: number, close: string, escape: QuoteRule['escape'], multiline: boolean, template: boolean): number => {
    while (j < n) {
      const c = src[j]!;
      if (escape === 'backslash' && c === '\\') {
        j += 2;
        continue;
      }
      if (escape === 'backtick' && c === '`') {
        j += 2;
        continue;
      }
      if (template && c === '$' && src[j + 1] === '{') {
        j = skipBalanced(j + 2);
        continue;
      }
      if (src.startsWith(close, j)) {
        if (escape === 'double' && src.startsWith(close, j + close.length)) {
          j += close.length * 2;
          continue;
        }
        return j + close.length;
      }
      if (c === '\n' && !multiline) return j;
      j++;
    }
    return n;
  };

  /** Skip nested code inside `${ … }` up to and including the matching `}`. */
  const skipBalanced = (j: number): number => {
    let depth = 1;
    while (j < n) {
      const c = src[j]!;
      if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) return j + 1;
      } else if (c === '"' || c === "'") {
        j = scanQuoted(j + 1, c, 'backslash', false, false);
        continue;
      } else if (c === '`') {
        j = scanQuoted(j + 1, '`', 'backslash', true, true);
        continue;
      } else if (c === '/' && src[j + 1] === '/') {
        const e = src.indexOf('\n', j);
        j = e === -1 ? n : e;
        continue;
      } else if (c === '/' && src[j + 1] === '*') {
        const e = src.indexOf('*/', j + 2);
        j = e === -1 ? n : e + 2;
        continue;
      }
      j++;
    }
    return n;
  };

  const findNestedClose = (j: number, open: string, close: string): number => {
    let depth = 1;
    while (j < n) {
      if (src.startsWith(open, j)) {
        depth++;
        j += open.length;
      } else if (src.startsWith(close, j)) {
        depth--;
        j += close.length;
        if (depth === 0) return j;
      } else j++;
    }
    return n;
  };

  const matchComment = (at: number): { end: number; block: boolean } | null => {
    for (const [open, close] of syn.block ?? []) {
      if (!src.startsWith(open, at)) continue;
      if (open === '(*' && src[at + 2] === ')') continue; // OCaml (*) operator
      if (syn.lineAfterSpace && !lineStart && !isInlineSpace(prevChar(at))) continue;
      if (syn.nested) return { end: findNestedClose(at + open.length, open, close), block: true };
      const e = src.indexOf(close, at + open.length);
      return { end: e === -1 ? n : e + close.length, block: true };
    }
    if (syn.luaLong && src.startsWith('--[', at)) {
      const m = /^--\[(=*)\[/.exec(src.slice(at, at + 64));
      if (m) {
        const close = `]${m[1]}]`;
        const e = src.indexOf(close, at + m[0].length);
        return { end: e === -1 ? n : e + close.length, block: true };
      }
    }
    for (const open of syn.line ?? []) {
      if (!src.startsWith(open, at)) continue;
      const prev = prevChar(at);
      if (open === '//' && prev === ':') continue; // https://, file:///
      if (open !== '//' && prev === '\\') continue; // \# \% \;
      if (syn.lineAtStart && !lineStart) continue;
      if (syn.lineAfterSpace && !lineStart && !isInlineSpace(prev)) continue;
      if (syn.notComment?.some((p) => src.startsWith(p, at))) continue;
      if (syn.haskellDashes && open === '--') {
        let j = at;
        while (src[j] === '-') j++;
        if (j < n && HASKELL_SYMBOL.test(src[j]!)) continue;
      }
      const e = src.indexOf('\n', at);
      return { end: e === -1 ? n : e, block: false };
    }
    return null;
  };

  const yamlQuoteAllowed = (at: number): boolean => {
    let j = at - 1;
    while (j >= 0 && isInlineSpace(src[j])) j--;
    if (j < 0 || src[j] === '\n') return true;
    return ':-[{,?'.includes(src[j]!);
  };

  /** Rust/Scala/Haskell char literal end, or -1 when `'` starts a lifetime, label or prime. */
  const charLiteralEnd = (at: number): number => {
    if (syn.primes && isWordChar(prevChar(at))) return -1;
    if (src[at + 1] === '\\') {
      for (let j = at + 3; j < Math.min(n, at + 14); j++) {
        if (src[j] === '\n') return -1;
        if (src[j] === "'") return j + 1;
      }
      return -1;
    }
    const cp = src.codePointAt(at + 1);
    if (cp === undefined || src[at + 1] === '\n' || src[at + 1] === "'") return -1;
    const len = cp > 0xffff ? 2 : 1;
    return src[at + 1 + len] === "'" ? at + 2 + len : -1;
  };

  const matchString = (at: number): { end: number; triple?: boolean; prefix?: string } | null => {
    const c = src[at]!;
    const prev = prevChar(at);

    if (syn.rawStrings === 'rust' && (c === 'r' || c === 'b' || c === 'c') && !isWordChar(prev)) {
      const m = /^(?:b|c)?r(#*)"/.exec(src.slice(at, at + 64));
      if (m) {
        const close = `"${m[1]}`;
        const e = src.indexOf(close, at + m[0].length);
        return { end: e === -1 ? n : e + close.length };
      }
    }
    if (syn.rawStrings === 'cpp' && (c === 'R' || c === 'u' || c === 'U' || c === 'L') && !isWordChar(prev)) {
      const m = /^(?:u8|u|U|L)?R"([^()\\\s"]{0,16})\(/.exec(src.slice(at, at + 32));
      if (m) {
        const close = `)${m[1]}"`;
        const e = src.indexOf(close, at + m[0].length);
        return { end: e === -1 ? n : e + close.length };
      }
    }
    if (syn.rawStrings === 'csharp' && (c === '@' || c === '$')) {
      const m = /^(?:@\$?|\$@)"/.exec(src.slice(at, at + 3));
      if (m) return { end: scanQuoted(at + m[0].length, '"', 'double', true, false) };
    }
    if (syn.zigLines && c === '\\' && src[at + 1] === '\\') {
      const e = src.indexOf('\n', at);
      return { end: e === -1 ? n : e };
    }
    if (syn.luaLong && c === '[') {
      const m = /^\[(=*)\[/.exec(src.slice(at, at + 64));
      if (m) {
        const close = `]${m[1]}]`;
        const e = src.indexOf(close, at + m[0].length);
        return { end: e === -1 ? n : e + close.length };
      }
    }
    if (syn.dollarQuotes && c === '$') {
      const m = /^\$([A-Za-z_]\w*)?\$/.exec(src.slice(at, at + 64));
      if (m) {
        const e = src.indexOf(m[0], at + m[0].length);
        return { end: e === -1 ? n : e + m[0].length };
      }
    }
    if (syn.cssUrl && c === 'u' && src.startsWith('url(', at) && !isWordChar(prev)) {
      let j = at + 4;
      while (isInlineSpace(src[j])) j++;
      if (src[j] !== '"' && src[j] !== "'") {
        const e = src.indexOf(')', j);
        const nl = src.indexOf('\n', j);
        if (e !== -1 && (nl === -1 || e < nl)) return { end: e + 1 };
      }
    }

    for (const q of syn.quotes ?? []) {
      if (!src.startsWith(q.open, at)) continue;
      if (q.notAfterWord && isWordChar(prev)) continue;
      if (syn.yamlQuotes && !yamlQuoteAllowed(at)) continue;
      if (syn.charLiterals && q.open === "'") {
        const e = charLiteralEnd(at);
        return e === -1 ? null : { end: e };
      }
      const escape = syn.ansiC && q.open === "'" && prev === '$' ? 'backslash' : q.escape;
      const end = scanQuoted(at + q.open.length, q.close, escape, q.multiline, q.template === true);
      const last = out[out.length - 1];
      const prefix =
        last && last.kind === 'code' && isWordChar(prev) && PY_PREFIX.test(last.text) ? last.text : undefined;
      return { end, ...(q.triple ? { triple: true } : {}), ...(prefix ? { prefix } : {}) };
    }
    return null;
  };

  const regexAllowed = (): boolean => {
    if (!lastSig) return true;
    if (lastSig.kind !== 'code') return false;
    const t = lastSig.text;
    if (isWordChar(t[0])) return REGEX_KEYWORDS.has(t);
    if (t === ')' || t === ']') return false;
    if (syn.jsx && t === '<') return false;
    return true;
  };

  const scanRegex = (at: number): number => {
    let j = at + 1;
    let inClass = false;
    while (j < n) {
      const c = src[j]!;
      if (c === '\n') return -1;
      if (c === '\\') {
        j += 2;
        continue;
      }
      if (inClass) {
        if (c === ']') inClass = false;
      } else if (c === '[') inClass = true;
      else if (c === '/') {
        j++;
        while (j < n && /[a-z]/i.test(src[j]!)) j++;
        return j;
      }
      j++;
    }
    return -1;
  };

  const matchHeredocStart = (at: number): { end: number; tag: string; indented: boolean } | null => {
    const head = src.slice(at, at + 128);
    let m: RegExpExecArray | null;
    if (syn.heredoc === 'php') {
      m = /^<<<[ \t]*(?:(['"])([A-Za-z_]\w*)\1|([A-Za-z_]\w*))/.exec(head);
      return m ? { end: at + m[0].length, tag: (m[2] ?? m[3])!, indented: true } : null;
    }
    if (src[at + 2] === '<') return null; // here-string <<<
    if (syn.heredoc === 'ruby') {
      m = /^<<([~-])?(?:(['"`])([A-Za-z_]\w*)\2|([A-Z_][A-Z0-9_]*))/.exec(head);
      if (!m || (!m[1] && !m[2] && !m[4])) return null;
      return { end: at + m[0].length, tag: (m[3] ?? m[4])!, indented: m[1] !== undefined };
    }
    m = /^<<(-)?[ \t]*(?:(['"])([A-Za-z_][\w.-]*)\2|\\?([A-Za-z_][\w.-]*))/.exec(head);
    return m ? { end: at + m[0].length, tag: (m[3] ?? m[4])!, indented: m[1] !== undefined } : null;
  };

  /** At the start of a line after a heredoc opener: consume the bodies. */
  const readHeredocs = (at: number): number => {
    while (heredocs.length > 0) {
      const h = heredocs.shift()!;
      let j = at;
      let end = n;
      for (;;) {
        let e = src.indexOf('\n', j);
        if (e === -1) e = n;
        const line = src.slice(j, e).replace(/\r$/, '');
        const cmp = h.indented ? line.replace(/^[ \t]+/, '') : line;
        const isEnd =
          syn.heredoc === 'php'
            ? cmp.startsWith(h.tag) && !isWordChar(cmp[h.tag.length])
            : cmp === h.tag;
        if (isEnd) {
          end = e;
          break;
        }
        if (e >= n) break;
        j = e + 1;
      }
      if (end > at) push('string', src.slice(at, end));
      at = end;
      if (heredocs.length > 0 && at < n) {
        push('newline', '\n');
        at++;
      }
    }
    return at;
  };

  /** At the start of a line after `key: |`: consume the block scalar lines. */
  const readYamlBlock = (at: number, parentIndent: number): number => {
    let j = at;
    let end = at;
    while (j < n) {
      let e = src.indexOf('\n', j);
      if (e === -1) e = n;
      const line = src.slice(j, e);
      const indent = line.length - line.trimStart().length;
      if (line.trim() !== '') {
        if (indent <= parentIndent) break;
        end = e;
      }
      if (e >= n) break;
      j = e + 1;
    }
    if (end > at) push('string', src.slice(at, end));
    return end;
  };

  while (i < n) {
    const c = src[i]!;

    if (c === '\n') {
      const yamlBlock = syn.yamlBlocks === true && /(?:^|[:-])[|>][-+0-9]*$/.test(lineCode);
      const parentIndent = lineIndent;
      push('newline', '\n');
      i++;
      lineStart = true;
      lineCode = '';
      lineIndent = 0;
      if (heredocs.length > 0) i = readHeredocs(i);
      else if (yamlBlock) i = readYamlBlock(i, parentIndent);
      continue;
    }

    if (isInlineSpace(c)) {
      let j = i + 1;
      while (j < n && isInlineSpace(src[j])) j++;
      if (lineStart) lineIndent = j - i;
      push('ws', src.slice(i, j));
      i = j;
      continue;
    }

    if (syn.lineBlocks && (i === 0 || src[i - 1] === '\n')) {
      let matched = false;
      for (const [open, close] of syn.lineBlocks) {
        const lineEnd = src.indexOf('\n', i);
        if (!open.test(src.slice(i, lineEnd === -1 ? n : lineEnd))) continue;
        let j = lineEnd === -1 ? n : lineEnd + 1;
        let end = n;
        while (j < n) {
          let e = src.indexOf('\n', j);
          if (e === -1) e = n;
          if (close.test(src.slice(j, e))) {
            end = e;
            break;
          }
          j = e + 1;
        }
        push('comment', src.slice(i, end), { block: true });
        i = end;
        matched = true;
        break;
      }
      if (matched) continue;
    }

    const comment = matchComment(i);
    if (comment) {
      const text = src.slice(i, comment.end);
      const keep = syn.keep?.test(text) === true;
      push('comment', text, keep ? { block: comment.block, keep: true } : { block: comment.block });
      i = comment.end;
      continue;
    }

    const str = matchString(i);
    if (str) {
      if (str.prefix) lineCode = lineCode.slice(0, -str.prefix.length);
      const extra: Partial<Token> = {};
      if (str.triple) extra.triple = true;
      if (str.prefix) extra.prefix = str.prefix;
      push('string', src.slice(i, str.end), extra);
      i = str.end;
      continue;
    }

    if (syn.regex && c === '/' && regexAllowed()) {
      const end = scanRegex(i);
      if (end > 0) {
        push('regex', src.slice(i, end));
        i = end;
        continue;
      }
    }

    if (syn.heredoc && c === '<' && src[i + 1] === '<') {
      const h = matchHeredocStart(i);
      if (h) {
        heredocs.push({ tag: h.tag, indented: h.indented });
        push('code', src.slice(i, h.end));
        i = h.end;
        continue;
      }
    }

    if (isWordChar(c)) {
      let j = i + 1;
      while (j < n && isWordChar(src[j])) j++;
      push('code', src.slice(i, j));
      i = j;
      continue;
    }

    const two = src.slice(i, i + 2);
    if (two === '=>' || two === '->' || two === '::') {
      push('code', two);
      i += 2;
      continue;
    }
    push('code', c);
    i++;
  }
  return out;
}
