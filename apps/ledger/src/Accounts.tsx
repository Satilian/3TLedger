import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { units, format, totals, type Scales } from "./money";
import "./accounts.css";

const types = {
  checking: "Checking",
  savings: "Savings",
  credit: "Credit",
  investment: "Investment",
  cash: "Cash",
};
type Account = {
  id: string;
  name: string;
  institution: string;
  type: keyof typeof types;
  currency: string;
  balance: string;
  openingBalance: { date: string; amount: string };
  archivedAt: string | null;
};
type Data = { accounts: Account[]; currencies: Scales };
type Editor =
  { mode: "create" } | { mode: "details" | "opening"; account: Account };
const base = "/api/v1/accounts";

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...options });
  if (!response.ok)
    throw new Error(
      response.status === 401
        ? "Sign in again to access your accounts."
        : response.status === 400
          ? "Check the account details, date and amount."
          : "Unable to access accounts. Please try again.",
    );
  return response.json();
}
async function change(path: string, method: string, body?: unknown) {
  const { csrfToken } = await request<{ csrfToken: string }>("/api/v1/session");
  return request<Account>(base + path, {
    method,
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(body),
  });
}

function today() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}

function EditorDialog({
  editor,
  scales,
  close,
  saved,
}: {
  editor: Editor;
  scales: Scales;
  close: () => void;
  saved: (a: Account) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const a = editor.mode === "create" ? undefined : editor.account;
  const [code, setCode] = useState(a?.currency ?? "USD");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fields = new FormData(e.currentTarget);
    const get = (name: string) => String(fields.get(name) ?? "").trim();
    const details = {
      name: get("name"),
      type: get("type"),
      institution: get("institution"),
    };
    const openingBalance = {
      amount: get("amount").replace(",", "."),
      date: get("date"),
    };
    if (editor.mode !== "opening" && !details.name) {
      setError("Enter an account name.");
      return;
    }
    if (
      editor.mode !== "details" &&
      (!/^-?\d{1,16}(?:\.\d+)?$/.test(openingBalance.amount) ||
        (openingBalance.amount.split(".")[1]?.length ?? 0) > scales[code])
    ) {
      setError(
        "Enter up to 16 whole digits and " +
          scales[code] +
          " decimal places for " +
          code +
          ".",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (editor.mode === "create")
        saved(
          await change("", "POST", {
            ...details,
            currency: code,
            openingBalance,
          }),
        );
      else if (editor.mode === "details")
        saved(await change("/" + editor.account.id, "PATCH", details));
      else
        saved(
          await change(
            "/" + editor.account.id + "/opening-balance",
            "PUT",
            openingBalance,
          ),
        );
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <dialog
      className="ledger-dialog"
      aria-labelledby="account-editor-title"
      ref={ref}
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else close();
      }}
    >
      <form onSubmit={submit}>
        <h2 id="account-editor-title">
          {editor.mode === "create"
            ? "Add Account"
            : editor.mode === "details"
              ? "Edit Account"
              : "Correct Opening Balance"}
        </h2>
        {editor.mode !== "opening" ? (
          <>
            <label>
              Account name
              <input
                autoFocus
                required
                maxLength={120}
                name="name"
                defaultValue={a?.name}
              />
            </label>
            <label>
              Account type
              <select name="type" defaultValue={a?.type}>
                {Object.entries(types).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Bank or institution (optional)
              <input
                maxLength={120}
                name="institution"
                defaultValue={a?.institution}
              />
            </label>
          </>
        ) : (
          <strong>{a?.name}</strong>
        )}
        {editor.mode === "create" && (
          <label>
            Currency
            <select value={code} onChange={(e) => setCode(e.target.value)}>
              {Object.keys(scales)
                .sort()
                .map((c) => (
                  <option key={c}>{c}</option>
                ))}
            </select>
          </label>
        )}
        {editor.mode !== "details" && (
          <>
            <label>
              Opening balance ({code})
              <input
                name="amount"
                required
                defaultValue={a?.openingBalance.amount ?? "0"}
              />
            </label>
            <label>
              As of
              <input
                name="date"
                type="date"
                required
                defaultValue={a?.openingBalance.date ?? today()}
              />
            </label>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

export function Accounts() {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [editor, setEditor] = useState<Editor>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    request<Data>(base, { signal: controller.signal })
      .then(setData)
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [retry]);
  function saved(item: Account) {
    setEditor(undefined);
    setError("");
    setData(
      (old) =>
        old && {
          ...old,
          accounts: old.accounts.some((a) => a.id === item.id)
            ? old.accounts.map((a) => (a.id === item.id ? item : a))
            : [...old.accounts, item],
        },
    );
  }
  async function toggle(a: Account) {
    setBusy(true);
    try {
      saved(
        await change(
          "/" + a.id + (a.archivedAt ? "/restore" : "/archive"),
          "POST",
        ),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return (
      <section className="ledger-accounts">
        {error ? (
          <p role="alert">
            {error}{" "}
            <button
              onClick={() => {
                setError("");
                setRetry((i) => i + 1);
              }}
            >
              Retry
            </button>
          </p>
        ) : (
          <p role="status">Loading accounts…</p>
        )}
      </section>
    );
  const { accounts, currencies } = data;
  const active = accounts.filter((a) => !a.archivedAt);
  const archived = accounts.filter((a) => a.archivedAt);
  function card(a: Account) {
    const scale = currencies[a.currency];
    return (
      <article key={a.id}>
        <span className={"kind " + a.type}>{types[a.type]}</span>
        <h3>{a.name}</h3>
        <small>{a.institution || "Personal"}</small>
        <strong className={a.balance.startsWith("-") ? "debt" : ""}>
          {format(units(a.balance, scale), a.currency, scale)}
        </strong>
        <small>Opened {a.openingBalance.date}</small>
        <footer>
          {!a.archivedAt && (
            <>
              <button
                disabled={busy}
                onClick={() => setEditor({ mode: "details", account: a })}
              >
                Edit
              </button>
              <button
                disabled={busy}
                onClick={() => setEditor({ mode: "opening", account: a })}
              >
                Opening balance
              </button>
            </>
          )}
          <button disabled={busy} onClick={() => toggle(a)}>
            {a.archivedAt ? "Restore" : "Archive"}
          </button>
        </footer>
      </article>
    );
  }
  return (
    <section className="ledger-accounts">
      <header>
        <div>
          <h1>Accounts</h1>
          <small>
            {active.length} active{" "}
            {active.length === 1 ? "account" : "accounts"}
          </small>
        </div>
        <button
          disabled={busy}
          className="primary"
          onClick={() => setEditor({ mode: "create" })}
        >
          ＋ Add Account
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      {Array.from(
        totals(accounts, currencies),
        ([code, { assets, liabilities }]) => (
          <dl key={code}>
            <div>
              <dt>Net Worth</dt>
              <dd>{format(assets - liabilities, code, currencies[code])}</dd>
            </div>
            <div>
              <dt>Total Assets</dt>
              <dd>{format(assets, code, currencies[code])}</dd>
            </div>
            <div>
              <dt>Total Liabilities</dt>
              <dd>{format(liabilities, code, currencies[code])}</dd>
            </div>
          </dl>
        ),
      )}
      {active.length ? (
        <div className="cards">{active.map(card)}</div>
      ) : (
        <article>
          <h3>No active accounts</h3>Add an account and enter its opening
          balance to see your totals.
        </article>
      )}
      {archived.length > 0 && (
        <>
          <h2>Archived accounts</h2>
          <div className="cards">{archived.map(card)}</div>
        </>
      )}
      {editor && (
        <EditorDialog
          editor={editor}
          scales={currencies}
          close={() => setEditor(undefined)}
          saved={saved}
        />
      )}
    </section>
  );
}
export default Accounts;
