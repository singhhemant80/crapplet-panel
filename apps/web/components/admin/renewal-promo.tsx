"use client";
/** Admin → service → Billing & overrides: put a promo code on this service's next renewal (or every renewal). */
import { useEffect, useState } from "react";
import { api, money } from "@/lib/api";
import { Button, Field, Input, Select, toast, useApi } from "@/components/ui";

export function RenewalPromo({ s, onDone }: { s: any; onDone: () => void }) {
  const codes = useApi("/admin/promo-codes");
  const [code, setCode] = useState("");
  const [times, setTimes] = useState<"next" | "always">("next");
  const [preview, setPreview] = useState<{ discount: number; label: string; recurring: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // show what the code would take off before applying it
  useEffect(() => {
    setPreview(null);
    setErr(null);
    const c = code.trim();
    if (c.length < 3) return;
    const t = setTimeout(() => {
      api(`/admin/services/${s.id}/renewal-promo/preview?code=${encodeURIComponent(c)}`)
        .then((r) => { setPreview(r); if (r.recurring) setTimes("always"); })
        .catch((e) => setErr(e.message));
    }, 400);
    return () => clearTimeout(t);
  }, [code, s.id]);

  if (s.billingCycle === "ONETIME" || ["TERMINATED", "CANCELLED"].includes(s.status)) return null;

  async function apply() {
    setBusy(true);
    try {
      const r = await api(`/admin/services/${s.id}/renewal-promo`, { body: { code: code.trim(), times } });
      toast.success(`${r.code}: ${money(r.discount, r.currency)} off${r.appliedTo ? ` — applied to unpaid invoice ${r.appliedTo}` : ""}${r.pending ? ` · on ${r.pending}` : ""}`);
      setCode("");
      onDone();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      await api(`/admin/services/${s.id}/renewal-promo`, { method: "DELETE" });
      toast.success("Renewal promo removed");
      onDone();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="mb-2 text-sm font-extrabold text-ink">Renewal promo code</div>
      {s.renewalPromo ? (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm ring-1 ring-emerald-200">
          <span><b className="font-mono">{s.renewalPromo}</b> <span className="text-emerald-800">on {s.renewalPromoLeft == null ? "every renewal" : s.renewalPromoLeft === 1 ? "the next renewal" : `the next ${s.renewalPromoLeft} renewals`}</span></span>
          <button className="text-xs font-bold text-rose-600" disabled={busy} onClick={remove}>Remove</button>
        </div>
      ) : (
        <p className="mb-3 text-xs text-mute">Discount this service's renewal invoice with a promo code. If the renewal invoice is already out and unpaid, it's discounted right away.</p>
      )}
      <div className="grid gap-3">
        <Field label="Promo code">
          <Input list={`promo-codes-${s.id}`} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. RENEW10" />
          <datalist id={`promo-codes-${s.id}`}>{(codes.data?.items ?? []).filter((p: any) => p.enabled).map((p: any) => <option key={p.id} value={p.code}>{p.type === "PERCENT" ? `${p.value}% off` : `${money(p.value)} off`}{p.recurring ? " · recurring" : ""}</option>)}</datalist>
        </Field>
        <Field label="Apply to">
          <Select value={times} onChange={(e) => setTimes(e.target.value as "next" | "always")}>
            <option value="next">Next renewal only</option>
            <option value="always">Every renewal</option>
          </Select>
        </Field>
      </div>
      {preview && <p className="mt-2 text-xs font-semibold text-emerald-700">{preview.label} — {money(preview.discount, s.currency)} off each renewal of {money(s.recurringAmount, s.currency)} (before GST)</p>}
      {err && <p className="mt-2 text-xs font-semibold text-rose-600">{err}</p>}
      <Button className="mt-3 w-full" variant="secondary" icon="sell" loading={busy} disabled={!preview} onClick={apply}>{s.renewalPromo ? "Replace renewal promo" : "Apply promo code"}</Button>
    </div>
  );
}
