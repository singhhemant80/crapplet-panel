/**
 * Promo code on a service's renewals (next renewal only / every renewal).
 *   npx tsx --test test/renewal-promo.test.ts
 */
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { prisma } from "../src/db";
import { closeQueues } from "../src/jobs/queues";
import { addDays } from "../src/lib/money";
import { addCycle } from "../src/lib/money";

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

const P10 = `P10${RUN}`.toUpperCase();
const F200 = `F200${RUN}`.toUpperCase();
const promoFor = (svc: string) => prisma.invoiceItem.findMany({ where: { relId: svc, type: "PROMO" }, include: { invoice: true } });

before(async () => {
  const { createApp } = await import("../src/app");
  app = createApp().listen(0);
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/api`;
  const bcrypt = (await import("bcryptjs")).default;
  ids.role = (await prisma.role.create({ data: { name: `QA rpr ${RUN}`, permissions: ["*"] } })).id;
  ids.staff = (await prisma.user.create({ data: { email: `rpr-staff-${RUN}@t.test`, passwordHash: await bcrypt.hash(PW, 10), firstName: "S", type: "STAFF", status: "ACTIVE", roleId: ids.role } })).id;
  ids.user = (await prisma.user.create({ data: { email: `rpr-${RUN}@t.test`, passwordHash: "x", firstName: "C", type: "CLIENT", status: "ACTIVE", profile: { create: { currency: "INR" } } } })).id;
  assert.equal((await staff.req("POST", "/auth/login", { email: `rpr-staff-${RUN}@t.test`, password: PW })).status, 200);
  assert.equal((await staff.req("POST", "/auth/reauth", { password: PW })).status, 200);
  const product = await prisma.product.findFirstOrThrow({ where: { pricing: { some: {} } } });
  ids.product = product.id;
  ids.svc = (await prisma.service.create({ data: { userId: ids.user, productId: product.id, status: "ACTIVE", billingCycle: "MONTHLY", recurringAmount: 100000, firstAmount: 100000, currency: "INR", nextDueDate: addDays(new Date(), 5), hostname: `promo-${RUN}.test` } })).id;
  await prisma.promoCode.create({ data: { code: `P10${RUN}`.toUpperCase(), type: "PERCENT", value: 10 } });
  await prisma.promoCode.create({ data: { code: `F200${RUN}`.toUpperCase(), type: "FIXED", value: 20000 } });
  await prisma.promoCode.create({ data: { code: `OFF${RUN}`.toUpperCase(), type: "PERCENT", value: 50, enabled: false } });
  await prisma.promoCode.create({ data: { code: `OTHER${RUN}`.toUpperCase(), type: "PERCENT", value: 50, productIds: ["nope"] } });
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
  await prisma.role.deleteMany({ where: { id: ids.role } });
  await prisma.promoCode.deleteMany({ where: { code: { endsWith: RUN.toUpperCase() } } });
  await closeQueues().catch(() => undefined);
  await prisma.$disconnect();
});


test("codes that don't fit are refused; the preview shows the discount", async () => {
  assert.equal((await staff.req("POST", `/admin/services/${ids.svc}/renewal-promo`, { code: `OFF${RUN}`, times: "next" })).status, 400);
  assert.equal((await staff.req("POST", `/admin/services/${ids.svc}/renewal-promo`, { code: `OTHER${RUN}`, times: "next" })).status, 400);
  assert.equal((await staff.req("POST", `/admin/services/${ids.svc}/renewal-promo`, { code: "NOSUCHCODE", times: "next" })).status, 404);
  const p = await staff.req("GET", `/admin/services/${ids.svc}/renewal-promo/preview?code=${P10.toLowerCase()}`);
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(p.json.discount, 10000);
});

test("next renewal only: the renewal invoice gets the discount once", async () => {
  const r = await staff.req("POST", `/admin/services/${ids.svc}/renewal-promo`, { code: P10, times: "next" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.appliedTo, null, "no renewal invoice yet");
  const { generateRenewalInvoices } = await import("../src/jobs/billing");
  await generateRenewalInvoices({ userId: ids.user });
  const lines = await promoFor(ids.svc);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].amount, -10000);
  const inv = lines[0].invoice;
  assert.equal(inv.discount, 10000);
  const svc = await prisma.service.findUniqueOrThrow({ where: { id: ids.svc } });
  assert.equal(svc.renewalPromo, null, "used up after one renewal");
  assert.equal((await prisma.promoCode.findUniqueOrThrow({ where: { code: P10 } })).uses, 1);
});

test("applied while the renewal invoice is unpaid: that invoice is discounted now; every renewal keeps it", async () => {
  const r = await staff.req("POST", `/admin/services/${ids.svc}/renewal-promo`, { code: F200, times: "always" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.appliedTo, "the open renewal invoice was discounted");
  assert.equal(r.json.pending, "every renewal");
  // it replaced the 10% on that invoice — one promo per service per invoice
  assert.equal((await promoFor(ids.svc)).length, 1);
  assert.equal((await prisma.promoCode.findUniqueOrThrow({ where: { code: P10 } })).uses, 0);
  // pay it and roll on to the next period → the next renewal invoice gets the 200 off too
  const s = await prisma.service.findUniqueOrThrow({ where: { id: ids.svc } });
  await prisma.invoice.updateMany({ where: { userId: ids.user }, data: { status: "PAID", paidAt: new Date() } });
  // (the paid period moves into the past, as if a month went by)
  await prisma.invoiceItem.updateMany({ where: { relId: ids.svc, type: "SERVICE" }, data: { periodStart: addDays(new Date(), -60), periodEnd: addDays(new Date(), -30) } });
  await prisma.service.update({ where: { id: ids.svc }, data: { nextDueDate: addDays(new Date(), 3) } });
  void s;
  const { generateRenewalInvoices } = await import("../src/jobs/billing");
  await generateRenewalInvoices({ userId: ids.user });
  const lines = (await promoFor(ids.svc)).filter((l) => l.description.includes(F200));
  assert.equal(lines.length, 2);
  assert.ok(lines.every((l) => l.amount === -20000));
  assert.equal((await prisma.service.findUniqueOrThrow({ where: { id: ids.svc } })).renewalPromo, F200);
  assert.equal((await staff.req("DELETE", `/admin/services/${ids.svc}/renewal-promo`)).status, 200);
  assert.equal((await prisma.service.findUniqueOrThrow({ where: { id: ids.svc } })).renewalPromo, null);
  void addCycle;
});
