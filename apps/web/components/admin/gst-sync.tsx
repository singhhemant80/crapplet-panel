"use client";
/** Customer ↔ GST register: show what the register says and fill the customer's details from it. */
import { useState } from "react";
import { api } from "@/lib/api";
import { Button, Icon, Modal, cx, toast, useApi } from "@/components/ui";

const LABEL: Record<string, string> = { companyName: "Company", address1: "Address", address2: "Address line 2", city: "City", state: "State", stateCode: "GST state code", postcode: "PIN code", country: "Country" };

/** the GSTIN line on the customer page: number, register status, Sync button */
export function GstItem({ clientId, p, onDone }: { clientId: string; p: any; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const on = useApi("/admin/gst-sync/status").data?.enabled;
  const active = /^active$/i.test(p.gstStatus ?? "");
  async function check() {
    setBusy(true);
    try {
      setPreview(await api(`/admin/clients/${clientId}/gst-sync`, { body: { apply: false } }));
    } catch (e: any) {
      toast.error(e.message);
    }
    setBusy(false);
  }
  async function apply() {
    setBusy(true);
    try {
      const r = await api(`/admin/clients/${clientId}/gst-sync`, { body: { apply: true } });
      toast.success(r.changes.length ? `Details updated from GST (${r.changes.length} field${r.changes.length === 1 ? "" : "s"})` : "Already matches the GST register");
      setPreview(null);
      onDone();
    } catch (e: any) {
      toast.error(e.message);
    }
    setBusy(false);
  }
  return (
    <div>
      <dt className="text-[11.5px] font-bold uppercase tracking-wide text-mute">GSTIN</dt>
      <dd className="mt-1 space-y-1">
        <div className="font-mono text-[14px] font-semibold text-ink">{p.gstin || "—"}</div>
        {p.gstVerifiedAt && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
            <span className={cx("rounded-full px-1.5 py-px font-bold ring-1 ring-inset", active ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-rose-50 text-rose-700 ring-rose-200")}>{p.gstStatus ?? "Checked"}</span>
            <span className="text-mute" title={p.gstLegalName ?? undefined}>{p.gstLegalName ? `${p.gstLegalName} · ` : ""}{new Date(p.gstVerifiedAt).toLocaleDateString("en-IN", { dateStyle: "medium" })}</span>
          </div>
        )}
        {p.gstin && on && <button disabled={busy} onClick={check} className="inline-flex items-center gap-1 text-[12.5px] font-bold text-primary-dark hover:underline disabled:opacity-50"><Icon name="sync" className="text-[16px]" />{busy && !preview ? "Checking…" : "Sync with GST"}</button>}
      </dd>
      <Modal open={!!preview} onClose={() => setPreview(null)} title={`GST register · ${preview?.details.gstin ?? ""}`}>
        {preview && (
          <div className="space-y-4 text-sm">
            <div className="grid gap-x-6 gap-y-1.5 rounded-xl bg-slate-50 p-3 sm:grid-cols-2">
              {[["Legal name", preview.details.legalName], ["Trade name", preview.details.tradeName], ["Status", preview.details.status], ["Type", [preview.details.constitution, preview.details.taxpayerType].filter(Boolean).join(" · ")], ["Registered", preview.details.registeredOn]].filter(([, v]) => v).map(([k, v]) => (
                <div key={k}><span className="text-mute">{k}: </span><b className={cx("text-ink", k === "Status" && !/^active$/i.test(v) && "text-rose-600")}>{v}</b></div>
              ))}
              {preview.details.address && <div className="sm:col-span-2"><span className="text-mute">Address: </span><span className="text-ink">{preview.details.address}</span></div>}
            </div>
            {preview.changes.length ? (
              <div>
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-mute">These details will change</div>
                <div className="divide-y divide-line rounded-xl border border-line">
                  {preview.changes.map((c: any) => (
                    <div key={c.field} className="grid grid-cols-[110px_1fr] gap-2 px-3 py-2">
                      <span className="text-mute">{LABEL[c.field] ?? c.field}</span>
                      <span><span className="text-slate-400 line-through">{c.from || "—"}</span> <Icon name="arrow_forward" className="mx-1 text-[14px] text-mute" /> <b className="text-ink">{c.to}</b></span>
                    </div>
                  ))}
                </div>
              </div>
            ) : <p className="rounded-xl bg-emerald-50 p-3 text-emerald-800">The customer's details already match the GST register.</p>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPreview(null)}>Close</Button>
              <Button icon="sync" loading={busy} onClick={apply}>{preview.changes.length ? "Update details" : "Mark as checked"}</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

/** Customers list: sync everyone with a GSTIN, a batch at a time (each lookup is a paid Cashfree call). */
export function GstSyncAll({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const on = useApi("/admin/gst-sync/status").data?.enabled;
  async function run() {
    if (!confirm("Fill customer details from the GST register for customers with a GSTIN (not checked in the last 30 days)?\nUp to 50 customers per run — each lookup is a paid Cashfree call.")) return;
    setBusy(true);
    try {
      const r = await api("/admin/clients/gst-sync-all", { body: { limit: 50 } });
      toast.success(`${r.synced} checked · ${r.changed} updated${r.failed.length ? ` · ${r.failed.length} failed` : ""}${r.remaining ? ` · ${r.remaining} left — run again` : ""}`);
      if (r.failed.length) toast.error(r.failed.slice(0, 2).join("; "));
      onDone();
    } catch (e: any) {
      toast.error(e.message);
    }
    setBusy(false);
  }
  if (!on) return null;
  return <Button variant="outline" icon="sync" loading={busy} onClick={run}>Sync GST details</Button>;
}
