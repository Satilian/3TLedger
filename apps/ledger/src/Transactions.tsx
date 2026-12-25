import {
  Plus,
  ArrowLeft,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRightLeft,
  Search,
} from "lucide-react";
import { useEffect, useState, useRef, type SubmitEvent } from "react";
import { format, units, type Scales } from "./money";
import "./transactions.css";

const labels = { expense: "Expenses", income: "Income", transfer: "Transfers" };
type Kind = keyof typeof labels;
type Account = {
  id: string;
  name: string;
  currency: string;
  archivedAt: string | null;
};
type Category = { id: string; name: string; type: Kind; status: string };
type Entry = {
  id: string;
  type: Kind;
  accountId: string;
  categoryId: string;
  destinationId: string;
  amount: string;
  date: string;
  note: string;
};
type Data = {
  accounts: Account[];
  currencies: Scales;
  categories: Category[];
  entries: Entry[];
};

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch("/api/v1/" + path, {
    cache: "no-store",
    ...options,
  });
  if (!response.ok)
    throw new Error(
      response.status === 401
        ? "Please sign in again."
        : response.status === 400
          ? "Check the amount, currency precision and date."
          : "Unable to complete the request. Refresh the history before trying again.",
    );
  return response.json();
}
async function load(): Promise<Data> {
  const locale = encodeURIComponent(
    document.documentElement.lang || navigator.language,
  );
  const categories = (status: string) =>
    api<{ categories: Category[] }>(
      "categories?status=" + status + "&locale=" + locale,
    );
  const [accounts, active, archived, entries] = await Promise.all([
    api<Pick<Data, "accounts" | "currencies">>("accounts"),
    categories("active"),
    categories("archived"),
    api<Entry[]>("operations"),
  ]);
  return {
    ...accounts,
    categories: [...active.categories, ...archived.categories],
    entries,
  };
}

function Journal({ page }: { page?: Kind }) {
  const [data, setData] = useState<Data>();
  const [revision, reload] = useState(0);
  const [error, fail] = useState("");
  const [busy, saving] = useState(false);
  const [kind, setKind] = useState<Kind>(page || "expense");
  const [source, select] = useState("");
  const [filter, filterBy] = useState("");
  const [query, search] = useState("");
  const [notice, notify] = useState("");
  useEffect(() => {
    let alive = true;
    fail("");
    load()
      .then((value) => {
        if (alive) setData(value);
      })
      .catch((e) => {
        if (alive) fail(e.message);
      });
    return () => {
      alive = false;
    };
  }, [revision]);
  const refresh = () => {
    setData(undefined);
    reload((n) => n + 1);
  };
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
  const [screen, show] = useState<
    "list" | "add" | "details" | "edit" | "delete"
  >("list");
  const [selected, choose] = useState<Entry>();
  const [typeFilter, setTypeFilter] = useState("");
  const [currency, pickCurrency] = useState("");
  const listPosition = useRef<{ id: string; top: number } | null>(null);
  const heading = page ? labels[page] : "Transactions";
  const go = (next: typeof screen) => {
    fail("");
    notify("");
    show(next);
  };
  useEffect(() => {
    if (!data) return;
    if (screen === "list") {
      const position = listPosition.current;
      if (!position) return;
      document.getElementById(position.id)?.focus({ preventScroll: true });
      window.scrollTo(0, position.top);
      listPosition.current = null;
    } else
      document.querySelector<HTMLElement>(".ledger-journal .back")?.focus();
  }, [screen, data]);
  if (!data)
    return error ? (
      <p role="alert">
        {error} <button onClick={refresh}>Refresh</button>
      </p>
    ) : (
      <p role="status">Loading transactions…</p>
    );
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const categories = new Map(data.categories.map((c) => [c.id, c.name]));
  const name = (id: string) => accounts.get(id)?.name || "Unknown account";
  const code = (e: Entry) => accounts.get(e.accountId)!.currency;
  const money = (e: Entry) =>
    format(
      units(e.amount, data.currencies[code(e)]),
      code(e),
      data.currencies[code(e)],
    );
  const signed = (e: Entry) =>
    ({ income: "+", expense: "−", transfer: "" })[e.type] + money(e);
  const route = (e: Entry) =>
    name(e.accountId) + (e.destinationId ? " → " + name(e.destinationId) : "");
  const category = (e: Entry) => categories.get(e.categoryId) || "Transfer";
  const description = (e: Entry) => e.note || category(e);
  const start = (e?: Entry) => {
    choose(e);
    select(e?.accountId || "");
    setKind(e?.type || page || "expense");
    go(e ? "details" : "add");
  };
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || busy || screen === "details") return;
    const deleting = screen === "delete";
    const values = Object.fromEntries(new FormData(event.currentTarget));
    if (
      !deleting &&
      (!Number(values.amount) ||
        String(values.amount).split(".")[1]?.length >
          data.currencies[accounts.get(String(values.accountId))!.currency])
    ) {
      fail(
        "Enter a positive amount using the account currency’s decimal precision.",
      );
      return;
    }
    saving(true);
    fail("");
    try {
      const { csrfToken } = await api<{ csrfToken: string }>("session");
      await api("operations" + (selected ? "/" + selected.id : ""), {
        method: deleting ? "DELETE" : selected ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: deleting ? undefined : JSON.stringify({ ...values, type: kind }),
      });
      go("list");
      notify(
        deleting
          ? "Transaction deleted."
          : page && kind !== page
            ? "Transaction moved to " + labels[kind] + "."
            : "Transaction saved.",
      );
      choose(undefined);
      refresh();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      saving(false);
    }
  }
  const alert = error && <p role="alert">{error}</p>;
  const e = selected;
  if (screen !== "list") {
    const back = () => {
      if (e) {
        setKind(e.type);
        select(e.accountId);
      }
      go(screen === "edit" || screen === "delete" ? "details" : "list");
    };
    const active = data.accounts.filter((a) => !a.archivedAt);
    const account =
      active.find((a) => a.id === source) || (!source ? active[0] : undefined);
    const transfer = kind === "transfer";
    const options = transfer
      ? active.filter(
          (a) => a.id !== account?.id && a.currency === account?.currency,
        )
      : data.categories.filter((c) => c.status === "active" && c.type === kind);
    const other = transfer ? e?.destinationId : e?.categoryId;
    const deleting = screen === "delete";
    return (
      <section className="ledger-journal standalone">
        <button className="back" disabled={busy} onClick={back}>
          <ArrowLeft size={17} />
          {screen === "edit" || deleting ? "Transaction details" : heading}
        </button>
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            {e && (screen === "details" || deleting) ? (
              <>
                <h1>
                  {deleting
                    ? "Delete " + kind + "?"
                    : capitalize(kind) + " details"}
                </h1>
                <div className="summary">
                  <strong>{signed(e)}</strong>
                  {description(e)}
                  <small>{dateLabel(e.date)}</small>
                </div>
                <div>
                  <small>{transfer ? "From" : "Account"}</small>
                  {name(e.accountId)} · {code(e)}
                </div>
                <div>
                  <small>{transfer ? "To" : "Category"}</small>
                  {transfer
                    ? name(e.destinationId) + " · " + code(e)
                    : category(e)}
                </div>
                {deleting && (
                  <div className="warning">
                    {name(e.accountId)} will{" "}
                    {kind === "income" ? "decrease" : "increase"} by {money(e)}
                    {transfer &&
                      " and " +
                        name(e.destinationId) +
                        " will decrease by " +
                        money(e)}
                    . This cannot be undone.
                  </div>
                )}
                {alert}
                {deleting ? (
                  <div className="actions">
                    <button type="button" className="quiet" onClick={back}>
                      Cancel
                    </button>
                    <button className="danger">
                      {busy ? "Deleting…" : "Delete"}
                    </button>
                  </div>
                ) : (
                  <div className="actions">
                    <button
                      type="button"
                      className="warning"
                      onClick={() => go("delete")}
                    >
                      Delete
                    </button>
                    <button type="button" onClick={() => go("edit")}>
                      Edit
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <h1>
                  {e ? "Edit " : "Add "}
                  {kind}
                </h1>
                {(!page || e) && (
                  <div
                    className="tabs"
                    role="group"
                    aria-label="Transaction type"
                  >
                    {(Object.keys(labels) as Kind[]).map((k) => (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={k === kind}
                        onClick={() => {
                          setKind(k);
                          fail("");
                        }}
                      >
                        {capitalize(k)}
                      </button>
                    ))}
                  </div>
                )}
                {!active.length ? (
                  <p>Create an active account first.</p>
                ) : (
                  <>
                    <label>
                      {transfer ? "From" : "Account"}
                      <select
                        name="accountId"
                        required
                        value={account?.id || ""}
                        onChange={(ev) => select(ev.target.value)}
                      >
                        {!account && (
                          <option value="">Choose an active account</option>
                        )}
                        {active.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} · {a.currency}
                          </option>
                        ))}
                      </select>
                    </label>
                    {account &&
                      (!options.length ? (
                        <p>
                          {transfer
                            ? "Add another account in " + account.currency + "."
                            : "Add an active " + kind + " category first."}
                        </p>
                      ) : (
                        <label>
                          {transfer ? "To" : "Category"}
                          <select
                            key={kind + account.id}
                            required
                            name={transfer ? "destinationId" : "categoryId"}
                            defaultValue={
                              options.some((o) => o.id === other)
                                ? other
                                : e
                                  ? ""
                                  : options[0].id
                            }
                          >
                            {e && (
                              <option value="">
                                Select {transfer ? "account" : "category"}
                              </option>
                            )}
                            {options.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.name}
                                {transfer ? " · " + account.currency : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    <label>
                      Amount · {account?.currency}
                      <input
                        required
                        name="amount"
                        inputMode="decimal"
                        pattern="[0-9]+([.][0-9]+)?"
                        defaultValue={e?.amount}
                        placeholder="0"
                      />
                    </label>
                    <label>
                      Date
                      <input
                        type="date"
                        required
                        name="date"
                        defaultValue={e?.date || today}
                      />
                    </label>
                    <label>
                      Note (optional)
                      <input
                        name="note"
                        maxLength={240}
                        defaultValue={e?.note}
                      />
                    </label>
                  </>
                )}
                {alert}
                <div className="actions">
                  <button className="quiet" type="button" onClick={back}>
                    Cancel
                  </button>
                  <button disabled={!account || !options.length}>
                    {busy ? "Saving…" : e ? "Save Changes" : "Add " + kind}
                  </button>
                </div>
              </>
            )}
          </fieldset>
        </form>
      </section>
    );
  }
  const entries = data.entries.filter((x) => !page || page === x.type);
  const codes = [...new Set(entries.map(code))];
  const current = codes.includes(currency) ? currency : codes[0];
  const rows = entries.filter(
    (x) =>
      (!typeFilter || x.type === typeFilter) &&
      (!filter || [x.accountId, x.destinationId].includes(filter)) &&
      [x.note, category(x), route(x), x.date, x.amount]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <section className="ledger-journal">
      <header>
        <div>
          <h1>{heading}</h1>
          <small>
            {page === "transfer"
              ? "Between accounts"
              : page
                ? dateLabel(today, true) +
                  (page === "income" ? " · All sources" : " · All categories")
                : rows.length + " records"}
          </small>
        </div>
        <button
          id="ledger-add"
          onClick={(ev) => {
            listPosition.current = {
              id: ev.currentTarget.id,
              top: window.scrollY,
            };
            start();
          }}
        >
          <Plus size={16} />
          Add {page ? capitalize(page) : "Transaction"}
        </button>
      </header>
      {notice && <span role="status">{notice}</span>}
      {page && (
        <>
          {codes.length > 1 && (
            <label>
              Summary currency
              <select
                value={current}
                onChange={(ev) => pickCurrency(ev.target.value)}
              >
                {codes.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          )}
          <Overview
            page={page}
            entries={entries.filter((x) => code(x) === current)}
            currency={current || data.accounts[0]?.currency}
            scales={data.currencies}
            today={today}
            category={category}
          />
        </>
      )}
      <div className="panel">
        {page && (
          <header>
            <h2>
              {page === "transfer"
                ? "Transfer History"
                : capitalize(page) + " Transactions"}
            </h2>
            <small>{rows.length} records</small>
          </header>
        )}
        <div className="filters">
          <div>
            <Search size={16} />
            <input
              type="search"
              aria-label="Search transactions"
              placeholder="Search transactions…"
              value={query}
              onChange={(ev) => search(ev.target.value)}
            />
          </div>
          {!page && (
            <select
              aria-label="Type"
              value={typeFilter}
              onChange={(ev) => setTypeFilter(ev.target.value)}
            >
              <option value="">All types</option>
              {Object.entries(labels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Account"
            value={filter}
            onChange={(ev) => filterBy(ev.target.value)}
          >
            <option value="">All accounts</option>
            {data.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        {!page && (
          <div className="record columns">
            <span>Description</span>
            <span>Category</span>
            <span>Account</span>
            <span>Date</span>
            <span>Amount</span>
          </div>
        )}
        {!rows.length && <p>No transactions found.</p>}
        {rows.map((x) => {
          const Icon = {
            income: ArrowDownLeft,
            expense: ArrowUpRight,
            transfer: ArrowRightLeft,
          }[x.type];
          return (
            <button
              key={x.id}
              id={"ledger-row-" + x.id}
              className={"record " + (page ? "compact" : "")}
              onClick={(ev) => {
                listPosition.current = {
                  id: ev.currentTarget.id,
                  top: window.scrollY,
                };
                start(x);
              }}
            >
              <span className="desc">
                <i className={x.type}>
                  <Icon size={18} />
                </i>
                <span>
                  {description(x)}
                  <small>
                    {x.type === "transfer"
                      ? route(x)
                      : category(x) + " · " + route(x)}
                  </small>
                </span>
              </span>
              {!page && (
                <>
                  <span>{x.categoryId ? category(x) : "—"}</span>
                  <span>{route(x)}</span>
                </>
              )}
              <span className="date">{dateLabel(x.date)}</span>
              <span className={x.type}>
                {signed(x)}
                <small>{page === "transfer" ? "Verified" : "Completed"}</small>
              </span>
            </button>
          );
        })}
      </div>
      {page === "transfer" && (
        <div className="summary">
          <h2>Transfers are transparent by design</h2>Each transfer records both
          accounts. Your total balance stays the same.
        </div>
      )}
    </section>
  );
}
function capitalize(s: string) {
  return s[0].toUpperCase() + s.slice(1);
}
function dateLabel(s: string, month = false) {
  return new Date(s + "T12:00:00").toLocaleDateString("en-US", {
    month: month ? "long" : "short",
    day: month ? undefined : "numeric",
    year: "numeric",
  });
}
export function Transactions() {
  return <Journal />;
}
export function Income() {
  return <Journal page="income" />;
}
export function Expenses() {
  return <Journal page="expense" />;
}
export function Transfers() {
  return <Journal page="transfer" />;
}

function Overview({
  page,
  entries,
  currency,
  scales,
  today,
  category,
}: {
  page: Kind;
  entries: Entry[];
  currency?: string;
  scales: Scales;
  today: string;
  category: (x: Entry) => string;
}) {
  const scale = currency ? scales[currency] : 0;
  const display = (v: bigint) => (currency ? format(v, currency, scale) : "—");
  const month = today.slice(0, 7);
  const amounts = new Map<string, bigint>(),
    groups = new Map<string, bigint>();
  let total = 0n,
    year = 0n;
  for (const x of entries) {
    const value = units(x.amount, scale),
      key = x.date.slice(0, 7);
    total += value;
    if (x.date >= today.slice(0, 4) + "-01-01" && x.date <= today)
      year += value;
    amounts.set(key, (amounts.get(key) || 0n) + value);
    if (key === month)
      groups.set(category(x), (groups.get(category(x)) || 0n) + value);
  }
  const metric = (title: string, value: string, caption: string) => (
    <div className="panel metric">
      <small>{title}</small>
      <strong>{value}</strong>
      <small>{caption}</small>
    </div>
  );
  if (page === "transfer")
    return (
      <div className="metrics">
        {metric("Total Transferred", display(total), "All time")}
        {metric(
          "Total Transfers",
          String(entries.length),
          "Recorded in ledger",
        )}
      </div>
    );
  const income = page === "income";
  const [y, m] = month.split("-").map(Number);
  const trend = Array.from({ length: 6 }, (_, i) => {
    const date = new Date(Date.UTC(y, m - 6 + i, 1));
    return {
      label: date.toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
      amount: amounts.get(date.toISOString().slice(0, 7)) || 0n,
    };
  });
  const peak = trend.reduce((a, x) => (x.amount > a ? x.amount : a), 1n);
  const average = (trend.reduce((a, x) => a + x.amount, 0n) + 3n) / 6n;
  const sorted = [...groups].sort((a, b) => Number(b[1] - a[1]));
  const current = trend[5].amount,
    prev = trend[4].amount;
  const percent = (v: bigint, base: bigint) =>
    base ? Number((v * 1000n) / base) / 10 : 0;
  const period = dateLabel(today, true);
  const points = trend.map((t, i) => [
    10 + i * 20,
    100 - percent(t.amount, peak),
  ]);
  const line = points
    .map(([x, y], i) =>
      i === 0
        ? "M" + x + " " + y
        : "C" +
          (x - 10) +
          " " +
          points[i - 1][1] +
          " " +
          (x - 10) +
          " " +
          y +
          " " +
          x +
          " " +
          y,
    )
    .join(" ");
  const palette = [
    "#6366f1",
    "#10b981",
    "#f59e0b",
    "#ef4444",
    "#38bdf8",
    "#a78bfa",
    "#f472b6",
    "#94a3b8",
  ];
  let cumulative = 0n;
  const slices = sorted.map(([, v], i) => {
    const from = percent(cumulative, current);
    cumulative += v;
    return (
      palette[i % palette.length] +
      " " +
      from +
      "% " +
      percent(cumulative, current) +
      "%"
    );
  });
  const chart = (
    <div className="panel">
      <h2>Monthly {labels[page]} Trend</h2>
      <small>Last 6 months</small>
      <svg
        className="plot"
        viewBox="0 0 120 110"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="ledger-fill" x2="0" y2="1">
            <stop stopColor="#10b981" stopOpacity=".35" />
            <stop offset="1" stopColor="#10b981" stopOpacity=".03" />
          </linearGradient>
        </defs>
        {[0, 25, 50, 75, 100].map((y) => (
          <path
            key={y}
            d={"M0 " + y + "h120"}
            stroke="#e2e8f0"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {income ? (
          <>
            <path d={line + " L110 100 H10Z"} fill="url(#ledger-fill)" />
            <path
              d={line}
              stroke="#10b981"
              fill="none"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          </>
        ) : (
          points.map(([x, y]) => (
            <rect
              key={x}
              x={x - 6}
              y={y}
              width={12}
              height={100 - y}
              rx={1}
              fill="#ef4444"
            />
          ))
        )}
      </svg>
      <div className="trend">
        {trend.map((t) => (
          <div key={t.label}>
            {t.label}
            <small>{display(t.amount)}</small>
          </div>
        ))}
      </div>
    </div>
  );
  const breakdown = (
    <div className="panel">
      <h2>{income ? "By Source" : "By Category"}</h2>
      <small>{period}</small>
      {!sorted.length && <p>No records this month.</p>}
      {!income && sorted.length > 0 && (
        <div
          className="donut"
          aria-hidden="true"
          style={{ background: "conic-gradient(" + slices.join(",") + ")" }}
        />
      )}
      {sorted.map(([key, value], index) => (
        <div className="breakdown" key={key}>
          <span>
            {!income && (
              <i style={{ background: palette[index % palette.length] }} />
            )}
            {key}
          </span>
          <b>{display(value)}</b>
          <small>{percent(value, current)}%</small>
          {income && <progress value={percent(value, current)} max={100} />}
        </div>
      ))}
    </div>
  );
  return (
    <>
      <div className="metrics">
        {metric(
          "This Month",
          display(current),
          prev
            ? percent(current - prev, prev) + "% vs " + trend[4].label
            : period,
        )}
        {income
          ? metric("Year to Date", display(year), "Since January")
          : metric(
              sorted[0]?.[0] || "Largest category",
              display(sorted[0]?.[1] || 0n),
              "Largest category",
            )}
        {income
          ? metric("Monthly Average", display(average), "Last 6 months")
          : metric(
              "Active Categories",
              String(groups.size),
              "With spending this month",
            )}
      </div>
      <div className="charts">
        {income ? chart : breakdown}
        {income ? breakdown : chart}
      </div>
    </>
  );
}
