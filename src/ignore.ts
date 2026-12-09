import { expandBraces, globToRegExpSource } from './glob.js';

/** One compiled ignore pattern. */
export interface IgnoreRule {
  /** `!pattern`: re-include. */
  negate: boolean;
  /** `pattern/`: matches directories only. */
  dirOnly: boolean;
  /** Tested against the path relative to {@link base}. */
  regex: RegExp;
  /** Directory the rule belongs to, relative to the root (`''` for the root). */
  base: string;
  /** The pattern as written, for debugging. */
  pattern: string;
}

export interface ParseIgnoreOptions {
  /** Directory the file lives in, relative to the root. Default `''`. */
  base?: string;
  /**
   * Anchor every pattern to `base`, as `.dockerignore` does. Without it (gitignore),
   * a pattern with no `/` matches at any depth.
   */
  anchored?: boolean;
  /** Expand `{a,b}` braces (CLI globs; gitignore itself has no braces). */
  braces?: boolean;
}

/** Remove trailing spaces unless escaped with a backslash. */
function trimTrailingSpaces(line: string): string {
  let end = line.length;
  while (end > 0 && line[end - 1] === ' ' && line[end - 2] !== '\\') end--;
  return line.slice(0, end);
}

/** Parse ignore-file text (gitignore syntax) into rules. */
export function parseIgnore(text: string, options: ParseIgnoreOptions = {}): IgnoreRule[] {
  const base = options.base ?? '';
  const rules: IgnoreRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = trimTrailingSpaces(raw.replace(/\r$/, ''));
    if (!line || line.startsWith('#')) continue;
    let negate = false;
    if (line.startsWith('!')) {
      negate = true;
      line = line.slice(1);
    } else if (line.startsWith('\\!') || line.startsWith('\\#')) {
      line = line.slice(1);
    }
    if (options.anchored) line = line.replace(/^(?:\.\/)+/, '');
    let dirOnly = false;
    while (line.endsWith('/')) {
      dirOnly = true;
      line = line.slice(0, -1);
    }
    if (!line) continue;
    const anchored = options.anchored === true || line.includes('/');
    line = line.replace(/^\/+/, '');
    if (!line) continue;
    const variants = options.braces ? expandBraces(line) : [line];
    for (const variant of variants) {
      const source = globToRegExpSource(variant);
      rules.push({
        negate,
        dirOnly,
        regex: new RegExp(anchored ? `^${source}$` : `(?:^|/)${source}$`),
        base,
        pattern: (negate ? '!' : '') + variant + (dirOnly ? '/' : ''),
      });
    }
  }
  return rules;
}

/**
 * Ordered rule list with gitignore precedence: the last matching rule wins, and a rule only
 * applies inside its own directory. Add rules from shallow to deep.
 */
export class IgnoreMatcher {
  readonly rules: IgnoreRule[] = [];

  add(rules: readonly IgnoreRule[]): this {
    this.rules.push(...rules);
    return this;
  }

  /** Decide one path on its own, without looking at its parent directories. */
  ignores(path: string, isDir: boolean): boolean {
    let ignored = false;
    for (const rule of this.rules) {
      if (rule.dirOnly && !isDir) continue;
      let rel: string;
      if (rule.base === '') rel = path;
      else if (path.startsWith(`${rule.base}/`)) rel = path.slice(rule.base.length + 1);
      else continue;
      if (rule.negate === ignored && rule.regex.test(rel)) ignored = !rule.negate;
    }
    return ignored;
  }

  /** Decide a file path, treating it as ignored when any parent directory is. */
  ignoresWithParents(path: string): boolean {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      if (this.ignores(parts.slice(0, i).join('/'), true)) return true;
    }
    return this.ignores(path, false);
  }

  /** True when the path, or one of its parent directories, matches any rule (no negation). */
  matchesWithParents(path: string, isDir: boolean): boolean {
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const sub = parts.slice(0, i).join('/');
      const subIsDir = i < parts.length || isDir;
      for (const rule of this.rules) {
        if (rule.dirOnly && !subIsDir) continue;
        if (rule.base !== '' && !sub.startsWith(`${rule.base}/`)) continue;
        const rel = rule.base === '' ? sub : sub.slice(rule.base.length + 1);
        if (rule.regex.test(rel)) return true;
      }
    }
    return false;
  }
}

/**
 * Built-in exclusions, lowest precedence: a `.contextignore` line such as `!dist/` brings
 * a directory back.
 */
export const DEFAULT_IGNORE = `
# Version control
.git/
.hg/
.svn/

# Dependencies and virtual environments
node_modules/
bower_components/
jspm_packages/
vendor/
.venv/
venv/
__pycache__/
*.egg-info/
.pytest_cache/
.mypy_cache/
.ruff_cache/
.tox/
.nox/
.gradle/

# Build output and caches
dist/
build/
.next/
.nuxt/
.svelte-kit/
.output/
.turbo/
.vercel/
.netlify/
.parcel-cache/
.angular/
.expo/
.docusaurus/
.cache/
storybook-static/
coverage/
.nyc_output/
*.tsbuildinfo

# Editors and OS files
.idea/
.DS_Store
Thumbs.db
desktop.ini
*.swp
*.log

# Lockfiles
package-lock.json
npm-shrinkwrap.json
yarn.lock
pnpm-lock.yaml
bun.lock
bun.lockb
deno.lock
Cargo.lock
go.sum
composer.lock
Gemfile.lock
poetry.lock
Pipfile.lock
uv.lock
pdm.lock
mix.lock
pubspec.lock
Podfile.lock
packages.lock.json
flake.lock

# Minified and generated assets
*.min.js
*.min.mjs
*.min.css
*.map

# Secrets: never paste these into a chat
.env
.env.*
!.env.example
!.env.sample
!.env.template
!.env.defaults
*.pem
*.key
*.p12
*.pfx
*.jks
*.keystore
*.kdbx
id_rsa
id_rsa.*
id_dsa
id_ecdsa
id_ed25519
id_ed25519.*
.npmrc
.pypirc
.netrc

# This tool's own fallback output
.context-pack.txt
`;
