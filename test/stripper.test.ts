import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { packContent, stripComments } from 'pack-context';

const strip = (src: string, path: string): string => stripComments(src, path);

describe('comment stripping: strings, URLs and regexes stay intact', () => {
  it('keeps comment markers inside JavaScript strings', () => {
    const src = `const a = "/* not a comment */"; // real\nconst b = '// also not'; /* real */\nconst c = "it's \\"quoted\\" // still string";`;
    assert.equal(
      strip(src, 'a.js'),
      `const a = "/* not a comment */";\nconst b = '// also not';\nconst c = "it's \\"quoted\\" // still string";`,
    );
  });

  it('keeps URLs, in strings and out of them', () => {
    assert.equal(strip('const u = "https://example.com/a//b"; // c', 'a.ts'), 'const u = "https://example.com/a//b";');
    assert.equal(strip('const el = <a href="https://x.dev">https://x.dev/docs</a>;', 'a.tsx'), 'const el = <a href="https://x.dev">https://x.dev/docs</a>;');
    assert.equal(strip('a { background: url(//cdn.x/y.png); } // c', 'a.scss'), 'a { background: url(//cdn.x/y.png); }');
  });

  it('keeps regex literals, including ones with slashes and quotes', () => {
    const src = `const re = /\\/\\/(.*)$/g; // c\nconst q = /["']/; const d = a / b / c; // division`;
    assert.equal(strip(src, 'a.js'), `const re = /\\/\\/(.*)$/g;\nconst q = /["']/; const d = a / b / c;`);
  });

  it('keeps template literals and the code inside ${}', () => {
    const src = 'const t = `x // y ${a + "//" + `nested /* z */`} end`; // c';
    assert.equal(strip(src, 'a.ts'), 'const t = `x // y ${a + "//" + `nested /* z */`} end`;');
  });

  it('keeps tokens apart and line breaks where comments separated them', () => {
    assert.equal(strip('foo(a/**/b)', 'a.js'), 'foo(a b)');
    assert.equal(strip('return /*\n*/ x', 'a.js'), 'return\n x');
    assert.equal(strip('a /* c */ b', 'a.js'), 'a b');
  });

  it('keeps directive comments', () => {
    const src = '/// <reference types="node" />\n// @ts-expect-error\nlet x = 1; // note';
    assert.equal(strip(src, 'a.ts'), '/// <reference types="node" />\n// @ts-expect-error\nlet x = 1;');
    assert.equal(strip('//go:build linux\n// plain\npackage main', 'a.go'), '//go:build linux\npackage main');
  });

  it('keeps the shebang line', () => {
    assert.equal(strip('#!/usr/bin/env node\n// c\nrun();', 'cli.js'), '#!/usr/bin/env node\nrun();');
  });
});

describe('comment stripping: whitespace', () => {
  it('drops comment-only lines, trims trailing spaces and collapses blank runs', () => {
    const src = '// header\n\n\nconst a = 1;   \n  // indented comment\n\n\n\nconst b = 2;\n\n';
    assert.equal(strip(src, 'a.js'), 'const a = 1;\n\nconst b = 2;');
  });

  it('does not touch trailing spaces inside multi-line strings', () => {
    const src = 'const t = `line one   \nline two`;   ';
    assert.equal(strip(src, 'a.js'), 'const t = `line one   \nline two`;');
  });
});

describe('comment stripping: other languages', () => {
  it('Python: comments, docstrings, and # inside strings', () => {
    const src = [
      '"""Module docstring."""',
      'import os  # comment',
      'URL = "http://x#y"',
      's = \'\'\'not # a comment\'\'\'',
      '',
      'def only_doc():',
      '    """Only a docstring."""',
      '',
      'def f(x):',
      '    r"""Raw docstring."""',
      '    return x  # done',
    ].join('\n');
    assert.equal(
      strip(src, 'a.py'),
      ['import os', 'URL = "http://x#y"', "s = '''not # a comment'''", '', 'def only_doc():', '    ...', '', 'def f(x):', '    return x'].join('\n'),
    );
  });

  it('Python: keeps strings that are part of an expression', () => {
    const src = 'x = (\n    """kept"""\n)\ny = f"""{x}"""';
    assert.equal(strip(src, 'a.py'), src);
  });

  it('shell: # needs a word boundary; heredocs are text', () => {
    const src = '#!/bin/bash\n# c\necho "a # b" \'c # d\' $# ${#arr} url#frag # trailing\ncat <<EOF\n# body\nEOF\nx=1 # done';
    assert.equal(strip(src, 'run.sh'), '#!/bin/bash\necho "a # b" \'c # d\' $# ${#arr} url#frag\ncat <<EOF\n# body\nEOF\nx=1');
  });

  it('YAML: block scalars, quotes and URL anchors', () => {
    const src = "# top\nurl: http://x#anchor # c\nscript: |\n  # not a comment\n  echo hi\ntitle: It's # c2\nother: 'quoted # x'";
    assert.equal(strip(src, 'ci.yml'), "url: http://x#anchor\nscript: |\n  # not a comment\n  echo hi\ntitle: It's\nother: 'quoted # x'");
  });

  it('Rust: lifetimes, char literals, raw strings and nested comments', () => {
    const src = `fn f<'a>(x: &'a str) -> char { let s = "// no"; /* a /* b */ c */ '"' } // end\nlet r = r#"raw // "#;`;
    assert.equal(strip(src, 'lib.rs'), `fn f<'a>(x: &'a str) -> char { let s = "// no"; '"' }\nlet r = r#"raw // "#;`);
  });

  it('C++ raw strings and digit separators', () => {
    assert.equal(strip('auto s = R"(// x /* y */)"; int n = 1\'000; // c', 'a.cpp'), 'auto s = R"(// x /* y */)"; int n = 1\'000;');
  });

  it('SQL: doubled quotes and dollar-quoted bodies', () => {
    assert.equal(strip("SELECT 'it''s -- no' -- c\nFROM t /* b */ WHERE x = $$ -- body $$;", 'q.sql'), "SELECT 'it''s -- no'\nFROM t WHERE x = $$ -- body $$;");
  });

  it('Go raw strings and C# verbatim strings', () => {
    assert.equal(strip('s := `// raw\n/* x */` // c', 'a.go'), 's := `// raw\n/* x */`');
    assert.equal(strip('var p = @"C:\\dir\\// x"; // c', 'a.cs'), 'var p = @"C:\\dir\\// x";');
  });

  it('JSON with comments (tsconfig style)', () => {
    assert.equal(strip('{\n  // comment\n  "url": "http://x", /* c */ "a": 1\n}', 'tsconfig.json'), '{\n  "url": "http://x", "a": 1\n}');
  });

  it('Dockerfile: only whole-line comments, parser directives kept', () => {
    assert.equal(strip('# syntax=docker/dockerfile:1\n# c\nRUN echo "#" # not a comment here', 'Dockerfile'), '# syntax=docker/dockerfile:1\nRUN echo "#" # not a comment here');
  });

  it('HTML and Vue: markup comments and script comments, raw script text kept', () => {
    const src = '<template>\n  <!-- note -->\n  <div>{{ msg }}</div>\n</template>\n<script setup lang="ts">\n// c\nconst msg = \'hi // there\'\n</script>';
    assert.equal(strip(src, 'App.vue'), "<template>\n  <div>{{ msg }}</div>\n</template>\n<script setup lang=\"ts\">\nconst msg = 'hi // there'\n</script>");
  });

  it('Markdown: comments outside code, fences and inline code verbatim', () => {
    const src = '# Title\n<!-- hidden -->\nUse `<!-- x -->` here.\n\n\n```html\n<!-- kept -->\n\n\n```\nend';
    assert.equal(strip(src, 'README.md'), '# Title\nUse `<!-- x -->` here.\n\n```html\n<!-- kept -->\n\n\n```\nend');
  });

  it('files with no known syntax only get whitespace cleanup', () => {
    assert.equal(strip('a  \n\n\n# not touched\n', 'notes.txt'), 'a\n\n# not touched');
  });
});

describe('modes', () => {
  it('full returns the file unchanged', () => {
    const src = '// c\r\nconst a = 1;  \r\n\r\n\r\n';
    assert.equal(packContent(src, 'a.js', 'full'), src);
  });

  it('compact and minimal shorten license files to their first line', () => {
    const text = 'MIT License\n\nCopyright (c) 2026\n\nPermission is hereby granted...';
    assert.equal(packContent(text, 'LICENSE', 'compact'), 'MIT License\n(full license text omitted)');
    assert.equal(packContent(text, 'LICENSE.md', 'minimal'), 'MIT License\n(full license text omitted)');
    assert.equal(packContent(text, 'LICENSE', 'full'), text);
  });

  it('normalizes CRLF line endings', () => {
    assert.equal(packContent('a();\r\n// c\r\nb();\r\n', 'a.js', 'compact'), 'a();\nb();');
  });
});
