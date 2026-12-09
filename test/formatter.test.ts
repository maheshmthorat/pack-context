import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { estimateTokens, formatSnapshot, packContext, renderTree } from 'pack-context';
import { project } from './helpers.ts';

const files = [
  { path: 'README.md', tokens: 3, content: '# Demo' },
  { path: 'src/index.ts', tokens: 5, content: 'export const a = 1;' },
];
const tree = 'README.md\nsrc/\n  index.ts';

describe('directory tree', () => {
  it('lists files before folders, indented two spaces per level', () => {
    assert.equal(renderTree(['src/b/c.ts', 'src/a.ts', 'README.md', 'docs/x.md']), 'README.md\ndocs/\n  x.md\nsrc/\n  a.ts\n  b/\n    c.ts');
  });

  it('adds right-aligned token counts with folder totals', () => {
    const tokens = new Map([
      ['README.md', 1200],
      ['src/a.ts', 30],
      ['src/b/c.ts', 5],
    ]);
    assert.equal(
      renderTree(['README.md', 'src/a.ts', 'src/b/c.ts'], { tokens }),
      ['README.md  1,200', 'src/          35', '  a.ts        30', '  b/           5', '    c.ts       5'].join('\n'),
    );
  });
});

describe('snapshot formats', () => {
  it('xml: header, tree and file tags with raw content', () => {
    const out = formatSnapshot('xml', { files, tree, totalTokens: 42 });
    assert.equal(
      out,
      [
        '<repository_context files="2" estimated_tokens="42">',
        '<directory_tree>',
        tree,
        '</directory_tree>',
        '<file path="README.md" tokens="3">',
        '# Demo',
        '</file>',
        '<file path="src/index.ts" tokens="5">',
        'export const a = 1;',
        '</file>',
        '</repository_context>',
        '',
      ].join('\n'),
    );
  });

  it('xml: escapes attribute values, leaves code unescaped, puts the task last', () => {
    const out = formatSnapshot('xml', {
      files: [{ path: 'a"&<b>.ts', tokens: 1, content: 'if (a < b && c) {}' }],
      tree: '',
      totalTokens: 1,
      prompt: '  Find the bug.  ',
    });
    assert.match(out, /<file path="a&quot;&amp;&lt;b>\.ts" tokens="1">\nif \(a < b && c\) \{\}\n<\/file>/);
    assert.ok(!out.includes('<directory_tree>'));
    assert.ok(out.endsWith('</repository_context>\n\n<task>\nFind the bug.\n</task>\n'));
  });

  it('markdown: language fences, longer than any backtick run inside', () => {
    const out = formatSnapshot('markdown', {
      files: [{ path: 'doc.md', tokens: 9, content: 'Example:\n```js\nx\n```' }],
      tree: 'doc.md',
      totalTokens: 1234,
      prompt: 'Summarize.',
    });
    assert.ok(out.startsWith('# Repository context\n\n1 files · ~1,234 tokens\n'));
    assert.ok(out.includes('### doc.md (~9 tokens)\n\n````md\nExample:\n```js\nx\n```\n````'));
    assert.ok(out.endsWith('## Task\n\nSummarize.\n'));
  });

  it('plain: simple separators', () => {
    const out = formatSnapshot('plain', { files, tree, totalTokens: 8 });
    assert.ok(out.startsWith('Repository context: 2 files, ~8 tokens\n\nDirectory tree:\nREADME.md'));
    assert.ok(out.includes('\n==== src/index.ts (5 tokens) ====\nexport const a = 1;\n'));
  });
});

describe('packContext', () => {
  it('builds a snapshot whose header total matches its own estimate', async () => {
    const dir = project({ 'src/a.ts': '// comment\nexport const a = 1;\n', 'README.md': '# Hi\n' });
    const result = await packContext({ root: dir });
    assert.equal(result.mode, 'compact');
    assert.equal(result.format, 'xml');
    assert.deepEqual(result.files.map((f) => [f.path, f.content]), [
      ['README.md', '# Hi'],
      ['src/a.ts', 'export const a = 1;'],
    ]);
    assert.ok(Math.abs(result.totals.tokens - estimateTokens(result.output)) <= 1);
    assert.match(result.output, new RegExp(`estimated_tokens="${result.totals.tokens}"`));
    assert.ok(result.totals.originalTokens > result.totals.tokens);
    const full = await packContext({ root: dir, mode: 'full' });
    assert.equal(full.totals.originalTokens, full.totals.tokens);
    assert.equal(result.tree, 'README.md\nsrc/\n  a.ts');
  });

  it('can leave out the tree and rejects unknown modes', async () => {
    const dir = project({ 'a.txt': 'x' });
    assert.equal((await packContext({ root: dir, tree: false })).tree, '');
    await assert.rejects(packContext({ root: dir, mode: 'tiny' as never }), /Unknown mode "tiny"/);
  });
});
