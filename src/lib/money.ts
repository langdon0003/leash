// nexxo-fp: 0ccdc2e7
// Money is VND as bigint. VND has no minor unit, so 1n === 1 đồng.
// Over the wire amounts are decimal strings ("150000"), never JSON numbers.

export type Money = bigint;

const DIGITS = /^[1-9][0-9]{0,15}$/; // positive, no leading zeros, < 10^16

/** Parse an untrusted positive amount. Throws on anything that is not a plain positive integer string. */
export function parseAmount(input: unknown): Money {
  if (typeof input !== "string" || !DIGITS.test(input)) throw new Error("amount must be a positive integer string in VND, e.g. \"150000\"");
  return BigInt(input);
}

/** DB drivers may hand back bigint, string or number for int8/numeric. Normalise. */
export function toMoney(v: unknown): Money {
  if (typeof v === "bigint") return v;
  if (typeof v === "string" && /^-?\d+$/.test(v)) return BigInt(v);
  if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v);
  if (v === null || v === undefined) return BigInt(0);
  throw new Error(`not an integer amount: ${String(v)}`);
}

export function formatVND(v: Money): string {
  const neg = v < BigInt(0);
  const s = (neg ? -v : v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}${s} ₫`;
}

/** JSON.stringify replacer: bigint -> string. */
export function jsonMoney(_k: string, v: unknown) {
  return typeof v === "bigint" ? v.toString() : v;
}
