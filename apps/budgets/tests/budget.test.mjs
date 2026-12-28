import test from "node:test";
import assert from "node:assert/strict";
import { formatter, progress, units, valid } from "../src/budget.ts";

test("money retains precision across currencies", () => {
  assert.equal(units("", 0), 0n);
  assert.equal(units("12.3", 3), 12300n);
  assert.equal(formatter("USD", 2)(-1n), "−$0.01");
  assert.equal(
    formatter("USD", 2)(units("9999999999999999.99", 2)),
    "$9,999,999,999,999,999.99",
  );
  assert.equal(formatter("JPY", 0)(100n), "¥100");
});

test("positive amounts respect currency precision", () => {
  for (const value of ["", "0.00", "1.001", "-1", "1e3", "10000000000000000"]) {
    assert.equal(valid(value, 2), false);
  }
  assert.equal(valid("1.0", 0), false);
  assert.equal(valid("0.001", 3), true);
});

test("thresholds use exact amounts even when percentages round", () => {
  assert.equal(progress(1n, 0n).status, "");
  assert.equal(progress(7999n, 10000n).status, "");
  assert.equal(progress(80n, 100n).status, "Near limit");
  assert.equal(progress(100n, 100n).status, "Limit reached");
  assert.equal(progress(10001n, 10000n).status, "Over budget");
  assert.equal(progress(2800n, 2000n).rate, 140);
});
