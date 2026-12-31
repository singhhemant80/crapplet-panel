/**
 * Payment gateway health: the last start error is kept for staff; the Stripe key check catches a
 * publishable key pasted as the secret.
 *   npx tsx --test test/gateway-health.test.ts
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/db";
import { encryptJson } from "../src/lib/crypto";

let saved: unknown = null;
let savedGw: { configEnc: string } | null = null;
after(async () => {
  if (saved) await prisma.setting.update({ where: { key: "gatewayErrors" }, data: { value: saved as never } });
  else await prisma.setting.deleteMany({ where: { key: "gatewayErrors" } });
  if (savedGw) await prisma.paymentGateway.update({ where: { code: "stripe" }, data: { configEnc: savedGw.configEnc } });
  else await prisma.paymentGateway.deleteMany({ where: { code: "stripe" } });
  await prisma.$disconnect();
});

test("last gateway error is kept and cleared; a publishable Stripe key is caught", async () => {
  saved = (await prisma.setting.findUnique({ where: { key: "gatewayErrors" } }))?.value ?? null;
  savedGw = await prisma.paymentGateway.findUnique({ where: { code: "stripe" }, select: { configEnc: true } });
  const h = await import("../src/modules/admin/gateway-health");
  await h.noteGatewayError("stripe", "api.stripe.com returned 400: As per Indian regulations, export transactions require a customer name and address.", "inv1");
  const e = await h.gatewayErrors();
  assert.match(e.stripe.message, /Indian regulations/);
  await h.clearGatewayError("stripe");
  assert.equal((await h.gatewayErrors()).stripe, undefined);
  await prisma.paymentGateway.upsert({ where: { code: "stripe" }, update: { configEnc: encryptJson({ secretKey: "pk_live_abc" }) }, create: { code: "stripe", name: "Stripe", configEnc: encryptJson({ secretKey: "pk_live_abc" }) } });
  const t = await h.testGateway("stripe");
  assert.equal(t.ok, false);
  assert.match(t.message, /publishable key/);
});
