"use client";
/** Add / edit / delete a transaction (Billing → Transactions and the invoice page). */
import { useState } from "react";
import { api, invNo, money } from "@/lib/api";
import { Alert, Button, Field, Input, Modal, Select, Toggle, toast } from "@/components/ui";
import { ClientPicker } from "./billing-kit";

export const GATEWAYS = ["razorpay", "cashfree", "payu", "stripe", "upi", "bank", "manual", "wire", "cheque", "cash", "credit", "custom"];
const label = (g: string) => (g === "credit" ? "Account credit" : g.charAt(0).toUpperCase() + g.slice(1));

/** a Date → the value a datetime-local input wants (local time) */
const localInput = (d: string | Date) => {
  const x = new Date(d);
  return new Date(x.getTime() - x.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const paise = (s: string) => Math.round(Number(s || 0) * 100);

function report(r: any, done: string) {
  const invs = r.invoices ?? (r.invoice ? [r.invoice] : []);
  const changed = invs.filter((i: any) => (i.before ?? i.from) !== (i.after ?? i.to)).map((i: any) => `${i.label} is now ${(i.after ?? i.to).toLowerCase()}`);
  const credit = r.creditDelta ? `wallet ${r.creditDelta > 0 ? "+" : "−"}${money(Math.abs(r.creditDelta))}` : "";
  toast.success([done, ...changed, credit].filter(Boolean).join(" · "));
  for (const n of r.notes ?? []) toast.info(n);
}

function GatewaySelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const list = GATEWAYS.includes(value) || !value ? GATEWAYS : [value, ...GATEWAYS];
  return <Select value={value} onChange={(e) => onChange(e.target.value)}>{list.map((g) => <option key={g} value={g}>{label(g)}</option>)}</Select>;
}

export function EditTransactionModal({ txn, onClose, onDone }: { txn: any | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  if (txn && (!f || f.id !== txn.id))
    setF({ id: txn.id, date: localInput(txn.createdAt), gateway: txn.gateway, ref: txn.gatewayTxnId, amount: String(Math.abs(txn.amount) / 100), fee: String((txn.fee ?? 0) / 100), invoice: txn.invoice ? invNo(txn.invoice) : "", description: txn.description ?? "", reason: "" });
  const payment = txn?.type === "PAYMENT";
  async function save() {
    setBusy(true);
    try {
      const body: any = { date: new Date(f.date).toISOString(), gateway: f.gateway, gatewayTxnId: f.ref.trim(), fee: paise(f.fee), description: f.description.trim() || null, reason: f.reason.trim() || undefined };
      if (payment) {
        body.amount = paise(f.amount);
        const was = txn.invoice ? invNo(txn.invoice) : "";
        if (f.invoice.trim() !== was) body.invoiceId = f.invoice.trim() || null;
      }
      report(await api(`/admin/transactions/${txn.id}`, { method: "PUT", body }), "Transaction updated");
      onClose();
      onDone();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open={!!txn} onClose={onClose} title="Edit transaction">
      {txn && f && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Date"><Input type="datetime-local" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="Payment method"><GatewaySelect value={f.gateway} onChange={(v) => setF({ ...f, gateway: v })} /></Field>
          </div>
          <Field label="Transaction ID / reference"><Input value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`Amount (${txn.currency})`} hint={payment ? undefined : "Delete and record it again to change the amount"}><Input type="number" step="0.01" min="0.01" disabled={!payment} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
            <Field label={`Fee (${txn.currency})`}><Input type="number" step="0.01" min="0" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} /></Field>
          </div>
          {payment && <Field label="Invoice" hint="Invoice number — leave empty for a payment not on an invoice"><Input value={f.invoice} onChange={(e) => setF({ ...f, invoice: e.target.value })} placeholder="e.g. CIPL/2026-27/06129" /></Field>}
          <Field label="Description"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <Field label="Reason for the change (kept in the log)"><Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="e.g. wrong UTR entered" /></Field>
          {payment && <p className="text-xs text-mute">Changing the amount or invoice settles the invoice again — it becomes paid or unpaid to match, and any overpayment kept in the wallet is corrected.</p>}
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save} icon="save">Save changes</Button></div>
        </div>
      )}
    </Modal>
  );
}

export function DeleteTransactionModal({ txn, onClose, onDone }: { txn: any | null; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  async function del() {
    setBusy(true);
    try {
      report(await api(`/admin/transactions/${txn.id}`, { method: "DELETE", body: { reason: reason.trim() } }), "Transaction deleted");
      setReason("");
      onClose();
      onDone();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  const effect =
    txn?.type === "CREDIT_APPLIED" ? "The credit used goes back to the customer's wallet and the invoice is marked unpaid if it's no longer covered."
    : txn?.type === "REFUND" ? "Only the refund record is removed — no money moves. A refund given to the wallet takes that credit back out."
    : txn?.invoice ? `${invNo(txn.invoice)} is settled again: it goes back to Unpaid if this payment was needed to cover it. Services it activated stay as they are.`
    : "The payment record is removed. If it was added as wallet credit, that credit is taken back.";
  return (
    <Modal open={!!txn} onClose={onClose} title="Delete transaction">
      {txn && (
        <div className="space-y-4">
          <div className="rounded-xl bg-slate-50 p-3 text-sm">
            <div className="font-bold text-ink">{money(txn.amount, txn.currency)} · {label(txn.gateway)}</div>
            <div className="break-all font-mono text-xs text-mute">{txn.gatewayTxnId}</div>
            {txn.invoice && <div className="text-xs text-mute">Invoice {invNo(txn.invoice)}</div>}
          </div>
          <Alert tone="warn">{effect} The transaction is kept in the activity log.</Alert>
          <Field label="Reason"><Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. entered twice by mistake" /></Field>
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={del} icon="delete">Delete transaction</Button></div>
        </div>
      )}
    </Modal>
  );
}

/** WHMCS "Add transaction": a payment against an invoice, or money added to the customer's wallet. */
export function AddTransactionModal({ open, onClose, onDone, client: fixedClient, invoice: fixedInvoice }: { open: boolean; onClose: () => void; onDone: () => void; client?: any; invoice?: string }) {
  const blank = () => ({ client: fixedClient ?? null, invoice: fixedInvoice ?? "", date: localInput(new Date()), gateway: "bank", ref: "", amount: "", fee: "", description: "", addAsCredit: false });
  const [f, setF] = useState<any>(blank);
  const [busy, setBusy] = useState(false);
  const close = () => { setF(blank()); onClose(); };
  async function save() {
    setBusy(true);
    try {
      const r = await api("/admin/transactions", { body: { userId: f.client.id, invoiceId: f.invoice.trim() || null, date: new Date(f.date).toISOString(), gateway: f.gateway, gatewayTxnId: f.ref.trim(), amount: paise(f.amount), fee: paise(f.fee), description: f.description.trim() || undefined, addAsCredit: !f.invoice.trim() && f.addAsCredit } });
      report(r, "Transaction added");
      close();
      onDone();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  const ok = f.client && f.ref.trim() && paise(f.amount) > 0;
  return (
    <Modal open={open} onClose={close} title="Add transaction">
      <div className="space-y-4">
        <Field label="Customer"><ClientPicker value={f.client} onChange={(c) => setF({ ...f, client: c })} disabled={!!fixedClient} /></Field>
        <Field label="Invoice" hint="Invoice number to pay — leave empty to record money not tied to an invoice"><Input value={f.invoice} disabled={!!fixedInvoice} onChange={(e) => setF({ ...f, invoice: e.target.value })} placeholder="e.g. CIPL/2026-27/06129" /></Field>
        {!f.invoice.trim() && <Toggle checked={f.addAsCredit} onChange={(v) => setF({ ...f, addAsCredit: v })} label="Add the amount to the customer's wallet (account credit)" />}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Date"><Input type="datetime-local" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Payment method"><GatewaySelect value={f.gateway} onChange={(v) => setF({ ...f, gateway: v })} /></Field>
        </div>
        <Field label="Transaction ID / reference" hint="UTR, cheque no., gateway payment id…"><Input value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Amount in"><Input type="number" step="0.01" min="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          <Field label="Fee"><Input type="number" step="0.01" min="0" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} /></Field>
        </div>
        <Field label="Description (optional)"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={close}>Cancel</Button><Button loading={busy} disabled={!ok} onClick={save} icon="add">Add transaction</Button></div>
      </div>
    </Modal>
  );
}
