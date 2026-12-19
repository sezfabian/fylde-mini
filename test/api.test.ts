import { beforeEach, describe, expect, it } from "vitest";
import { app, WEBHOOK_SECRET } from "../src/app";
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
    const order1 = (await res1.json()) as { data: { id: number; total: string } };
    expect(order1.data.total).toBe("203.99");

    dispatchOrder(order1.data.id, new Date());

    const res2 = await post(
      "/orders",
      { lines: [{ productId: 2, quantity: 1 }] },
      { "x-user-id": "u_bob" },
    );
    expect(res2.status).toBe(201);
    const order2 = (await res2.json()) as { data: { total: string } };
    expect(order2.data.total).toBe("163.99");
  });

  it("charges the standard price for a returning customer after the lock period", async () => {
    const res1 = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_bob" },
    );
    expect(res1.status).toBe(201);
    const order1 = (await res1.json()) as { data: { id: number; total: string } };
    expect(order1.data.total).toBe("153.99");

    dispatchOrder(order1.data.id, new Date(Date.now() - 26 * 24 * 60 * 60 * 1000));

    const res2 = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_bob" },
    );
    expect(res2.status).toBe(201);
    const order2 = (await res2.json()) as { data: { total: string } };
    expect(order2.data.total).toBe("153.99");
  });

  it("uses the latest single-pen dispatch even when it belongs to the middle order", async () => {
    const first = await createOrder("u_bob");
    const second = await createOrder("u_bob");
    const third = await createOrder("u_bob");

    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    dispatchOrder(first, new Date(now - 27 * day));
    dispatchOrder(third, new Date(now - 26 * day));
    dispatchOrder(second, new Date(now - 24 * day));

    const res = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_bob" },
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ data: { total: "113.99" } });
  });
});

function dispatchOrder(id: number, dispatchedAt: Date) {
  const order = db.orders.find((o) => o.id === id);
  if (!order) throw new Error(`Missing order ${id}`);
  order.status = "dispatched";
  order.dispatchedAt = dispatchedAt;
}

async function createOrder(userId: string) {
  const res = await post(
    "/orders",
    { lines: [{ productId: 1, quantity: 1 }] },
    { "x-user-id": userId },
  );
  expect(res.status).toBe(201);
  const { data } = (await res.json()) as { data: { id: number } };
  return data.id;
}

async function sendPayment(
  orderId: number,
  paymentId: string,
  status: "paid" | "failed" = "paid",
) {
  const res = await post(
    "/webhooks/payment",
    { orderId, paymentId, status },
    { "x-webhook-secret": WEBHOOK_SECRET },
  );
  expect(res.status).toBe(200);
}

describe("Payment webhooks", () => {
  async function paidOrder() {
    const id = await createOrder("u_alice");
    await sendPayment(id, "pay_1");
    const order = db.orders.find((o) => o.id === id);
    if (!order) throw new Error("Created order missing");
    expect(order).toMatchObject({ status: "paid", paymentId: "pay_1" });
    return order;
  }

  async function dispatchedOrder() {
    const order = await paidOrder();
    order.status = "dispatched";
    order.dispatchedAt = new Date();
    return order;
  }

  it.each(["u_alice", "u_bob"])(
    "rejects reuse of a payment ID on another order for %s",
    async (userId) => {
      const original = await paidOrder();
      const orderId = await createOrder(userId);
      const res = await post(
        "/webhooks/payment",
        { orderId, paymentId: "pay_1", status: "paid" },
        { "x-webhook-secret": WEBHOOK_SECRET },
      );

      expect(res.status).toBe(400);
      expect(original).toMatchObject({ status: "paid", paymentId: "pay_1" });
      expect(db.orders.find((o) => o.id === orderId)).toMatchObject({
        status: "pending",
        paymentId: null,
      });
      expect(db.users.find((u) => u.id === "u_alice")?.credit).toBe("0.00");
    },
  );

  it("preserves the original payment ID on duplicate payment", async () => {
    const order = await paidOrder();
    await sendPayment(order.id, "pay_1");
    expect(order.paymentId).toBe("pay_1");
  });

  it("preserves dispatched status on duplicate payment", async () => {
    const order = await dispatchedOrder();
    await sendPayment(order.id, "pay_1");
    expect(order.status).toBe("dispatched");
  });

  it("preserves paid status when a failed webhook arrives after payment", async () => {
    const order = await paidOrder();
    await sendPayment(order.id, "pay_1", "failed");
    expect(order.status).toBe("paid");
  });

  it("rejects a different payment ID after dispatch without changing the order", async () => {
    const order = await dispatchedOrder();
    const res = await post(
      "/webhooks/payment",
      { orderId: order.id, paymentId: "pay_2", status: "paid" },
      { "x-webhook-secret": WEBHOOK_SECRET },
    );
    expect(res.status).toBe(400);
    expect(order).toMatchObject({ status: "dispatched", paymentId: "pay_1" });
  });
});

describe("Referral rewards", () => {
  const aliceCredit = () => db.users.find((u) => u.id === "u_alice")?.credit;

  it("awards £5 when the referred customer's first order is paid", async () => {
    const orderId = await createOrder("u_bob");
    expect(aliceCredit()).toBe("0.00");

    await sendPayment(orderId, "pay_1");
    expect(aliceCredit()).toBe("5.00");
  });

  it("does not award credit for a failed payment", async () => {
    const orderId = await createOrder("u_bob");
    await sendPayment(orderId, "pay_1", "failed");
    expect(aliceCredit()).toBe("0.00");
  });

  it("awards credit only once for duplicate payment webhooks", async () => {
    const orderId = await createOrder("u_bob");
    await sendPayment(orderId, "pay_1");
    await sendPayment(orderId, "pay_1");
    expect(aliceCredit()).toBe("5.00");
  });

  it("does not award additional credit for subsequent orders", async () => {
    await sendPayment(await createOrder("u_bob"), "pay_1");
    await sendPayment(await createOrder("u_bob"), "pay_2");
    expect(aliceCredit()).toBe("5.00");
  });

  it("awards credit immediately and only once when the second order is paid first", async () => {
    const first = await createOrder("u_bob");
    const second = await createOrder("u_bob");

    await sendPayment(second, "pay_2");
    expect(aliceCredit()).toBe("5.00");

    await sendPayment(first, "pay_1");
    expect(aliceCredit()).toBe("5.00");
  });

  it("does not award credit for a customer without a referrer", async () => {
    await sendPayment(await createOrder("u_alice"), "pay_1");
    for (const user of db.users) {
      expect(user.credit).toBe("0.00");
    }
  });
});

describe("GET /orders/:id", () => {
  function getOrder(id: number, userId?: string) {
    return app.request(`/orders/${id}`, {
      headers: userId ? { "x-user-id": userId } : {},
    });
  }

  it("allows a customer to retrieve their own order", async () => {
    const id = await createOrder("u_alice");
    const res = await getOrder(id, "u_alice");

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { id, userId: "u_alice" } });
  });

  it("prevents access to another customer's order", async () => {
    const id = await createOrder("u_alice");
    const res = await getOrder(id, "u_bob");

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });

  it("rejects unauthenticated requests", async () => {
    const id = await createOrder("u_alice");
    const res = await getOrder(id);

    expect(res.status).toBe(401);
  });

  it("rejects unknown users", async () => {
    const id = await createOrder("u_alice");
    const res = await getOrder(id, "u_unknown");

    expect(res.status).toBe(401);
  });

  it("returns 404 for a non-existent order", async () => {
    const res = await getOrder(999, "u_alice");

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });
});
