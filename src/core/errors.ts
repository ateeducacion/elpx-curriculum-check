/** A package the reader refuses. The code is the contract; the message is for people. */
export class ElpxError extends Error {
  override readonly name = "ElpxError";

  constructor(
    readonly code: string,
    detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}
