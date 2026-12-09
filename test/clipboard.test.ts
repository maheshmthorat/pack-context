import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { clipboardCommands, copyToClipboard } from 'pack-context';
import { project } from './helpers.ts';

const names = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv, release = '6.0.0'): string[] =>
  clipboardCommands(platform, env, release).map((c) => c.name);

describe('clipboard command detection', () => {
  it('macOS uses pbcopy, forcing UTF-8 when the locale is not', () => {
    const [mac] = clipboardCommands('darwin', {}, '');
    assert.equal(mac!.command, 'pbcopy');
    assert.deepEqual(mac!.env, { LANG: 'en_US.UTF-8' });
    assert.equal(clipboardCommands('darwin', { LANG: 'en_GB.UTF-8' }, '')[0]!.env, undefined);
  });

  it('Linux picks tools for the session: Wayland, then X11', () => {
    assert.deepEqual(names('linux', { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }), ['wl-copy', 'xclip', 'xsel']);
    assert.deepEqual(names('linux', { DISPLAY: ':0' }), ['xclip', 'xsel']);
  });

  it('a headless Linux session (SSH) has no clipboard', () => {
    assert.deepEqual(names('linux', {}), []);
  });

  it('WSL falls back to clip.exe with UTF-16', () => {
    const cmds = clipboardCommands('linux', { WSL_DISTRO_NAME: 'Ubuntu' }, '5.15.0-microsoft-standard-WSL2');
    assert.deepEqual(cmds.map((c) => c.name), ['clip.exe']);
    assert.equal(cmds[0]!.input, 'utf16le-bom');
  });

  it('Windows uses PowerShell Set-Clipboard, then clip.exe', () => {
    assert.deepEqual(names('win32', {}), ['PowerShell Set-Clipboard', 'clip.exe']);
  });

  it('PACK_CONTEXT_CLIPBOARD overrides detection', () => {
    const [cmd] = clipboardCommands('linux', { PACK_CONTEXT_CLIPBOARD: 'tmux load-buffer -', DISPLAY: ':0' });
    assert.equal(cmd!.command, 'tmux load-buffer -');
    assert.equal(cmd!.shell, true);
  });
});

describe('copyToClipboard', () => {
  const sink = `let d = []; process.stdin.on('data', (c) => d.push(c)).on('end', () => require('fs').writeFileSync(process.argv[1], Buffer.concat(d)))`;

  it('pipes UTF-8 text into the first working command', async () => {
    const dir = project();
    const out = join(dir, 'clip.txt');
    const result = await copyToClipboard('héllo ✓\nline 2', [
      { name: 'missing', command: 'definitely-not-a-clipboard-tool', args: [] },
      { name: 'failing', command: process.execPath, args: ['-e', 'process.exit(3)'] },
      { name: 'node-sink', command: process.execPath, args: ['-e', sink, out] },
    ]);
    assert.deepEqual(result, { ok: true, name: 'node-sink' });
    assert.equal(readFileSync(out, 'utf8'), 'héllo ✓\nline 2');
  });

  it('can send UTF-16LE with a BOM (clip.exe)', async () => {
    const dir = project();
    const out = join(dir, 'clip.bin');
    await copyToClipboard('é', [{ name: 'sink', command: process.execPath, args: ['-e', sink, out], input: 'utf16le-bom' }]);
    assert.deepEqual([...readFileSync(out)], [0xff, 0xfe, 0xe9, 0x00]);
  });

  it('reports every failure without throwing', async () => {
    const result = await copyToClipboard('x', [
      { name: 'missing', command: 'definitely-not-a-clipboard-tool', args: [] },
      { name: 'failing', command: process.execPath, args: ['-e', 'process.exit(3)'] },
    ]);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.deepEqual(result.tried, ['missing', 'failing']);
      assert.deepEqual(result.reasons, ['missing: not installed', 'failing: exited with code 3']);
    }
  });

  it('times out a command that hangs', async () => {
    const result = await copyToClipboard('x', [{ name: 'hang', command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], timeoutMs: 300 }]);
    assert.deepEqual(result, { ok: false, tried: ['hang'], reasons: ['hang: timed out'] });
  });
});
