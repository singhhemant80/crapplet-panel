/**
 * Per-service auto-renew (renewals paid from wallet credit only when it's on) and wallet history
 * showing which invoice and services the credit paid for.
 *   npx tsx --test test/auto-renew.test.ts
 */
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { prisma } from "../src/db";
import { closeQueues } from "../src/jobs/queues";
import { getSettings, updateSettings } from "../src/lib/settings";
import { addDays } from "../src/lib/money";

const RUN = Date.now().toString(36);
const PW = "Client@12345";
let base = "";
let app: http.Server;
const ids: Record<string, string> = {};
let savedAuto: unknown;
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
const client = new Agent();
const wallet = async () => (await prisma.clientProfile.findUniqueOrThrow({ where: { userId: ids.user } })).creditBalance;

before(async () => {
  const { createApp } = await import("../src/app");
  app = createApp().listen(0);
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/api`;
  const s = await getSettings();
  savedAuto = s.automation;
  await updateSettings("automation", { ...s.automation, applyCreditAutomatically: true, invoiceCreatedEmail: false, invoiceDaysBeforeDue: 10 } as never);
  const bcrypt = (await import("bcryptjs")).default;
  ids.user = (await prisma.user.create({ data: { email: `arn-${RUN}@t.test`, passwordHash: await bcrypt.hash(PW, 10), firstName: "A", lastName: "R", type: "CLIENT", status: "ACTIVE", emailVerifiedAt: new Date(), profile: { create: { country: "IN", state: "Madhya Pradesh", stateCode: "23", currency: "INR", creditBalance: 500000 } } } })).id;
  await prisma.creditLedger.create({ data: { userId: ids.user, amount: 500000, balanceAfter: 500000, description: "Credit (staff)", refType: "staff" } });
  const product = await prisma.product.findFirstOrThrow({ where: { pricing: { some: {} } } });
  const mk = (h: string) => prisma.service.create({ data: { userId: ids.user, productId: product.id, status: "ACTIVE", billingCycle: "MONTHLY", recurringAmount: 50000, firstAmount: 50000, currency: "INR", nextDueDate: addDays(new Date(), 5), hostname: `${h}-${RUN}.test` } });
  ids.on = (await mk("on")).id;
  ids.off = (await mk("off")).id;
  const r = await client.req("POST", "/auth/login", { email: `arn-${RUN}@t.test`, password: PW, portal: "client" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

after(async () => {
  app.close();
  await updateSettings("automation", savedAuto as never);
  const invs = (await prisma.invoice.findMany({ where: { userId: ids.user }, select: { id: true } })).map((i) => i.id);
  await prisma.transaction.deleteMany({ where: { userId: ids.user } });
  await prisma.creditLedger.deleteMany({ where: { userId: ids.user } });
  await prisma.invoiceItem.deleteMany({ where: { invoiceId: { in: invs } } });
  await prisma.invoice.deleteMany({ where: { id: { in: invs } } });
  await prisma.service.deleteMany({ where: { userId: ids.user } });
  await prisma.activityLog.deleteMany({ where: { userId: ids.user } }).catch(() => undefined);
  await prisma.loginHistory.deleteMany({ where: { userId: ids.user } }).catch(() => undefined);
  await prisma.session.deleteMany({ where: { userId: ids.user } });
  await prisma.clientProfile.deleteMany({ where: { userId: ids.user } });
  await prisma.user.deleteMany({ where: { id: ids.user } });
  await closeQueues().catch(() => undefined);
  await prisma.$disconnect();
});

test("the customer switches auto-renew off; that service's renewal isn't paid from the wallet", async () => {
  assert.equal((await client.req("GET", `/client/services/${ids.off}`)).json.service?.autoRenew ?? (await prisma.service.findUniqueOrThrow({ where: { id: ids.off } })).autoRenew, true);
  const r = await client.req("PUT", `/client/services/${ids.off}/autorenew`, { autoRenew: false });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await prisma.service.findUniqueOrThrow({ where: { id: ids.off } })).autoRenew, false);

  const { generateRenewalInvoices } = await import("../src/jobs/billing");
  await generateRenewalInvoices({ userId: ids.user });
  const inv = async (svc: string) => prisma.invoice.findFirstOrThrow({ where: { userId: ids.user, items: { some: { relId: svc, type: "SERVICE" } } } });
  assert.equal((await inv(ids.on)).status, "PAID", "auto-renew on → paid from credit");
  assert.equal((await inv(ids.off)).status, "UNPAID", "auto-renew off → left for the customer");
  assert.equal(await wallet(), 500000 - (await inv(ids.on)).total);

  // the idle-credit check doesn't flag (or pay) it either
  const { mayAutoPay } = await import("../src/modules/billing/auto-renew");
  assert.equal(await mayAutoPay((await inv(ids.off)).id), false);
  assert.equal(await mayAutoPay((await inv(ids.on)).id), true);

  // the customer can still pay it from credit themselves
  const pay = await client.req("POST", `/client/invoices/${(await inv(ids.off)).id}/apply-credit`, {});
  assert.equal(pay.status, 200, JSON.stringify(pay.json));
});

test("wallet history names the invoice and the service the credit paid for", async () => {
  const r = await client.req("GET", "/client/credit");
  assert.equal(r.status, 200);
  const applied = r.json.ledger.filter((l: any) => l.amount < 0);
  assert.equal(applied.length, 2);
  for (const l of applied) {
    assert.ok(l.invoice?.label, "invoice number shown");
    assert.equal(l.invoice.services.length, 1);
    assert.match(l.invoice.services[0].hostname, new RegExp(`-${RUN}\\.test$`));
  }
  assert.equal(r.json.ledger.find((l: any) => l.refType === "staff").invoice, null);
});

test("customers can't change someone else's service", async () => {
  const other = await prisma.service.findFirst({ where: { userId: { not: ids.user } }, select: { id: true } });
  if (other) assert.equal((await client.req("PUT", `/client/services/${other.id}/autorenew`, { autoRenew: false })).status, 404);
});
