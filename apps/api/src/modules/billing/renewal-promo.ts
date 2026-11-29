/**
 * Promo codes on a service's renewals (Admin → service → Billing & overrides → "Renewal promo code").
 *
 * Staff pick a code and how long it lasts — the next renewal only, or every renewal. The discount is
 * worked out from the service's recurring amount (percent, or the fixed amount in the service's
 * currency) and added as a "Promo code …" line on the renewal invoice, before GST like at checkout.
 * If that renewal invoice was already sent and is still unpaid, it's discounted straight away.
 * Staff applying a code skips "new customers only"; the code must exist, be switched on, and fit
 * the plan and billing cycle. Each discounted renewal counts as one use of the code.
 */
import { prisma, type Tx } from "../../db";
import { badRequest, notFound } from "../../lib/http";
import { jsonPrice, priceResolver } from "../../lib/currency";
import { invoiceLabel, recomputeInvoiceTx, type NewInvoiceItem } from "./invoices";

type Svc = { id: string; productId: string; billingCycle: string; recurringAmount: number; currency: string };

/** discount on one renewal of this service, or an error saying why the code doesn't fit */
export async function renewalDiscount(db: Tx, svc: Svc, code: string, opts: { strict?: boolean } = {}) {
  const pc = await db.promoCode.findUnique({ where: { code: code.trim().toUpperCase() } });
  if (!pc) throw notFound(`Promo code ${code} doesn't exist`);
  if (opts.strict) {
    const now = new Date();
    if (!pc.enabled) throw badRequest(`Promo code ${pc.code} is switched off`);
    if ((pc.startsAt && pc.startsAt > now) || (pc.expiresAt && pc.expiresAt < now)) throw badRequest(`Promo code ${pc.code} isn't valid today`);
    if (pc.maxUses && pc.uses >= pc.maxUses) throw badRequest(`Promo code ${pc.code} has been used up`);
    if (pc.productIds.length && !pc.productIds.includes(svc.productId)) throw badRequest(`Promo code ${pc.code} isn't for this plan`);
    if (pc.cycles.length && !pc.cycles.includes(svc.billingCycle as never)) throw badRequest(`Promo code ${pc.code} isn't for ${svc.billingCycle.toLowerCase()} billing`);
  }
  let discount = 0;
  if (pc.type === "PERCENT") discount = Math.round((svc.recurringAmount * Math.min(100, pc.value)) / 100);
  else {
    const r = await priceResolver(svc.currency, db);
    discount = Math.min(r.must(pc.value, jsonPrice(pc.fixedAmounts, svc.currency), `Promo code ${pc.code}`), svc.recurringAmount);
  }
  if (discount <= 0) throw badRequest(`Promo code ${pc.code} gives no discount on this service`);
  return { code: pc.code, discount, label: pc.type === "PERCENT" ? `${pc.value}% off` : "fixed discount", recurring: pc.recurring };
}

const promoLine = (svcId: string, code: string, discount: number, what: string): NewInvoiceItem => ({ type: "PROMO", relId: svcId, description: `Promo code ${code} — ${what}`, unitPrice: -discount, taxable: true });

/** the unpaid renewal invoice already sent for the coming period, if any */
async function openRenewalInvoice(db: Tx, svc: { id: string; nextDueDate: Date | null }) {
  if (!svc.nextDueDate) return null;
  const item = await db.invoiceItem.findFirst({ where: { relId: svc.id, type: "SERVICE", periodStart: { gte: svc.nextDueDate }, invoice: { status: { in: ["UNPAID", "DRAFT"] } } }, orderBy: { periodStart: "asc" }, select: { invoiceId: true, description: true } });
  return item;
}

/** Staff apply a code to a service's renewals: `times` = 1 (next renewal) or null (every renewal). */
export async function setRenewalPromo(serviceId: string, code: string, times: number | null) {
  return prisma.$transaction(async (tx) => {
    const svc = await tx.service.findUnique({ where: { id: serviceId }, include: { product: { select: { name: true } } } });
    if (!svc) throw notFound("Service not found");
    if (svc.billingCycle === "ONETIME") throw badRequest("One-time services don't renew");
    if (["TERMINATED", "CANCELLED"].includes(svc.status)) throw badRequest("This service has ended");
    const d = await renewalDiscount(tx, svc, code, { strict: true });
    let left = times;
    let appliedTo: string | null = null;
    // the renewal invoice for the coming period is already out and unpaid — discount it now
    const open = await openRenewalInvoice(tx, svc);
    if (open) {
      // a promo already on it for this service is replaced (that code gets its use back)
      const old = await tx.invoiceItem.findMany({ where: { invoiceId: open.invoiceId, type: "PROMO", relId: svc.id }, select: { id: true, description: true } });
      for (const o of old) {
        const c = /^Promo code (\S+)/.exec(o.description)?.[1];
        if (c) await tx.promoCode.updateMany({ where: { code: c, uses: { gt: 0 } }, data: { uses: { decrement: 1 } } });
        await tx.invoiceItem.delete({ where: { id: o.id } });
      }
      const l = promoLine(svc.id, d.code, d.discount, svc.hostname ?? svc.product.name);
      await tx.invoiceItem.create({ data: { invoiceId: open.invoiceId, type: "PROMO", relId: l.relId, description: l.description, unitPrice: l.unitPrice, amount: l.unitPrice, taxable: true } });
      const inv = await recomputeInvoiceTx(tx, open.invoiceId);
      appliedTo = invoiceLabel(inv);
      await tx.promoCode.update({ where: { code: d.code }, data: { uses: { increment: 1 } } });
      if (left !== null) left -= 1;
    }
    const keep = left === null || left > 0;
    await tx.service.update({ where: { id: svc.id }, data: keep ? { renewalPromo: d.code, renewalPromoLeft: left } : { renewalPromo: null, renewalPromoLeft: null } });
    return { code: d.code, discount: d.discount, currency: svc.currency, appliedTo, pending: keep ? (left === null ? "every renewal" : `${left} more renewal${left === 1 ? "" : "s"}`) : null };
  });
}

export async function clearRenewalPromo(serviceId: string) {
  await prisma.service.update({ where: { id: serviceId }, data: { renewalPromo: null, renewalPromoLeft: null } });
}

/**
 * For the renewal job: the promo line to add to this service's renewal invoice (and count the use).
 * Run inside the invoice's transaction. Returns no line when the service has no promo or it no longer
 * applies (the code was deleted) — in that case the promo is cleared.
 */
export async function renewalPromoLines(tx: Tx, svc: Svc & { renewalPromo: string | null; renewalPromoLeft: number | null; hostname: string | null; productName: string }): Promise<NewInvoiceItem[]> {
  if (!svc.renewalPromo) return [];
  try {
    const d = await renewalDiscount(tx, svc, svc.renewalPromo);
    const left = svc.renewalPromoLeft === null ? null : svc.renewalPromoLeft - 1;
    await tx.service.update({ where: { id: svc.id }, data: left === null || left > 0 ? { renewalPromoLeft: left } : { renewalPromo: null, renewalPromoLeft: null } });
    await tx.promoCode.update({ where: { code: d.code }, data: { uses: { increment: 1 } } });
    return [promoLine(svc.id, d.code, d.discount, svc.hostname ?? svc.productName)];
  } catch {
    await tx.service.update({ where: { id: svc.id }, data: { renewalPromo: null, renewalPromoLeft: null } });
    return [];
  }
}
