/** An error caused by the input (a bad option, a missing directory, a Git failure), not a bug. */
export class PackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackError';
  }
}
