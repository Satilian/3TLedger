export type Ledger = {
  accounts: { id: string; currency: string }[];
  currencies: Record<string, number>;
  categories: { id: string; name: string }[];
  operations: {
    type: "income" | "expense" | "transfer";
    accountId: string;
    categoryId: string;
    amount: string;
    date: string;
  }[];
};

export async function loadLedger(signal: AbortSignal): Promise<Ledger> {
  async function get<T>(path: string): Promise<T> {
    const response = await fetch("/api/v1/" + path, {
      signal,
      cache: "no-store",
    });
    if (!response.ok)
      throw new Error(
        response.status === 401
          ? "Please sign in again."
          : "Unable to load statistics.",
      );
    return response.json();
  }
  const locale = encodeURIComponent(
    document.documentElement.lang || navigator.language,
  );
  const categories = (status: string) =>
    get<Pick<Ledger, "categories">>(
      "categories?status=" + status + "&locale=" + locale,
    );
  const [accounts, operations, active, archived] = await Promise.all([
    get<Pick<Ledger, "accounts" | "currencies">>("accounts"),
    get<Ledger["operations"]>("operations"),
    categories("active"),
    categories("archived"),
  ]);
  return {
    ...accounts,
    operations,
    categories: [...active.categories, ...archived.categories],
  };
}

export function periods(now: Date) {
  const month = now.getMonth();
  const quarter = Math.floor(month / 3);
  return {
    "This Month": month,
    [`Q${quarter + 1} ${now.getFullYear()}`]: quarter * 3,
    YTD: 0,
  };
}

function metrics(income: bigint, expense: bigint) {
  const savings = income - expense;
  return {
    income,
    expense,
    savings,
    rate: income ? (Number(savings) * 100) / Number(income) : null,
  };
}

export function summarize(
  data: Ledger,
  code: string,
  start: number,
  now: Date,
) {
  const year = now.getFullYear();
  const current = now.getMonth();
  const pad = (n: number) => String(n).padStart(2, "0");
  const today = `${year}-${pad(current + 1)}-${pad(now.getDate())}`;
  const accounts = new Set(
    data.accounts.filter((a) => a.currency === code).map((a) => a.id),
  );
  const scale = data.currencies[code];
  const months = Array.from({ length: current - start + 1 }, (_, i) => ({
    date: new Date(year, start + i, 1),
    income: 0n,
    expense: 0n,
  }));
  const spending = new Map<string, bigint>();
  for (const op of data.operations) {
    if (
      op.type === "transfer" ||
      !accounts.has(op.accountId) ||
      !op.date.startsWith(year + "-") ||
      op.date.slice(0, 10) > today
    )
      continue;
    const index = Number(op.date.slice(5, 7)) - 1 - start;
    const month = months[index];
    if (!month) continue;
    const [whole, fraction = ""] = op.amount.split(".");
    if (fraction.length > scale) throw new Error("Invalid currency precision");
    const amount = BigInt(whole + fraction.padEnd(scale, "0"));
    month[op.type] += amount;
    if (op.type === "expense" && index === months.length - 1)
      spending.set(op.categoryId, (spending.get(op.categoryId) ?? 0n) + amount);
  }
  const names = new Map(data.categories.map((c) => [c.id, c.name]));
  const top = [...spending]
    .sort((a, b) => Number(b[1] - a[1]))
    .slice(0, 5)
    .map(([id, amount]) => ({
      id,
      amount,
      name: names.get(id) ?? "Uncategorized",
    }));
  return {
    top,
    rows: months.map((m) => ({
      date: m.date,
      ...metrics(m.income, m.expense),
    })),
    total: metrics(
      months.reduce((sum, m) => sum + m.income, 0n),
      months.reduce((sum, m) => sum + m.expense, 0n),
    ),
  };
}
export type Row = ReturnType<typeof summarize>["rows"][number];

export function moneyFormatter(currency: string, scale: number) {
  const format = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: scale,
    maximumFractionDigits: scale,
  });
  const unit = 10n ** BigInt(scale);
  return (value: bigint) => {
    const abs = value < 0n ? -value : value;
    return (
      (value < 0n ? "−" : "") +
      format
        .formatToParts(abs / unit)
        .map((part) =>
          part.type === "fraction"
            ? String(abs % unit).padStart(scale, "0")
            : part.value,
        )
        .join("")
    );
  };
}
