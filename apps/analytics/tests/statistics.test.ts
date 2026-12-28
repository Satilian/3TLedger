import test from "node:test";
import assert from "node:assert/strict";
import {
  moneyFormatter,
  periods,
  summarize,
  type Ledger,
} from "../src/statisticsData.ts";

const now = new Date(2026, 7, 15);
const entry = {
  accountId: "a",
  type: "expense" as const,
  date: "2026-08-01",
  categoryId: "housing",
  amount: "1.01",
};
function report(operations: Ledger["operations"], start = 6, code = "USD") {
  return summarize(
    {
      accounts: [
        { id: "a", currency: "USD" },
        { id: "b", currency: "JPY" },
      ],
      currencies: { USD: 2, JPY: 0 },
      categories: [{ id: "housing", name: "Housing" }],
      operations,
    },
    code,
    start,
    now,
  );
}
test("calendar periods include empty months and reset in January", () => {
  assert.deepEqual(periods(now), { "This Month": 7, "Q3 2026": 6, YTD: 0 });
  assert.deepEqual(periods(new Date(2027, 0, 1)), {
    "This Month": 0,
    "Q1 2027": 0,
    YTD: 0,
  });
  const { rows, total } = report([], 0);
  assert.equal(rows.length, 8);
  assert.equal(total.rate, null);
  assert.equal(rows[0].income, 0n);
});
test("includes today and excludes future dates and previous periods", () => {
  const ops = [
    "2025-08-01",
    "2026-06-30",
    "2026-07-01",
    "2026-08-15",
    "2026-08-16",
  ].map((date) => ({ ...entry, date }));
  assert.equal(report(ops).total.expense, 202n);
  assert.equal(report(ops, 7).total.expense, 101n);
  assert.equal(report(ops, 0).total.expense, 303n);
});
test("separates currencies and ignores transfers", () => {
  const ops: Ledger["operations"] = [
    entry,
    { ...entry, type: "transfer" },
    { ...entry, accountId: "b", amount: "900" },
  ];
  assert.equal(report(ops).total.expense, 101n);
  assert.equal(report(ops, 6, "JPY").total.expense, 900n);
});
test("rate uses total income and handles losses and months without income", () => {
  const { rows, total } = report([
    entry,
    { ...entry, date: "2026-07-01", amount: "0.99" },
    { ...entry, type: "income", amount: "1" },
  ]);
  assert.equal(rows[0].rate, null);
  assert.equal(rows[1].rate, -1);
  assert.deepEqual(total, {
    income: 100n,
    expense: 200n,
    savings: -100n,
    rate: -100,
  });
});
test("ranks five current month expense categories after aggregation", () => {
  const { top } = report([
    entry,
    entry,
    { ...entry, date: "2026-07-31", categoryId: "old", amount: "500" },
    ...[1, 2, 3, 4, 5, 6].map((n) => ({
      ...entry,
      categoryId: String(n),
      amount: String(n),
    })),
  ]);
  assert.deepEqual(
    top.map((c) => c.id),
    ["6", "5", "4", "3", "housing"],
  );
  assert.equal(top[4].name, "Housing");
  assert.equal(top[4].amount, 202n);
});
test("formats minor units without floating point conversion", () => {
  assert.equal(
    moneyFormatter("USD", 2)(-9007199254740993n),
    "−$90,071,992,547,409.93",
  );
  assert.equal(moneyFormatter("JPY", 0)(900n), "¥900");
});
