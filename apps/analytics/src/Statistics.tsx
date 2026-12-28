import { useEffect, useId, useState } from "react";
import {
  loadLedger,
  moneyFormatter,
  periods,
  summarize,
  type Ledger,
  type Row,
} from "./statisticsData";
import "./statistics.css";

const percent = (rate: number | null) =>
  rate === null ? "—" : Math.round(rate) + "%";
const shortMonth = (date: Date) =>
  date.toLocaleString("en-US", { month: "short" });
const colors = ["#6366f1", "#94a3b8", "#ef4444", "#40c79a", "#10b981"];

function Chart({
  rows,
  scale,
  code,
  savings = false,
}: {
  rows: Row[];
  scale: number;
  code: string;
  savings?: boolean;
}) {
  const id = useId();
  const values = rows.map((r) => r.rate);
  const min = savings
    ? Math.floor(Math.min(0, ...values.map((v) => v ?? 0)) / 20) * 20
    : 0;
  const max = savings
    ? Math.max(20, Math.ceil(Math.max(...values.map((v) => v ?? 0)) / 20) * 20)
    : Math.max(
        1,
        ...rows.flatMap((r) => [Number(r.income), Number(r.expense)]),
      );
  const axis = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: code,
    notation: "compact",
    maximumSignificantDigits: 3,
  });
  const x = (i: number) => ((i + 0.5) * 100) / rows.length;
  const y = (v: number) => (100 * (max - v)) / (max - min);
  return (
    <div className="st-chart" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => {
        const value = max - (i * (max - min)) / 4;
        return (
          <div key={i} className="st-grid" style={{ top: i * 25 + "%" }}>
            <span>
              {savings ? percent(value) : axis.format(value / 10 ** scale)}
            </span>
          </div>
        );
      })}
      {rows.map((r, i) => (
        <div key={i} className="st-group">
          {!savings && (
            <>
              <i style={{ height: 100 - y(Number(r.income)) + "%" }} />
              <i style={{ height: 100 - y(Number(r.expense)) + "%" }} />
            </>
          )}
          <span>{shortMonth(r.date)}</span>
        </div>
      ))}
      {savings && (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id={id} x2="0" y2="1">
              <stop stopColor="#6366f1" stopOpacity=".32" />
              <stop offset="1" stopColor="#6366f1" stopOpacity=".03" />
            </linearGradient>
          </defs>
          {values.map((v, i) => {
            const prev = values[i - 1];
            if (v == null || prev == null) return null;
            const middle = (x(i - 1) + x(i)) / 2;
            const line = `M${x(i - 1)} ${y(prev)} C${middle} ${y(prev)} ${middle} ${y(v)} ${x(i)} ${y(v)}`;
            return (
              <g key={i}>
                <path
                  fill={`url(#${id})`}
                  d={line + ` V${y(0)} H${x(i - 1)} Z`}
                />
                <path
                  d={line}
                  stroke="#6366f1"
                  strokeWidth="3"
                  vectorEffect="non-scaling-stroke"
                  fill="none"
                />
              </g>
            );
          })}
        </svg>
      )}
      {savings &&
        values.map(
          (v, i) =>
            v !== null && (
              <b key={i} style={{ left: x(i) + "%", top: y(v) + "%" }} />
            ),
        )}
    </div>
  );
}

function Report({ data }: { data: Ledger }) {
  const currencies = [...new Set(data.accounts.map((a) => a.currency))];
  const [code, setCode] = useState(currencies[0]);
  const [period, setPeriod] = useState("YTD");
  const now = new Date();
  const options = periods(now);
  if (!code) return <article>Add an account to see statistics.</article>;
  const scale = data.currencies[code];
  const money = moneyFormatter(code, scale);
  const { rows, total, top } = summarize(data, code, options[period] ?? 0, now);
  const cards = [
    ["Total Income", money(total.income)],
    ["Total Expenses", money(total.expense)],
    ["Net Savings", money(total.savings)],
    ["Savings Rate", percent(total.rate)],
  ];
  return (
    <>
      <header>
        <div>
          <h1>Statistics</h1>Financial analytics &amp; insights
        </div>
        <div className="st-controls">
          <select
            aria-label="Currency"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          >
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <div role="group" aria-label="Period">
            {Object.keys(options).map((p) => (
              <button
                key={p}
                aria-pressed={period === p}
                onClick={() => setPeriod(p)}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      </header>
      {!total.income && !total.expense && (
        <div role="status">
          No income or expenses for this period in {code}.
        </div>
      )}
      <div className="st-cards">
        {cards.map(([label, value]) => (
          <article key={label}>
            {label}
            <strong>{value}</strong>
          </article>
        ))}
      </div>
      <article>
        <h2>Income vs Expenses</h2>Monthly comparison
        <Chart {...{ rows, code, scale }} />
        <div className="st-legend">
          <span>Income</span>
          <span>Expenses</span>
        </div>
      </article>
      <div className="st-pair">
        <article>
          <h2>Savings Rate</h2>% of income saved each month
          {rows.some((r) => r.rate !== null) ? (
            <Chart {...{ rows, code, scale }} savings />
          ) : (
            <p>No income to calculate savings rate.</p>
          )}
        </article>
        <article>
          <h2>Top Expense Categories</h2>
          {now.toLocaleString("en-US", { month: "long", year: "numeric" })}
          {!top.length && <p>No expenses this month.</p>}
          {top.map((c, i) => (
            <div key={c.id} className="st-rank">
              <div>
                #{i + 1}
                <i style={{ background: colors[i] }} />
                <span>{c.name}</span>
                <b>{money(c.amount)}</b>
              </div>
              <div>
                <div
                  style={{
                    background: colors[i],
                    width:
                      (100 * Number(c.amount)) / Number(top[0].amount) + "%",
                  }}
                />
              </div>
            </div>
          ))}
        </article>
      </div>
      <article>
        <h2>Monthly Summary Table</h2>
        <div className="st-scroll" tabIndex={0}>
          <table aria-label="Monthly summary">
            <thead>
              <tr>
                {["Month", "Income", "Expenses", "Savings", "Rate"].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date.getMonth()}>
                  <th scope="row">
                    {shortMonth(r.date)} {r.date.getFullYear()}
                  </th>
                  <td>
                    {r.income > 0n ? "+" : ""}
                    {money(r.income)}
                  </td>
                  <td>{money(r.expense)}</td>
                  <td>{money(r.savings)}</td>
                  <td>
                    <span>{percent(r.rate)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </>
  );
}

export function Statistics() {
  const [data, setData] = useState<Ledger>();
  const [error, setError] = useState("");
  const [revision, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    loadLedger(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [revision]);
  return (
    <section className="ledger-statistics">
      {error ? (
        <article role="alert">
          {error}{" "}
          <button
            onClick={() => {
              setError("");
              retry(revision + 1);
            }}
          >
            Retry
          </button>
        </article>
      ) : data ? (
        <Report data={data} />
      ) : (
        <article role="status">Loading statistics…</article>
      )}
    </section>
  );
}
export default Statistics;
