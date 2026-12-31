/**
 * Orders list: cancel / mark as fraud many orders at once.
 *   npx tsx --test test/orders-bulk-cancel.test.ts
 */
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { prisma } from "../src/db";
import { closeQueues } from "../src/jobs/queues";

const RUN = Date.now().toString(36);
const PW = "Staff@12345";
let base = "";
let app: http.Server;
const ids: Record<string, string> = {};
class Agent {
  cookies: Record<string, string> = {};
  async req(method: string, path: string, body?: unknown) {
    const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", "X-Requested-With": "crapplet", Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; ") }, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); if (v) this.cookies[k] = v; }
    const t = await res.text();
    let json: any = null;
    try { json = JSON.parse(t); } catch { json = t; }
    return { status: res.status, json };
  }
}
const staff = new Agent();

before(async () => {
  const { createApp } = await import("../src/app");
  app = createApp().listen(0);
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/api`;
  const bcrypt = (await import("bcryptjs")).default;
  ids.role = (await prisma.role.create({ data: { name: `QA obc ${RUN}`, permissions: ["*"] } })).id;
  ids.staff = (await prisma.user.create({ data: { email: `obc-staff-${RUN}@t.test`, passwordHash: await bcrypt.hash(PW, 10), firstName: "S", type: "STAFF", status: "ACTIVE", roleId: ids.role } })).id;
  ids.user = (await prisma.user.create({ data: { email: `obc-${RUN}@t.test`, passwordHash: "x", firstName: "C", type: "CLIENT", status: "ACTIVE", profile: { create: { currency: "INR" } } } })).id;
  assert.equal((await staff.req("POST", "/auth/login", { email: `obc-staff-${RUN}@t.test`, password: PW })).status, 200);
  assert.equal((await staff.req("POST", "/auth/reauth", { password: PW })).status, 200);
});

after(async () => {
  app.close();
  const invs = (await prisma.invoice.findMany({ where: { userId: ids.user }, select: { id: true } })).map((i) => i.id);
  await prisma.service.deleteMany({ where: { userId: ids.user } });
  await prisma.product.deleteMany({ where: { slug: `ip-pool-${RUN}` } });
  await prisma.order.deleteMany({ where: { userId: ids.user } });
  await prisma.creditNote.deleteMany({ where: { invoiceId: { in: invs } } });
  await prisma.transaction.deleteMany({ where: { userId: ids.user } });
  await prisma.creditLedger.deleteMany({ where: { userId: ids.user } });
  await prisma.invoiceItem.deleteMany({ where: { invoiceId: { in: invs } } });
  await prisma.invoice.deleteMany({ where: { id: { in: invs } } });
  await prisma.activityLog.deleteMany({ where: { actorId: ids.staff } }).catch(() => undefined);
  await prisma.loginHistory.deleteMany({ where: { userId: ids.staff } }).catch(() => undefined);
  await prisma.session.deleteMany({ where: { userId: ids.staff } });
  await prisma.clientProfile.deleteMany({ where: { userId: ids.user } });
  await prisma.user.deleteMany({ where: { id: { in: [ids.user, ids.staff] } } });
  await prisma.service.deleteMany({ where: { userId: ids.user } });
  await prisma.order.deleteMany({ where: { userId: ids.user } });
  await prisma.role.deleteMany({ where: { id: ids.role } });
  await closeQueues().catch(() => undefined);
  await prisma.$disconnect();
});


async function order(n: string, opts: { paid?: boolean; svc?: "PENDING" | "ACTIVE" } = {}) {
  const { createInvoice } = await import("../src/modules/billing/invoices");
  const inv = await prisma.$transaction((tx) => createInvoice(tx, { userId: ids.user, items: [{ type: "CUSTOM", description: "Order", unitPrice: 10000, taxable: false }] }));
  if (opts.paid) await prisma.invoice.update({ where: { id: inv.id }, data: { status: "PAID", paidAt: new Date(), amountPaid: inv.total } });
  const o = await prisma.order.create({ data: { number: `OBC-${RUN}-${n}`, userId: ids.user, invoiceId: inv.id, total: inv.total } });
  if (opts.svc) {
    const product = await prisma.product.findFirstOrThrow();
    await prisma.service.create({ data: { userId: ids.user, productId: product.id, orderId: o.id, status: opts.svc, billingCycle: "MONTHLY", recurringAmount: 10000, firstAmount: 10000 } });
  }
  return { o, inv };
}

test("cancel many pending orders; delivered or paid ones are skipped and explained", async () => {
  const a = await order("a", { svc: "PENDING" });
  const b = await order("b");
  const live = await order("c", { svc: "ACTIVE" });
  const paid = await order("d", { paid: true });
  const r = await staff.req("POST", "/admin/orders/bulk-cancel", { ids: [a.o.id, b.o.id, live.o.id, paid.o.id] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.done, 2);
  assert.equal(r.json.skipped, 2);
  for (const x of [a, b]) {
    assert.equal((await prisma.invoice.findUniqueOrThrow({ where: { id: x.inv.id } })).status, "CANCELLED");
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: x.o.id } })).status, "CANCELLED");
  }
  assert.equal((await prisma.service.findFirstOrThrow({ where: { orderId: a.o.id } })).status, "CANCELLED");
  assert.equal((await prisma.service.findFirstOrThrow({ where: { orderId: live.o.id } })).status, "ACTIVE", "delivered service untouched");
  assert.equal((await prisma.invoice.findUniqueOrThrow({ where: { id: paid.inv.id } })).status, "PAID");
  // again → already cancelled
  const again = await staff.req("POST", "/admin/orders/bulk-cancel", { ids: [a.o.id] });
  assert.equal(again.json.done, 0);
  // fraud
  const f = await order("e");
  const fr = await staff.req("POST", "/admin/orders/bulk-cancel", { ids: [f.o.id], fraud: true });
  assert.equal(fr.json.done, 1);
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: f.o.id } })).status, "FRAUD");
  assert.equal((await staff.req("POST", "/admin/orders/bulk-cancel", { ids: [] })).status, 400);
});
