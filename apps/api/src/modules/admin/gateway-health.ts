/**
 * Payment gateway health for staff: the last error a gateway gave when a customer tried to pay (the
 * customer only sees "couldn't start this payment"), and a connection test with the saved keys.
 */
import { prisma } from "../../db";
import { badRequest } from "../../lib/http";
import { decryptJson } from "../../lib/crypto";
import { httpJson } from "../payments/gateways";

type Errs = Record<string, { at: string; message: string; invoiceId?: string }>;

export async function noteGatewayError(code: string, message: string, invoiceId?: string) {
  const row = await prisma.setting.findUnique({ where: { key: "gatewayErrors" } });
  const v = { ...((row?.value ?? {}) as Errs), [code]: { at: new Date().toISOString(), message: message.slice(0, 500), invoiceId } };
  await prisma.setting.upsert({ where: { key: "gatewayErrors" }, update: { value: v as never }, create: { key: "gatewayErrors", value: v as never } });
}

/** last errors from the past 7 days, by gateway code */
export async function gatewayErrors(): Promise<Errs> {
  const row = await prisma.setting.findUnique({ where: { key: "gatewayErrors" } });
  const v = (row?.value ?? {}) as Errs;
  const since = Date.now() - 7 * 86400_000;
  return Object.fromEntries(Object.entries(v).filter(([, e]) => Date.parse(e.at) > since));
}

export async function clearGatewayError(code: string) {
  const row = await prisma.setting.findUnique({ where: { key: "gatewayErrors" } });
  if (!row) return;
  const v = { ...(row.value as Errs) };
  delete v[code];
  await prisma.setting.update({ where: { key: "gatewayErrors" }, data: { value: v as never } });
}

/** Check the saved keys work. Stripe: which account, live or test, whether it can take payments. */
export async function testGateway(code: string): Promise<{ ok: boolean; message: string }> {
  const r = await prisma.paymentGateway.findUnique({ where: { code } });
  const sec = decryptJson<Record<string, string>>(r?.configEnc);
  if (code === "stripe") {
    const key = sec.secretKey ?? "";
    if (!key) return { ok: false, message: "No Stripe secret key saved" };
    if (key.startsWith("pk_")) return { ok: false, message: "That's the publishable key (pk_…) — paste the Secret key (sk_live_… or sk_test_…) from Stripe → Developers → API keys" };
    const live = key.startsWith("sk_live_") || key.startsWith("rk_live_");
    try {
      const a = await httpJson<{ id: string; country?: string; default_currency?: string; charges_enabled?: boolean; details_submitted?: boolean; business_profile?: { name?: string }; settings?: { dashboard?: { display_name?: string } } }>("https://api.stripe.com/v1/account", { method: "GET", headers: { Authorization: `Bearer ${key}` } });
      const name = a.business_profile?.name || a.settings?.dashboard?.display_name || a.id;
      const issues = [
        !live ? "test keys — real cards won't work" : "",
        a.charges_enabled === false ? "this Stripe account can't take payments yet (finish activation in the Stripe dashboard)" : "",
        a.details_submitted === false ? "account details not submitted" : "",
        r?.testMode === false && !live ? "the gateway is in live mode but the key is a test key" : "",
      ].filter(Boolean);
      return { ok: !issues.length, message: `Connected to ${name} (${a.country ?? "?"}, ${String(a.default_currency ?? "?").toUpperCase()}, ${live ? "live" : "test"})${issues.length ? ` — ${issues.join("; ")}` : " — ready to take payments"}` };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }
  throw badRequest("A connection test isn't available for this gateway yet");
}
