import { describe, expect, it } from "vitest";
import { db, resetDb } from "../src/db";
import { computeTotals, isPriceLockActive } from "../src/lib/pricing";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2027-01-20T10:00:00Z");

describe("isPriceLockActive", () => {
  it("is off when there was no previous single pen", () => {
    expect(isPriceLockActive(null, now)).toBe(false);
  });
  it("is on 24 days after dispatch", () => {
    expect(isPriceLockActive(new Date(now.getTime() - 24 * DAY), now)).toBe(true);
  });
  it.each([
    ["one millisecond before expiry", 25 * DAY - 1, true],
    ["exactly 25 days after dispatch", 25 * DAY, false],
    ["one millisecond after expiry", 25 * DAY + 1, false],
  ] as const)("checks the price lock %s", (_, elapsed, expected) => {
    const dispatched = new Date(now.getTime() - elapsed);
    expect(isPriceLockActive(dispatched, now)).toBe(expected);
  });
  it("is off 25 days and 1 hour after dispatch", () => {
    const dispatched = new Date(now.getTime() - 25 * DAY - 60 * 60 * 1000);
    expect(isPriceLockActive(dispatched, now)).toBe(false);
  });
});

describe("computeTotals", () => {
  resetDb();

  it("adds delivery to a zero-VAT order", () => {
    const t = computeTotals(
      [{ productId: 1, quantity: 1, unitPrice: "109.00" }],
      db.products,
      "4.99",
    );
    expect(t).toEqual({
      subtotal: "109.00",
      vat: "0.00",
      delivery: "4.99",
      total: "113.99",
    });
  });

  it("works out the VAT included in a 20% item", () => {
    const t = computeTotals(
      [{ productId: 3, quantity: 1, unitPrice: "12.00" }],
      db.products,
      "4.99",
    );
    expect(t.vat).toBe("2.00");
    expect(t.total).toBe("16.99");
  });

  it("works out the VAT included in multiple items with different rates", () => {
    const t = computeTotals(
      [
        { productId: 1, quantity: 1, unitPrice: "109.00" },
        { productId: 3, quantity: 2, unitPrice: "12.00" },
      ],
      db.products,
      "4.99",
    );
    expect(t.vat).toBe("4.00");
    expect(t.total).toBe("137.99");
  });

  
});
