import assert from 'node:assert/strict';
import { accessSync, constants, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import * as esm from 'pack-context';
import { BIN, ROOT } from './helpers.ts';

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

describe('package', () => {
  it('VERSION and PACKAGE_NAME match package.json', () => {
    assert.equal(esm.VERSION, pkg.version);
    assert.equal(esm.PACKAGE_NAME, pkg.name);
  });

  it('works from CommonJS require() too', () => {
    const cjs = createRequire(import.meta.url)('pack-context') as typeof esm;
    assert.equal(typeof cjs.packContext, 'function');
    assert.equal(cjs.estimateTokens('hello world'), esm.estimateTokens('hello world'));
  });

  it('ships an executable CLI with a node shebang', () => {
    assert.equal(pkg.bin['pack-context'], 'bin/pack-context.js');
    assert.ok(readFileSync(BIN, 'utf8').startsWith('#!/usr/bin/env node\n'));
    accessSync(BIN, constants.X_OK);
  });

  it('has no runtime dependencies', () => {
    assert.equal(pkg.dependencies, undefined);
  });
});
