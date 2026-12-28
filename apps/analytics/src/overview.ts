type Account = {
  id: string;
  name: string;
  institution: string;
  currency: string;
  balance: string;
  archivedAt: string | null;
};
type Entry = {
  id: string;
  accountId: string;
  destinationId: string;
  categoryId: string;
  note: string;
  amount: string;
  date: string;
  type: "income" | "expense" | "transfer";
};
type Category = { id: string; name: string };
type Accounts = { accounts: Account[]; currencies: Record<string, number> };
export async function loadOverview(signal: AbortSignal) {
  async function get<T>(path: string): Promise<T> {
    const response = await fetch("/api/v1/" + path, {
      signal,
      cache: "no-store",
    });
    if (!response.ok)
      throw new Error(
        response.status === 401
          ? "Please sign in again."
          : "Unable to load financial overview.",
      );
    return response.json();
  }
  const categories = (status: string) =>
    get<{ categories: Category[] }>(
      "categories?status=" +
        status +
        "&locale=" +
        encodeURIComponent(document.documentElement.lang || navigator.language),
    );
  const [ledger, entries, active, archived] = await Promise.all([
    get<Accounts>("accounts"),
    get<Entry[]>("operations"),
    categories("active"),
    categories("archived"),
  ]);
  return {
    ...ledger,
    entries,
    names: new Map(
      [...active.categories, ...archived.categories].map((c) => [c.id, c.name]),
    ),
  };
}
export type Data = Awaited<ReturnType<typeof loadOverview>>;
export function summarize(data: Data, code: string, now: Date) {
  const scale = data.currencies[code];
  function units(value: string) {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole + fraction.padEnd(scale, "0"));
  }
  function money(value: bigint) {
    const digits = (value < 0n ? -value : value)
      .toString()
      .padStart(scale + 1, "0");
    const split = digits.length - scale;
    return (
      (value < 0n ? "−" : "") +
      BigInt(digits.slice(0, split)).toLocaleString("en-US") +
      (scale ? "." + digits.slice(split) : "") +
      " " +
      code
    );
  }
  const accounts = data.accounts.filter(
    (a) => !a.archivedAt && a.currency === code,
  );
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const worth = accounts.reduce((sum, a) => sum + units(a.balance), 0n);
  const months = Array.from({ length: 6 }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth() + i - 5, 1);
    return {
      date,
      key:
        date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0"),
      income: 0n,
      expense: 0n,
    };
  });
  const spending = new Map<string, bigint>();
  const entries = data.entries.filter((e) => byId.has(e.accountId));
  for (const e of entries) {
    if (e.type === "transfer") continue;
    const month = months.find((m) => m.key === e.date.slice(0, 7));
    if (!month) continue;
    const amount = units(e.amount);
    month[e.type] += amount;
    if (month === months[5] && e.type === "expense")
      spending.set(e.categoryId, (spending.get(e.categoryId) ?? 0n) + amount);
  }
  const recent = entries.slice(0, 7).map((e) => {
    const account = byId.get(e.accountId)!.name;
    const category = data.names.get(e.categoryId) || "Uncategorized";
    const transfer = e.type === "transfer";
    const destination =
      data.accounts.find((a) => a.id === e.destinationId)?.name ||
      "Archived account";
    return {
      ...e,
      title: e.note || (transfer ? "Transfer" : category),
      detail: transfer
        ? account + " → " + destination
        : category + " · " + account,
      value: money(units(e.amount)),
    };
  });
  return {
    scale,
    months,
    accounts,
    worth,
    money,
    units,
    recent,
    spending: [...spending].sort((a, b) => Number(b[1] - a[1])),
  };
}
