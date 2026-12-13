export type Scales = Record<string, number>;
type Position = {
  currency: string;
  balance: string;
  archivedAt: string | null;
};
export function units(value: string, scale: number) {
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > scale) throw new Error("Invalid precision");
  return BigInt(whole + fraction.padEnd(scale, "0"));
}

export function format(amount: bigint, code: string, scale: number) {
  const digits = (amount < 0n ? -amount : amount)
    .toString()
    .padStart(scale + 1, "0");
  const whole = BigInt(digits.slice(0, digits.length - scale)).toLocaleString(
    "en-US",
  );
  return (
    (amount < 0n ? "−" : "") +
    whole +
    (scale ? "." + digits.slice(-scale) : "") +
    " " +
    code
  );
}

export function totals(items: Position[], scales: Scales) {
  const groups = new Map<string, { assets: bigint; liabilities: bigint }>();
  for (const a of items) {
    if (a.archivedAt) continue;
    const group = groups.get(a.currency) ?? { assets: 0n, liabilities: 0n };
    const amount = units(a.balance, scales[a.currency]);
    if (amount < 0n) group.liabilities -= amount;
    else group.assets += amount;
    groups.set(a.currency, group);
  }
  return groups;
}
