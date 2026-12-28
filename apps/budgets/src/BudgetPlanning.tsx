import { useState, useEffect } from "react";
import {
  units,
  formatter,
  progress,
  valid,
  request,
  type Plan,
  type Line,
} from "./budget";
import "./budget.css";

const months = Array.from({ length: 12 }, (_, i) =>
  new Date(2000, i, 1).toLocaleString("en-US", { month: "long" }),
);
const key = (year: number, index: number) =>
  String(year).padStart(4, "0") + "-" + String(index + 1).padStart(2, "0");
function current() {
  const d = new Date();
  return key(d.getFullYear(), d.getMonth());
}

function Calendar({
  month,
  select,
  disabled,
}: {
  month: string;
  select: (m: string) => void;
  disabled: boolean;
}) {
  const [year, m] = month.split("-").map(Number);
  const [picker, setPicker] = useState<number | null>(null);
  function choose(value: string) {
    setPicker(null);
    select(value);
  }
  return (
    <fieldset
      disabled={disabled}
      onKeyDown={(e) => {
        if (e.key === "Escape") setPicker(null);
      }}
    >
      <div className="bp-row">
        <button
          aria-label="Previous month"
          disabled={month === "0001-01"}
          onClick={() => choose(m === 1 ? key(year - 1, 11) : key(year, m - 2))}
        >
          ‹
        </button>
        <button
          aria-expanded={picker !== null}
          onClick={() => setPicker(picker === null ? year : null)}
        >
          {months[m - 1]} {year} ▾
        </button>
        <button
          aria-label="Next month"
          disabled={month === "9999-12"}
          onClick={() => choose(m === 12 ? key(year + 1, 0) : key(year, m))}
        >
          ›
        </button>
      </div>
      {picker !== null && (
        <div className="bp-picker">
          <button
            aria-label="Previous year"
            disabled={picker === 1}
            onClick={() => setPicker(picker - 1)}
          >
            ‹
          </button>
          <strong>{picker}</strong>
          <button
            aria-label="Next year"
            disabled={picker === 9999}
            onClick={() => setPicker(picker + 1)}
          >
            ›
          </button>
          {months.map((name, i) => (
            <button
              key={name}
              aria-pressed={key(picker, i) === month}
              onClick={() => choose(key(picker, i))}
            >
              {name.slice(0, 3)}
            </button>
          ))}
          <button onClick={() => choose(current())}>Current month</button>
        </div>
      )}
    </fieldset>
  );
}

function Bar({ rate }: { rate: number }) {
  return (
    <div className="bp-track" aria-hidden="true">
      <div style={{ width: Math.min(rate, 100) + "%" }} />
    </div>
  );
}
function Summary({
  plan,
  month,
  update,
  busy,
  setBusy,
}: {
  plan: Plan;
  month: string;
  update: (p: Plan) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
}) {
  const { currency, scale, lines } = plan;
  const money = formatter(currency, scale);
  const [editing, setEditing] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const normalized = amount.trim().replace(",", ".");
  const ok = valid(normalized, scale);
  const rows = lines.map((line) => ({
    ...line,
    used: units(line.spent, scale),
    cap: units(line.limit, scale),
  }));
  const total = rows.reduce((a, b) => a + b.cap, 0n);
  const spent = rows.reduce((a, b) => a + b.used, 0n);
  const overall = progress(spent, total);
  const limited = rows.filter((l) => l.cap > 0n);
  function edit(line?: Line) {
    setEditing(line?.id ?? "");
    setAmount(line?.limit ?? "");
    setError("");
  }
  async function save(value: string | null) {
    setBusy(true);
    setError("");
    try {
      update(
        await request(month, currency, undefined, {
          id: editing,
          amount: value,
          token: plan.csrfToken,
        }),
      );
      edit();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save changes.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {plan.inherited && (
        <small>
          Limits carried forward from your last budget. Edit a limit to
          customize this month.
        </small>
      )}
      {total > 0n ? (
        <>
          <div className="bp-metrics">
            {["Total Budget", "Total Spent", "Remaining", "Utilization"].map(
              (title, i) => (
                <article key={title} className={i >= 2 ? overall.tone : ""}>
                  <small>{title}</small>
                  <strong>
                    {
                      [
                        money(total),
                        money(spent),
                        money(total - spent),
                        Math.round(overall.rate) + "%",
                      ][i]
                    }
                  </strong>
                </article>
              ),
            )}
          </div>
          <article className={"bp-overall " + overall.tone}>
            <div className="bp-row">
              <div>
                <h2>Overall Budget</h2>
                {money(spent)} of {money(total)} used
              </div>
              <b>{Math.round(overall.rate)}% used</b>
            </div>
            <Bar rate={overall.rate} />
            <div className="bp-row">
              <small>{money(0n)}</small>
              <small>{money(total)}</small>
            </div>
            {spent > total && <b>{money(spent - total)} over budget</b>}
          </article>
        </>
      ) : (
        <article>
          <h2>Set up your {months[Number(month.slice(5)) - 1]} budget</h2>
          <p>
            Set a limit for each category you want to track. Your total updates
            automatically.
          </p>
          <div className="bp-row">
            <strong>Total budget {money(0n)}</strong>
            <span>Spent {money(spent)}</span>
          </div>
        </article>
      )}
      <section>
        <h2>Category Budgets</h2>
        {!rows.length && <a href="/categories">Add an expense category</a>}
        {rows.map((l) => {
          const { status, tone, rate } = progress(l.used, l.cap);
          return (
            <article key={l.id} className={tone}>
              <div className="bp-row">
                <div className="bp-name">
                  <i style={{ backgroundColor: l.color }} />
                  <strong>
                    {l.name}
                    {l.archived ? " (archived)" : ""}
                  </strong>
                  {status && <b>{status}</b>}
                </div>
                <div className="bp-values">
                  <strong>{money(l.used)}</strong>
                  {editing !== l.id && (!l.archived || l.limit) && (
                    <button
                      disabled={busy}
                      aria-label={
                        (l.limit ? "Edit" : "Set") + " limit for " + l.name
                      }
                      onClick={() => edit(l)}
                    >
                      {l.limit ? "/ " + money(l.cap) : "Set limit"}
                    </button>
                  )}
                </div>
              </div>
              {editing === l.id ? (
                <form
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && !busy) edit();
                  }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (ok && !busy) void save(normalized);
                  }}
                >
                  {!l.archived && (
                    <>
                      <label htmlFor={"limit-" + l.id}>
                        {l.name} limit · {currency}
                      </label>
                      <input
                        id={"limit-" + l.id}
                        autoFocus
                        inputMode="decimal"
                        disabled={busy}
                        value={amount}
                        aria-invalid={!ok}
                        onChange={(e) => {
                          setAmount(e.target.value);
                          setError("");
                        }}
                      />
                      {ok ? (
                        <strong>
                          New total:{" "}
                          {money(total - l.cap + units(normalized, scale))}
                        </strong>
                      ) : (
                        <span>
                          Enter a positive amount with up to {scale} decimal
                          places.
                        </span>
                      )}
                    </>
                  )}
                  <div className="bp-actions">
                    {l.limit && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => save(null)}
                      >
                        Remove limit
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => edit()}
                    >
                      Cancel
                    </button>
                    {!l.archived && (
                      <button className="bp-save" disabled={busy || !ok}>
                        Save
                      </button>
                    )}
                  </div>
                  {error && <div role="alert">{error}</div>}
                </form>
              ) : (
                l.cap > 0n && (
                  <>
                    <Bar rate={rate} />
                    <div className="bp-row">
                      <small>
                        {l.used > l.cap
                          ? money(l.used - l.cap) + " over"
                          : money(l.cap - l.used) + " remaining"}
                      </small>
                      <small>{Math.round(rate)}% used</small>
                    </div>
                  </>
                )
              )}
            </article>
          );
        })}
      </section>
      {!!limited.length && (
        <article className="bp-note">
          <strong>
            {limited.filter((l) => l.used <= l.cap).length} of {limited.length}{" "}
            categories on track
          </strong>
          <div>
            Select a category limit to edit it. Your monthly budget is the sum
            of all category limits. Total spent includes expenses without
            limits.
          </div>
        </article>
      )}
    </>
  );
}

export function BudgetPlanning() {
  const [month, setMonth] = useState(current);
  const [currency, setCurrency] = useState("");
  const [plan, setPlan] = useState<Plan>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setPlan(undefined);
    setError("");
    request(month, currency, controller.signal)
      .then((p) => {
        if (!controller.signal.aborted) setPlan(p);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [month, currency, retry]);
  return (
    <div className="bp">
      <header className="bp-row">
        <div>
          <h1>Budget Planning</h1>Monthly budget vs. actual
        </div>
        {plan && plan.currencies.length > 1 && (
          <select
            aria-label="Currency"
            disabled={busy}
            value={plan.currency}
            onChange={(e) => setCurrency(e.target.value)}
          >
            {plan.currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
      </header>
      <Calendar month={month} select={setMonth} disabled={busy} />
      {error ? (
        <article role="alert">
          {error} <button onClick={() => setRetry((n) => n + 1)}>Retry</button>
        </article>
      ) : !plan ? (
        <article role="status">Loading budget…</article>
      ) : !plan.currencies.length ? (
        <article>
          <a href="/accounts">Add an account</a> to start planning your budget.
        </article>
      ) : (
        <Summary
          key={month + plan.currency}
          plan={plan}
          update={setPlan}
          month={month}
          busy={busy}
          setBusy={setBusy}
        />
      )}
    </div>
  );
}
