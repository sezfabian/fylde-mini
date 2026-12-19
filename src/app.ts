import { Hono } from "hono";
import { z } from "zod";
import Decimal from "decimal.js";
import { DELIVERY_FEE, db } from "./db";
import {
  computeTotals,
  isPriceLockActive,
  lastSinglePenDispatch,
  unitPriceFor,
} from "./lib/pricing";
import type { Order, OrderLine } from "./types";

type Env = { Variables: { userId: string } };

export const app = new Hono<Env>();

/** Referrer reward: GBP 5 credit on the friend's first successful payment. */
const REFERRAL_REWARD = 5;
/** Shared secret the payment provider sends with every webhook (mock). */
export const WEBHOOK_SECRET = "test-secret";

// Auth (mock): the logged-in user's id arrives in the x-user-id header
app.use("/orders/*", async (c, next) => {
  const userId = c.req.header("x-user-id");
  if (!userId || !db.users.some((u) => u.id === userId)) {
    return c.json({ error: "Unauthorised" }, 401);
  }
  c.set("userId", userId);
  await next();
});
app.use("/orders", async (c, next) => {
  const userId = c.req.header("x-user-id");
  if (!userId || !db.users.some((u) => u.id === userId)) {
    return c.json({ error: "Unauthorised" }, 401);
  }
  c.set("userId", userId);
  await next();
});

// Products
app.get("/products", (c) => c.json({ data: db.products }));

// Place an order
const createOrderSchema = z.object({
  lines: z
    .array(
      z.object({
        productId: z.number(),
        quantity: z.number().int().min(1),
      }),
    )
    .min(1),
});

app.post("/orders", async (c) => {
  const userId = c.get("userId");
  const parsed = createOrderSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Invalid body" }, 400);

  const history = db.orders.filter((o) => o.userId === userId);
  const lockActive = isPriceLockActive(
    lastSinglePenDispatch(history, db.products),
    new Date(),
  );

  const lines: OrderLine[] = [];
  for (const l of parsed.data.lines) {
    const product = db.products.find((p) => p.id === l.productId);
    if (!product) return c.json({ error: `Unknown product ${l.productId}` }, 400);
    lines.push({
      productId: product.id,
      quantity: l.quantity,
      unitPrice: unitPriceFor(product, lockActive),
    });
  }

  const totals = computeTotals(lines, db.products, DELIVERY_FEE);
  const order: Order = {
    id: db.nextOrderId++,
    userId,
    status: "pending",
    lines,
    ...totals,
    createdAt: new Date(),
    dispatchedAt: null,
    paymentId: null,
  };
  db.orders.push(order);
  return c.json({ data: order }, 201);
});

// View one order
app.get("/orders/:id", (c) => {
  const userId = c.get("userId");
  const id = Number(c.req.param("id"));
  const order = db.orders.find((o) => o.id === id && o.userId === userId);
  if (!order) return c.json({ error: "Not found" }, 404);
  return c.json({ data: order });
});

// Payment provider webhook
// Providers retry webhooks (timeouts, network errors), so the same event can
// arrive more than once.
const webhookSchema = z.object({
  orderId: z.number(),
  paymentId: z.string().min(1),
  status: z.enum(["paid", "failed"]),
});

app.post("/webhooks/payment", async (c) => {
  if (c.req.header("x-webhook-secret") !== WEBHOOK_SECRET) {
    return c.json({ error: "Unauthorised" }, 401);
  }
  const parsed = webhookSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Invalid body" }, 400);

  const order = db.orders.find((o) => o.id === parsed.data.orderId);
  if (!order) return c.json({ error: "Not found" }, 404);

  if (parsed.data.status === "paid") {
    // Ignore duplicate payment events for the same order (idempotency)
    if (order.paymentId !== null) {
      if (order.paymentId === parsed.data.paymentId) {
        return c.json({ ok: true });
      }

      return c.json(
        { error: "Order already paid with a different paymentId" },
        400,
      );
    }

    if (db.orders.some((o) => o.paymentId === parsed.data.paymentId)) {
      return c.json({ error: "Payment ID already used by another order" }, 400);
    }

    // Check before recording this payment. Dispatched orders still count.
    const isFirstPayment = !db.orders.some(
      (o) => o.userId === order.userId && o.paymentId !== null,
    );

    order.status = "paid";
    order.paymentId = parsed.data.paymentId;

    const customer = db.users.find((u) => u.id === order.userId);
    if (isFirstPayment && customer?.referredBy) {
      const referrer = db.users.find((u) => u.id === customer.referredBy);
      if (referrer) {
        referrer.credit = Decimal(referrer.credit).plus(REFERRAL_REWARD).toFixed(2);
      }
    }
  }
  return c.json({ ok: true });
});
