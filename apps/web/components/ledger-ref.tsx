"use client";
/** Under a wallet-history line: the invoice the money went to / came from, and the services on it. */
import Link from "next/link";

export function LedgerRef({ inv, portal }: { inv: any; portal: "client" | "admin" }) {
  if (!inv) return null;
  const base = portal === "admin" ? "/admin" : "/client";
  return (
    <div className="mt-0.5 space-y-0.5 text-xs font-normal text-mute">
      <div>
        Invoice <Link href={`${base}/invoices/${inv.id}`} className="font-bold text-primary-dark hover:underline">{inv.label}</Link>
      </div>
      {inv.services.map((s: any) => (
        <div key={s.id}>
          <Link href={`${base}/services/${s.id}`} className="hover:text-primary-dark hover:underline">
            {s.name}{s.hostname ? <span className="text-slate-500"> — {s.hostname}</span> : null}
          </Link>
        </div>
      ))}
      {inv.others.map((o: string, i: number) => <div key={i} className="truncate">{o}</div>)}
    </div>
  );
}
