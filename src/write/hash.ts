/**
 * The stub's hash (op 5): h = 5381, then for each little-endian 16-bit word h = h*33 + w, kept to 32 bits.
 * Port of jtx-remote `sr18_writer.hash16`. Python raises IndexError on an odd length; so does this.
 */
export class OddLengthError extends RangeError {
  constructor(n: number) {
    super(`hash16: odd length ${n} (the stub hashes 16-bit words)`);
    this.name = "OddLengthError";
  }
}

export function hash16(data: ArrayLike<number>): number {
  if (data.length % 2) throw new OddLengthError(data.length);
  let h = 5381;
  for (let i = 0; i < data.length; i += 2) {
    const w = (data[i] as number) | ((data[i + 1] as number) << 8);
    h = (Math.imul(h, 33) + w) >>> 0;
  }
  return h;
}
