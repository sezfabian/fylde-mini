import { describe, expect, it } from "vitest";
import { nextDispatchDate } from "../src/lib/dispatch";

const XMAS = [
  "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28",
  "2026-12-31", "2027-01-01", "2027-01-02",
];

describe("nextDispatchDate (Part 2)", () => {
  it("same day when approved on a weekday morning (winter, GMT)", () => {
    expect(nextDispatchDate(new Date("2027-01-11T09:00:00Z"))).toBe("2027-01-11");
  });
  it("next day when approved in the afternoon", () => {
    expect(nextDispatchDate(new Date("2027-01-11T12:30:00Z"))).toBe("2027-01-12");
  });
  it("Friday afternoon goes out on Monday", () => {
    expect(nextDispatchDate(new Date("2027-01-15T13:00:00Z"))).toBe("2027-01-18");
  });
  it("weekend approvals go out on Monday", () => {
    expect(nextDispatchDate(new Date("2027-01-16T09:00:00Z"))).toBe("2027-01-18");
  });
  it("skips closure dates", () => {
    expect(nextDispatchDate(new Date("2026-12-22T13:00:00Z"), XMAS)).toBe("2026-12-29");
  });

  it.each([
    ["just before noon GMT", "2027-01-11T11:59:59.999Z", "2027-01-11"],
    ["exactly noon GMT", "2027-01-11T12:00:00Z", "2027-01-12"],
    ["just before noon BST", "2026-07-06T10:59:59.999Z", "2026-07-06"],
    ["exactly noon BST", "2026-07-06T11:00:00Z", "2026-07-07"],
    ["midnight BST", "2026-07-05T23:00:00Z", "2026-07-06"],
    ["Monday after clocks go forward", "2026-03-30T11:00:00Z", "2026-03-31"],
    ["Monday after clocks go back", "2026-10-26T11:00:00Z", "2026-10-26"],
    ["leap day", "2028-02-28T12:00:00Z", "2028-02-29"],
  ])("handles %s", (_, approvedAt, expected) => {
    expect(nextDispatchDate(new Date(approvedAt))).toBe(expected);
  });

  it("skips a closed morning and subsequent closures across New Year", () => {
    expect(nextDispatchDate(new Date("2026-12-31T09:00:00Z"), XMAS)).toBe("2027-01-04");
  });
});
