/**
 * Per-service auto-renew. On (default): renewal invoices are paid automatically — from wallet credit
 * when the invoice is made, by the "use idle credit" health fix, and by UPI AutoPay. Off: the renewal
 * invoice is still sent, but only the customer (or staff) pays it — nothing is taken automatically.
 */
import { prisma } from "../../db";

/** services on these invoices that have auto-renew switched off, by invoice id */
export async function autoRenewOff(invoiceIds: string[]) {
  const out = new Map<string, { id: string; label: string }[]>();
  if (!invoiceIds.length) return out;
  const items = await prisma.invoiceItem.findMany({ where: { invoiceId: { in: invoiceIds }, type: "SERVICE", relId: { not: null } }, select: { invoiceId: true, relId: true } });
  if (!items.length) return out;
  const off = await prisma.service.findMany({ where: { id: { in: [...new Set(items.map((i) => i.relId!))] }, autoRenew: false }, select: { id: true, hostname: true, product: { select: { name: true } } } });
  const offMap = new Map(off.map((s) => [s.id, { id: s.id, label: s.hostname ?? s.product.name }]));
  for (const i of items) {
    const s = offMap.get(i.relId!);
    if (!s) continue;
    const list = out.get(i.invoiceId) ?? [];
    if (!list.some((x) => x.id === s.id)) list.push(s);
    out.set(i.invoiceId, list);
  }
  return out;
}

/** may this invoice be paid without the customer asking (wallet credit / AutoPay)? */
export async function mayAutoPay(invoiceId: string) {
  return !(await autoRenewOff([invoiceId])).has(invoiceId);
}
