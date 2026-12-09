import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';

/** One way to put text on the clipboard. */
export interface ClipboardCommand {
  /** Name shown to the user, such as `wl-copy`. */
  name: string;
  command: string;
  args: string[];
  /** Stdin encoding. `utf16le-bom` for Windows `clip.exe`; `file` passes a temp file path instead. */
  input?: 'utf8' | 'utf16le-bom' | 'file';
  env?: Record<string, string>;
  /** Run through the shell (custom commands from PACK_CONTEXT_CLIPBOARD). */
  shell?: boolean;
  timeoutMs?: number;
}

export type ClipboardResult = { ok: true; name: string } | { ok: false; tried: string[]; reasons: string[] };

/** The environment variable that overrides clipboard detection with a shell command reading stdin. */
export const CLIPBOARD_ENV = 'PACK_CONTEXT_CLIPBOARD';

const TEMP_TOKEN = '{file}';

/**
 * Clipboard commands to try, in order, for this platform and session. No native modules:
 * `pbcopy` on macOS; `wl-copy`, `xclip` or `xsel` on Linux (Wayland or X11); PowerShell
 * `Set-Clipboard` or `clip.exe` on Windows and WSL; `termux-clipboard-set` on Android.
 * Empty on a headless machine (an SSH session without a display).
 */
export function clipboardCommands(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  osRelease: string = release(),
): ClipboardCommand[] {
  const custom = env[CLIPBOARD_ENV]?.trim();
  if (custom) return [{ name: custom, command: custom, args: [], shell: true }];

  if (platform === 'darwin') {
    const utf8 = /utf-?8/i.test(env.LC_ALL ?? env.LC_CTYPE ?? env.LANG ?? '');
    return [{ name: 'pbcopy', command: 'pbcopy', args: [], ...(utf8 ? {} : { env: { LANG: 'en_US.UTF-8' } }) }];
  }
  if (platform === 'win32') {
    return [
      {
        name: 'PowerShell Set-Clipboard',
        command: 'powershell.exe',
        args: ['-NoProfile', '-NonInteractive', '-Command', `Set-Clipboard -Value (Get-Content -Raw -Encoding UTF8 -LiteralPath '${TEMP_TOKEN}')`],
        input: 'file',
        timeoutMs: 15000,
      },
      { name: 'clip.exe', command: 'clip.exe', args: [], input: 'utf16le-bom' },
    ];
  }
  if (platform === 'android') {
    return [{ name: 'termux-clipboard-set', command: 'termux-clipboard-set', args: [] }];
  }

  const commands: ClipboardCommand[] = [];
  if (env.WAYLAND_DISPLAY) commands.push({ name: 'wl-copy', command: 'wl-copy', args: [] });
  if (env.DISPLAY) {
    commands.push({ name: 'xclip', command: 'xclip', args: ['-selection', 'clipboard'] });
    commands.push({ name: 'xsel', command: 'xsel', args: ['--clipboard', '--input'] });
  }
  if (env.WSL_DISTRO_NAME || /microsoft/i.test(osRelease)) {
    commands.push({ name: 'clip.exe', command: 'clip.exe', args: [], input: 'utf16le-bom' });
  }
  return commands;
}

function run(cmd: ClipboardCommand, input: Buffer | undefined): Promise<string | null> {
  return new Promise((done) => {
    let settled = false;
    const finish = (reason: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(reason);
    };
    let child;
    try {
      // stdout/stderr are ignored on purpose: wl-copy and xclip fork a background process that
      // keeps serving the clipboard, and piped output would hold this process open.
      child = spawn(cmd.command, cmd.args, {
        stdio: ['pipe', 'ignore', 'ignore'],
        env: cmd.env ? { ...process.env, ...cmd.env } : process.env,
        shell: cmd.shell ?? false,
        windowsHide: true,
      });
    } catch (error) {
      done((error as Error).message);
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      finish('timed out');
    }, cmd.timeoutMs ?? 5000);
    child.on('error', (error: NodeJS.ErrnoException) => finish(error.code === 'ENOENT' ? 'not installed' : error.message));
    child.on('exit', (code, signal) => finish(code === 0 ? null : signal ? `stopped by ${signal}` : `exited with code ${code}`));
    child.stdin.on('error', () => {}); // EPIPE when the tool exits before reading everything
    child.stdin.end(input ?? '');
  });
}

/**
 * Copy text to the system clipboard with the first command that works. Never throws: when no
 * command works the result lists what was tried and why it failed.
 */
export async function copyToClipboard(
  text: string,
  commands: readonly ClipboardCommand[] = clipboardCommands(),
): Promise<ClipboardResult> {
  const tried: string[] = [];
  const reasons: string[] = [];
  for (const cmd of commands) {
    tried.push(cmd.name);
    let reason: string | null;
    if (cmd.input === 'file') {
      const file = join(tmpdir(), `pack-context-${randomBytes(6).toString('hex')}.txt`);
      await writeFile(file, text, { encoding: 'utf8', mode: 0o600 });
      const args = cmd.args.map((a) => a.split(TEMP_TOKEN).join(file.replace(/'/g, "''")));
      reason = await run({ ...cmd, args }, undefined);
      await rm(file, { force: true });
    } else {
      const input =
        cmd.input === 'utf16le-bom' ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]) : Buffer.from(text, 'utf8');
      reason = await run(cmd, input);
    }
    if (reason === null) return { ok: true, name: cmd.name };
    reasons.push(`${cmd.name}: ${reason}`);
  }
  return { ok: false, tried, reasons };
}

/** A one-line hint on how to get a clipboard tool, for when none worked. */
export function clipboardHint(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string {
  if (platform === 'linux') {
    if (env.WAYLAND_DISPLAY) return 'Install wl-clipboard (e.g. sudo apt install wl-clipboard).';
    if (env.DISPLAY) return 'Install xclip or xsel (e.g. sudo apt install xclip).';
    return 'No display found (SSH or headless session?).';
  }
  return '';
}
