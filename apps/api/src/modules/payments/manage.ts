/**
 * Staff management of transactions (WHMCS-style Billing → Transactions): add a payment by hand, edit a
 * wrongly entered one (date, method, reference, amount, fee, description, invoice), or delete one.
 *
 * Whenever a payment changes, its invoice is settled again from the payment records:
 *  - amountPaid / creditApplied are recalculated;
 *  - a paid invoice that's no longer covered goes back to Unpaid (its tax number stays — numbers are
 *    never reused), an unpaid one that is now covered becomes Paid and runs the usual "paid" steps;
 *  - money that had gone to the wallet as an overpayment is taken back (or added) to match;
 *  - credit spent on the invoice (a "credit applied" row) goes back to the wallet when that row is deleted;
 *  - a wallet top-up that's no longer paid takes its credit back out (refused if it's been spent).
 * Payments that have refunds against them can't be deleted or reduced below what was refunded.
 */
import { prisma, Prisma, type Tx } from "../../db";
import { badRequest, conflict, HttpError, notFound } from "../../lib/http";
import { adjustCredit, assignTaxNumber, invoiceLabel } from "../billing/invoices";

const money = (n: number, c: string) => `${(n / 100).toFixed(2)} ${c}`;

type Settle = { invoiceId: string; label: string; before: string; after: string; becamePaid: boolean; becameUnpaid: boolean; creditDelta: number; notes: string[] };

/** Settle an invoice again after its payment rows changed. `paidBefore` = PAYMENT + CREDIT_APPLIED sum before the change. */
async function settleInvoice(tx: Tx, invoiceId: string, paidBefore: number, when?: Date): Promise<Settle> {
  const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { items: { select: { type: true, amount: true } } } });
  const rows = await tx.transaction.groupBy({ by: ["type"], where: { invoiceId }, _sum: { amount: true } });
  const sum = (t: string) => Math.abs(rows.find((r) => r.type === t)?._sum.amount ?? 0);
  const credit = sum("CREDIT_APPLIED");
  const paid = sum("PAYMENT") + credit;
  const refunded = sum("REFUND");
  const total = Number(inv.total);
  const out: Settle = { invoiceId, label: invoiceLabel(inv), before: inv.status, after: inv.status, becamePaid: false, becameUnpaid: false, creditDelta: 0, notes: [] };
  const data: Prisma.InvoiceUpdateInput = { amountPaid: Math.min(paid, total), creditApplied: credit };

  if (inv.status === "CANCELLED" || inv.status === "DRAFT") {
    out.notes.push(`${out.label} is ${inv.status.toLowerCase()} — its status wasn't changed; check the customer's wallet if this payment had been kept as credit`);
  } else {
    // overpayments went to the wallet — keep the wallet in step with what's now recorded
    const delta = Math.max(0, paid - total) - Math.max(0, paidBefore - total);
    if (delta !== 0 && !inv.isWalletTopup) {
      try {
        await adjustCredit(tx, { userId: inv.userId, amount: delta, description: delta > 0 ? `Overpayment on ${out.label} (payment corrected)` : `Overpayment on ${out.label} reversed (payment corrected)`, refType: "invoice", refId: inv.id });
      } catch (e) {
        if ((e as HttpError).status === 402) throw conflict(`The extra ${money(-delta, inv.currency)} paid on ${out.label} went to the customer's wallet and has already been spent — adjust their credit first`);
        throw e;
      }
      out.creditDelta = delta;
    }
    const covered = total > 0 ? paid >= total : paid > 0;
    if ((inv.status === "PAID" || inv.status === "REFUNDED") && !covered) {
      data.status = "UNPAID";
      data.paidAt = null;
      out.becameUnpaid = true;
      if (inv.isWalletTopup) {
        // the top-up credit was given when it was paid — take it back out
        const [given, reversed] = await Promise.all([
          tx.creditLedger.aggregate({ where: { refType: "walletTopup", refId: inv.id }, _sum: { amount: true } }),
          tx.creditLedger.aggregate({ where: { refType: "walletTopupReversed", refId: inv.id }, _sum: { amount: true } }),
        ]);
        const left = (given._sum.amount ?? 0) + (reversed._sum.amount ?? 0);
        if (left > 0) {
          try {
            await adjustCredit(tx, { userId: inv.userId, amount: -left, description: `Wallet top-up ${out.label} reversed (payment removed)`, refType: "walletTopupReversed", refId: inv.id });
          } catch (e) {
            if ((e as HttpError).status === 402) throw conflict(`The ${money(left, inv.currency)} from top-up ${out.label} has already been spent from the wallet — it can't be taken back`);
            throw e;
          }
          out.creditDelta -= left;
        }
      } else out.notes.push(`${out.label} is unpaid again — services it activated or renewed were left as they are`);
    } else if ((inv.status === "UNPAID" || inv.status === "COLLECTIONS") && covered) {
      data.status = "PAID";
      data.paidAt = when ?? new Date();
      out.becamePaid = true;
    } else if (inv.status === "PAID" && paid > 0 && refunded >= paid) data.status = "REFUNDED";
    else if (inv.status === "REFUNDED" && refunded < paid) data.status = "PAID";
  }
  await tx.invoice.update({ where: { id: invoiceId }, data });
  if (out.becamePaid) await assignTaxNumber(tx, invoiceId);
  out.after = (data.status as string | undefined) ?? inv.status;
  return out;
}

const paidSum = async (tx: Tx, invoiceId: string) => {
  const r = await tx.transaction.aggregate({ where: { invoiceId, type: { in: ["PAYMENT", "CREDIT_APPLIED"] } }, _sum: { amount: true } });
  return Math.abs(r._sum.amount ?? 0);
};

async function afterSettle(list: Settle[]) {
  for (const s of list) {
    if (s.becamePaid) {
      const { onInvoicePaid } = await import("../billing/hooks");
      await onInvoicePaid(s.invoiceId).catch((e) => console.error("[transactions] onInvoicePaid", e));
    }
    if (s.becamePaid || s.becameUnpaid) {
      const o = await prisma.order.findFirst({ where: { invoiceId: s.invoiceId }, select: { id: true } });
      if (o) {
        const { syncOrderStatus } = await import("../orders/status");
        await syncOrderStatus(o.id).catch(() => undefined);
      }
    }
  }
}

const refundedOf = async (tx: Tx, id: string) => Math.abs((await tx.transaction.aggregate({ where: { refundOfId: id, type: "REFUND" }, _sum: { amount: true } }))._sum.amount ?? 0);

/** checks an invoice can take a payment from this customer in this currency */
/** `ref` is the invoice id, or its invoice / proforma number as staff see it */
async function invoiceFor(tx: Tx, ref: string, userId: string, currency?: string) {
  const r = ref.trim();
  const inv = await tx.invoice.findFirst({ where: { OR: [{ id: r }, { number: { equals: r, mode: "insensitive" } }, { proformaNumber: { equals: r, mode: "insensitive" } }] }, select: { id: true, userId: true, currency: true, status: true, number: true, proformaNumber: true } });
  if (!inv) throw notFound("Invoice not found");
  if (inv.userId !== userId) throw badRequest(`Invoice ${invoiceLabel(inv)} belongs to another customer`);
  if (currency && inv.currency !== currency) throw badRequest(`Invoice ${invoiceLabel(inv)} is in ${inv.currency}, this payment is in ${currency}`);
  return inv;
}

const isUnique = (e: unknown) => (e as { code?: string }).code === "P2002";

// ───── delete ─────

export async function deleteTransaction(id: string) {
  const t = await prisma.transaction.findUnique({ where: { id }, include: { invoice: { select: { number: true, proformaNumber: true } } } });
  if (!t) throw notFound("Transaction not found");
  const refunds = await prisma.transaction.count({ where: { refundOfId: id } });
  if (refunds) throw conflict(`This payment has ${refunds} refund${refunds > 1 ? "s" : ""} recorded against it — delete the refund first`);
  const raw = (t.raw ?? {}) as { addedAsCredit?: boolean };
  const settled = await prisma.$transaction(async (tx) => {
    const before = t.invoiceId ? await paidSum(tx, t.invoiceId) : 0;
    await tx.transaction.delete({ where: { id } });
    const amt = Math.abs(t.amount);
    let creditDelta = 0;
    const take = async (n: number, what: string) => {
      try {
        await adjustCredit(tx, { userId: t.userId, amount: -n, description: what, refType: "transaction", refId: id });
      } catch (e) {
        if ((e as HttpError).status === 402) throw conflict(`This ${money(n, t.currency)} went into the customer's wallet and has already been spent — adjust their credit first`);
        throw e;
      }
      creditDelta -= n;
    };
    if (t.type === "CREDIT_APPLIED") {
      // the credit spent on the invoice goes back to the wallet
      await adjustCredit(tx, { userId: t.userId, amount: amt, description: `Credit returned — credit payment on ${t.invoice ? invoiceLabel(t.invoice) : "invoice"} deleted`, refType: "transaction", refId: id });
      creditDelta += amt;
    } else if (t.type === "WALLET_TOPUP" || (t.type === "PAYMENT" && !t.invoiceId && raw.addedAsCredit)) {
      await take(amt, `Wallet credit from ${t.gateway} ${t.gatewayTxnId} removed (transaction deleted)`);
    } else if (t.type === "REFUND" && t.gateway === "credit") {
      // a refund to the wallet — the credit it gave goes back out
      const inv = t.invoiceId ? await tx.invoice.findUnique({ where: { id: t.invoiceId }, select: { isWalletTopup: true } }) : null;
      if (!inv?.isWalletTopup) await take(amt, `Wallet refund ${t.gatewayTxnId} removed (transaction deleted)`);
    }
    const s = t.invoiceId ? await settleInvoice(tx, t.invoiceId, before) : null;
    if (s) s.creditDelta += creditDelta;
    if (s && t.type === "REFUND") {
      const notes = await tx.creditNote.findMany({ where: { invoiceId: t.invoiceId! }, select: { number: true } });
      if (notes.length) s.notes.push(`Credit note ${notes.map((n) => n.number).join(", ")} on ${s.label} was kept — it's a tax document; cancel it separately if the refund never happened`);
    }
    return s ?? { creditDelta, notes: [] as string[] };
  });
  if ("invoiceId" in settled) await afterSettle([settled]);
  return { transaction: t, ...settled };
}

// ───── edit ─────

export interface TxnEdit {
  date?: Date;
  gateway?: string;
  gatewayTxnId?: string;
  amount?: number;
  fee?: number;
  description?: string | null;
  invoiceId?: string | null;
}

export async function editTransaction(id: string, e: TxnEdit) {
  const t = await prisma.transaction.findUnique({ where: { id } });
  if (!t) throw notFound("Transaction not found");
  const amountChanged = e.amount !== undefined && e.amount !== Math.abs(t.amount);
  // the invoice can be given by id or by its number
  const newInvoice = e.invoiceId === undefined ? t.invoiceId : e.invoiceId ? (e.invoiceId === t.invoiceId ? t.invoiceId : (await invoiceFor(prisma, e.invoiceId, t.userId, t.currency)).id) : null;
  const invoiceChanged = newInvoice !== t.invoiceId;
  if ((amountChanged || invoiceChanged) && t.type !== "PAYMENT") throw badRequest(t.type === "CREDIT_APPLIED" ? "Credit payments can't be changed — delete it and apply credit again" : t.type === "REFUND" ? "A refund's amount or invoice can't be changed — delete it and record the refund again" : "Only payments can change amount or invoice");
  if (e.amount !== undefined && e.amount <= 0) throw badRequest("Amount must be more than zero");
  if (amountChanged || invoiceChanged) {
    const refunded = await refundedOf(prisma, id);
    if (refunded && invoiceChanged) throw conflict("This payment has refunds against it — its invoice can't be changed");
    if (refunded && (e.amount ?? t.amount) < refunded) throw conflict(`${money(refunded, t.currency)} of this payment was refunded — the amount can't be less than that`);
  }
  const raw = (t.raw ?? {}) as { addedAsCredit?: boolean };
  try {
    const res = await prisma.$transaction(async (tx) => {
      const touched = [...new Set([t.invoiceId, newInvoice].filter(Boolean) as string[])];
      const before = new Map<string, number>();
      if (amountChanged || invoiceChanged) for (const i of touched) before.set(i, await paidSum(tx, i));
      const updated = await tx.transaction.update({
        where: { id },
        data: {
          ...(e.date ? { createdAt: e.date } : {}),
          ...(e.gateway !== undefined ? { gateway: e.gateway } : {}),
          ...(e.gatewayTxnId !== undefined ? { gatewayTxnId: e.gatewayTxnId } : {}),
          ...(e.fee !== undefined ? { fee: e.fee } : {}),
          ...(e.description !== undefined ? { description: e.description || null } : {}),
          ...(amountChanged ? { amount: e.amount } : {}),
          ...(invoiceChanged ? { invoiceId: newInvoice } : {}),
        },
      });
      const settled: Settle[] = [];
      let creditDelta = 0;
      if (amountChanged || invoiceChanged) {
        // a payment kept as plain wallet credit (no invoice) moves the wallet with it
        const wasCredit = !t.invoiceId && raw.addedAsCredit;
        if (wasCredit) {
          const change = (newInvoice ? 0 : e.amount ?? t.amount) - t.amount;
          if (change) {
            try {
              await adjustCredit(tx, { userId: t.userId, amount: change, description: `Wallet credit from ${t.gateway} ${t.gatewayTxnId} corrected`, refType: "transaction", refId: id });
            } catch (err) {
              if ((err as HttpError).status === 402) throw conflict("That credit has already been spent from the wallet — adjust their credit first");
              throw err;
            }
            creditDelta += change;
          }
          if (newInvoice) await tx.transaction.update({ where: { id }, data: { raw: { ...raw, addedAsCredit: false } as Prisma.InputJsonValue } });
        }
        for (const i of touched) settled.push(await settleInvoice(tx, i, before.get(i)!, e.date));
      }
      return { updated, settled, creditDelta };
    });
    await afterSettle(res.settled);
    return { transaction: res.updated, before: t, settled: res.settled, creditDelta: res.creditDelta + res.settled.reduce((a, s) => a + s.creditDelta, 0), notes: res.settled.flatMap((s) => s.notes) };
  } catch (err) {
    if (isUnique(err)) throw conflict("Another transaction already has this payment method and transaction ID");
    throw err;
  }
}

// ───── add ─────

export interface TxnAdd {
  userId: string;
  invoiceId?: string | null;
  date?: Date;
  gateway: string;
  gatewayTxnId: string;
  amount: number;
  fee?: number;
  description?: string;
  /** no invoice: add the amount to the customer's wallet */
  addAsCredit?: boolean;
}

export async function addTransaction(a: TxnAdd) {
  if (a.amount <= 0) throw badRequest("Amount must be more than zero");
  const user = await prisma.user.findUnique({ where: { id: a.userId }, select: { id: true, type: true, profile: { select: { currency: true } } } });
  if (!user || user.type !== "CLIENT" || !user.profile) throw notFound("Customer not found");
  try {
    const res = await prisma.$transaction(async (tx) => {
      const inv = a.invoiceId ? await invoiceFor(tx, a.invoiceId, a.userId) : null;
      const currency = inv?.currency ?? user.profile!.currency;
      const before = inv ? await paidSum(tx, inv.id) : 0;
      const t = await tx.transaction.create({
        data: {
          userId: a.userId,
          invoiceId: inv?.id ?? null,
          gateway: a.gateway,
          gatewayTxnId: a.gatewayTxnId,
          type: "PAYMENT",
          amount: a.amount,
          fee: a.fee ?? 0,
          currency,
          description: a.description || (inv ? `Payment for ${invoiceLabel(inv)} (added by staff)` : a.addAsCredit ? "Added to account credit by staff" : "Recorded by staff"),
          raw: !inv && a.addAsCredit ? { addedAsCredit: true } : undefined,
          ...(a.date ? { createdAt: a.date } : {}),
        },
      });
      let creditDelta = 0;
      if (!inv && a.addAsCredit) {
        await adjustCredit(tx, { userId: a.userId, amount: a.amount, description: `Payment ${a.gateway} ${a.gatewayTxnId} added as credit`, refType: "transaction", refId: t.id });
        creditDelta = a.amount;
      }
      if (inv && inv.status === "CANCELLED") {
        // like a gateway payment on a settled invoice — keep the money as credit
        await adjustCredit(tx, { userId: a.userId, amount: a.amount, description: `Payment on cancelled ${invoiceLabel(inv)} kept as credit`, refType: "invoice", refId: inv.id });
        creditDelta = a.amount;
      }
      const s = inv && inv.status !== "CANCELLED" ? await settleInvoice(tx, inv.id, before, a.date) : null;
      return { t, s, creditDelta: creditDelta + (s?.creditDelta ?? 0) };
    });
    if (res.s) await afterSettle([res.s]);
    return { transaction: res.t, settled: res.s, creditDelta: res.creditDelta, notes: res.s?.notes ?? [] };
  } catch (err) {
    if (isUnique(err)) throw conflict("A payment with this method and transaction ID was already recorded");
    throw err;
  }
}
