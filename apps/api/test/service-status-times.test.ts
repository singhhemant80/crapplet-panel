/**
 * Suspended / terminated date and time are recorded by the database on every status change.
 *   npx tsx --test test/service-status-times.test.ts
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/db";

const RUN = Date.now().toString(36);
let userId = "";
const near = (d: Date | null) => d !== null && Math.abs(d.getTime() - Date.now()) < 60_000;

after(async () => {
  await prisma.service.deleteMany({ where: { userId } });
  await prisma.clientProfile.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.$disconnect();
});

test("suspend sets suspendedAt (now, UTC); unsuspend clears it; terminate sets the end time", async () => {
  userId = (await prisma.user.create({ data: { email: `sst-${RUN}@t.test`, passwordHash: "x", firstName: "S", type: "CLIENT", status: "ACTIVE", profile: { create: { currency: "INR" } } } })).id;
  const product = await prisma.product.findFirstOrThrow();
  let s = await prisma.service.create({ data: { userId, productId: product.id, status: "ACTIVE", billingCycle: "MONTHLY", recurringAmount: 1000, firstAmount: 1000 } });
  assert.equal(s.suspendedAt, null);
  s = await prisma.service.update({ where: { id: s.id }, data: { status: "SUSPENDED", suspendReason: "Overdue" } });
  assert.ok(near(s.suspendedAt), `suspendedAt ${s.suspendedAt?.toISOString()}`);
  const first = s.suspendedAt!.getTime();
  // other edits while suspended keep the original time
  s = await prisma.service.update({ where: { id: s.id }, data: { notes: "x" } });
  assert.equal(s.suspendedAt!.getTime(), first);
  s = await prisma.service.update({ where: { id: s.id }, data: { status: "ACTIVE", suspendReason: null } });
  assert.equal(s.suspendedAt, null);
  s = await prisma.service.update({ where: { id: s.id }, data: { status: "TERMINATED" } });
  assert.ok(near(s.terminationDate), "terminate time recorded even when the code didn't set one");
  // a time given explicitly is kept
  const t = new Date("2026-11-20T08:15:00Z");
  const s2 = await prisma.service.create({ data: { userId, productId: product.id, status: "ACTIVE", billingCycle: "MONTHLY", recurringAmount: 1000, firstAmount: 1000 } });
  const ended = await prisma.service.update({ where: { id: s2.id }, data: { status: "CANCELLED", terminationDate: t } });
  assert.equal(ended.terminationDate!.toISOString(), t.toISOString());
});
