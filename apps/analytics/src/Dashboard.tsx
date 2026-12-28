import { useEffect, useState, useId } from "react";
import { loadOverview, summarize, type Data } from "./overview";
import "./dashboard.css";

export function Dashboard() {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [selected, select] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    loadOverview(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [attempt]);
  const codes = [
    ...new Set(
      data?.accounts.filter((a) => !a.archivedAt).map((a) => a.currency),
    ),
  ];
  const code = selected || codes[0];
  const now = new Date();
  return (
    <div className="financial-overview">
      <header>
        <div>
          <h1>Financial Overview</h1>
          <small>
            {now.toLocaleDateString("en-US", { dateStyle: "long" })} ·{" "}
            {codes.length > 1 ? code + " accounts" : "All accounts"}
          </small>
        </div>
        {codes.length > 1 && (
          <select
            aria-label="Currency"
            value={code}
            onChange={(e) => select(e.target.value)}
          >
            {codes.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
      </header>
      {error ? (
        <div role="alert">
          {error}{" "}
          <button
            onClick={() => {
              setError("");
              retry(attempt + 1);
            }}
          >
            Retry
          </button>
        </div>
      ) : !data ? (
        <div role="status">Loading overview…</div>
      ) : !code ? (
        <a href="/accounts">Add an account to get started</a>
      ) : (
        <Report data={data} code={code} now={now} />
      )}
    </div>
  );
}
export default Dashboard;
type Summary = ReturnType<typeof summarize>;
const short = (date: Date) =>
  date.toLocaleDateString("en-US", { month: "short" });
const palette = [
  "#2563eb",
  "#0d9488",
  "#f59e0b",
  "#8b5cf6",
  "#ef6461",
  "#64748b",
];
function change(value: bigint, previous: bigint) {
  if (!previous) return "";
  const delta = Number(((value - previous) * 1000n) / previous) / 10;
  return (delta > 0 ? "+" : "") + delta.toFixed(1) + "%";
}
function Report({ data, code, now }: { data: Data; code: string; now: Date }) {
  const report = summarize(data, code, now);
  const { months, accounts, worth, money, units, recent, spending } = report;
  const { income, expense } = months[5];
  const month = now.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
  const metrics = [
    [
      "Net Worth",
      money(worth),
      "Across " +
        accounts.length +
        (accounts.length === 1 ? " account" : " accounts"),
      "",
    ],
    ["Monthly Income", money(income), month, change(income, months[4].income)],
    [
      "Monthly Expenses",
      money(expense),
      month,
      change(expense, months[4].expense),
    ],
    ["Net Savings", money(income - expense), "This month", ""],
  ];
  let offset = 0;
  const slices = spending.map(([id, value], i) => {
    const start = offset;
    offset += (Number(value) / Number(expense)) * 100;
    const color = palette[i % palette.length];
    return {
      id,
      value,
      color,
      stop: color + " " + start + "% " + offset + "%",
    };
  });
  return (
    <>
      <div className="metrics">
        {metrics.map(([label, value, hint, trend]) => (
          <section key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
            <small>
              {hint}{" "}
              {trend && <b title="Change from previous month">{trend}</b>}
            </small>
          </section>
        ))}
      </div>
      <div className="panels">
        <Flow report={report} />
        <section>
          <h2>Spending by Category</h2>
          <small>{month}</small>
          {expense === 0n ? (
            <p>No expenses this month.</p>
          ) : (
            <>
              <div
                className="ring"
                aria-hidden
                style={{
                  background:
                    "conic-gradient(" +
                    slices.map((s) => s.stop).join(",") +
                    ")",
                }}
              />
              {slices.map((s) => (
                <div className="slice" key={s.id}>
                  <i style={{ background: s.color }} />
                  {data.names.get(s.id) || "Uncategorized"}
                  <b>{money(s.value)}</b>
                </div>
              ))}
            </>
          )}
        </section>
        <section>
          <header>
            <h2>Recent Transactions</h2>
            <a href="/transactions">View all</a>
          </header>
          {!recent.length && <p>No transactions yet.</p>}
          {recent.map((e) => (
            <div className="item" key={e.id}>
              <em className={e.type}>
                <svg
                  aria-label={e.type}
                  role="img"
                  viewBox="0 0 32 32"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path
                    d={
                      e.type === "transfer"
                        ? "M8 12h16l-4-4 M24 20H8l4 4"
                        : e.type === "income"
                          ? "M22 10L10 22V12M10 22h10"
                          : "M10 22L22 10V20M22 10H12"
                    }
                  />
                </svg>
              </em>
              <div>
                {e.title}
                <small>{e.detail}</small>
              </div>
              <div>
                <b className={e.type}>
                  {e.type === "income" ? "+" : e.type === "expense" ? "−" : ""}
                  {e.value}
                </b>
                <small>
                  {new Date(e.date + "T12:00:00").toLocaleDateString("en-US", {
                    dateStyle: "medium",
                  })}
                </small>
              </div>
            </div>
          ))}
        </section>
        <section>
          <header>
            <h2>Accounts</h2>
            <a href="/accounts">View all</a>
          </header>
          {accounts.map((a) => (
            <div className="item" key={a.id}>
              <div>
                {a.name}
                <small>{a.institution}</small>
              </div>
              <b>{money(units(a.balance))}</b>
            </div>
          ))}
          <div className="item">
            <b>Net Worth</b>
            <b>{money(worth)}</b>
          </div>
        </section>
      </div>
    </>
  );
}
function Flow({ report: { months, money, scale } }: { report: Summary }) {
  const id = useId();
  const max = months.reduce(
    (v, m) => Math.max(v, Number(m.income), Number(m.expense)),
    0,
  );
  return (
    <section>
      <h2>Cash Flow</h2>
      <small>
        {short(months[0].date)} – {short(months[5].date)}{" "}
        {months[5].date.getFullYear()}
      </small>
      <div className="legend">
        <span className="income">● Income</span>{" "}
        <span className="expense">● Expenses</span>
      </div>
      {!max ? (
        <p>No cash flow in this period.</p>
      ) : (
        <>
          <svg
            viewBox="-74 -12 585 204"
            role="img"
            aria-label="Monthly income and expenses"
          >
            {[0, 45, 90, 135, 180].map((y) => (
              <g key={y}>
                <text
                  x="-10"
                  y={y + 5}
                  textAnchor="end"
                  fontSize="16"
                  fill="#64748b"
                >
                  {new Intl.NumberFormat("en-US", {
                    notation: "compact",
                    maximumSignificantDigits: 3,
                  }).format((max * (1 - y / 180)) / 10 ** scale)}
                </text>
                <path
                  d={"M0 " + y + "h500"}
                  stroke="#dbe2ec"
                  strokeDasharray="4 4"
                />
              </g>
            ))}
            {(["income", "expense"] as const).map((key) => {
              const points = months.map((m, i) => [
                i * 100,
                180 - (Number(m[key]) / max) * 180,
              ]);
              const path = "M" + points.join(" L");
              return (
                <g key={key} className={key}>
                  <linearGradient id={id + key} x2="0" y2="1">
                    <stop stopColor="currentColor" stopOpacity=".22" />
                    <stop
                      offset="1"
                      stopColor="currentColor"
                      stopOpacity=".02"
                    />
                  </linearGradient>
                  <path
                    d={path + " L500 180 H0Z"}
                    fill={"url(#" + id + key + ")"}
                  />
                  <path
                    d={path}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                  />
                  {points.map(([x, y], i) => (
                    <circle key={i} cx={x} cy={y} r="4" fill="currentColor">
                      <title>
                        {short(months[i].date)} {key} {money(months[i][key])}
                      </title>
                    </circle>
                  ))}
                </g>
              );
            })}
          </svg>
          <div className="axis">
            {months.map((m) => (
              <span key={m.key}>{short(m.date)}</span>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
