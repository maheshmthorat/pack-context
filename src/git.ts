import { execFile } from 'node:child_process';
import { PackError } from './errors.js';

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) {
        const code = (error as NodeJS.ErrnoException).code;
        reject(code === 'ENOENT' ? new PackError('--diff needs git, which was not found on PATH.') : new Error(stderr.trim() || error.message));
        return;
      }
      resolve(stdout);
    });
  });
}

/** Paths from `git status --porcelain -z`: staged, unstaged and untracked; deletions left out. */
export function parsePorcelain(output: string): string[] {
  const fields = output.split('\0');
  const paths: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i]!;
    if (entry.length < 4) continue;
    const x = entry[0]!;
    const y = entry[1]!;
    const path = entry.slice(3);
    if (x === 'R' || x === 'C') i++; // the next field is the original path
    if (x === 'D' || y === 'D') continue;
    paths.push(path);
  }
  return paths;
}

/**
 * Files changed in Git under `root`, relative to it. Without `base`: uncommitted changes
 * (staged, unstaged, untracked). With `base`: also every file changed since the branch left it
 * (`git diff base...HEAD`).
 */
export async function changedFiles(root: string, base?: string): Promise<string[]> {
  let prefix: string;
  try {
    prefix = (await git(root, ['rev-parse', '--show-prefix'])).trim();
  } catch (error) {
    if (error instanceof PackError) throw error;
    throw new PackError(`--diff needs a Git repository, and ${root} is not inside one.`);
  }
  const paths = new Set(parsePorcelain(await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])));
  if (base) {
    let out: string;
    try {
      out = await git(root, ['diff', '--name-only', '-z', '--diff-filter=d', `${base}...HEAD`, '--']);
    } catch (error) {
      throw new PackError(`--diff ${base}: git could not compare with "${base}" (${(error as Error).message.split('\n')[0]})`);
    }
    for (const p of out.split('\0')) if (p) paths.add(p);
  }
  const result: string[] = [];
  for (const p of paths) {
    if (prefix && !p.startsWith(prefix)) continue;
    result.push(p.slice(prefix.length));
  }
  return result;
}
