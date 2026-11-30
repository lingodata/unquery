import assert from "node:assert/strict";
import { test } from "node:test";
import { decode as dec } from "@ecson/core";
import { compareValues, typeOf, valuesEqual } from "@unquery/core";
import { isOrderable } from "../src/values.ts";
import { compareTemporalKeys, temporalOrderKey } from "../src/temporal-order.ts";

test("opaque Instant with fraction orders after the whole second", () =>
  assert.equal(compareValues(dec({ $instant: "2024-01-15T00:00:00.5Z" }), dec({ $instant: "2024-01-15T00:00:00Z" })), 1));
test("fractions compare to the nanosecond", () => {
  assert.equal(compareValues(dec({ $instant: "2024-01-15T00:00:00.000000001Z" }), dec({ $instant: "2024-01-15T00:00:00.000000002Z" })), -1);
  assert.equal(compareValues(dec({ $instant: "2024-01-15T00:00:00.5Z" }), dec({ $instant: "2024-01-15T00:00:00.5Z" })), 0);
  assert.equal(compareValues(dec({ $instant: "2024-01-15T00:00:00.12345678Z" }), dec({ $instant: "2024-01-15T00:00:00.1234567Z" })), 1);
});
test("expanded years order", () => {
  assert.equal(compareValues(dec({ $plaindate: "+010000-01-01" }), dec({ $plaindate: "9999-12-31" })), 1);
  assert.equal(compareValues(dec({ $plaindate: "-000001-12-31" }), dec({ $plaindate: "0000-01-01" })), -1);
  assert.equal(compareValues(dec({ $plaindate: "-000002-01-01" }), dec({ $plaindate: "-000001-01-01" })), -1);
});
test("PlainDateTime, PlainTime and PlainYearMonth order", () => {
  assert.equal(compareValues(dec({ $plaindatetime: "2024-01-15T10:00:00" }), dec({ $plaindatetime: "2024-01-15T09:59:59.999" })), 1);
  assert.equal(compareValues(dec({ $plaintime: "09:00:00" }), dec({ $plaintime: "10:00:00" })), -1);
  assert.equal(compareValues(dec({ $plainyearmonth: "2024-02" }), dec({ $plainyearmonth: "2023-12" })), 1);
});
test("calendar-annotated values are not orderable", () => {
  const hebrew = dec({ $plaindate: "2024-01-15[u-ca=hebrew]" });
  assert.equal(isOrderable(hebrew), false);
  assert.equal(compareValues(hebrew, dec({ $plaindate: "2024-01-16" })), undefined);
  assert.equal(isOrderable(dec({ $plaindatetime: "2024-01-15T00:00:00[u-ca=japanese]" })), false);
});
test("PlainMonthDay and calendar durations are not orderable (ORDER_TYPES, S29)", () => {
  for (const v of [dec({ $plainmonthday: "01-15" }), dec({ $duration: "P1M" }), dec({ $duration: "P1Y2D" }), dec({ $duration: "P2W" })]) {
    assert.equal(isOrderable(v), false);
  }
});
test("ZonedDateTime orders by its instant (ORDER_TYPES, S29)", () => {
  const paris = dec({ $zoneddatetime: "2024-01-15T00:00:00+01:00[Europe/Paris]" });
  const utc = dec({ $zoneddatetime: "2024-01-14T23:30:00+00:00[UTC]" });
  assert.ok(isOrderable(paris));
  assert.equal(compareValues(paris, utc), -1);
  assert.equal(compareValues(paris, dec({ $zoneddatetime: "2024-01-14T23:00:00+00:00[UTC]" })), 0);
  assert.equal(valuesEqual(paris, dec({ $zoneddatetime: "2024-01-14T23:00:00+00:00[UTC]" })), false); // equality keeps the zone
  assert.ok(isOrderable(dec({ $zoneddatetime: "2024-01-15T00:00:00+01:00[Europe/Paris][u-ca=hebrew]" })));
});
test("Duration orders by its length, days as 24 hours (ORDER_TYPES, S29)", () => {
  assert.equal(compareValues(dec({ $duration: "P1D" }), dec({ $duration: "PT24H" })), 0);
  assert.equal(compareValues(dec({ $duration: "PT1.5S" }), dec({ $duration: "PT1S" })), 1);
  assert.equal(compareValues(dec({ $duration: "-PT1H" }), dec({ $duration: "PT0S" })), -1);
  assert.equal(valuesEqual(dec({ $duration: "P1D" }), dec({ $duration: "PT24H" })), false); // D28: equality by fields
});
test("opaque values keep their type", () => {
  assert.equal(typeOf(dec({ $plaindate: "2024-01-15" })), "plaindate");
  assert.equal(typeOf(dec({ $instant: "2024-01-15T00:00:00Z" })), "instant");
  assert.equal(typeOf(dec({ $plainmonthday: "01-15" })), "plainmonthday");
});
test("PlainDate is not equal to PlainDateTime", () =>
  assert.equal(valuesEqual(dec({ $plaindate: "2024-01-15" }), dec({ $plaindatetime: "2024-01-15T00:00:00" })), false));
test("Temporal equality is by value", () => {
  assert.ok(valuesEqual(dec({ $plaindate: "2024-01-15" }), dec({ $plaindate: "2024-01-15" })));
  assert.equal(valuesEqual(dec({ $plaindate: "2024-01-15" }), dec({ $plaindate: "2024-01-16" })), false);
  assert.ok(valuesEqual(dec({ $instant: "2024-01-15T00:00:00.5Z" }), dec({ $instant: "2024-01-15T00:00:00.5Z" })));
  assert.equal(valuesEqual(dec({ $instant: "2024-01-15T00:00:00.5Z" }), dec({ $instant: "2024-01-15T00:00:00.25Z" })), false);
  assert.ok(valuesEqual(dec({ $duration: "P1D" }), dec({ $duration: "P1D" })));
  assert.equal(valuesEqual(dec({ $duration: "P1D" }), dec({ $duration: "PT24H" })), false);
});
test("calendar-annotated values equal only by string", () => {
  assert.ok(valuesEqual(dec({ $plaindate: "2024-01-15[u-ca=hebrew]" }), dec({ $plaindate: "2024-01-15[u-ca=hebrew]" })));
  assert.equal(valuesEqual(dec({ $plaindate: "2024-01-15[u-ca=hebrew]" }), dec({ $plaindate: "2024-01-15" })), false);
});
test("order keys", () => {
  assert.deepEqual(temporalOrderKey("PlainDate", "+010000-01-02"), [10000, 1, 2]);
  assert.deepEqual(temporalOrderKey("Instant", "2024-01-15T01:02:03.5Z"), [2024, 1, 15, 1, 2, 3, 500000000]);
  assert.deepEqual(temporalOrderKey("PlainYearMonth", "2024-02"), [2024, 2]);
  assert.equal(temporalOrderKey("PlainDate", "2024-01-15[u-ca=hebrew]"), undefined);
  assert.equal(temporalOrderKey("Duration", "P1D"), undefined);
  assert.equal(compareTemporalKeys([1, 2], [1, 3]), -1);
});

// D30: ECSON only accepts the canonical toString() form; other spellings are malformed on decode.
test("non-canonical Temporal strings are malformed", () => {
  for (const bad of [{ $instant: "2024-01-15T00:00:00.500Z" }, { $instant: "2024-01-15T00:00:00.0Z" }, { $plaindate: "2024-01-15[u-ca=iso8601]" }] as Record<string, string>[]) {
    assert.throws(() => dec(bad), (e: unknown) => (e as { code?: string }).code === "TYPEDEF_VALIDATE");
  }
});
