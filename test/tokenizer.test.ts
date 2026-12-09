import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { estimateTokens } from 'pack-context';

// Exact counts from OpenAI's cl100k_base encoder (js-tiktoken), for reference.
const SAMPLES: Array<[name: string, text: string, real: number]> = [
  ['english', 'The quick brown fox jumps over the lazy dog. It was the best of times, it was the worst of times.', 24],
  [
    'typescript',
    'export async function getUserById(id: string): Promise<User | undefined> {\n  const response = await fetch(`/api/users/${id}`);\n  if (!response.ok) return undefined;\n  return (await response.json()) as User;\n}\n',
    47,
  ],
  [
    'python',
    'def fibonacci(n: int) -> list[int]:\n    """Return the first n Fibonacci numbers."""\n    result = [0, 1]\n    while len(result) < n:\n        result.append(result[-1] + result[-2])\n    return result[:n]\n',
    54,
  ],
  ['json', '{\n  "name": "pack-context",\n  "version": "0.1.0",\n  "scripts": { "build": "tsup", "test": "node --test" }\n}\n', 42],
  ['separator line', '# ==========================================================================\n', 3],
];

describe('estimateTokens', () => {
  for (const [name, text, real] of SAMPLES) {
    it(`is within 15% (or 2 tokens) of cl100k_base: ${name}`, () => {
      const est = estimateTokens(text);
      const tolerance = Math.max(2, real * 0.15);
      assert.ok(Math.abs(est - real) <= tolerance, `estimated ${est}, real ${real}`);
    });
  }

  it('is 0 for empty text and at least 1 otherwise', () => {
    assert.equal(estimateTokens(''), 0);
    assert.equal(estimateTokens(' '), 1);
  });

  it('counts whitespace runs as one token, however long', () => {
    assert.equal(estimateTokens('a\n\n\n\nb'), estimateTokens('a\nb'));
    assert.equal(estimateTokens(`x${' '.repeat(12)}y`), estimateTokens('x  y'));
  });

  it('grows with the text', () => {
    const one = estimateTokens('const value = compute(input);\n');
    assert.ok(estimateTokens('const value = compute(input);\n'.repeat(10)) >= one * 9);
  });

  it('handles non-Latin scripts', () => {
    assert.ok(estimateTokens('日本語のテキストです') >= 5);
    assert.ok(estimateTokens('Привет, как дела?') >= 4);
  });
});
