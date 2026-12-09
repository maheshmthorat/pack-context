# pack-context

[![npm](https://img.shields.io/npm/v/pack-context)](https://www.npmjs.com/package/pack-context)

Pack a repository into a token-optimized snapshot for AI chats, in one command.

```sh
npx pack-context
```

`pack-context` scans your project, respects `.gitignore`, strips comments and boilerplate without
touching strings, counts tokens, and copies an LLM-friendly snapshot (directory tree plus every
file) to your clipboard, ready to paste into any AI chat.

```text
$ npx pack-context
pack-context 0.1.0 · . · compact · xml

  Files   37 packed
  Tokens  49,729 → 45,455 (−8.6%)

  Largest 5 files
    4,811  src/lexer.ts
    3,923  src/languages.ts
    3,256  src/cli.ts
    2,903  src/stripper.ts
    2,511  test/scanner.test.ts

✔ Copied 45,455 tokens to the clipboard (wl-copy)
⚠ 45,455 tokens is more than a 32k-token context window (fine for most current models).
```

- **Skips the noise:** dependencies, build output, lockfiles, minified files, source maps, binaries, images, fonts, archives, databases, and secrets such as `.env` and private keys.
- **Respects your ignore files:** `.gitignore` (nested ones too), `.git/info/exclude`, `.dockerignore`, and an optional `.contextignore`.
- **Strips safely:** a per-language state machine removes comments, docstrings, license headers and blank-line runs, but never touches `"https://…"`, `'/* not a comment */'`, regex literals, template literals, heredocs or YAML block text.
- **Outlines big codebases:** `--mode minimal` keeps imports, types, signatures and route definitions, and collapses function bodies. Often 60–70% fewer tokens.
- **Counts tokens:** a fast estimate calibrated against OpenAI's `cl100k_base` tokenizer, a per-file breakdown, and warnings above common context window sizes.
- **Zero dependencies.** One Node.js file for the CLI; ESM and CommonJS for the API.

## Install

Nothing to install: `npx pack-context` downloads and runs it. To keep it in a project:

```sh
npm install --save-dev pack-context
```

Requires Node.js 22 or newer.

## Usage

```sh
npx pack-context                          # current directory → clipboard
npx pack-context ./packages/api           # another directory
npx pack-context -i "src/**/*.ts"         # only matching files
npx pack-context --mode minimal           # signatures only, for big codebases
npx pack-context --diff main              # only what changed since main
npx pack-context -p "Find the bug in the login flow"
npx pack-context --stdout | pbcopy        # pipe it anywhere
npx pack-context --dry-run                # what would be packed, and the token cost
```

### Selecting files

| Option | |
| --- | --- |
| `[dir]` | Directory to pack. Default: the current directory. |
| `-i, --include <glob>` | Only files matching the glob. Repeatable, or comma-separated. `src/**/*.ts`, `*.{ts,tsx}`, or a folder name such as `src`. |
| `-e, --exclude <glob>` | Also skip files or folders matching the glob. Repeatable. |
| `--ext <list>` | Only these extensions: `--ext ts,tsx,py`. |
| `--diff [branch]` | Only files changed in Git: staged, unstaged and untracked changes. With a branch, also every file changed since you branched from it (`git diff branch...HEAD`). |
| `--max-file-size <kb>` | Skip larger files. Default `250`. Accepts `1mb`. Skipped files are listed in the summary. |
| `--no-gitignore` | Don't read `.gitignore` files or `.git/info/exclude`. |
| `--no-dockerignore` | Don't read `.dockerignore`. |

Globs follow `.gitignore` rules: a pattern without a `/` matches at any depth (`*.test.ts`), a
pattern with one is relative to the root (`src/*.ts`), `**` spans folders, and a folder pattern
covers everything inside it.

`--diff main` treats `main` as a branch when no file or folder of that name exists; write
`--diff=main` to be explicit, or put the directory first: `npx pack-context ./app --diff`.

### Packing

| Option | |
| --- | --- |
| `-m, --mode <mode>` | `full`, `compact` (default) or `minimal`. See [Modes](#modes). |
| `-f, --format <format>` | `xml` (default), `markdown` or `plain`. See [Output formats](#output-formats). |
| `-p, --prompt <text>` | Add a task after the snapshot, ready to paste as one message. |
| `--no-tree` | Leave out the directory tree. |

### Output

By default the snapshot goes to the clipboard and a summary goes to the terminal (stderr).

| Option | |
| --- | --- |
| `-o, --out <file>` | Write the snapshot to a file instead of the clipboard. |
| `--stdout` | Print the snapshot to stdout, for piping. The summary still goes to stderr. |
| `-c, --copy` | Also copy to the clipboard when using `--out` or `--stdout`. |
| `--dry-run` | Show the tree with tokens per file and folder, and the savings; copy nothing. |
| `--json` | Print stats and the file list as JSON (no file contents) instead of the summary. Copies nothing unless `--copy` or `--out` is given. |
| `--top <n>` | Show the `n` largest files by tokens. Default `5`; `0` hides the list. |
| `--no-color`, `--color` | Force colors off or on. `NO_COLOR` and `FORCE_COLOR` are honored. |
| `-h, --help`, `-v, --version` | |

**Exit codes:** `0` packed · `1` no files left to pack · `2` bad option, missing directory, or a Git error.

## What is skipped

Before your own ignore files are applied, `pack-context` leaves out:

| | |
| --- | --- |
| Version control | `.git/`, `.hg/`, `.svn/` |
| Dependencies | `node_modules/`, `bower_components/`, `vendor/`, `.venv/`, `venv/`, `__pycache__/`, `*.egg-info/`, `.gradle/` and tool caches |
| Build output | `dist/`, `build/`, `.next/`, `.nuxt/`, `.svelte-kit/`, `.output/`, `.turbo/`, `.vercel/`, `.cache/`, `coverage/`, `*.tsbuildinfo` |
| Lockfiles | `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lock`, `Cargo.lock`, `go.sum`, `composer.lock`, `Gemfile.lock`, `poetry.lock`, `uv.lock` and more |
| Generated assets | `*.min.js`, `*.min.css`, `*.map` |
| Secrets | `.env` and `.env.*` (but not `.env.example`), `*.pem`, `*.key`, `*.p12`, SSH keys, `.npmrc`, `.netrc` |
| Binary and media | images (SVG too), audio, video, fonts, PDFs and Office files, archives, executables, SQLite databases, ML model weights, plus any file whose content looks binary |
| Editor and OS files | `.idea/`, `.DS_Store`, `Thumbs.db`, `*.swp`, `*.log` |

Symbolic links are not followed. Files over the size limit, binary files and unreadable files
are reported in the summary (and in `--json`), so nothing disappears silently.

### `.contextignore`

A `.contextignore` file uses `.gitignore` syntax and applies only to `pack-context`. Use it to
leave out what you never want in a prompt, or to bring back something skipped by default:

```gitignore
# Large fixtures and generated clients
test/fixtures/
src/generated/

# Include the build output after all
!dist/
```

Precedence, lowest first: built-in defaults, `.git/info/exclude`, `.dockerignore`, then each
folder's `.gitignore` and `.contextignore` from the root down; `--exclude` always wins. As in Git,
a file inside an excluded folder cannot be re-included without re-including the folder.

## Modes

### `compact` (default)

Removes what costs tokens but tells a model nothing:

- comments, `/* … */` blocks and HTML/Markdown `<!-- … -->` comments
- Python docstrings, when it is safe (a docstring that is the only statement in a body becomes `...`)
- license files, reduced to their first line (`MIT License`)
- trailing whitespace and runs of blank lines

Comments that change meaning are kept: `#!` lines, `/// <reference …>`, `// @ts-expect-error`
and other `@ts-` directives, `//go:build`, Python `# type:` comments, and Dockerfile `# syntax=`
directives.

Stripping uses a per-language lexer, not regexes over the whole file, so strings, regex literals,
template literals, raw strings, heredocs and YAML block scalars are never altered:

```js
// before
const api = "https://example.com/v1"; // base URL
const re = /\/\/(.*)$/; /* matches comments */
const msg = `see ${url} // not a comment`;

// after
const api = "https://example.com/v1";
const re = /\/\/(.*)$/;
const msg = `see ${url} // not a comment`;
```

Supported: JavaScript, TypeScript and JSX, Python, Go, Rust, Java, Kotlin, Scala, Swift, C, C++,
C#, Objective-C, Dart, PHP, Ruby, Perl, shell, PowerShell, SQL, Lua, Haskell, Elixir, R, Julia,
Clojure, Erlang, OCaml, F#, Zig, Nim, Groovy, Solidity, Protobuf, GraphQL, Terraform/HCL, CSS,
SCSS, Less, HTML, XML, Vue, Svelte, Astro, Markdown, JSON with comments, YAML, TOML, INI,
Dockerfile, Makefile and CMake. Scripts without an extension are recognized by their `#!` line.
Other text files only get whitespace cleanup.

### `minimal`

Everything `compact` does, plus outlines: function and method bodies collapse to
`{ /* ... */ }` (or `...` in Python), while imports, types, interfaces, classes, fields,
decorators and top-level statements, such as route registrations, stay. On this repository it
cuts 70% of the tokens.

```ts
import express from 'express';
export interface Repo { find(id: string): Promise<User | undefined>; }
app.get('/users/:id', async (req, res) => { /* ... */ });
export class Service extends Base implements Repo {
  private cache = new Map<string, User>();
  async find(id: string): Promise<User | undefined> { /* ... */ }
}
```

```python
@app.get("/users/{id}")
async def get_user(id: int) -> dict: ...

class Service:
    name: str = "svc"
    def run(self, x: int) -> int: ...
```

Outlines are built for JavaScript, TypeScript, Python, Go, Rust, Java, Kotlin, Scala, Swift,
C, C++, C#, Dart, PHP, Groovy and Solidity. Other files are packed as in `compact`.

### `full`

Files exactly as they are on disk; only ignored, binary and oversized files are left out.

## Output formats

**`xml`** (default). Models follow XML-tagged documents most reliably. File contents are not
XML-escaped: tags only mark boundaries, and code reads better raw.

```xml
<repository_context files="18" estimated_tokens="6420">
<directory_tree>
README.md
src/
  index.ts
  parser.ts
</directory_tree>
<file path="src/index.ts" tokens="410">
...packed content...
</file>
</repository_context>
```

**`markdown`**: a heading per file and fenced code blocks tagged with the language. Fences grow
longer than any backtick run inside a file, so Markdown files cannot break out of them.

**`plain`**: `==== path (tokens) ====` separators.

With `--prompt`, the task comes after the snapshot (`<task>…</task>` in XML), since long-context
prompts work best with the question at the end.

Within each folder, files come before subfolders, so `README.md` and manifests open the snapshot.

## Clipboard

| Platform | Tool |
| --- | --- |
| macOS | `pbcopy` (always UTF-8) |
| Linux, Wayland | `wl-copy` (package `wl-clipboard`) |
| Linux, X11 | `xclip`, then `xsel` |
| Windows | PowerShell `Set-Clipboard`, then `clip.exe` |
| WSL | the Linux tools when a display is available, else `clip.exe` |
| Android (Termux) | `termux-clipboard-set` |

When none works (for example over SSH, or without a clipboard tool installed), the snapshot is
written to `.context-pack.txt` in the current directory instead, and the summary says why. That
file is never packed itself.

To use something else, set `PACK_CONTEXT_CLIPBOARD` to a shell command that reads the text on
stdin, for example `PACK_CONTEXT_CLIPBOARD="tmux load-buffer -"`.

## Token estimates

Counts come from a built-in estimator, so there is no multi-megabyte vocabulary to download. It
splits text exactly as OpenAI's `cl100k_base` encoder does, then scores each piece with costs
measured on real code, docs and config. On a calibration set of 150 files (TypeScript,
JavaScript, Python, C headers, Markdown, shell, JSON, YAML, CSS, XML) the total was within 1% of
`cl100k_base`, half of the files were within 3%, and 9 in 10 within 8%. Whole snapshots of a real
project were within 3%.

Other models use other tokenizers, so treat the numbers as a close guide rather than an exact
bill. The warnings at 32k, 128k, 200k and 1M tokens are meant as rough guides too.

## API

```ts
import { packContext, copyToClipboard } from 'pack-context';

const result = await packContext({
  root: './my-app',
  include: ['src/**/*.ts'],
  mode: 'compact',          // 'full' | 'compact' | 'minimal'
  format: 'xml',            // 'xml' | 'markdown' | 'plain'
  prompt: 'Review this code',
});

result.output;                // the snapshot text
result.totals;                // { files, tokens, originalTokens, bytes }
result.files;                 // [{ path, language, bytes, originalTokens, tokens, content }]
result.skipped;               // [{ path, reason: 'binary' | 'too-large' | 'unreadable', bytes? }]

await copyToClipboard(result.output); // { ok: true, name: 'pbcopy' } or { ok: false, tried, reasons }
```

`packContext` options: `root`, `include`, `exclude`, `ext`, `diff` (`true` or a branch name),
`maxFileSize` (bytes), `mode`, `format`, `prompt`, `tree`, `gitignore`, `dockerignore`,
`skipPaths`. It only reads files; nothing is copied or written unless you call
`copyToClipboard` yourself.

The building blocks are exported too:

```ts
import { estimateTokens, stripComments, packContent, renderTree, isBinary } from 'pack-context';

estimateTokens('const answer = 42;');             // → 6
stripComments('let a = 1; // note', 'file.ts');    // → 'let a = 1;'
packContent(source, 'server.py', 'minimal');       // outline of a Python file
```

Both `import` and `require()` work, with TypeScript types included.

## Development

```sh
npm install
npm test          # build, type-check, then run the node:test suite
```

## License

MIT
