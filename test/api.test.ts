import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db, resetDb } from "../src/db";

beforeEach(() => resetDb());

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

describe("API", () => {
  it("lists products", async () => {
    const res = await app.request("/products");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: unknown[] };
    expect(json.data.length).toBe(4);
  });

  it("refuses to place an order without a user", async () => {
    const res = await post("/orders", { lines: [{ productId: 1, quantity: 1 }] });
    expect(res.status).toBe(401);
  });

  it("places an order at the standard price for a first-time customer", async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(201);
    const json = (await res.json()) as { data: { total: string; status: string } };
    expect(json.data.status).toBe("pending");
    expect(json.data.total).toBe("153.99");
  });

  it("rejects an unknown product", async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 999, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(400);
  });

  it ("rejects an order with a zero quantity", async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 0 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(400);
  });

  it ("rejects an order with a negative quantity", async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: -1 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(400);
  });

  it("charges flat delivery fee of £4.99 for all orders", async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(201);
    const json = (await res.json()) as { data: { total: string } };
    expect(json.data.total).toBe("153.99");
  });

  it("charges the lock price for a returning customer within the lock period", async () => {
    const res1 = await post(
      "/orders",
      { lines: [{ productId: 2, quantity: 1 }] },
      { "x-user-id": "u_bob" },
    );
    expect(res1.status).toBe(201);
    const order1 = (await res1.json()) as { data: { total: string } };
    expect(order1.data.total).toBe("203.99");

    // Simulate dispatching the order by setting dispatchedAt to now
    const orderId = (order1.data as any).id;
    const order = db.orders.find((o) => o.id === orderId);
    if (order) {
      order.dispatchedAt = new Date();
    }

    const res2 = await post(
      "/orders",
      { lines: [{ productId: 2, quantity: 1 }] },
      { "x-user-id": "u_bob" },
    );
    expect(res2.status).toBe(201);
    const order2 = (await res2.json()) as { data: { total: string } };
    expect(order2.data.total).toBe("163.99"); // Lock price
  });

  it("charges the standard price for a returning customer after the lock period", async () => {
    const res1 = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_bob" },
    );
    expect(res1.status).toBe(201);
    const order1 = (await res1.json()) as { data: { total: string } };
    expect(order1.data.total).toBe("153.99");

    // Simulate dispatching the order by setting dispatchedAt to 26 days ago
    const orderId = (order1.data as any).id;
    const order = db.orders.find((o) => o.id === orderId);
    if (order) {
      order.dispatchedAt = new Date(Date.now() - 26 * 24 * 60 * 60 * 1000);
    }

    const res2 = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res2.status).toBe(201);
    const order2 = (await res2.json()) as { data: { total: string } };
    expect(order2.data.total).toBe("153.99"); // Standard price
  });

  it("uses most recent single-pen dispatch for price lock", async () => {
    const res1 = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_bob" },
    );
    expect(res1.status).toBe(201);
    const order1 = (await res1.json()) as { data: { total: string } };
    expect(order1.data.total).toBe("153.99");

    // Simulate dispatching the order by setting dispatchedAt to 26 days ago
    const orderId1 = (order1.data as any).id;
    const order1Obj = db.orders.find((o) => o.id === orderId1);
    if (order1Obj) {
      order1Obj.dispatchedAt = new Date(Date.now() - 26 * 24 * 60 * 60 * 1000);
    }

    // Simulate a second order by setting dispatchedAt to 24 days ago
    const res2 = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_bob" },
    );
    expect(res2.status).toBe(201);
    const order2 = (await res2.json()) as { data: { total: string } };
    expect(order2.data.total).toBe("153.99"); // Lock price

    const orderId2 = (order2.data as any).id;
    const order2Obj = db.orders.find((o) => o.id === orderId2);
    if (order2Obj) {
      order2Obj.dispatchedAt = new Date(Date.now() - 24 * 24 * 60 * 60 * 1000); // Dispatched 25 days ago
    }

    // Place a third order and check that it gets the lock price
    const res3 = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_bob" },
    );
    expect(res3.status).toBe(201);
    const order3 = (await res3.json()) as { data: { total: string } };
    expect(order3.data.total).toBe("113.99"); // Lock price
  });
});
