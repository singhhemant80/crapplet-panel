/**
 * Wallet history rows say which invoice (and which services on it) the money went to or came from,
 * e.g. "Applied to invoice" → CC/2026-27/02093 · VPS KVM 4 GB — server1.example.com.
 */
import { prisma } from "../../db";
import { invoiceLabel } from "./invoices";

const INVOICE_REFS = ["invoice", "walletTopup", "walletTopupReversed"];

export async function withLedgerRefs<T extends { refType: string | null; refId: string | null }>(rows: T[]) {
  const ids = [...new Set(rows.filter((r) => r.refId && r.refType && INVOICE_REFS.includes(r.refType)).map((r) => r.refId!))];
  // refunds and staff transaction edits point at a transaction — follow it to its invoice
  const txIds = [...new Set(rows.filter((r) => r.refId && (r.refType === "refund" || r.refType === "transaction")).map((r) => r.refId!))];
  const txns = txIds.length ? await prisma.transaction.findMany({ where: { id: { in: txIds } }, select: { id: true, invoiceId: true } }) : [];
  const txInv = new Map(txns.filter((t) => t.invoiceId).map((t) => [t.id, t.invoiceId!]));
  // credit notes belong to an invoice too
  const cnIds = [...new Set(rows.filter((r) => r.refId && r.refType === "creditNote").map((r) => r.refId!))];
  if (cnIds.length) for (const c of await prisma.creditNote.findMany({ where: { id: { in: cnIds } }, select: { id: true, invoiceId: true } })) txInv.set(c.id, c.invoiceId);
  const all = [...new Set([...ids, ...txInv.values()])];
  if (!all.length) return rows.map((r) => ({ ...r, invoice: null }));
  const invs = await prisma.invoice.findMany({ where: { id: { in: all } }, select: { id: true, number: true, proformaNumber: true, isWalletTopup: true, items: { select: { type: true, relId: true, description: true } } } });
  const svcIds = [...new Set(invs.flatMap((i) => i.items.filter((x) => x.type === "SERVICE" && x.relId).map((x) => x.relId!)))];
  const svcs = svcIds.length ? await prisma.service.findMany({ where: { id: { in: svcIds } }, select: { id: true, hostname: true, product: { select: { name: true } } } }) : [];
  const svcMap = new Map(svcs.map((s) => [s.id, s]));
  const map = new Map(
    invs.map((i) => [
      i.id,
      {
        id: i.id,
        label: invoiceLabel(i),
        walletTopup: i.isWalletTopup,
        services: i.items
          .filter((x) => x.type === "SERVICE" && x.relId && svcMap.has(x.relId))
          .map((x) => { const s = svcMap.get(x.relId!)!; return { id: s.id, name: s.product.name, hostname: s.hostname }; })
          .filter((s, n, a) => a.findIndex((y) => y.id === s.id) === n),
        // anything else on the invoice (domains, add-ons, one-off charges)
        others: i.items.filter((x) => !(x.type === "SERVICE" && x.relId && svcMap.has(x.relId)) && x.type !== "WALLET").map((x) => x.description).slice(0, 5),
      },
    ]),
  );
  return rows.map((r) => {
    const id = r.refId ? (r.refType && INVOICE_REFS.includes(r.refType) ? r.refId : txInv.get(r.refId)) : undefined;
    return { ...r, invoice: (id && map.get(id)) || null };
  });
}
