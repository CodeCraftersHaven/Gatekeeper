import { strict as assert } from "node:assert";
import { test } from "node:test";
import { getHoliday } from "../src/lib/holidayTheme.ts";

test("shows each holiday for the preceding six days and the holiday itself", () => {
  const cases = [
    ["new-year", 2027, 0, 1],
    ["valentines", 2027, 1, 14],
    ["easter", 2027, 2, 28],
    ["halloween", 2027, 9, 31],
    ["thanksgiving", 2027, 10, 25],
    ["christmas", 2027, 11, 25],
  ] as const;

  for (const [holiday, year, month, day] of cases) {
    assert.equal(getHoliday(new Date(year, month, day - 7)), holiday === "new-year" ? "christmas" : null, holiday);
    assert.equal(getHoliday(new Date(year, month, day - 6)), holiday);
    assert.equal(getHoliday(new Date(year, month, day)), holiday);
    assert.equal(getHoliday(new Date(year, month, day + 1)), holiday === "christmas" ? "new-year" : null, holiday);
  }
});

test("uses the correct moving dates for Easter and US Thanksgiving", () => {
  assert.equal(getHoliday(new Date(2026, 3, 5)), "easter");
  assert.equal(getHoliday(new Date(2026, 10, 26)), "thanksgiving");
  assert.equal(getHoliday(new Date(2028, 3, 16)), "easter");
  assert.equal(getHoliday(new Date(2028, 10, 23)), "thanksgiving");
});

test("uses local calendar dates across the New Year", () => {
  assert.equal(getHoliday(new Date(2026, 11, 26, 23, 59)), "new-year");
  assert.equal(getHoliday(new Date(2027, 0, 1, 23, 59)), "new-year");
  assert.equal(getHoliday(new Date(2027, 0, 2)), null);
});
