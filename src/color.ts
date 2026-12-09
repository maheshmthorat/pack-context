export interface Palette {
  bold: (s: string) => string;
  dim: (s: string) => string;
  red: (s: string) => string;
  green: (s: string) => string;
  yellow: (s: string) => string;
  cyan: (s: string) => string;
}

const wrap = (open: number, close: number) => (s: string): string => `\u001b[${open}m${s}\u001b[${close}m`;
const id = (s: string): string => s;

/**
 * Colors for a stream. `override` comes from --color / --no-color; otherwise NO_COLOR and
 * FORCE_COLOR are honored, then whether the stream is a terminal.
 */
export function palette(stream: { isTTY?: boolean }, override?: boolean, env: NodeJS.ProcessEnv = process.env): Palette {
  let on: boolean;
  if (override !== undefined) on = override;
  else if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') on = false;
  else if (env.FORCE_COLOR !== undefined) on = env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false';
  else on = stream.isTTY === true && env.TERM !== 'dumb';
  if (!on) return { bold: id, dim: id, red: id, green: id, yellow: id, cyan: id };
  return { bold: wrap(1, 22), dim: wrap(2, 22), red: wrap(31, 39), green: wrap(32, 39), yellow: wrap(33, 39), cyan: wrap(36, 39) };
}
