import { useEffect, useState, type SubmitEvent } from "react";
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
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    saving(true);
    fail("");
    notify("");
    try {
      const { csrfToken } = await api<{ csrfToken: string }>("session");
      await api("operations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ ...values, type: kind }),
      });
      notify("Transaction saved.");
      refresh();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      saving(false);
    }
  }
  const alert = error && (
    <p role="alert">
      {error} <button onClick={refresh}>Refresh</button>
    </p>
  );
  if (!data) return alert || <p role="status">Loading transactions…</p>;
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const active = data.accounts.filter((a) => !a.archivedAt);
  const account = active.find((a) => a.id === source) || active[0];
  const categories = new Map(data.categories.map((c) => [c.id, c.name]));
  const transfer = kind === "transfer";
  const choices = transfer
    ? active.filter(
        (a) => a.id !== account.id && a.currency === account.currency,
      )
    : data.categories.filter((c) => c.status === "active" && c.type === kind);
  const title = (e: Entry) =>
    e.type === "transfer"
      ? accounts.get(e.accountId)?.name +
        " → " +
        accounts.get(e.destinationId)?.name
      : categories.get(e.categoryId);
  const rows = data.entries.filter(
    (e) =>
      (!page || page === e.type) &&
      (!filter || [e.accountId, e.destinationId].includes(filter)) &&
      [title(e), e.note, e.date, accounts.get(e.accountId)?.name]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const option = (a: Account) => (
    <option key={a.id} value={a.id}>
      {a.name} · {a.currency}
      {a.archivedAt ? " (archived)" : ""}
    </option>
  );
  return (
    <section className="ledger-journal">
      <h1>{page ? labels[page] : "Transactions"}</h1>
      {notice && <span role="status">{notice}</span>}
      {alert}
      {!account ? (
        <p>Create an active account to record transactions.</p>
      ) : (
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            {!page && (
              <label>
                Type
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as Kind)}
                >
                  <option value="expense">Expense</option>
                  <option value="income">Income</option>
                  <option value="transfer">Transfer</option>
                </select>
              </label>
            )}
            <label>
              {transfer ? "From" : "Account"}
              <select
                name="accountId"
                value={account.id}
                onChange={(e) => select(e.target.value)}
              >
                {active.map(option)}
              </select>
            </label>
            {choices.length ? (
              <label>
                {transfer ? "To" : "Category"}
                <select
                  key={kind + account.id}
                  name={transfer ? "destinationId" : "categoryId"}
                  required
                >
                  {choices.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p>
                {transfer
                  ? "Add another account in " +
                    account.currency +
                    " to transfer funds."
                  : "Add an active " + kind + " category first."}
              </p>
            )}
            <label>
              Amount · {account.currency}
              <input
                required
                name="amount"
                inputMode="decimal"
                placeholder="0"
                pattern="[0-9]+([.][0-9]+)?"
                title="Use digits and a decimal point"
              />
            </label>
            <label>
              Date
              <input type="date" name="date" required defaultValue={today} />
            </label>
            <label>
              Note
              <input name="note" maxLength={240} placeholder="Optional" />
            </label>
            <button disabled={!choices.length}>
              {busy ? "Saving…" : "Add " + kind}
            </button>
          </fieldset>
        </form>
      )}
      <header>
        <h2>History · {rows.length}</h2>
        <select
          aria-label="Filter by account"
          value={filter}
          onChange={(e) => filterBy(e.target.value)}
        >
          <option value="">All accounts</option>
          {data.accounts.map(option)}
        </select>
        <input
          type="search"
          aria-label="Search history"
          placeholder="Search history"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </header>
      {!rows.length && (
        <p>
          {query || filter
            ? "No matching transactions."
            : "No transactions yet."}
        </p>
      )}
      <ul>
        {rows.map((e) => {
          const account = accounts.get(e.accountId);
          if (!account) return null;
          const code = account.currency,
            scale = data.currencies[code];
          return (
            <li key={e.id}>
              <div>
                <strong>{title(e)}</strong>
                <small>
                  {e.date} · {e.type}
                  {e.type !== "transfer" && " · " + account.name}
                </small>
                {e.note && <span>{e.note}</span>}
              </div>
              <b className={e.type}>
                {e.type === "expense" ? "−" : e.type === "income" ? "+" : ""}
                {format(units(e.amount, scale), code, scale)}
              </b>
            </li>
          );
        })}
      </ul>
    </section>
  );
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
