import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { IgnoreMatcher, expandBraces, globToRegExpSource, parseIgnore } from 'pack-context';

const matcher = (text: string, anchored = false): IgnoreMatcher =>
  new IgnoreMatcher().add(parseIgnore(text, anchored ? { anchored: true } : {}));

describe('glob translation', () => {
  const re = (glob: string): RegExp => new RegExp(`^${globToRegExpSource(glob)}$`);

  it('keeps * and ? inside one path segment', () => {
    assert.ok(re('*.ts').test('index.ts'));
    assert.ok(!re('*.ts').test('src/index.ts'));
    assert.ok(re('file?.js').test('file1.js'));
    assert.ok(!re('file?.js').test('file/.js'));
  });

  it('lets ** span any number of directories', () => {
    assert.ok(re('src/**/*.ts').test('src/a.ts'));
    assert.ok(re('src/**/*.ts').test('src/a/b/c.ts'));
    assert.ok(!re('src/**/*.ts').test('lib/a.ts'));
    assert.ok(re('**/test').test('test'));
    assert.ok(re('**/test').test('a/b/test'));
    assert.ok(re('logs/**').test('logs/a/b.log'));
    assert.ok(!re('logs/**').test('logs'));
  });

  it('supports character classes, negated classes and escapes', () => {
    assert.ok(re('file[0-9].txt').test('file7.txt'));
    assert.ok(!re('file[0-9].txt').test('filex.txt'));
    assert.ok(re('file[!0-9].txt').test('filex.txt'));
    assert.ok(!re('file[!a].txt').test('file/.txt'));
    assert.ok(re('\\*literal').test('*literal'));
    assert.ok(!re('\\*literal').test('xliteral'));
    assert.ok(re('[[:digit:]]x').test('5x'));
  });

  it('escapes regex characters', () => {
    assert.ok(re('a+b(c).txt').test('a+b(c).txt'));
    assert.ok(!re('a.b').test('axb'));
  });

  it('expands braces, nested ones too', () => {
    assert.deepEqual(expandBraces('src/*.{ts,tsx}'), ['src/*.ts', 'src/*.tsx']);
    assert.deepEqual(expandBraces('{a,b{c,d}}'), ['a', 'bc', 'bd']);
    assert.deepEqual(expandBraces('no-braces'), ['no-braces']);
    assert.deepEqual(expandBraces('{single}'), ['{single}']);
  });
});

describe('.gitignore semantics', () => {
  it('matches a slash-free pattern at any depth', () => {
    const m = matcher('*.log\nbuild');
    assert.ok(m.ignores('debug.log', false));
    assert.ok(m.ignores('a/b/debug.log', false));
    assert.ok(m.ignores('pkg/build', true));
  });

  it('anchors patterns that contain a slash, and a leading slash', () => {
    const m = matcher('/root.txt\ndocs/*.md');
    assert.ok(m.ignores('root.txt', false));
    assert.ok(!m.ignores('sub/root.txt', false));
    assert.ok(m.ignores('docs/a.md', false));
    assert.ok(!m.ignores('x/docs/a.md', false));
    assert.ok(!m.ignores('docs/sub/a.md', false));
  });

  it('applies a trailing slash to directories only', () => {
    const m = matcher('cache/');
    assert.ok(m.ignores('cache', true));
    assert.ok(!m.ignores('cache', false));
  });

  it('lets the last matching rule win, so ! re-includes', () => {
    const m = matcher('*.env\n!example.env');
    assert.ok(m.ignores('prod.env', false));
    assert.ok(!m.ignores('example.env', false));
    assert.ok(matcher('!a.txt\n*.txt').ignores('a.txt', false));
  });

  it('cannot re-include a file inside an ignored directory', () => {
    const m = matcher('secret/\n!secret/keep.txt');
    assert.ok(m.ignoresWithParents('secret/keep.txt'));
    const m2 = matcher('dir/*\n!dir/keep.txt');
    assert.ok(!m2.ignoresWithParents('dir/keep.txt'));
    assert.ok(m2.ignoresWithParents('dir/other.txt'));
  });

  it('ignores comments and blank lines, and handles escapes and trailing spaces', () => {
    const m = matcher('# comment\n\n\\#hash\n\\!bang\nspaced   \nkept\\ ');
    assert.ok(m.ignores('#hash', false));
    assert.ok(m.ignores('!bang', false));
    assert.ok(m.ignores('spaced', false));
    assert.ok(m.ignores('kept ', false));
    assert.ok(!m.ignores('comment', false));
  });

  it('scopes rules from a nested .gitignore to its directory, deeper rules last', () => {
    const m = new IgnoreMatcher()
      .add(parseIgnore('*.tmp'))
      .add(parseIgnore('!keep.tmp\nlocal.txt', { base: 'pkg' }));
    assert.ok(m.ignores('a.tmp', false));
    assert.ok(m.ignores('other/keep.tmp', false));
    assert.ok(!m.ignores('pkg/keep.tmp', false));
    assert.ok(m.ignores('pkg/local.txt', false));
    assert.ok(!m.ignores('local.txt', false));
  });
});

describe('.dockerignore semantics', () => {
  it('anchors every pattern to the root', () => {
    const m = matcher('*.md\n./tmp\n**/*.log', true);
    assert.ok(m.ignores('README.md', false));
    assert.ok(!m.ignores('docs/guide.md', false));
    assert.ok(m.ignores('tmp', true));
    assert.ok(m.ignores('a/b/x.log', false));
  });
});
