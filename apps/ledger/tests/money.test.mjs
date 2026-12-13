import { test } from "node:test";
import assert from "node:assert/strict";
import { totals, units, format } from "../src/money.ts";

test("exact monetary formatting across currency scales", () => {
  assert.equal(format(units("-0.01", 2), "USD", 2), "−0.01 USD");
  assert.equal(format(units("1000", 0), "JPY", 0), "1,000 JPY");
  assert.equal(format(units("1.2", 3), "KWD", 3), "1.200 KWD");
  assert.throws(() => units("0.001", 2));
});

test("exclude archives and separate currencies without losing minor units", () => {
  const groups = totals(
    [
      { currency: "USD", balance: "9999999999999999.99", archivedAt: null },
      { currency: "USD", balance: "-0.01", archivedAt: null },
      { currency: "JPY", balance: "41", archivedAt: null },
      { currency: "JPY", balance: "10", archivedAt: "2026-01-02" },
    ],
    { USD: 2, JPY: 0 },
  );
  const { assets, liabilities } = groups.get("USD");
  assert.equal(assets - liabilities, 999999999999999998n);
  assert.equal(groups.get("JPY").assets, 41n);
});
