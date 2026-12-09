/**
 * Fast token estimate without a vocabulary file. Text is first split exactly the way the
 * `cl100k_base` encoder pre-splits it (same regex). BPE then encodes each piece on its own,
 * so each piece is scored with average costs measured on real code, docs and config files
 * (see README, "Token estimates").
 */

// The cl100k_base pre-tokenizer pattern.
const PRETOKEN = /'(?:[sdmt]|ll|ve|re)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/giu;

/** camelCase / PascalCase / ACRONYMWord parts. */
const SUBWORD = /[A-Z]{2,}(?=[A-Z][a-z]|\b|$)|[A-Z]?[a-z]+|[A-Z]+/g;

// Average tokens of a lower-case or capitalized word part by length (index = length, last = 15+),
// measured with cl100k_base. "Lead": the part follows a space, as most words in text do.
const WORD_LEAD = [0, 1, 1.01, 1.04, 1.03, 1.08, 1.09, 1.14, 1.17, 1.2, 1.36, 1.4, 1.58, 1.67, 1.65, 2.5];
const WORD_BARE = [0, 1, 1.01, 1.04, 1.07, 1.05, 1.14, 1.22, 1.35, 1.54, 1.88, 1.7, 1.83, 2.57, 2.5, 3.3];
const UPPER = [0, 1, 1.1, 1.35, 1.35, 1.6, 1.6, 1.9, 2.1, 2.5, 2.4, 2.4, 3, 3.8, 3.1, 3];
/** Extra cost when the piece starts with punctuation (`.get`, `(this`) instead of a space. */
const PUNCT_LEAD = 0.22;

/**
 * Words of 7+ letters that cl100k_base encodes as a single token in at least 85% of their uses
 * in the calibration corpus (shorter words already cost about one token).
 */
const SINGLE_TOKEN_WORDS: ReadonlySet<string> = new Set(
  `
  Algorithm BACKGROUND Because Behavior Boolean CONDITIONS Calling Certificate Channel Channels
  Checker Command Compare Convert Copyright Corporation Creates DEFAULT Decimal Default Defines
  Destroy EXPRESS Equivalent Example Exception Extract FITNESS Foundation Fraction Function
  Functions General Generate Generator However IMPLIED INCLUDING INFRINGEMENT INITIALIZER INVALID
  ImportError Initialize Install Instances Iterable Iterator KeyError LICENSE Library License
  Licensed MAPPING MERCHANTABILITY Microsoft Normalize NotImplemented NotImplementedError OPTIONS
  OpenSSL Optional Options Otherwise PADDING PARTICULAR PATTERN PRIVATE PROCESS PROVIDED PURPOSE
  Palette Parameter Password Process Promise Provides Register Required Returns RuntimeError
  Serializable Setting Software Transform TypeError TypeScript VERSION ValueError Version
  WARRANTY WITHOUT Whether Windows absolute accepted accepts according accuracy actions actually
  addition additional address addresses advance against algorithm aliases allocator allowed
  allowing already alternative annotation annotations another anything appears appended
  application applications applied appropriate archive argparse argument arguments assertion
  asserts assigned assignment associated assumed asynchronous attempt attribute attributes
  authentication authority automatically available backend background backward basename because
  becomes beginning behaves behavior between binding boolean boundary breakpoint breakpoints
  browser builder builtin calculated calendar callable callback callbacks calling cancellation
  candidate canonical caption certificate challenge changed changes channel channels character
  characters charset checker checking checksum children ciphertext classes classmethod cleanup
  closest collection combined command commands comment comments compare comparison compatibility
  compatible compilation compile compiled complement complete complex compliance components
  compress compressed compression computed condition conditions configured connect connected
  connection connections consider considered console constants constructor contain contained
  containing contains content contents context continue contributed control controller controls
  conversion convert converted copying correct corresponding counter created creating creation
  criteria cryptographic currency current currently database datetime debugger debugging decimal
  declare decorator default defaults defineProperty defined definition definitions dependencies
  dependency dependent depending deprecated derivation derived description descriptor designed
  desired desktop destination destroy destroyed details detected determine determined developer
  dictionary different directly directories directory dirname disable disconnect dispatch display
  dispose distributed documentation duplicate duplicates duration earlier effective element
  elements emitted enabled encoded encoding encryption endsWith ensures entered entries enumerate
  environ environment equality equivalent esModule evaluated everything exactly example examples
  exception exceptions exchange exclude exclusive executed execution existing expected expensive
  experimental explicitly exports expression expressions extended extends extension extract
  extracted factory failure fallback feature features figures filePath filename filenames
  filesystem filtered finally floating followed following forEach formatted formatting forward
  function functions further general generally generate generated generating generator getattr
  globals governing greater handled handler handles handling hasOwnProperty hasattr headers
  helpful hexadecimal highlight homepage hostname identical identifier ignored immediately
  implement implementation implements implied imported importing imports include included
  includes including inclusive indexOf indicate indicates indicating individual information
  inherit inherited initial initialization initialized inspect inspector install installed
  instance instanceof instances instead integer integers intended interactive interesting
  interface interfaces internal internally interopRequireDefault interpreted intersection invalid
  invoked isinstance iterable iteration iterations iterator javascript keyword keywords language
  libraries library license licenses limitations listening literal localhost location locations
  manually mapping matcher matches matching material maximum meaning measured members message
  messages metadata metavar methods milliseconds missing modification modified modules mozilla
  multicast multiple namedtuple namespace necessary negative network newline nonnull normalized
  notation nothing numbers numeric objects operating operation operations operator optimization
  optional options original originally otherwise outside override package padding parameter
  parameters parsing partial particular passing password pathname pattern payload pending
  performance permissions platform plugins pointed pointer position positive possible predicate
  preference preferred prepare present presentation previous previously primary priority private
  problem process processed processes processing produce produced profile program progress
  project properties property protocol prototype provide provided provides pthread publish
  published rational reading readonly receive received receiver recommended records recursive
  recursively redirect redistribute reference references register registered registration
  registry regular rejected relative release remainder removed replace replaced replacement
  reported repository representation represented representing represents request requests require
  required requires reserved resolution resolve resolved resolver resource resources response
  responses restore restores restrict resulting results returned returns reverse running satisfy
  scheduling scripts searched searching seconds security segment segments selected sending
  separated separator sequence serialization servers service setattr setting settings shutdown
  signature similar smaller snapshot sockets software something sources spacing spawned special
  specific specification specified specifies specify standard starting startsWith startswith
  statement storage streams strictly stringify strings structure structures subclasses subject
  subscribe subscribers succeeds success successfully summary supplied support supported supports
  symlink synchronous systems template temporary terminal testing therefore threads through
  timeout timespec timestamp toString together trailing transform transforms treated trigger
  typedef unchanged undefined underlying unexpected unicode unknown unsigned unsubscribe updated
  usually utility validate validation variable variables various verbatim verbose version
  versions waiting warning warranty watching whether whitespace wikipedia without working wrapper
  writable writing written
  `
    .trim()
    .split(/\s+/),
);

function partCost(table: readonly number[], len: number): number {
  return len < table.length ? table[len]! : len / 4;
}

function letterPiece(piece: string): number {
  const first = piece[0]!;
  const lead = /\p{L}/u.test(first) ? '' : first;
  const word = lead ? piece.slice(1) : piece;
  if (!/^[A-Za-z]+$/.test(word)) {
    // Non-Latin scripts: about one token per CJK character, fewer for alphabetic scripts.
    let total = 0;
    for (const ch of word) {
      const cp = ch.codePointAt(0)!;
      if (cp < 0x80) total += 0.3;
      else if (cp >= 0x2e80 && cp <= 0xfaff) total += 1.2;
      else if (cp >= 0xac00 && cp <= 0xd7af) total += 1.1;
      else total += 0.6;
    }
    return Math.max(1, total);
  }
  let total = lead !== '' && lead !== ' ' ? PUNCT_LEAD : 0;
  if (SINGLE_TOKEN_WORDS.has(word)) return total + 1;
  const parts = word.match(SUBWORD) ?? [word];
  parts.forEach((part, k) => {
    const upper = part.length > 1 && part === part.toUpperCase();
    const table = upper ? UPPER : k === 0 && lead === '' ? WORD_BARE : WORD_LEAD;
    total += partCost(table, part.length);
  });
  return total;
}

function punctuationPiece(piece: string): number {
  const body = piece.replace(/^ /, '').replace(/[\r\n]+$/, '');
  // Runs of one repeated character (`=====`, `-----`, `#####`) are a single token or two.
  let len = 0;
  for (const run of body.match(/(.)\1*/gsu) ?? []) len += run.length >= 4 ? 1 + Math.floor(run.length / 48) : run.length;
  if (len <= 2) return 1;
  if (len === 3) return 1.1;
  return 1.5 + (len - 4) * 0.6;
}

function pieceCost(piece: string): number {
  if (piece.trim() === '') return Math.ceil(piece.length / 80); // whitespace runs: one token, even with newlines
  if (/^\p{N}+$/u.test(piece)) return 1;
  if (/\p{L}/u.test(piece)) return letterPiece(piece);
  return punctuationPiece(piece);
}

// Code repeats the same identifiers and punctuation runs, so piece costs are cached.
const cache = new Map<string, number>();
const CACHE_LIMIT = 200_000;

/** Estimated `cl100k_base` token count of `text`. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let total = 0;
  PRETOKEN.lastIndex = 0;
  for (let m = PRETOKEN.exec(text); m !== null; m = PRETOKEN.exec(text)) {
    const piece = m[0];
    let cost = cache.get(piece);
    if (cost === undefined) {
      cost = pieceCost(piece);
      if (cache.size >= CACHE_LIMIT) cache.clear();
      cache.set(piece, cost);
    }
    total += cost;
  }
  return Math.max(1, Math.round(total));
}
