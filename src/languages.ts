import { extensionOf } from './binary.js';
import type { QuoteRule, Syntax } from './lexer.js';

/** How a file is stripped and outlined. */
export interface Language {
  id: string;
  /** Comment and string rules. Absent: only whitespace is normalized. */
  syntax?: Syntax;
  /** Markup handled outside the generic lexer. */
  markup?: 'html' | 'markdown';
  /** Outline strategy for `minimal` mode. */
  skeleton?: 'braces' | 'python';
  /** Info string for Markdown code fences. */
  fence: string;
}

const q = (open: string, escape: QuoteRule['escape'], multiline: boolean, extra: Partial<QuoteRule> = {}): QuoteRule => ({
  open,
  close: open,
  escape,
  multiline,
  ...extra,
});

const SQ = q("'", 'backslash', false);
const DQ = q('"', 'backslash', false);
const BLOCK: Array<[string, string]> = [['/*', '*/']];

const JS_KEEP =
  /^(?:\/\/\/\s*<(?:reference|amd-module|amd-dependency)\b|\/\/\s*@ts-(?:ignore|expect-error|nocheck|check)\b|\/[/*]\*?\s*@(?:jsx|jsxFrag|jsxImportSource|jsxRuntime|flow)\b)/;

const JS: Syntax = {
  line: ['//'],
  block: BLOCK,
  quotes: [SQ, DQ, q('`', 'backslash', true, { template: true })],
  regex: true,
  jsx: true,
  keep: JS_KEEP,
};
const C: Syntax = { line: ['//'], block: BLOCK, quotes: [DQ, SQ] };
const CPP: Syntax = { line: ['//'], block: BLOCK, quotes: [DQ, q("'", 'backslash', false, { notAfterWord: true })], rawStrings: 'cpp' };
const CSHARP: Syntax = {
  line: ['//'],
  block: BLOCK,
  quotes: [q('"""', 'none', true, { triple: true }), DQ, SQ],
  rawStrings: 'csharp',
};
const JAVA: Syntax = { line: ['//'], block: BLOCK, quotes: [q('"""', 'backslash', true, { triple: true }), DQ, SQ] };
const KOTLIN: Syntax = {
  line: ['//'],
  block: BLOCK,
  nested: true,
  quotes: [q('"""', 'none', true, { triple: true }), DQ, SQ],
};
const SCALA: Syntax = { ...KOTLIN, charLiterals: true };
const SWIFT: Syntax = { line: ['//'], block: BLOCK, nested: true, quotes: [q('"""', 'backslash', true, { triple: true }), DQ] };
const GO: Syntax = {
  line: ['//'],
  block: BLOCK,
  quotes: [DQ, SQ, q('`', 'none', true)],
  keep: /^\/\/(?:go:|\s*\+build\b)/,
};
const RUST: Syntax = {
  line: ['//'],
  block: BLOCK,
  nested: true,
  quotes: [q('"', 'backslash', true), SQ],
  charLiterals: true,
  rawStrings: 'rust',
};
const DART: Syntax = {
  line: ['//'],
  block: BLOCK,
  nested: true,
  quotes: [q("'''", 'backslash', true, { triple: true }), q('"""', 'backslash', true, { triple: true }), SQ, DQ],
};
const GROOVY: Syntax = {
  line: ['//'],
  block: BLOCK,
  quotes: [q("'''", 'backslash', true, { triple: true }), q('"""', 'backslash', true, { triple: true }), SQ, DQ],
};
const PHP: Syntax = {
  line: ['//', '#'],
  block: BLOCK,
  notComment: ['#['],
  quotes: [q("'", 'backslash', true), q('"', 'backslash', true)],
  heredoc: 'php',
};
const CSS: Syntax = { block: BLOCK, quotes: [SQ, DQ], cssUrl: true };
const SCSS: Syntax = { ...CSS, line: ['//'] };
const JSONC: Syntax = { line: ['//'], block: BLOCK, quotes: [DQ] };
const PYTHON: Syntax = {
  line: ['#'],
  quotes: [q('"""', 'backslash', true, { triple: true }), q("'''", 'backslash', true, { triple: true }), DQ, SQ],
  docstrings: true,
  keep: /^#\s*type:/,
};
const STARLARK: Syntax = { ...PYTHON, docstrings: false };
const SHELL: Syntax = {
  line: ['#'],
  lineAfterSpace: true,
  quotes: [q("'", 'none', true), q('"', 'backslash', true), q('`', 'backslash', true)],
  ansiC: true,
  heredoc: 'shell',
};
const RUBY: Syntax = {
  line: ['#'],
  lineAfterSpace: true,
  notComment: ['#{'],
  lineBlocks: [[/^=begin\b/, /^=end\b/]],
  quotes: [q("'", 'backslash', true), q('"', 'backslash', true), q('`', 'backslash', true)],
  heredoc: 'ruby',
};
const PERL: Syntax = {
  line: ['#'],
  lineAfterSpace: true,
  lineBlocks: [[/^=[a-zA-Z]/, /^=cut\b/]],
  quotes: [q("'", 'backslash', true), q('"', 'backslash', true)],
  heredoc: 'ruby',
};
const YAML: Syntax = {
  line: ['#'],
  lineAfterSpace: true,
  quotes: [q("'", 'double', true), q('"', 'backslash', true)],
  yamlQuotes: true,
  yamlBlocks: true,
};
const TOML: Syntax = {
  line: ['#'],
  quotes: [q('"""', 'backslash', true, { triple: true }), q("'''", 'none', true, { triple: true }), DQ, q("'", 'none', false)],
};
const INI: Syntax = { line: ['#', ';'], lineAtStart: true };
const HASH_LINES: Syntax = { line: ['#'], lineAtStart: true };
const REQUIREMENTS: Syntax = { line: ['#'], lineAfterSpace: true };
const DOCKERFILE: Syntax = { line: ['#'], lineAtStart: true, heredoc: 'shell', keep: /^#\s*(?:syntax|escape|check)\s*=/i };
const MAKEFILE: Syntax = { line: ['#'], lineAfterSpace: true, quotes: [q("'", 'none', false), DQ] };
const CMAKE: Syntax = { line: ['#'], lineAfterSpace: true, quotes: [q('"', 'backslash', true)] };
const SQL: Syntax = {
  line: ['--'],
  block: BLOCK,
  quotes: [q("'", 'double', true), q('"', 'double', true)],
  dollarQuotes: true,
};
const LUA: Syntax = { line: ['--'], luaLong: true, quotes: [SQ, DQ] };
const HASKELL: Syntax = {
  line: ['--'],
  block: [['{-', '-}']],
  nested: true,
  haskellDashes: true,
  quotes: [DQ, SQ],
  charLiterals: true,
  primes: true,
};
const ELIXIR: Syntax = {
  line: ['#'],
  quotes: [
    q('"""', 'backslash', true, { triple: true }),
    q("'''", 'backslash', true, { triple: true }),
    q('"', 'backslash', true),
    q("'", 'backslash', true),
  ],
};
const R: Syntax = { line: ['#'], quotes: [q('"', 'backslash', true), q("'", 'backslash', true)] };
const JULIA: Syntax = {
  line: ['#'],
  block: [['#=', '=#']],
  nested: true,
  quotes: [q('"""', 'backslash', true, { triple: true }), q('"', 'backslash', true)],
};
const CLOJURE: Syntax = { line: [';'], quotes: [q('"', 'backslash', true)] };
const ERLANG: Syntax = { line: ['%'], quotes: [q('"', 'backslash', true)] };
const TEX: Syntax = { line: ['%'] };
const GRAPHQL: Syntax = { line: ['#'], quotes: [q('"""', 'backslash', true, { triple: true }), DQ] };
const HCL: Syntax = { line: ['#', '//'], block: BLOCK, quotes: [DQ], heredoc: 'shell' };
const POWERSHELL: Syntax = {
  line: ['#'],
  lineAfterSpace: true,
  block: [['<#', '#>']],
  quotes: [q("'", 'double', true), q('"', 'backtick', true)],
};
const OCAML: Syntax = { block: [['(*', '*)']], nested: true, quotes: [q('"', 'backslash', true)] };
const FSHARP: Syntax = {
  line: ['//'],
  block: [['(*', '*)']],
  nested: true,
  quotes: [q('"""', 'none', true, { triple: true }), q('"', 'backslash', true)],
};
const ZIG: Syntax = { line: ['//'], quotes: [DQ, SQ], zigLines: true };
const NIM: Syntax = {
  line: ['#'],
  block: [['#[', ']#']],
  nested: true,
  quotes: [q('"""', 'none', true, { triple: true }), DQ, SQ],
};

const L = (id: string, fence: string, syntax?: Syntax, skeleton?: Language['skeleton']): Language => ({
  id,
  fence,
  ...(syntax ? { syntax } : {}),
  ...(skeleton ? { skeleton } : {}),
});

const BY_EXTENSION: Record<string, Language> = {};
const register = (exts: string, lang: Language): void => {
  for (const ext of exts.split(' ')) BY_EXTENSION[ext] = { ...lang, fence: lang.fence || ext };
};

register('js mjs cjs', L('javascript', 'js', JS, 'braces'));
register('jsx', L('javascript', 'jsx', JS, 'braces'));
register('ts mts cts', L('typescript', 'ts', JS, 'braces'));
register('tsx', L('typescript', 'tsx', JS, 'braces'));
register('c h', L('c', 'c', C, 'braces'));
register('cpp cc cxx c++ hpp hh hxx h++ ino cu', L('cpp', 'cpp', CPP, 'braces'));
register('m mm', L('objective-c', 'objc', C, 'braces'));
register('cs', L('csharp', 'csharp', CSHARP, 'braces'));
register('java', L('java', 'java', JAVA, 'braces'));
register('kt kts', L('kotlin', 'kotlin', KOTLIN, 'braces'));
register('scala sc', L('scala', 'scala', SCALA, 'braces'));
register('swift', L('swift', 'swift', SWIFT, 'braces'));
register('go', L('go', 'go', GO, 'braces'));
register('rs', L('rust', 'rust', RUST, 'braces'));
register('dart', L('dart', 'dart', DART, 'braces'));
register('groovy gradle', L('groovy', 'groovy', GROOVY, 'braces'));
register('php', L('php', 'php', PHP, 'braces'));
register('sol', L('solidity', 'solidity', C, 'braces'));
register('proto', L('protobuf', 'proto', C));
register('css', L('css', 'css', CSS));
register('scss sass less', L('scss', 'scss', SCSS));
register('json jsonc json5 code-workspace', L('json', 'json', JSONC));
register('py pyw', L('python', 'python', PYTHON, 'python'));
register('pyi', L('python', 'python', PYTHON, 'python'));
register('bzl star', L('starlark', 'python', STARLARK));
register('sh bash zsh ksh fish', L('shell', 'sh', SHELL));
register('rb rake gemspec ru', L('ruby', 'ruby', RUBY));
register('pl pm', L('perl', 'perl', PERL));
register('yml yaml', L('yaml', 'yaml', YAML));
register('toml', L('toml', 'toml', TOML));
register('ini cfg conf properties editorconfig', L('ini', 'ini', INI));
register('sql', L('sql', 'sql', SQL));
register('lua', L('lua', 'lua', LUA));
register('hs', L('haskell', 'haskell', HASKELL));
register('ex exs', L('elixir', 'elixir', ELIXIR));
register('r', L('r', 'r', R));
register('jl', L('julia', 'julia', JULIA));
register('clj cljs cljc edn', L('clojure', 'clojure', CLOJURE));
register('erl hrl', L('erlang', 'erlang', ERLANG));
register('tex sty', L('latex', 'latex', TEX));
register('graphql gql', L('graphql', 'graphql', GRAPHQL));
register('tf tfvars hcl', L('hcl', 'hcl', HCL));
register('ps1 psm1 psd1', L('powershell', 'powershell', POWERSHELL));
register('ml mli', L('ocaml', 'ocaml', OCAML));
register('fs fsi fsx', L('fsharp', 'fsharp', FSHARP));
register('zig', L('zig', 'zig', ZIG));
register('nim', L('nim', 'nim', NIM));
register('cmake', L('cmake', 'cmake', CMAKE));
register('mk', L('makefile', 'makefile', MAKEFILE));
register('dockerfile containerfile', L('dockerfile', 'dockerfile', DOCKERFILE));
register('html htm xhtml', { id: 'html', fence: 'html', markup: 'html' });
register('xml xsd xsl xslt plist csproj fsproj vbproj props targets', { id: 'xml', fence: 'xml', markup: 'html' });
register('vue', { id: 'vue', fence: 'vue', markup: 'html' });
register('svelte', { id: 'svelte', fence: 'svelte', markup: 'html' });
register('astro', { id: 'astro', fence: 'astro', markup: 'html' });
register('md markdown mdx', { id: 'markdown', fence: 'md', markup: 'markdown' });

const BY_NAME: Record<string, Language> = {
  dockerfile: L('dockerfile', 'dockerfile', DOCKERFILE),
  containerfile: L('dockerfile', 'dockerfile', DOCKERFILE),
  makefile: L('makefile', 'makefile', MAKEFILE),
  gnumakefile: L('makefile', 'makefile', MAKEFILE),
  rakefile: L('ruby', 'ruby', RUBY),
  gemfile: L('ruby', 'ruby', RUBY),
  vagrantfile: L('ruby', 'ruby', RUBY),
  podfile: L('ruby', 'ruby', RUBY),
  fastfile: L('ruby', 'ruby', RUBY),
  brewfile: L('ruby', 'ruby', RUBY),
  jenkinsfile: L('groovy', 'groovy', GROOVY, 'braces'),
  'cmakelists.txt': L('cmake', 'cmake', CMAKE),
  'build.bazel': L('starlark', 'python', STARLARK),
  'workspace.bazel': L('starlark', 'python', STARLARK),
  '.bashrc': L('shell', 'sh', SHELL),
  '.bash_profile': L('shell', 'sh', SHELL),
  '.zshrc': L('shell', 'sh', SHELL),
  '.profile': L('shell', 'sh', SHELL),
  '.gitignore': L('ignore', 'gitignore', HASH_LINES),
  '.dockerignore': L('ignore', 'gitignore', HASH_LINES),
  '.npmignore': L('ignore', 'gitignore', HASH_LINES),
  '.contextignore': L('ignore', 'gitignore', HASH_LINES),
  '.prettierignore': L('ignore', 'gitignore', HASH_LINES),
  '.eslintignore': L('ignore', 'gitignore', HASH_LINES),
  '.gitattributes': L('ignore', 'gitattributes', HASH_LINES),
  '.editorconfig': L('ini', 'ini', INI),
};

const TEXT: Language = { id: 'text', fence: '' };

const SHEBANGS: Array<[RegExp, Language]> = [
  [/\b(?:ba|z|k|da)?sh\b/, L('shell', 'sh', SHELL)],
  [/\bpython[0-9.]*\b/, L('python', 'python', PYTHON, 'python')],
  [/\b(?:node|deno|bun|tsx|ts-node)\b/, L('javascript', 'js', JS, 'braces')],
  [/\bruby\b/, L('ruby', 'ruby', RUBY)],
  [/\bperl\b/, L('perl', 'perl', PERL)],
];

/**
 * Pick the language of a file from its name, then its extension, then (for files without an
 * extension) its `#!` line.
 */
export function detectLanguage(path: string, content?: string): Language {
  const original = path.slice(path.lastIndexOf('/') + 1);
  if (original === 'BUILD' || original === 'WORKSPACE') return L('starlark', 'python', STARLARK);
  const name = original.toLowerCase();
  const byName = BY_NAME[name];
  if (byName) return byName;
  if (/^requirements.*\.(?:txt|in)$/.test(name)) return L('requirements', 'text', REQUIREMENTS);
  if (name.startsWith('dockerfile.') || name.endsWith('.dockerfile')) return BY_NAME.dockerfile!;
  const byExt = BY_EXTENSION[extensionOf(path)];
  if (byExt) return byExt;
  if (content?.startsWith('#!')) {
    const line = content.slice(0, content.indexOf('\n') >>> 0);
    for (const [re, lang] of SHEBANGS) if (re.test(line)) return lang;
  }
  return TEXT;
}
