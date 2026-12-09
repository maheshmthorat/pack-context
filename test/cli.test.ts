import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { VERSION } from 'pack-context';
import { git, project, run, write } from './helpers.ts';

const sample = (): string =>
  project({
    'README.md': '# Demo\n<!-- note -->\nHello.\n',
    'src/index.ts': '// entry\nexport function add(a: number, b: number): number {\n  return a + b; // sum\n}\n',
    'src/util.py': '"""Helpers."""\ndef twice(x):\n    """Double it."""\n    return x * 2  # math\n',
    'logo.png': 'png',
    'package-lock.json': '{}',
  });

describe('cli: output targets', () => {
  it('--stdout prints the snapshot; the summary goes to stderr', () => {
    const dir = sample();
    const r = run([dir, '--stdout']);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^<repository_context files="3" estimated_tokens="\d+">\n<directory_tree>\nREADME\.md\nsrc\/\n {2}index\.ts\n {2}util\.py\n<\/directory_tree>/);
    assert.ok(r.stdout.includes('<file path="src/index.ts"'));
    assert.ok(!r.stdout.includes('// entry'));
    assert.ok(!r.stdout.includes('package-lock'));
    assert.match(r.stderr, /Files {3}3 packed · skipped 1 binary/);
    assert.match(r.stderr, /Tokens {2}[\d,]+ → [\d,]+ \(−\d+\.\d%\)/);
    assert.match(r.stderr, /Largest 3 files/);
  });

  it('--out writes a file and does not copy', () => {
    const dir = sample();
    const r = run([dir, '--out', join(dir, 'out', 'context.xml')]);
    assert.equal(r.code, 0, r.stderr);
    assert.match(readFileSync(join(dir, 'out', 'context.xml'), 'utf8'), /^<repository_context/);
    assert.match(r.stderr, /✔ Wrote .*context\.xml/);
    assert.ok(!r.stderr.includes('clipboard'));
  });

  it('copies with the clipboard command, and never packs its own output file', () => {
    const dir = sample();
    const clip = join(dir, 'clip.txt');
    const r = run([dir], { env: { PACK_CONTEXT_CLIPBOARD: `cat > "${clip}"` } });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /✔ Copied [\d,]+ tokens to the clipboard/);
    assert.match(readFileSync(clip, 'utf8'), /^<repository_context files="3"/);
  });

  it('falls back to .context-pack.txt when there is no clipboard', () => {
    const dir = sample();
    const r = run(['.'], { cwd: dir });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stderr, /No clipboard available\. Saved to \.context-pack\.txt instead/);
    assert.match(readFileSync(join(dir, '.context-pack.txt'), 'utf8'), /^<repository_context files="3"/);
    const again = run(['.', '--stdout'], { cwd: dir });
    assert.ok(!again.stdout.includes('.context-pack.txt'));
  });

  it('--dry-run shows the tree with tokens and writes nothing', () => {
    const dir = sample();
    const r = run(['.', '--dry-run'], { cwd: dir });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /README\.md\s+\d+\nsrc\/\s+\d+\n {2}index\.ts\s+\d+/);
    assert.match(r.stdout, /Dry run: nothing copied or written\./);
    assert.ok(!existsSync(join(dir, '.context-pack.txt')));
  });

  it('--json reports stats and the manifest without copying', () => {
    const dir = sample();
    const r = run(['.', '--json'], { cwd: dir });
    assert.equal(r.code, 0, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.equal(report.version, VERSION);
    assert.equal(report.mode, 'compact');
    assert.equal(report.totals.files, 3);
    assert.ok(report.totals.savedPercent > 0);
    assert.deepEqual(report.files.map((f: { path: string }) => f.path), ['README.md', 'src/index.ts', 'src/util.py']);
    assert.deepEqual(report.skipped, [{ path: 'logo.png', reason: 'binary' }]);
    assert.deepEqual(report.output, { clipboard: null, file: null });
    assert.equal(report.files[0].content, undefined);
    assert.ok(!existsSync(join(dir, '.context-pack.txt')));
  });
});

describe('cli: packing options', () => {
  it('--mode, --format, --prompt, --no-tree, --top', () => {
    const dir = sample();
    const r = run([dir, '--stdout', '--mode', 'minimal', '--format', 'markdown', '--prompt', 'Explain add().', '--no-tree', '--top', '1']);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(r.stdout.startsWith('# Repository context\n'));
    assert.ok(!r.stdout.includes('## Directory tree'));
    assert.ok(r.stdout.includes('export function add(a: number, b: number): number { /* ... */ }'));
    assert.ok(r.stdout.includes('def twice(x): ...'));
    assert.ok(r.stdout.endsWith('## Task\n\nExplain add().\n'));
    assert.match(r.stderr, /Largest file\n/);
  });

  it('--mode full keeps comments', () => {
    const r = run([sample(), '--stdout', '--mode', 'full', '-i', 'src/index.ts']);
    assert.ok(r.stdout.includes('// entry'));
  });

  it('-i, -e and --ext filter files', () => {
    const dir = sample();
    assert.match(run([dir, '--stdout', '-i', 'src/**']).stdout, /files="2"/);
    assert.match(run([dir, '--stdout', '-e', 'src']).stdout, /files="1"/);
    assert.match(run([dir, '--stdout', '--ext', 'py']).stdout, /files="1"[\s\S]*src\/util\.py/);
  });

  it('--max-file-size accepts kb and mb', () => {
    const dir = project({ 'small.txt': 'x', 'big.txt': 'y'.repeat(3000) });
    const r = run([dir, '--stdout', '--max-file-size', '2']);
    assert.match(r.stdout, /files="1"/);
    assert.match(r.stderr, /skipped 1 over 2 KB/);
    assert.match(r.stderr, /Too big big\.txt \(3 KB\)/);
    assert.match(run([dir, '--stdout', '--max-file-size', '1mb']).stdout, /files="2"/);
  });

  it('--diff with and without a branch', () => {
    const dir = project({ 'a.ts': 'a', 'b.ts': 'b' });
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'init');
    git(dir, 'checkout', '-q', '-b', 'feature');
    write(dir, { 'b.ts': 'b2' });
    git(dir, 'commit', '-q', '-am', 'b');
    write(dir, { 'a.ts': 'a2' });
    const uncommitted = run(['--diff', '--stdout'], { cwd: dir });
    assert.match(uncommitted.stdout, /files="1"[\s\S]*path="a\.ts"/);
    const branch = run(['--diff', 'main', '--stdout'], { cwd: dir });
    assert.match(branch.stdout, /files="2"/);
    const dirAfterDiff = run(['--diff', '.', '--stdout'], { cwd: dir });
    assert.match(dirAfterDiff.stdout, /files="1"/);
  });

  it('warns when the snapshot is larger than common context windows', () => {
    const words = Array.from({ length: 9000 }, (_, i) => `word${i}`).join(' ');
    const dir = project({ 'a.txt': words, 'b.txt': words, 'c.txt': words });
    const r = run([dir, '--stdout']);
    assert.match(r.stderr, /⚠ [\d,]+ tokens is more than a 32k-token context window/);
  });
});

describe('cli: errors and help', () => {
  it('--help and --version', () => {
    assert.match(run(['--help']).stdout, /Usage\n {2}npx pack-context \[dir\] \[options\]/);
    assert.equal(run(['-v']).stdout, `${VERSION}\n`);
  });

  it('exits 2 for bad options and missing directories', () => {
    const bad = run(['--mode', 'tiny']);
    assert.equal(bad.code, 2);
    assert.match(bad.stderr, /--mode must be one of full, compact, minimal, got "tiny"/);
    assert.equal(run(['--frobnicate']).code, 2);
    assert.equal(run(['--top', 'x']).code, 2);
    assert.equal(run(['--json', '--stdout']).code, 2);
    assert.equal(run(['--dry-run', '--out', 'x.txt']).code, 2);
    const missing = run(['/no/such/dir', '--stdout']);
    assert.equal(missing.code, 2);
    assert.match(missing.stderr, /does not exist/);
  });

  it('exits 1 when nothing is left to pack', () => {
    const dir = project({ 'a.ts': 'x' });
    const r = run([dir, '--stdout', '--ext', 'py']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /No files to pack/);
  });
});
