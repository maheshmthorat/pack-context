import type { Token } from './lexer.js';

/**
 * Outlines for `minimal` mode. They work on lexer tokens, so braces and keywords inside strings,
 * comments and regexes are never miscounted.
 */

const CONTAINER_KEYWORDS = new Set([
  'class', 'interface', 'enum', 'struct', 'union', 'trait', 'impl', 'namespace', 'module',
  'object', 'record', 'protocol', 'extension', 'mod', 'package',
]);
/** `{` right after these opens a body: `else {`, `try {`. */
const BODY_KEYWORDS = new Set(['else', 'try', 'finally', 'do', 'defer']);
/** `{` right after these opens a literal (object, type, initializer), never a body. */
const LITERAL_BEFORE = new Set([
  '', '(', '[', ',', ':', '=', '|', '&', '?', '<', '!', '+', '-', '*', '/', '%', '...',
  'return', 'extends', 'implements', 'of', 'in', 'default', 'as', 'satisfies', 'yield', 'await', 'typeof', 'keyof',
]);
/** Keywords that start a new statement: whatever came before (such as a call's `)`) no longer counts. */
const STATEMENT_KEYWORDS = new Set(['export', 'const', 'let', 'var', 'import', 'type', 'new', 'throw', 'case']);

interface Statement {
  prev: string;
  afterParen: boolean;
  container: boolean;
  /** `type X = …` or `interface X`: braces here are types, never bodies. */
  typeDecl: boolean;
  /** After `:` inside parentheses: a parameter type annotation. */
  annotation: boolean;
  /** Inherited from the enclosing braces or parentheses. */
  inType: boolean;
}

interface Frame {
  paren: boolean;
  saved: Statement;
  /** A declaration body (`class X {`): the statement ends with its `}`. */
  declaration: boolean;
}

const fresh = (inType = false): Statement => ({
  prev: '',
  afterParen: false,
  container: false,
  typeDecl: false,
  annotation: false,
  inType,
});
const typeLike = (s: Statement): boolean => s.inType || s.typeDecl || s.annotation;

const isBody = (s: Statement): boolean => {
  if (typeLike(s)) return false;
  if (s.prev === '=>' || BODY_KEYWORDS.has(s.prev)) return true;
  if (s.container || LITERAL_BEFORE.has(s.prev)) return false;
  return s.afterParen;
};

/** Index of the `}` matching the `{` at `open`, or -1. */
function matchBrace(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let k = open; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (t.kind !== 'code') continue;
    if (t.text === '{') depth++;
    else if (t.text === '}') {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}

/**
 * Brace languages (JS/TS, Java, C#, Go, Rust, C/C++, Kotlin, Swift, Dart, PHP): collapse function
 * and method bodies to `{ /* ... *\/ }`, keep classes, interfaces, types, imports, fields and
 * top-level statements such as route registrations.
 */
export function collapseBraceBodies(tokens: readonly Token[]): Token[] {
  const out: Token[] = [];
  const stack: Frame[] = [];
  let stmt = fresh();

  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (t.kind === 'comment' && !t.keep) continue;
    if (t.kind !== 'code') {
      out.push(t);
      if (t.kind === 'string' || t.kind === 'regex') stmt.prev = '"';
      continue;
    }
    const s = t.text;

    if (s === '(' || s === '[') {
      out.push(t);
      stack.push({ paren: true, saved: stmt, declaration: false });
      stmt = fresh(typeLike(stmt));
      continue;
    }
    if (s === ')' || s === ']') {
      out.push(t);
      while (stack.length > 0 && !stack[stack.length - 1]!.paren) stack.pop();
      const frame = stack.pop();
      stmt = frame ? frame.saved : fresh();
      stmt.prev = s;
      if (s === ')') stmt.afterParen = true;
      continue;
    }
    if (s === '{') {
      if (isBody(stmt)) {
        const end = matchBrace(tokens, k);
        if (end !== -1) {
          const empty = tokens
            .slice(k + 1, end)
            .every((x) => x.kind === 'ws' || x.kind === 'newline' || (x.kind === 'comment' && !x.keep));
          out.push({ kind: 'code', text: empty ? '{}' : '{ /* ... */ }' });
          k = end;
          stmt = { ...fresh(stmt.inType), prev: '}' };
          continue;
        }
      }
      out.push(t);
      stack.push({ paren: false, saved: stmt, declaration: stmt.container });
      stmt = fresh(typeLike(stmt));
      continue;
    }
    if (s === '}') {
      out.push(t);
      while (stack.length > 0 && stack[stack.length - 1]!.paren) stack.pop();
      const frame = stack.pop();
      stmt = frame && !frame.declaration ? { ...frame.saved, prev: '}' } : fresh(frame?.saved.inType ?? false);
      continue;
    }

    out.push(t);
    if (s === ';') {
      stmt = fresh(stmt.inType);
      continue;
    }
    if (STATEMENT_KEYWORDS.has(s)) stmt = fresh(stmt.inType);
    if (CONTAINER_KEYWORDS.has(s)) stmt.container = true;
    if ((s === 'type' && stmt.prev === '') || s === 'interface') stmt.typeDecl = true;
    if (s === ':' && stack[stack.length - 1]?.paren) stmt.annotation = true;
    if (s === ',' || s === '=') stmt.annotation = false;
    if (s === '=') stmt.afterParen = false;
    stmt.prev = s;
  }
  return out;
}

interface LogicalLine {
  tokens: Token[];
  indent: number;
  /** Code tokens, for keyword checks. */
  code: string[];
  /** Held a comment or docstring that was removed. */
  removed: boolean;
}

const NEWLINE: Token = { kind: 'newline', text: '\n' };

function logicalLines(tokens: readonly Token[]): LogicalLine[] {
  const lines: LogicalLine[] = [];
  let cur: Token[] = [];
  let depth = 0;
  let continued = false;
  let removed = false;
  const finish = (): void => {
    const first = cur[0];
    const indent = first?.kind === 'ws' ? first.text.replace(/\t/g, '    ').length : 0;
    const code = cur.filter((x) => x.kind === 'code').map((x) => x.text);
    lines.push({ tokens: cur, indent, code, removed });
    cur = [];
    removed = false;
  };
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (t.kind === 'comment' && !t.keep) {
      removed = true;
      continue;
    }
    if (t.kind === 'newline') {
      if (depth === 0 && !continued) finish();
      else cur.push(t);
      continued = false;
      continue;
    }
    if (t.kind === 'code') {
      if (t.text === '(' || t.text === '[' || t.text === '{') depth++;
      else if (t.text === ')' || t.text === ']' || t.text === '}') depth = Math.max(0, depth - 1);
      else if (t.text === '\\' && tokens[k + 1]?.kind === 'newline') continued = true;
    }
    cur.push(t);
  }
  if (cur.length > 0) finish();
  return lines;
}

const isBlank = (line: LogicalLine): boolean => line.tokens.every((t) => t.kind === 'ws');
const endsWithColon = (line: LogicalLine): boolean => line.code[line.code.length - 1] === ':';
const physicalLines = (line: LogicalLine): number =>
  1 + line.tokens.reduce((n, t) => n + (t.text.match(/\n/g)?.length ?? 0), 0);

/** Replace the inside of the first bracket pair that spans lines with `...`. */
function collapseBrackets(tokens: Token[]): Token[] {
  const open = tokens.findIndex((t) => t.kind === 'code' && (t.text === '(' || t.text === '[' || t.text === '{'));
  if (open === -1) return tokens;
  let depth = 0;
  for (let k = open; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (t.kind !== 'code') continue;
    if (t.text === '(' || t.text === '[' || t.text === '{') depth++;
    else if (t.text === ')' || t.text === ']' || t.text === '}') {
      depth--;
      if (depth === 0) {
        return [...tokens.slice(0, open + 1), { kind: 'code', text: '...' }, ...tokens.slice(k)];
      }
    }
  }
  return tokens;
}

const LOOP_KEYWORDS = new Set(['for', 'while', 'with']);

/**
 * Python: keep imports, decorators (route definitions), class headers, class attributes and
 * module-level statements; `def` bodies and module-level loops become `...`. Long multi-line
 * assignments keep their first bracket as `[...]`.
 */
export function pythonSkeleton(tokens: readonly Token[]): Token[] {
  const lines = logicalLines(tokens);
  const out: Token[] = [];
  const skipBlock = (i: number): number => {
    const indent = lines[i]!.indent;
    let j = i + 1;
    while (j < lines.length && (isBlank(lines[j]!) || lines[j]!.indent > indent)) j++;
    while (j - 1 > i && isBlank(lines[j - 1]!)) j--; // keep the blank line that follows the block
    return j;
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.removed && isBlank(line)) {
      i++;
      continue;
    }
    const [first, second] = line.code;
    const isDef = first === 'def' || (first === 'async' && second === 'def');
    const isLoop = LOOP_KEYWORDS.has(first ?? '') || (first === 'async' && LOOP_KEYWORDS.has(second ?? ''));
    if ((isDef || isLoop) && endsWithColon(line)) {
      out.push(...line.tokens, { kind: 'code', text: ' ...' }, NEWLINE);
      i = skipBlock(i);
      continue;
    }
    const tokensOut = first !== '@' && !isDef && physicalLines(line) > 4 ? collapseBrackets(line.tokens) : line.tokens;
    out.push(...tokensOut, NEWLINE);
    i++;
  }
  return out;
}
