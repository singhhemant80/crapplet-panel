/**
 * Billing → Transactions: add a payment by hand, edit a wrong one, delete one — the invoice and the
 * customer's wallet are settled again each time.
 *   npx tsx --test test/transactions-manage.test.ts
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
const wallet = async () => (await prisma.clientProfile.findUniqueOrThrow({ where: { userId: ids.user } })).creditBalance;

async function invoice(amount: number) {
  const { createInvoice } = await import("../src/modules/billing/invoices");
  return prisma.$transaction((tx) => createInvoice(tx, { userId: ids.user, items: [{ type: "CUSTOM", description: "Service", unitPrice: amount, taxable: false }] }));
}
const inv = (id: string) => prisma.invoice.findUniqueOrThrow({ where: { id } });
const add = (b: Record<string, unknown>) => staff.req("POST", "/admin/transactions", { userId: ids.user, gateway: "bank", ...b });

before(async () => {
  const { createApp } = await import("../src/app");
  app = createApp().listen(0);
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/api`;
  const bcrypt = (await import("bcryptjs")).default;
  ids.role = (await prisma.role.create({ data: { name: `QA txm ${RUN}`, permissions: ["*"] } })).id;
  ids.staff = (await prisma.user.create({ data: { email: `txm-staff-${RUN}@t.test`, passwordHash: await bcrypt.hash(PW, 10), firstName: "S", type: "STAFF", status: "ACTIVE", roleId: ids.role } })).id;
  ids.user = (await prisma.user.create({ data: { email: `txm-${RUN}@t.test`, passwordHash: "x", firstName: "C", type: "CLIENT", status: "ACTIVE", profile: { create: { currency: "INR" } } } })).id;
  assert.equal((await staff.req("POST", "/auth/login", { email: `txm-staff-${RUN}@t.test`, password: PW })).status, 200);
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
  await prisma.role.deleteMany({ where: { id: ids.role } });
  await closeQueues().catch(() => undefined);
  await prisma.$disconnect();
});


test("a wrong second payment on a paid invoice can be deleted — its overpayment credit goes back out", async () => {
  const i = await invoice(130290);
  const ok = await add({ invoiceId: i.id, gatewayTxnId: `932073205605-${RUN}`, amount: 130290 });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal((await inv(i.id)).status, "PAID");
  const number = (await inv(i.id)).number;
  assert.ok(number);
  const wrong = await add({ invoiceId: i.id, gatewayTxnId: `Yes babk-${RUN}`, amount: 130290 });
  assert.equal(wrong.status, 201);
  assert.equal(wrong.json.creditDelta, 130290, "an extra payment on a paid invoice is kept as credit");
  assert.equal(await wallet(), 130290);

  assert.equal((await staff.req("DELETE", `/admin/transactions/${wrong.json.id}`, {})).status, 400, "a reason is required");
  const del = await staff.req("DELETE", `/admin/transactions/${wrong.json.id}`, { reason: "Entered twice by mistake" });
  assert.equal(del.status, 200, JSON.stringify(del.json));
  assert.equal(await wallet(), 0);
  assert.equal((await inv(i.id)).status, "PAID");
  assert.equal(await prisma.transaction.count({ where: { id: wrong.json.id } }), 0);
  const log = await prisma.activityLog.findFirst({ where: { action: "transaction.deleted", entityId: wrong.json.id } });
  assert.ok(log, "the deleted transaction is kept in the audit log");

  // deleting the real payment makes the invoice unpaid again — the tax number stays
  const del2 = await staff.req("DELETE", `/admin/transactions/${ok.json.id}`, { reason: "Test" });
  assert.equal(del2.status, 200);
  assert.equal(del2.json.invoice.to, "UNPAID");
  const after = await inv(i.id);
  assert.equal(after.status, "UNPAID");
  assert.equal(after.amountPaid, 0);
  assert.equal(after.paidAt, null);
  assert.equal(after.number, number);
});

test("editing a payment's amount, invoice, date and reference settles the invoices again", async () => {
  const i = await invoice(100000);
  const p = await add({ invoiceId: i.id, gatewayTxnId: `edit-${RUN}`, amount: 100000 });
  assert.equal((await inv(i.id)).status, "PAID");
  let r = await staff.req("PUT", `/admin/transactions/${p.json.id}`, { amount: 60000 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await inv(i.id)).status, "UNPAID");
  assert.equal((await inv(i.id)).amountPaid, 60000);
  r = await staff.req("PUT", `/admin/transactions/${p.json.id}`, { amount: 100000, gatewayTxnId: `edit2-${RUN}`, gateway: "upi", date: "2026-11-01T10:00:00+05:30", fee: 150, description: "UPI payment" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await inv(i.id)).status, "PAID");
  const t = await prisma.transaction.findUniqueOrThrow({ where: { id: p.json.id } });
  assert.equal(t.gateway, "upi");
  assert.equal(t.gatewayTxnId, `edit2-${RUN}`);
  assert.equal(t.fee, 150);
  assert.equal(t.createdAt.toISOString(), "2026-11-01T04:30:00.000Z");
  assert.equal((await staff.req("PUT", `/admin/transactions/${p.json.id}`, { date: "2099-01-01" })).status, 400, "no future dates");

  // move it to another invoice: the first goes unpaid, the second is paid
  const j = await invoice(100000);
  r = await staff.req("PUT", `/admin/transactions/${p.json.id}`, { invoiceId: j.proformaNumber });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await inv(i.id)).status, "UNPAID");
  assert.equal((await inv(j.id)).status, "PAID");

  // duplicate reference → refused
  const q = await add({ invoiceId: i.id, gatewayTxnId: `dup-${RUN}`, amount: 1000 });
  assert.equal((await staff.req("PUT", `/admin/transactions/${q.json.id}`, { gateway: "upi", gatewayTxnId: `edit2-${RUN}` })).status, 409);
});

test("credit: adding as credit fills the wallet; deleting a credit payment returns the credit", async () => {
  const c = await add({ gatewayTxnId: `credit-${RUN}`, amount: 50000, addAsCredit: true });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  assert.equal(await wallet(), 50000);
  const i = await invoice(50000);
  const { applyCreditToInvoice } = await import("../src/modules/billing/invoices");
  await applyCreditToInvoice(ids.user, i.id);
  assert.equal(await wallet(), 0);
  assert.equal((await inv(i.id)).status, "PAID");
  // the credit was spent — the credit top-up can't be deleted now
  assert.equal((await staff.req("DELETE", `/admin/transactions/${c.json.id}`, { reason: "Wrong" })).status, 409);
  const ca = await prisma.transaction.findFirstOrThrow({ where: { invoiceId: i.id, type: "CREDIT_APPLIED" } });
  const d = await staff.req("DELETE", `/admin/transactions/${ca.id}`, { reason: "Applied by mistake" });
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.equal(await wallet(), 50000);
  const after = await inv(i.id);
  assert.equal(after.status, "UNPAID");
  assert.equal(after.creditApplied, 0);
  assert.equal((await staff.req("DELETE", `/admin/transactions/${c.json.id}`, { reason: "Wrong" })).status, 200);
  assert.equal(await wallet(), 0);
});

test("a payment with a refund against it can't be deleted or moved", async () => {
  const i = await invoice(20000);
  const p = await add({ invoiceId: i.id, gatewayTxnId: `rf-${RUN}`, amount: 20000, gateway: "manual" });
  const rf = await staff.req("POST", `/admin/transactions/${p.json.id}/refund`, { amount: 5000, method: "manual", reason: "Partial refund" });
  assert.equal(rf.status, 200, JSON.stringify(rf.json));
  assert.equal((await staff.req("DELETE", `/admin/transactions/${p.json.id}`, { reason: "x test" })).status, 409);
  assert.equal((await staff.req("PUT", `/admin/transactions/${p.json.id}`, { amount: 4000 })).status, 409);
  const refund = await prisma.transaction.findFirstOrThrow({ where: { refundOfId: p.json.id } });
  assert.equal((await staff.req("DELETE", `/admin/transactions/${refund.id}`, { reason: "Recorded wrongly" })).status, 200);
  assert.equal((await staff.req("DELETE", `/admin/transactions/${p.json.id}`, { reason: "now fine" })).status, 200);
  assert.equal((await inv(i.id)).status, "UNPAID");
});

test("a wallet top-up whose payment is deleted takes its credit back", async () => {
  const { createInvoice } = await import("../src/modules/billing/invoices");
  const t = await prisma.$transaction((tx) => createInvoice(tx, { userId: ids.user, isWalletTopup: true, items: [{ type: "WALLET", description: "Wallet top-up", unitPrice: 30000, taxable: false }] }));
  const p = await add({ invoiceId: t.id, gatewayTxnId: `topup-${RUN}`, amount: 30000 });
  assert.equal(p.status, 201);
  assert.equal(await wallet(), 30000);
  assert.equal((await staff.req("DELETE", `/admin/transactions/${p.json.id}`, { reason: "Money never arrived" })).status, 200);
  assert.equal(await wallet(), 0);
  assert.equal((await inv(t.id)).status, "UNPAID");
  // paid again → credited again
  await add({ invoiceId: t.id, gatewayTxnId: `topup2-${RUN}`, amount: 30000 });
  assert.equal(await wallet(), 30000);
});
