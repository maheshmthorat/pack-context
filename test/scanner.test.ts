import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { PackError, comparePaths, hasBinaryExtension, isBinary, packContext, parsePorcelain, scan } from 'pack-context';
import { git, project, write } from './helpers.ts';

const paths = async (dir: string, options: Parameters<typeof scan>[1] = {}): Promise<string[]> =>
  (await scan(dir, options)).files.map((f) => f.path);

describe('binary detection', () => {
  it('flags NUL bytes and control-character noise, not text', () => {
    assert.ok(isBinary(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01])));
    assert.ok(isBinary(new Uint8Array(Array.from({ length: 100 }, (_, i) => (i % 3 === 0 ? 1 : 65)))));
    assert.ok(!isBinary(Buffer.from('plain text\nwith lines\tand tabs, ünïcödé ✓')));
    assert.ok(!isBinary(Buffer.from('\u001b[31mred log line\u001b[0m\n')));
    assert.ok(!isBinary(new Uint8Array()));
  });

  it('knows media, font, archive and database extensions', () => {
    for (const p of ['a.png', 'b.JPG', 'f.woff2', 'doc.pdf', 'x.tar.gz', 'app.exe', 'data.sqlite', 'logo.svg']) assert.ok(hasBinaryExtension(p), p);
    for (const p of ['a.ts', 'Makefile', '.env.example', 'README.md']) assert.ok(!hasBinaryExtension(p), p);
  });
});

describe('scan: default exclusions', () => {
  it('skips dependencies, build output, lockfiles, minified files, secrets and VCS folders', async () => {
    const dir = project({
      'src/index.ts': 'export {};',
      'node_modules/x/index.js': 'x',
      'dist/out.js': 'x',
      'build/out.js': 'x',
      '.next/x.js': 'x',
      'coverage/lcov.info': 'x',
      'pkg/__pycache__/a.pyc': 'x',
      '.venv/lib/a.py': 'x',
      'package-lock.json': '{}',
      'yarn.lock': 'x',
      'pnpm-lock.yaml': 'x',
      'Cargo.lock': 'x',
      'go.sum': 'x',
      'web/app.min.js': 'x',
      'web/app.css.map': 'x',
      '.env': 'SECRET=1',
      '.env.local': 'SECRET=1',
      '.env.example': 'SECRET=',
      'certs/server.pem': 'x',
      '.git/HEAD': 'ref',
      'README.md': '# hi',
    });
    assert.deepEqual(await paths(dir), ['.env.example', 'README.md', 'src/index.ts']);
  });

  it('reports binary and oversized files as skipped', async () => {
    const dir = project({
      'a.txt': 'text',
      'logo.png': 'not really an image',
      'blob.dat': new Uint8Array([1, 2, 0, 4]),
      'big.json': 'x'.repeat(3000),
    });
    const result = await scan(dir, { maxFileSize: 2048 });
    assert.deepEqual(result.files.map((f) => f.path), ['a.txt']);
    assert.deepEqual(
      result.skipped.map((s) => [s.path, s.reason]),
      [
        ['big.json', 'too-large'],
        ['blob.dat', 'binary'],
        ['logo.png', 'binary'],
      ],
    );
    assert.equal(result.skipped[0]!.bytes, 3000);
  });

  it('strips a UTF-8 BOM', async () => {
    const dir = project({ 'a.txt': '﻿hello' });
    assert.equal((await scan(dir)).files[0]!.text, 'hello');
  });

  it('skips symbolic links', async () => {
    const dir = project({ 'real.txt': 'x', 'sub/a.txt': 'y' });
    symlinkSync(join(dir, 'real.txt'), join(dir, 'link.txt'));
    symlinkSync(join(dir, 'sub'), join(dir, 'linkdir'));
    assert.deepEqual(await paths(dir), ['real.txt', 'sub/a.txt']);
  });
});

describe('scan: ignore files', () => {
  it('respects .gitignore, nested .gitignore and .git/info/exclude', async () => {
    const dir = project({
      '.gitignore': '*.log\n/generated/\n',
      '.git/info/exclude': 'local-notes.md\n',
      'app.log': 'x',
      'generated/types.ts': 'x',
      'lib/generated/keep.ts': 'x',
      'local-notes.md': 'x',
      'pkg/.gitignore': 'secret.txt\n!keep.log\n',
      'pkg/secret.txt': 'x',
      'pkg/keep.log': 'x',
      'pkg/index.ts': 'x',
    });
    assert.deepEqual(await paths(dir), ['.gitignore', 'lib/generated/keep.ts', 'pkg/.gitignore', 'pkg/index.ts', 'pkg/keep.log']);
    const all = await paths(dir, { gitignore: false });
    assert.ok(all.includes('generated/types.ts') && all.includes('local-notes.md') && all.includes('pkg/secret.txt'));
    assert.ok(!all.includes('app.log')); // *.log is also a built-in default
  });

  it('respects .dockerignore with root-anchored patterns', async () => {
    const dir = project({ '.dockerignore': '*.md\ntests\n', 'README.md': 'x', 'docs/guide.md': 'x', 'tests/a.ts': 'x', 'src/tests/b.ts': 'x' });
    assert.deepEqual(await paths(dir), ['.dockerignore', 'docs/guide.md', 'src/tests/b.ts']);
    assert.ok((await paths(dir, { dockerignore: false })).includes('README.md'));
  });

  it('lets .contextignore exclude more and re-include defaults', async () => {
    const dir = project({ '.contextignore': 'fixtures/\n!dist/\n', 'fixtures/a.json': '{}', 'dist/index.js': 'x', 'src/a.ts': 'x' });
    assert.deepEqual(await paths(dir), ['.contextignore', 'dist/index.js', 'src/a.ts']);
  });
});

describe('scan: filters', () => {
  const files = {
    'README.md': 'x',
    'src/a.ts': 'x',
    'src/b.tsx': 'x',
    'src/c.js': 'x',
    'src/deep/d.ts': 'x',
    'test/a.test.ts': 'x',
    'scripts/run.py': 'x',
  };

  it('--include keeps matching files only (globs, braces, folders)', async () => {
    const dir = project(files);
    assert.deepEqual(await paths(dir, { include: ['src/**/*.ts'] }), ['src/a.ts', 'src/deep/d.ts']);
    assert.deepEqual(await paths(dir, { include: ['src/*.{ts,tsx}'] }), ['src/a.ts', 'src/b.tsx']);
    assert.deepEqual(await paths(dir, { include: ['scripts', 'README.md'] }), ['README.md', 'scripts/run.py']);
    assert.deepEqual(await paths(dir, { include: ['*.py,*.md'] }), ['README.md', 'scripts/run.py']);
  });

  it('--exclude removes files and whole folders', async () => {
    const dir = project(files);
    assert.deepEqual(await paths(dir, { exclude: ['test', '*.js'] }), ['README.md', 'scripts/run.py', 'src/a.ts', 'src/b.tsx', 'src/deep/d.ts']);
  });

  it('--ext keeps the listed extensions', async () => {
    const dir = project(files);
    assert.deepEqual(await paths(dir, { ext: ['ts,.tsx'] }), ['src/a.ts', 'src/b.tsx', 'src/deep/d.ts', 'test/a.test.ts']);
  });

  it('never packs the paths in skipPaths', async () => {
    const dir = project(files);
    assert.ok(!(await paths(dir, { skipPaths: [join(dir, 'README.md')] })).includes('README.md'));
  });

  it('orders files before folders at every level', () => {
    const sorted = ['src/z.ts', 'b.md', 'src/a/x.ts', 'A.md', 'src/b.ts'].sort(comparePaths);
    assert.deepEqual(sorted, ['A.md', 'b.md', 'src/b.ts', 'src/z.ts', 'src/a/x.ts']);
  });

  it('rejects a missing directory', async () => {
    await assert.rejects(scan('/definitely/not/here'), PackError);
  });
});

describe('scan: --diff', () => {
  it('parses git status output, renames and deletions included', () => {
    const out = ' M src/a.ts\0?? new.ts\0R  renamed.ts\0old.ts\0D  gone.ts\0 D also-gone.ts\0A  added.ts\0';
    assert.deepEqual(parsePorcelain(out), ['src/a.ts', 'new.ts', 'renamed.ts', 'added.ts']);
  });

  it('packs uncommitted changes, and branch changes with a base', async () => {
    const dir = project({ 'a.ts': 'a', 'b.ts': 'b', 'c.ts': 'c', 'sub/d.ts': 'd', '.gitignore': 'ignored.ts\n' });
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'init');
    git(dir, 'checkout', '-q', '-b', 'feature');
    write(dir, { 'b.ts': 'b2' });
    git(dir, 'commit', '-q', '-am', 'change b');
    write(dir, { 'a.ts': 'a2', 'new.ts': 'n', 'ignored.ts': 'x', 'sub/d.ts': 'd2' });

    assert.deepEqual(await paths(dir, { diff: true }), ['a.ts', 'new.ts', 'sub/d.ts']);
    assert.deepEqual(await paths(dir, { diff: 'main' }), ['a.ts', 'b.ts', 'new.ts', 'sub/d.ts']);
    assert.deepEqual(await paths(join(dir, 'sub'), { diff: true }), ['d.ts']);
    await assert.rejects(paths(dir, { diff: 'no-such-branch' }), /no-such-branch/);
  });

  it('explains when the directory is not a Git repository', async () => {
    const dir = project({ 'a.ts': 'a' });
    writeFileSync(join(dir, '.git'), 'gitdir: /nonexistent\n');
    await assert.rejects(packContext({ root: dir, diff: true }), /Git repository/);
  });
});
