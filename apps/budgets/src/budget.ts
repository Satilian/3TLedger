export type Line = {
  id: string;
  name: string;
  color: string;
  limit: string;
  spent: string;
  archived: boolean;
};
export type Plan = {
  currencies: string[];
  currency: string;
  scale: number;
  lines: Line[];
  csrfToken: string;
  inherited: boolean;
};

export function units(value: string, scale: number) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(scale, "0"));
}
export function valid(value: string, scale: number) {
  return (
    /^\d{1,16}(\.\d+)?$/.test(value) &&
    (value.split(".")[1]?.length ?? 0) <= scale &&
    units(value, scale) > 0n
  );
}
export function formatter(currency: string, scale: number) {
  const factor = 10n ** BigInt(scale);
  const fmt = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: scale,
    maximumFractionDigits: scale,
  });
  return (n: bigint) => {
    const abs = n < 0n ? -n : n;
    return (
      (n < 0n ? "−" : "") +
      fmt
        .formatToParts(abs / factor)
        .map((p) =>
          p.type === "fraction"
            ? String(abs % factor).padStart(scale, "0")
            : p.value,
        )
        .join("")
    );
  };
}
export function progress(spent: bigint, limit: bigint) {
  const rate = limit ? Number((spent * 10000n) / limit) / 100 : 0;
  const status = !limit
    ? ""
    : spent > limit
      ? "Over budget"
      : spent === limit
        ? "Limit reached"
        : spent * 5n >= limit * 4n
          ? "Near limit"
          : "";
  return {
    rate,
    status,
    tone: status === "Over budget" ? "over" : status ? "near" : "normal",
  };
}
export async function request(
  month: string,
  currency: string,
  signal?: AbortSignal,
  change?: { id: string; amount: string | null; token: string },
): Promise<Plan> {
  const query = new URLSearchParams({
    month,
    currency,
    locale: document.documentElement.lang || navigator.language,
  });
  const res = await fetch(
    "/api/v1/budgets/monthly" + (change ? "/" + change.id : "") + "?" + query,
    {
      signal,
      cache: "no-store",
      ...(change
        ? {
            method: change.amount === null ? "DELETE" : "PUT",
            headers: {
              "X-CSRF-Token": change.token,
              "Content-Type": "application/json",
            },
            body:
              change.amount === null
                ? undefined
                : JSON.stringify({ amount: change.amount }),
          }
        : {}),
    },
  );
  if (!res.ok)
    throw new Error(
      res.status === 401
        ? "Please sign in again."
        : change
          ? "Could not save your changes. Try again."
          : "Could not load this budget.",
    );
  return res.json();
}
