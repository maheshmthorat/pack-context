import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { packContent } from 'pack-context';

const outline = (src: string, path: string): string => packContent(src, path, 'minimal');

describe('minimal mode: brace languages', () => {
  it('TypeScript: keeps imports, types and routes; collapses function bodies', () => {
    const src = [
      "import express from 'express';",
      'export interface Repo { find(id: string): Promise<User | undefined>; }',
      'export type Handler = (req: Request) => { ok: boolean };',
      'export const config = { port: 3000, nested: { a: 1 } };',
      "app.get('/users/:id', async (req, res) => {",
      '  res.json(await repo.find(req.params.id));',
      '});',
      'export function add(a: number, b: number): number {',
      '  return a + b; // sum',
      '}',
      'export function shape(): { w: number } {',
      '  return { w: 1 };',
      '}',
      'export default {',
      "  name: 'thing',",
      '  data() { return { x: 1 }; },',
      '};',
      'export class Service extends Base implements Repo {',
      '  private cache = new Map<string, User>();',
      '  constructor(private db: Db) { super(); }',
      '  async find(id: string): Promise<User | undefined> {',
      '    return this.cache.get(id);',
      '  }',
      '  empty() {}',
      '}',
    ].join('\n');
    assert.equal(
      outline(src, 'server.ts'),
      [
        "import express from 'express';",
        'export interface Repo { find(id: string): Promise<User | undefined>; }',
        'export type Handler = (req: Request) => { ok: boolean };',
        'export const config = { port: 3000, nested: { a: 1 } };',
        "app.get('/users/:id', async (req, res) => { /* ... */ });",
        'export function add(a: number, b: number): number { /* ... */ }',
        'export function shape(): { w: number } { /* ... */ }',
        'export default {',
        "  name: 'thing',",
        '  data() { /* ... */ },',
        '};',
        'export class Service extends Base implements Repo {',
        '  private cache = new Map<string, User>();',
        '  constructor(private db: Db) { /* ... */ }',
        '  async find(id: string): Promise<User | undefined> { /* ... */ }',
        '  empty() {}',
        '}',
      ].join('\n'),
    );
  });

  it('ignores braces inside strings, templates and regexes', () => {
    const src = 'function f() {\n  const s = "}"; const t = `${"{"}`; const r = /[{}]/;\n  return s;\n}\nconst after = 1;';
    assert.equal(outline(src, 'a.js'), 'function f() { /* ... */ }\nconst after = 1;');
  });

  it('Go: keeps types, collapses funcs', () => {
    const src = 'package main\n\ntype Server struct {\n\tPort int\n}\n\nfunc (s *Server) Start() error {\n\treturn nil\n}';
    assert.equal(outline(src, 'main.go'), 'package main\n\ntype Server struct {\n\tPort int\n}\n\nfunc (s *Server) Start() error { /* ... */ }');
  });

  it('Rust: keeps structs and impl blocks, collapses fns', () => {
    const src = '#[derive(Debug)]\npub struct P { x: i32 }\nimpl P {\n    pub fn len(&self) -> f64 {\n        (self.x as f64).abs()\n    }\n}';
    assert.equal(outline(src, 'lib.rs'), '#[derive(Debug)]\npub struct P { x: i32 }\nimpl P {\n    pub fn len(&self) -> f64 { /* ... */ }\n}');
  });

  it('Java: keeps annotations (routes) and fields', () => {
    const src = '@RestController\npublic class C {\n    private final S s;\n    @GetMapping("/u/{id}")\n    public R get(@PathVariable Long id) {\n        return s.find(id);\n    }\n}';
    assert.equal(outline(src, 'C.java'), '@RestController\npublic class C {\n    private final S s;\n    @GetMapping("/u/{id}")\n    public R get(@PathVariable Long id) { /* ... */ }\n}');
  });
});

describe('minimal mode: Python', () => {
  it('keeps imports, decorators, classes and attributes; bodies become ...', () => {
    const src = [
      'import os',
      'CONFIG = {',
      '    "a": 1,',
      '    "b": 2,',
      '    "c": 3,',
      '}',
      '',
      '@app.get("/users/{id}")',
      'async def get_user(id: int) -> dict:',
      '    """Fetch."""',
      '    return await db.fetch(id)',
      '',
      'class Service:',
      '    """A service."""',
      '    name: str = "svc"',
      '',
      '    def run(self, x: int,',
      '            y: int) -> int:',
      '        for i in range(x):',
      '            print(i)',
      '        return x + y',
    ].join('\n');
    assert.equal(
      outline(src, 'app.py'),
      [
        'import os',
        'CONFIG = {...}',
        '',
        '@app.get("/users/{id}")',
        'async def get_user(id: int) -> dict: ...',
        '',
        'class Service:',
        '    name: str = "svc"',
        '',
        '    def run(self, x: int,',
        '            y: int) -> int: ...',
      ].join('\n'),
    );
  });
});

describe('minimal mode: other files', () => {
  it('falls back to compact for languages without an outline', () => {
    assert.equal(outline('# c\nkey: value # c', 'a.yml'), 'key: value');
  });
});
